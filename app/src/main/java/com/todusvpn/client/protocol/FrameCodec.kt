package com.todusvpn.client.protocol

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
