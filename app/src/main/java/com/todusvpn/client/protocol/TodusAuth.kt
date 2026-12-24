package com.todusvpn.client.protocol

import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

/**
 * Replica auth_token() de xproto.py:
 * POST https://auth.todus.cu/v2/auth/token con protobuf (field 1=phone, field 2=secret).
 */
object TodusAuth {
    private const val AUTH_URL = "https://auth.todus.cu/v2/auth/token"
    private val JWT_REGEX = Regex("eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+")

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
                throw IllegalStateException("Auth HTTP $code: ${responseText.take(200)}")
            }

            val match = JWT_REGEX.find(responseText)
                ?: throw IllegalStateException("La respuesta de auth no contiene un JWT válido")
            return match.value
        } finally {
            conn.disconnect()
        }
    }
}
