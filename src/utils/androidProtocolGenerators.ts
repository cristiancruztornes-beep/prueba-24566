import {AndroidConfig, GeneratedFile} from '../types/android';
import {packageToPath} from './androidValidation';

function ktString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function generateTodusAuthKt(config: AndroidConfig): string {
  const pkg = config.packageId.trim();
  const authHost = ktString(config.authHost.trim() || 'auth.todus.cu');
  return `package ${pkg}.protocol

import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

/**
 * Replica auth_token() de xproto.py:
 * POST https://${authHost}/v2/auth/token con protobuf (field 1=phone, field 2=secret).
 */
object TodusAuth {
    private const val AUTH_URL = "https://${authHost}/v2/auth/token"
    private val JWT_REGEX = Regex("eyJ[A-Za-z0-9_-]+\\\\.[A-Za-z0-9_-]+\\\\.[A-Za-z0-9_-]+")

    private fun pbField(num: Int, data: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        out.write((num shl 3) or 2)
        var n = data.size
        while (n > 127) {
            out.write((n and 0x7F) or 0x80)
            n = n ushr 7
        }
        out.write(n)
        out.write(data)
        return out.toByteArray()
    }

    fun fetchToken(phone: String, secret: String, timeoutMs: Int = 25000): String {
        val body = ByteArrayOutputStream().apply {
            write(pbField(1, phone.toByteArray(StandardCharsets.UTF_8)))
            write(pbField(2, secret.toByteArray(StandardCharsets.UTF_8)))
        }.toByteArray()

        val conn = (URL(AUTH_URL).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
            setRequestProperty("content-type", "application/octet-stream")
            setRequestProperty("user-agent", "ToDus 2.1.1")
        }

        try {
            conn.outputStream.use { it.write(body) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val responseBytes = stream?.readBytes() ?: ByteArray(0)
            val responseText = String(responseBytes, StandardCharsets.ISO_8859_1)

            if (code != 200) {
                throw IllegalStateException("Auth HTTP \$code: \${responseText.take(200)}")
            }

            val match = JWT_REGEX.find(responseText)
                ?: throw IllegalStateException("La respuesta de auth no contiene un JWT válido")
            return match.value
        } finally {
            conn.disconnect()
        }
    }
}
`;
}

