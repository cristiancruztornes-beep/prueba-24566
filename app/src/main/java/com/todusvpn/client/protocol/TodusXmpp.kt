package com.todusvpn.client.protocol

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
    private val resSuffix: String = "_Android",
    private val verifyTls: Boolean = false,
    private val host: String = "im.todus.cu",
    private val port: Int = 1756,
    private val log: (String) -> Unit = {},
) : Closeable {
    val resource: String = md5Hex(phone) + resSuffix
    val fullJid: String = "$phone@$host/$resource"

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

        sendRaw("<stream:stream xmlns='jc' o='$host' xmlns:stream='x1' v='1.0'>")
        waitFor(listOf("<stream:features"), 15000)

        val plainBytes = "\u0000$phone\u0000$jwt".toByteArray(StandardCharsets.UTF_8)
        val authB64 = Base64.encodeToString(plainBytes, Base64.NO_WRAP)
        sendRaw("<ah xmlns='ah:ns' e='PLAIN'>$authB64</ah>")

        val authRes = waitFor(listOf("<ok", "<not-authorized", "<failure"), 15000)
        val tailAfterOk = authRes.substringAfter("<ok", authRes)
        if (tailAfterOk.contains("<not-authorized") || authRes.contains("<failure")) {
            throw IllegalStateException("Autenticación XMPP rechazada: ${authRes.takeLast(200)}")
        }

        sendRaw("<stream:stream xmlns='jc' o='$host' xmlns:stream='x1' v='1.0'>")
        waitFor(listOf("<stream:features"), 15000)
        sendRaw("<iq i='${randomId(12)}' t='set'><b1 xmlns='x4'><re>$resource</re></b1></iq>")
        sendRaw("<p/>")

        running = true
        readerThread = thread(start = true, isDaemon = true, name = "todus-xmpp-reader") {
            readLoop()
        }
        log("[xmpp] conectado como $fullJid")
    }

    fun sendMessage(toJid: String, body: String) {
        val escaped = xmlEscape(body)
        val stanza = "<m o='$toJid' t='c' i='${randomId(16)}' xmlns='jc'><k xmlns='x8'/><b>$escaped</b></m>"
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
        throw IllegalStateException("Timeout esperando $needles; recibido='${acc.toString().take(250)}'")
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
                    log("[xmpp] reader terminó: $reason")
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
            val closeTag = "</$tag>"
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
                    log("[xmpp] error en onMessage: ${e.message}")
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
        private val TAG_START_REGEX = Regex("<(m|iq|presence)\\b")
        private val BODY_REGEX = Regex("<b\\b[^>]*>(.*?)</b>", setOf(RegexOption.DOT_MATCHES_ALL))
        private val FROM_REGEX = Regex("\\bf=['\"]([^'\"]+)['\"]")
        private val TO_REGEX = Regex("\\bo=['\"]([^'\"]+)['\"]")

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
            .replace("\"", "&quot;")

        fun xmlUnescape(s: String): String = s
            .replace("&apos;", "'")
            .replace("&quot;", "\"")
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
