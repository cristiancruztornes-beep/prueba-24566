package com.todusvpn.client.vpn

import com.todusvpn.client.protocol.FrameCodec
import java.io.Closeable
import java.io.DataInputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

/**
 * Proxy SOCKS5 local (RFC 1928, solo TCP CONNECT) que multiplexa cada conexión
 * como un stream (sid) sobre el DataChannel "todus-vpn" de rtcvpn_server.py.
 */
class LocalSocks5Server(
    private val port: Int,
    private val sendFrame: (type: Byte, sid: Long, payload: ByteArray) -> Boolean,
    private val log: (String) -> Unit,
) : Closeable {
    private data class OpenResult(val ok: Boolean, val error: String = "")

    private class StreamState(
        val socket: Socket,
        val output: OutputStream,
        val openFuture: CompletableFuture<OpenResult> = CompletableFuture(),
        @Volatile var closed: Boolean = false,
    )

    @Volatile
    private var running = false
    private var serverSocket: ServerSocket? = null
    private val executor = Executors.newCachedThreadPool()
    private val nextSid = AtomicLong(1L)
    private val streams = ConcurrentHashMap<Long, StreamState>()

    fun start() {
        val ss = ServerSocket()
        ss.reuseAddress = true
        ss.bind(InetSocketAddress("127.0.0.1", port), 64)
        serverSocket = ss
        running = true
        log("[socks5] escuchando en 127.0.0.1:$port")

        executor.execute {
            while (running) {
                try {
                    val client = ss.accept()
                    client.tcpNoDelay = true
                    executor.execute { handleClient(client) }
                } catch (e: Exception) {
                    if (running) {
                        log("[socks5] accept error: ${e.message}")
                    }
                    break
                }
            }
        }
    }

    fun onRemoteFrame(frame: FrameCodec.Frame) {
        when (frame.type) {
            FrameCodec.TYPE_OPEN_OK -> {
                streams[frame.sid]?.openFuture?.complete(OpenResult(ok = true))
            }
            FrameCodec.TYPE_OPEN_ERROR -> {
                val msg = if (frame.payload.size > 1) {
                    String(frame.payload, 1, frame.payload.size - 1, StandardCharsets.UTF_8)
                } else {
                    "OPEN_ERROR"
                }
                val code = frame.payload.firstOrNull()?.toInt()?.and(0xFF) ?: 1
                streams[frame.sid]?.openFuture?.complete(
                    OpenResult(ok = false, error = "Error remoto ($code): $msg")
                )
            }
            FrameCodec.TYPE_DATA -> {
                val st = streams[frame.sid] ?: return
                if (st.closed) return
                try {
                    st.output.write(frame.payload)
                    st.output.flush()
                } catch (_: Exception) {
                    closeStream(frame.sid, notifyRemote = true)
                }
            }
            FrameCodec.TYPE_CLOSE -> {
                closeStream(frame.sid, notifyRemote = false)
            }
        }
    }

    fun closeAllStreams() {
        val ids = streams.keys.toList()
        for (sid in ids) {
            closeStream(sid, notifyRemote = false)
        }
    }

    private fun handleClient(client: Socket) {
        var sid = -1L
        try {
            client.soTimeout = 25_000
            val input = DataInputStream(client.getInputStream())
            val output = client.getOutputStream()

            // Saludo SOCKS5
            val ver = input.readUnsignedByte()
            if (ver != 0x05) {
                client.close()
                return
            }
            val nMethods = input.readUnsignedByte()
            val methods = ByteArray(nMethods)
            input.readFully(methods)
            // Sin autenticación (0x00)
            output.write(byteArrayOf(0x05, 0x00))
            output.flush()

            // Solicitud CONNECT
            val reqVer = input.readUnsignedByte()
            val cmd = input.readUnsignedByte()
            input.readUnsignedByte() // RSV
            val atyp = input.readUnsignedByte()
            if (reqVer != 0x05 || cmd != 0x01) {
                sendReply(output, 0x07) // Command not supported
                client.close()
                return
            }

            val host = when (atyp) {
                0x01 -> {
                    val addr = ByteArray(4)
                    input.readFully(addr)
                    InetAddress.getByAddress(addr).hostAddress ?: ""
                }
                0x03 -> {
                    val len = input.readUnsignedByte()
                    val name = ByteArray(len)
                    input.readFully(name)
                    String(name, StandardCharsets.UTF_8)
                }
                0x04 -> {
                    val addr = ByteArray(16)
                    input.readFully(addr)
                    val ip6 = InetAddress.getByAddress(addr).hostAddress ?: ""
                    "[$ip6]"
                }
                else -> {
                    sendReply(output, 0x08) // Address type not supported
                    client.close()
                    return
                }
            }
            val targetPort = input.readUnsignedShort()
            if (host.isBlank() || targetPort !in 1..65535) {
                sendReply(output, 0x04) // Host unreachable / invalid target
                client.close()
                return
            }
            val target = "$host:$targetPort"

            sid = nextSid.getAndIncrement()
            val state = StreamState(client, output)
            streams[sid] = state

            val sentOpen = sendFrame(
                FrameCodec.TYPE_OPEN,
                sid,
                target.toByteArray(StandardCharsets.UTF_8),
            )
            if (!sentOpen) {
                sendReply(output, 0x01)
                closeStream(sid, notifyRemote = false)
                return
            }

            val openRes = try {
                state.openFuture.get(22, TimeUnit.SECONDS)
            } catch (_: Exception) {
                OpenResult(ok = false, error = "Timeout abriendo $target")
            }

            if (!openRes.ok) {
                log("[socks5] sid=$sid $target fallo: ${openRes.error}")
                sendReply(output, 0x05)
                closeStream(sid, notifyRemote = false)
                return
            }

            sendReply(output, 0x00)
            client.soTimeout = 0

            val buf = ByteArray(FrameCodec.MAX_CHUNK)
            while (running && !state.closed) {
                val read = input.read(buf)
                if (read <= 0) break
                val chunk = if (read == buf.size) buf.copyOf() else buf.copyOf(read)
                if (!sendFrame(FrameCodec.TYPE_DATA, sid, chunk)) {
                    break
                }
            }
        } catch (_: Exception) {
            // Conexión local cerrada o interrumpida
        } finally {
            if (sid >= 0) {
                closeStream(sid, notifyRemote = true)
            } else {
                try {
                    client.close()
                } catch (_: Exception) {
                }
            }
        }
    }

    private fun closeStream(sid: Long, notifyRemote: Boolean) {
        val st = streams.remove(sid) ?: return
        if (st.closed) return
        st.closed = true
        st.openFuture.cancel(false)
        try {
            st.socket.close()
        } catch (_: Exception) {
        }
        if (notifyRemote) {
            sendFrame(FrameCodec.TYPE_CLOSE, sid, ByteArray(0))
        }
    }

    private fun sendReply(output: OutputStream, status: Int) {
        try {
            output.write(byteArrayOf(0x05, status.toByte(), 0x00, 0x01, 0, 0, 0, 0, 0, 0))
            output.flush()
        } catch (_: Exception) {
        }
    }

    override fun close() {
        running = false
        closeAllStreams()
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        serverSocket = null
        executor.shutdownNow()
    }
}