export function generateTodusXmppKt(config: AndroidConfig): string {
  const pkg = config.packageId.trim();
  const xmppHost = ktString(config.xmppHost.trim() || 'im.todus.cu');
  const xmppPort = config.xmppPort || 1756;
  const clientSuffix = ktString(config.clientResSuffix.trim() || '_Android');
  return `package ${pkg}.protocol

import android.util.Base64
import java.io.Closeable
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager
import kotlin.concurrent.thread

/**
 * Cliente XMPP mínimo compatible con TodusXmpp de xproto.py.
 */
class TodusXmpp(
    private val phone: String,
    private val jwt: String,
    private val resSuffix: String = "${clientSuffix}",
    private val verifyTls: Boolean = ${config.verifyXmppTls ? 'true' : 'false'},
    private val host: String = "${xmppHost}",
    private val port: Int = ${xmppPort},
    private val log: (String) -> Unit = {},
) : Closeable {
    val resource: String = md5Hex(phone) + resSuffix
    val fullJid: String = "\$phone@\$host/\$resource"

    @Volatile
    private var running = false
    private var socket: SSLSocket? = null
    private val sendLock = Any()
    private val buffer = StringBuilder()
    private var readerThread: Thread? = null

    var onMessage: ((body: String, fromJid: String, rawXml: String) -> Unit)? = null
    var onDisconnected: ((reason: String) -> Unit)? = null

    fun connect(timeoutMs: Int = 15000) {
        val raw = Socket()
        raw.tcpNoDelay = true
        raw.connect(InetSocketAddress(host, port), timeoutMs)

        val factory = if (verifyTls) {
            SSLSocketFactory.getDefault() as SSLSocketFactory
        } else {
            createUnsafeSslFactory()
        }

        val ssl = factory.createSocket(raw, host, port, true) as SSLSocket
        ssl.soTimeout = 1000
        ssl.startHandshake()
        socket = ssl

        sendRaw("<stream:stream xmlns='jc' o='\$host' xmlns:stream='x1' v='1.0'>")
        waitFor(listOf("<stream:features"), 15000)

        val plainBytes = "\\u0000\$phone\\u0000\$jwt".toByteArray(StandardCharsets.UTF_8)
        val authB64 = Base64.encodeToString(plainBytes, Base64.NO_WRAP)
        sendRaw("<ah xmlns='ah:ns' e='PLAIN'>\$authB64</ah>")

        val authRes = waitFor(listOf("<ok", "<not-authorized", "<failure"), 15000)
        val tailAfterOk = authRes.substringAfter("<ok", authRes)
        if (tailAfterOk.contains("<not-authorized") || authRes.contains("<failure")) {
            throw IllegalStateException("Autenticación XMPP rechazada: \${authRes.takeLast(200)}")
        }

        sendRaw("<stream:stream xmlns='jc' o='\$host' xmlns:stream='x1' v='1.0'>")
        waitFor(listOf("<stream:features"), 15000)
        sendRaw("<iq i='\${randomId(12)}' t='set'><b1 xmlns='x4'><re>\$resource</re></b1></iq>")
        sendRaw("<p/>")

        running = true
        readerThread = thread(start = true, isDaemon = true, name = "todus-xmpp-reader") {
            readLoop()
        }
        log("[xmpp] conectado como \$fullJid")
    }

    fun sendMessage(toJid: String, body: String) {
        val escaped = xmlEscape(body)
        val stanza = "<m o='\$toJid' t='c' i='\${randomId(16)}' xmlns='jc'><k xmlns='x8'/><b>\$escaped</b></m>"
        sendRaw(stanza)
    }

    private fun sendRaw(data: String) {
        val s = socket ?: throw IllegalStateException("Socket XMPP no inicializado")
        synchronized(sendLock) {
            val out = s.getOutputStream()
            out.write(data.toByteArray(StandardCharsets.UTF_8))
            out.flush()
        }
    }

    private fun readSome(timeoutMs: Int): String {
        val s = socket ?: return ""
        s.soTimeout = timeoutMs
        val tmp = ByteArray(65536)
        return try {
            val read = s.getInputStream().read(tmp)
            if (read <= 0) {
                if (read == -1) throw IllegalStateException("Conexión XMPP cerrada por el servidor")
                ""
            } else {
                String(tmp, 0, read, StandardCharsets.UTF_8)
            }
        } catch (_: SocketTimeoutException) {
            ""
        }
    }

    private fun waitFor(needles: List<String>, timeoutMs: Long): String {
        val deadline = System.currentTimeMillis() + timeoutMs
        val acc = StringBuilder()
        while (System.currentTimeMillis() < deadline) {
            val chunk = readSome(500)
            if (chunk.isNotEmpty()) {
                acc.append(chunk)
                val current = acc.toString()
                if (needles.any { current.contains(it) }) {
                    return current
                }
            }
        }
        throw IllegalStateException("Timeout esperando \$needles; recibido='\${acc.toString().take(250)}'")
    }

    private fun readLoop() {
        var lastPing = System.currentTimeMillis()
        while (running) {
            try {
                val chunk = readSome(500)
                if (chunk.isNotEmpty()) {
                    buffer.append(chunk)
                    drainStanzas()
                }
                val now = System.currentTimeMillis()
                if (now - lastPing > 30_000L) {
                    sendRaw(" ")
                    lastPing = now
                }
            } catch (e: Exception) {
                if (running) {
                    val reason = e.message ?: e.javaClass.simpleName
                    log("[xmpp] reader terminó: \$reason")
                    running = false
                    onDisconnected?.invoke(reason)
                }
                break
            }
        }
    }

    private fun drainStanzas() {
        while (true) {
            val b = buffer.toString()
            val match = TAG_START_REGEX.find(b)
            if (match == null) {
                if (buffer.length > 200_000) buffer.setLength(0)
                return
            }
            if (match.range.first > 0) {
                buffer.delete(0, match.range.first)
                continue
            }
            val tag = match.groupValues[1]
            val headEnd = b.indexOf('>')
            if (headEnd < 0) return
            val head = b.substring(0, headEnd + 1)

            if (tag == "presence" || head.endsWith("/>")) {
                buffer.delete(0, headEnd + 1)
                continue
            }
            val closeTag = "</\$tag>"
            val closeIdx = b.indexOf(closeTag)
            if (closeIdx < 0) return

            val elem = b.substring(0, closeIdx + closeTag.length)
            buffer.delete(0, closeIdx + closeTag.length)
            if (tag == "m") {
                val body = extractBody(elem) ?: continue
                val fromJid = FROM_REGEX.find(elem)?.groupValues?.get(1)
                    ?: TO_REGEX.find(elem)?.groupValues?.get(1)
                    ?: ""
                try {
                    onMessage?.invoke(body, fromJid, elem)
                } catch (e: Exception) {
                    log("[xmpp] error en onMessage: \${e.message}")
                }
            }
        }
    }

    override fun close() {
        val wasRunning = running
        running = false
        if (wasRunning) {
            try {
                sendRaw("</stream:stream>")
            } catch (_: Exception) {
            }
        }
        try {
            socket?.close()
        } catch (_: Exception) {
        }
        socket = null
    }

    companion object {
        private const val ALPHA = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
        private val RNG = SecureRandom()
        private val TAG_START_REGEX = Regex("<(m|iq|presence)\\\\b")
        private val BODY_REGEX = Regex("<b\\\\b[^>]*>(.*?)</b>", setOf(RegexOption.DOT_MATCHES_ALL))
        private val FROM_REGEX = Regex("\\\\bf=['\\\"]([^'\\\"]+)['\\\"]")
        private val TO_REGEX = Regex("\\\\bo=['\\\"]([^'\\\"]+)['\\\"]")

        fun md5Hex(input: String): String {
            val digest = MessageDigest.getInstance("MD5").digest(input.toByteArray(StandardCharsets.UTF_8))
            return digest.joinToString("") { "%02x".format(it) }
        }

        fun randomId(length: Int): String {
            val sb = StringBuilder(length)
            repeat(length) { sb.append(ALPHA[RNG.nextInt(ALPHA.length)]) }
            return sb.toString()
        }

        fun xmlEscape(s: String): String = s
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("'", "&apos;")
            .replace("\\"", "&quot;")

        fun xmlUnescape(s: String): String = s
            .replace("&apos;", "'")
            .replace("&quot;", "\\\"")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&")

        private fun extractBody(xml: String): String? {
            val m = BODY_REGEX.find(xml) ?: return null
            return xmlUnescape(m.groupValues[1])
        }

        private fun createUnsafeSslFactory(): SSLSocketFactory {
            val trustAll = arrayOf<TrustManager>(object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {}
                override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {}
                override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
            })
            val ctx = SSLContext.getInstance("TLS")
            ctx.init(null, trustAll, SecureRandom())
            return ctx.socketFactory
        }
    }
}
`;
}

