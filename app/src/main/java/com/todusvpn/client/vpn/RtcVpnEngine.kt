package com.todusvpn.client.vpn

import android.content.Context
import com.todusvpn.client.protocol.FrameCodec
import com.todusvpn.client.protocol.TodusAuth
import com.todusvpn.client.protocol.TodusXmpp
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
 * 5) Proxy SOCKS5 local conectado a tramas binarias >BIH + PING/PONG cada 25s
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
            log("[auth] solicitando JWT para ${params.clientPhone}...")
            val jwt = TodusAuth.fetchToken(params.clientPhone, params.clientSecret)
            if (stopped.get()) return
            log("[auth] JWT obtenido (${jwt.length} chars)")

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
                    failAsync("[xmpp] desconectado: $reason", "XMPP desconectado")
                }
            }
            client.connect()
            xmpp = client

            if (stopped.get()) {
                client.close()
                return
            }

            serverJid = "${params.serverPhone}@im.todus.cu/${TodusXmpp.md5Hex(params.serverPhone)}${params.serverSuffix}"
            log("[sig] enviando CALL -> $serverJid")
            onState(State.CONNECTING, "Esperando ACCEPT del servidor...")
            client.sendMessage(serverJid, "CALL:${params.clientPhone}")
        } catch (e: Exception) {
            if (!stopped.get()) {
                val msg = e.message ?: e.javaClass.simpleName
                log("[err] $msg")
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
        log("[sig] <- $fromJid: ${body.take(80)}")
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
            log("[turn] ${urls.size} URIs recibidas de $serverJid")

            onState(State.CONNECTING, "Negociando WebRTC (relay-only)...")
            initWebRtc(urls, username, password)
        } catch (e: Exception) {
            failAsync("[sig] error parseando ACCEPT: ${e.message}", "ACCEPT inválido")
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
                log("[pc] iceState=$newState")
                if (newState == PeerConnection.IceConnectionState.FAILED ||
                    newState == PeerConnection.IceConnectionState.CLOSED
                ) {
                    failAsync("[pc] fallo ICE: $newState", "ICE $newState")
                }
            }

            override fun onIceConnectionReceivingChange(receiving: Boolean) {}

            override fun onIceGatheringChange(newState: PeerConnection.IceGatheringState?) {
                log("[pc] gather=$newState (relay=${relayCandidates.get()})")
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
                log("[dc] state=$st")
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
                        failAsync("[rtc] setLocalDescription error: $error", "setLocalDescription falló")
                    }
                }, desc)
            }
            override fun onSetSuccess() {}
            override fun onCreateFailure(error: String?) {
                failAsync("[rtc] createOffer error: $error", "createOffer falló")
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
        log("[rtc] enviando OFFER (${sdp.length} chars, relay=$relayCount) -> $serverJid")
        client.sendMessage(serverJid, "OFFER:$sdp")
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
        log("[rtc] ANSWER recibido (${sdp.length} chars)")
        val remote = SessionDescription(SessionDescription.Type.ANSWER, sdp)
        peer.setRemoteDescription(object : SdpObserver {
            override fun onCreateSuccess(p0: SessionDescription?) {}
            override fun onSetSuccess() {
                log("[rtc] setRemoteDescription(ANSWER) OK")
            }
            override fun onCreateFailure(error: String?) {}
            override fun onSetFailure(error: String?) {
                failAsync("[rtc] setRemoteDescription error: $error", "ANSWER inválido")
            }
        }, remote)
    }

    private fun onChannelOpen() {
        if (stopped.get()) return
        try {
            xmpp?.sendMessage(serverJid, "READY")
            log("[sig] READY enviado")
        } catch (e: Exception) {
            log("[sig] error enviando READY: ${e.message}")
        }

        val proxy = LocalSocks5Server(params.socksPort, ::sendFrame, log)
        try {
            proxy.start()
        } catch (e: Exception) {
            failAsync("[socks5] error iniciando proxy local: ${e.message}", "Puerto SOCKS5 no disponible")
            return
        }
        socksServer = proxy

        try {
            scheduler?.scheduleAtFixedRate({
                if (!stopped.get()) {
                    sendFrame(FrameCodec.TYPE_PING, 0L, ByteArray(0))
                }
            }, 25L, 25L, TimeUnit.SECONDS)
        } catch (e: Exception) {
            log("[rtc] aviso programando PING: ${e.message}")
        }

        onState(State.CONNECTED, "Conectado (SOCKS5 127.0.0.1:${params.socksPort})")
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
                log("[dc] send error: ${e.message}")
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