export function generateFrameCodecKt(config: AndroidConfig): string {
  const pkg = config.packageId.trim();
  return `package ${pkg}.protocol

import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Protocolo binario de rtcvpn_server.py sobre WebRTC DataChannel "todus-vpn":
 * Header big-endian de 7 bytes: [tipo 1B][sid 4B BE][len 2B BE][payload]
 */
object FrameCodec {
    const val HEADER_SIZE = 7
    const val MAX_CHUNK = 16384
    const val MAX_PAYLOAD = 65535

    const val TYPE_OPEN: Byte = 0
    const val TYPE_DATA: Byte = 1
    const val TYPE_CLOSE: Byte = 2
    const val TYPE_OPEN_ERROR: Byte = 3
    const val TYPE_OPEN_OK: Byte = 4
    const val TYPE_PING: Byte = 5
    const val TYPE_PONG: Byte = 6

    data class Frame(
        val type: Byte,
        val sid: Long,
        val payload: ByteArray,
    )

    fun encode(type: Byte, sid: Long, payload: ByteArray = ByteArray(0)): ByteArray {
        val len = payload.size.coerceAtMost(MAX_PAYLOAD)
        val buf = ByteBuffer.allocate(HEADER_SIZE + len).order(ByteOrder.BIG_ENDIAN)
        buf.put(type)
        buf.putInt((sid and 0xFFFFFFFFL).toInt())
        buf.putShort(len.toShort())
        if (len > 0) {
            buf.put(payload, 0, len)
        }
        return buf.array()
    }

    fun decodeAll(bytes: ByteArray, onFrame: (Frame) -> Unit) {
        var i = 0
        val n = bytes.size
        while (i + HEADER_SIZE <= n) {
            val type = bytes[i]
            val sid = ((bytes[i + 1].toLong() and 0xFF) shl 24) or
                ((bytes[i + 2].toLong() and 0xFF) shl 16) or
                ((bytes[i + 3].toLong() and 0xFF) shl 8) or
                (bytes[i + 4].toLong() and 0xFF)
            val len = ((bytes[i + 5].toInt() and 0xFF) shl 8) or
                (bytes[i + 6].toInt() and 0xFF)
            if (i + HEADER_SIZE + len > n) {
                break
            }
            val payload = bytes.copyOfRange(i + HEADER_SIZE, i + HEADER_SIZE + len)
            i += HEADER_SIZE + len
            onFrame(Frame(type, sid, payload))
        }
    }
}
`;
}

export function generateLocalSocks5ServerKt(config: AndroidConfig): string {
  const pkg = config.packageId.trim();
  return `package ${pkg}.vpn

import ${pkg}.protocol.FrameCodec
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
        log("[socks5] escuchando en 127.0.0.1:\$port")

        executor.execute {
            while (running) {
                try {
                    val client = ss.accept()
                    client.tcpNoDelay = true
                    executor.execute { handleClient(client) }
                } catch (e: Exception) {
                    if (running) {
                        log("[socks5] accept error: \${e.message}")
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
                    OpenResult(ok = false, error = "Error remoto (\$code): \$msg")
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
                    "[\$ip6]"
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
            val target = "\$host:\$targetPort"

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
                OpenResult(ok = false, error = "Timeout abriendo \$target")
            }

            if (!openRes.ok) {
                log("[socks5] sid=\$sid \$target fallo: \${openRes.error}")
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
`;
}

export function generateRtcVpnEngineKt(config: AndroidConfig): string {
  const pkg = config.packageId.trim();
  const pingSec = Math.max(10, Math.min(120, Math.round(config.pingIntervalSec || 25)));
  return `package ${pkg}.vpn

import android.content.Context
import ${pkg}.protocol.FrameCodec
import ${pkg}.protocol.TodusAuth
import ${pkg}.protocol.TodusXmpp
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/**
 * Orquesta todo el protocolo real de rtcvpn_server.py:
 * 1) Auth HTTP protobuf -> JWT
 * 2) XMPP TLS -> CALL:<cliente> -> ACCEPT:{server_jid, turn}
 * 3) WebRTC PeerConnection RELAY-ONLY -> DataChannel "todus-vpn"
 * 4) OFFER:<sdp> -> ANSWER:<sdp> -> READY
 * 5) Proxy SOCKS5 local conectado a tramas binarias >BIH + PING/PONG cada ${pingSec}s
 */
class RtcVpnEngine(
    private val context: Context,
    private val params: Params,
    private val onState: (State, String) -> Unit,
    private val log: (String) -> Unit,
) {
    data class Params(
        val clientPhone: String,
        val clientSecret: String,
        val serverPhone: String,
        val clientSuffix: String,
        val serverSuffix: String,
        val verifyXmppTls: Boolean,
        val socksPort: Int,
    )

    enum class State {
        DISCONNECTED,
        CONNECTING,
        CONNECTED,
        ERROR,
    }

    private var xmpp: TodusXmpp? = null
    private var factory: PeerConnectionFactory? = null
    private var pc: PeerConnection? = null
    private var dc: DataChannel? = null
    private var socksServer: LocalSocks5Server? = null
    private var serverJid: String = ""
    private var scheduler: ScheduledExecutorService? = null
    private val sendLock = Any()
    private val offerSent = AtomicBoolean(false)
    private val answerApplied = AtomicBoolean(false)
    private val relayCandidates = AtomicInteger(0)
    private val stopped = AtomicBoolean(false)

    fun start() {
        stopped.set(false)
        offerSent.set(false)
        answerApplied.set(false)
        relayCandidates.set(0)
        onState(State.CONNECTING, "Autenticando en toDus...")
        try {
            log("[auth] solicitando JWT para \${params.clientPhone}...")
            val jwt = TodusAuth.fetchToken(params.clientPhone, params.clientSecret)
            if (stopped.get()) return
            log("[auth] JWT obtenido (\${jwt.length} chars)")

            onState(State.CONNECTING, "Conectando XMPP...")
            val client = TodusXmpp(
                phone = params.clientPhone,
                jwt = jwt,
                resSuffix = params.clientSuffix,
                verifyTls = params.verifyXmppTls,
                log = log,
            )
            client.onMessage = { body, fromJid, _ -> handleXmppMessage(body, fromJid) }
            client.onDisconnected = { reason ->
                if (!stopped.get()) {
                    failAsync("[xmpp] desconectado: \$reason", "XMPP desconectado")
                }
            }
            client.connect()
            xmpp = client

            if (stopped.get()) {
                client.close()
                return
            }

            serverJid = "\${params.serverPhone}@im.todus.cu/\${TodusXmpp.md5Hex(params.serverPhone)}\${params.serverSuffix}"
            log("[sig] enviando CALL -> \$serverJid")
            onState(State.CONNECTING, "Esperando ACCEPT del servidor...")
            client.sendMessage(serverJid, "CALL:\${params.clientPhone}")
        } catch (e: Exception) {
            if (!stopped.get()) {
                val msg = e.message ?: e.javaClass.simpleName
                log("[err] \$msg")
                onState(State.ERROR, msg)
                stop(notifyDisconnected = false)
            }
        }
    }

    private fun failAsync(logLine: String, uiMessage: String) {
        if (stopped.get()) return
        log(logLine)
        onState(State.ERROR, uiMessage)
        // Nunca cerrar PeerConnection/Factory dentro de su propio hilo observer (evita deadlock/SIGABRT).
        thread(start = true, isDaemon = true, name = "rtcvpn-stop") {
            stop(notifyDisconnected = false)
        }
    }

    private fun handleXmppMessage(body: String, fromJid: String) {
        if (stopped.get()) return
        log("[sig] <- \$fromJid: \${body.take(80)}")
        when {
            body.startsWith("ACCEPT:") -> handleAccept(body.removePrefix("ACCEPT:"), fromJid)
            body.startsWith("ANSWER:") -> handleAnswer(body.removePrefix("ANSWER:"))
        }
    }

    private fun handleAccept(jsonStr: String, fromJid: String) {
        try {
            val json = JSONObject(jsonStr)
            serverJid = json.optString("server_jid", fromJid).ifBlank { fromJid }
            val turn = json.getJSONObject("turn")
            val urisArr = turn.getJSONArray("uris")
            val urls = mutableListOf<String>()
            for (i in 0 until urisArr.length()) {
                val uri = urisArr.optString(i)
                if (uri.isNotBlank()) urls.add(uri)
            }
            if (urls.isEmpty()) {
                throw IllegalStateException("ACCEPT no incluye URIs TURN")
            }
            val username = turn.getString("username")
            val password = turn.getString("password")
            log("[turn] \${urls.size} URIs recibidas de \$serverJid")

            onState(State.CONNECTING, "Negociando WebRTC (relay-only)...")
            initWebRtc(urls, username, password)
        } catch (e: Exception) {
            failAsync("[sig] error parseando ACCEPT: \${e.message}", "ACCEPT inválido")
        }
    }

    private fun initWebRtc(turnUrls: List<String>, username: String, password: String) {
        offerSent.set(false)
        answerApplied.set(false)
        relayCandidates.set(0)

        if (webrtcInitialized.compareAndSet(false, true)) {
            PeerConnectionFactory.initialize(
                PeerConnectionFactory.InitializationOptions.builder(context.applicationContext)
                    .createInitializationOptions()
            )
        }
        val pcf = PeerConnectionFactory.builder().createPeerConnectionFactory()
        factory = pcf
        scheduler = Executors.newSingleThreadScheduledExecutor()

        val iceServers = listOf(
            PeerConnection.IceServer.builder(turnUrls)
                .setUsername(username)
                .setPassword(password)
                .createIceServer()
        )
        val rtcConfig = PeerConnection.RTCConfiguration(iceServers).apply {
            // rtcvpn_server.py espera cliente relay-only
            iceTransportsType = PeerConnection.IceTransportsType.RELAY
        }

        val peer = pcf.createPeerConnection(rtcConfig, object : PeerConnection.Observer {
            override fun onSignalingChange(newState: PeerConnection.SignalingState?) {}

            override fun onIceConnectionChange(newState: PeerConnection.IceConnectionState?) {
                log("[pc] iceState=\$newState")
                if (newState == PeerConnection.IceConnectionState.FAILED ||
                    newState == PeerConnection.IceConnectionState.CLOSED
                ) {
                    failAsync("[pc] fallo ICE: \$newState", "ICE \$newState")
                }
            }

            override fun onIceConnectionReceivingChange(receiving: Boolean) {}

            override fun onIceGatheringChange(newState: PeerConnection.IceGatheringState?) {
                log("[pc] gather=\$newState (relay=\${relayCandidates.get()})")
                if (newState == PeerConnection.IceGatheringState.COMPLETE) {
                    sendOfferOnce(fromTimeout = false)
                }
            }

            override fun onIceCandidate(candidate: IceCandidate?) {
                if (candidate?.sdp?.contains(" typ relay") == true) {
                    val count = relayCandidates.incrementAndGet()
                    if (count == 1) {
                        log("[pc] primer candidato relay obtenido")
                    }
                }
            }

            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
            override fun onAddStream(stream: MediaStream?) {}
            override fun onRemoveStream(stream: MediaStream?) {}
            override fun onDataChannel(dataChannel: DataChannel?) {}
            override fun onRenegotiationNeeded() {}
            override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {}
        }) ?: throw IllegalStateException("No se pudo crear PeerConnection")

        pc = peer

        val dcInit = DataChannel.Init().apply { ordered = true }
        val channel = peer.createDataChannel("todus-vpn", dcInit)
        dc = channel
        channel.registerObserver(object : DataChannel.Observer {
            override fun onBufferedAmountChange(previousAmount: Long) {}

            override fun onStateChange() {
                val st = channel.state()
                log("[dc] state=\$st")
                when (st) {
                    DataChannel.State.OPEN -> {
                        thread(start = true, isDaemon = true, name = "rtcvpn-dc-open") {
                            onChannelOpen()
                        }
                    }
                    DataChannel.State.CLOSED -> {
                        if (!stopped.get()) {
                            socksServer?.closeAllStreams()
                            failAsync("[dc] canal cerrado", "DataChannel cerrado")
                        }
                    }
                    else -> {}
                }
            }

            override fun onMessage(buffer: DataChannel.Buffer) {
                if (!buffer.binary) return
                val data = ByteArray(buffer.data.remaining())
                buffer.data.get(data)
                FrameCodec.decodeAll(data) { frame ->
                    when (frame.type) {
                        FrameCodec.TYPE_PONG -> Unit
                        else -> socksServer?.onRemoteFrame(frame)
                    }
                }
            }
        })

        peer.createOffer(object : SdpObserver {
            override fun onCreateSuccess(desc: SessionDescription?) {
                if (desc == null || stopped.get()) return
                peer.setLocalDescription(object : SdpObserver {
                    override fun onCreateSuccess(p0: SessionDescription?) {}
                    override fun onSetSuccess() {
                        log("[rtc] localDescription listo, reuniendo candidatos relay...")
                        // Iniciar el timeout de 8s SOLO después de que localDescription existe
                        try {
                            scheduler?.schedule({ sendOfferOnce(fromTimeout = true) }, 8, TimeUnit.SECONDS)
                        } catch (_: Exception) {
                        }
                    }
                    override fun onCreateFailure(error: String?) {}
                    override fun onSetFailure(error: String?) {
                        failAsync("[rtc] setLocalDescription error: \$error", "setLocalDescription falló")
                    }
                }, desc)
            }
            override fun onSetSuccess() {}
            override fun onCreateFailure(error: String?) {
                failAsync("[rtc] createOffer error: \$error", "createOffer falló")
            }
            override fun onSetFailure(error: String?) {}
        }, MediaConstraints())
    }

    private fun sendOfferOnce(fromTimeout: Boolean) {
        if (stopped.get()) return
        val sdp = pc?.localDescription?.description
        if (sdp.isNullOrBlank()) {
            if (fromTimeout) {
                failAsync("[rtc] timeout esperando localDescription", "SDP local no listo")
            }
            return
        }
        val relayCount = sdp.lineSequence().count { it.startsWith("a=candidate:") && it.contains(" typ relay") }
        if (relayCount == 0) {
            if (fromTimeout) {
                failAsync("[rtc] 0 candidatos relay reunidos; verifica TURN/red", "Sin candidatos relay TURN")
            }
            return
        }
        // Solo bloquear offerSent cuando ya tenemos un SDP válido con candidatos relay
        if (!offerSent.compareAndSet(false, true)) return
        val client = xmpp ?: return
        log("[rtc] enviando OFFER (\${sdp.length} chars, relay=\$relayCount) -> \$serverJid")
        client.sendMessage(serverJid, "OFFER:\$sdp")
    }

    private fun handleAnswer(sdp: String) {
        if (stopped.get() || !offerSent.get()) {
            log("[rtc] ANSWER ignorado (OFFER aún no enviado o detenido)")
            return
        }
        if (!answerApplied.compareAndSet(false, true)) {
            log("[rtc] ANSWER duplicado ignorado")
            return
        }
        val peer = pc ?: return
        log("[rtc] ANSWER recibido (\${sdp.length} chars)")
        val remote = SessionDescription(SessionDescription.Type.ANSWER, sdp)
        peer.setRemoteDescription(object : SdpObserver {
            override fun onCreateSuccess(p0: SessionDescription?) {}
            override fun onSetSuccess() {
                log("[rtc] setRemoteDescription(ANSWER) OK")
            }
            override fun onCreateFailure(error: String?) {}
            override fun onSetFailure(error: String?) {
                failAsync("[rtc] setRemoteDescription error: \$error", "ANSWER inválido")
            }
        }, remote)
    }

    private fun onChannelOpen() {
        if (stopped.get()) return
        try {
            xmpp?.sendMessage(serverJid, "READY")
            log("[sig] READY enviado")
        } catch (e: Exception) {
            log("[sig] error enviando READY: \${e.message}")
        }

        val proxy = LocalSocks5Server(params.socksPort, ::sendFrame, log)
        try {
            proxy.start()
        } catch (e: Exception) {
            failAsync("[socks5] error iniciando proxy local: \${e.message}", "Puerto SOCKS5 no disponible")
            return
        }
        socksServer = proxy

        try {
            scheduler?.scheduleAtFixedRate({
                if (!stopped.get()) {
                    sendFrame(FrameCodec.TYPE_PING, 0L, ByteArray(0))
                }
            }, ${pingSec}L, ${pingSec}L, TimeUnit.SECONDS)
        } catch (e: Exception) {
            log("[rtc] aviso programando PING: \${e.message}")
        }

        onState(State.CONNECTED, "Conectado (SOCKS5 127.0.0.1:\${params.socksPort})")
    }

    private fun sendFrame(type: Byte, sid: Long, payload: ByteArray): Boolean {
        val channel = dc ?: return false
        if (channel.state() != DataChannel.State.OPEN) return false
        return synchronized(sendLock) {
            try {
                if (type == FrameCodec.TYPE_DATA && payload.size > FrameCodec.MAX_CHUNK) {
                    var offset = 0
                    while (offset < payload.size) {
                        val end = (offset + FrameCodec.MAX_CHUNK).coerceAtMost(payload.size)
                        val encoded = FrameCodec.encode(type, sid, payload.copyOfRange(offset, end))
                        if (!channel.send(DataChannel.Buffer(ByteBuffer.wrap(encoded), true))) {
                            return@synchronized false
                        }
                        offset = end
                    }
                    true
                } else {
                    val encoded = FrameCodec.encode(type, sid, payload)
                    channel.send(DataChannel.Buffer(ByteBuffer.wrap(encoded), true))
                }
            } catch (e: Exception) {
                log("[dc] send error: \${e.message}")
                false
            }
        }
    }

    fun stop(notifyDisconnected: Boolean = true) {
        if (!stopped.compareAndSet(false, true)) return
        scheduler?.shutdownNow()
        scheduler = null
        socksServer?.close()
        socksServer = null
        try {
            dc?.close()
        } catch (_: Exception) {
        }
        dc = null
        try {
            pc?.close()
        } catch (_: Exception) {
        }
        pc = null
        try {
            factory?.dispose()
        } catch (_: Exception) {
        }
        factory = null
        xmpp?.close()
        xmpp = null
        if (notifyDisconnected) {
            onState(State.DISCONNECTED, "Desconectado")
        }
    }

    companion object {
        private val webrtcInitialized = AtomicBoolean(false)
    }
}
`;
}

export function generateProtocolFiles(config: AndroidConfig): GeneratedFile[] {
  const pkgPath = packageToPath(config.packageId);
  return [
    {
      id: 'todus-auth',
      filename: 'TodusAuth.kt',
      zipPath: `app/src/main/java/${pkgPath}/protocol/TodusAuth.kt`,
      language: 'kotlin',
      content: generateTodusAuthKt(config),
      description: 'Auth protobuf hacia /v2/auth/token (exacto a xproto.py).',
    },
    {
      id: 'todus-xmpp',
      filename: 'TodusXmpp.kt',
      zipPath: `app/src/main/java/${pkgPath}/protocol/TodusXmpp.kt`,
      language: 'kotlin',
      content: generateTodusXmppKt(config),
      description: 'Handshake y mensajería XMPP TLS en im.todus.cu:1756.',
    },
    {
      id: 'frame-codec',
      filename: 'FrameCodec.kt',
      zipPath: `app/src/main/java/${pkgPath}/protocol/FrameCodec.kt`,
      language: 'kotlin',
      content: generateFrameCodecKt(config),
      description: 'Codificación binaria >BIH (OPEN, DATA, CLOSE, OPEN_OK/ERROR, PING/PONG).',
    },
    {
      id: 'socks5-server',
      filename: 'LocalSocks5Server.kt',
      zipPath: `app/src/main/java/${pkgPath}/vpn/LocalSocks5Server.kt`,
      language: 'kotlin',
      content: generateLocalSocks5ServerKt(config),
      description: 'Proxy SOCKS5 TCP en 127.0.0.1 multiplexado sobre DataChannel.',
    },
    {
      id: 'rtc-engine',
      filename: 'RtcVpnEngine.kt',
      zipPath: `app/src/main/java/${pkgPath}/vpn/RtcVpnEngine.kt`,
      language: 'kotlin',
      content: generateRtcVpnEngineKt(config),
      description: 'WebRTC relay-only + DataChannel "todus-vpn" + signaling completo.',
    },
  ];
}
