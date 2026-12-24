package com.todusvpn.client.vpn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import androidx.core.app.NotificationCompat
import com.todusvpn.client.MainActivity
import hev.htproxy.TProxyService
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicLong
import kotlin.concurrent.thread

/**
 * Servicio VPN nativo:
 * - Modo "vpn": crea interfaz TUN, excluye esta propia app para evitar bucles
 *   y conecta tun0 con LocalSocks5Server usando hev-socks5-tunnel.aar.
 * - Modo "socks5": solo levanta el DataChannel + SOCKS5 en 127.0.0.1:<puerto>.
 */
class RtcVpnService : VpnService() {
    private var engine: RtcVpnEngine? = null
    private var tunInterface: ParcelFileDescriptor? = null
    private var tunnelThread: Thread? = null
    private val activeSessionId = AtomicLong(0L)
    private val tunLock = Any()

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopAll()
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val clientPhone = intent.getStringExtra(EXTRA_CLIENT_PHONE).orEmpty()
                val clientSecret = intent.getStringExtra(EXTRA_CLIENT_SECRET).orEmpty()
                val serverPhone = intent.getStringExtra(EXTRA_SERVER_PHONE).orEmpty()
                val clientSuffix = intent.getStringExtra(EXTRA_CLIENT_SUFFIX).orEmpty().ifBlank { "_Android" }
                val serverSuffix = intent.getStringExtra(EXTRA_SERVER_SUFFIX).orEmpty().ifBlank { "_Server" }
                val verifyTls = intent.getBooleanExtra(EXTRA_VERIFY_TLS, false)
                val socksPort = intent.getIntExtra(EXTRA_SOCKS_PORT, 1080)
                val mode = intent.getStringExtra(EXTRA_MODE).orEmpty().ifBlank { "vpn" }

                val notif = buildNotification("Iniciando conexión...")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
                } else {
                    startForeground(NOTIF_ID, notif)
                }
                startConnection(
                    clientPhone,
                    clientSecret,
                    serverPhone,
                    clientSuffix,
                    serverSuffix,
                    verifyTls,
                    socksPort,
                    mode,
                )
            }
        }
        return START_NOT_STICKY
    }

    private fun startConnection(
        clientPhone: String,
        clientSecret: String,
        serverPhone: String,
        clientSuffix: String,
        serverSuffix: String,
        verifyTls: Boolean,
        socksPort: Int,
        mode: String,
    ) {
        stopAll()
        val sessionId = activeSessionId.incrementAndGet()
        appendLog("[vpn] iniciando modo=$mode server=$serverPhone socks5=127.0.0.1:$socksPort")

        val params = RtcVpnEngine.Params(
            clientPhone = clientPhone,
            clientSecret = clientSecret,
            serverPhone = serverPhone,
            clientSuffix = clientSuffix,
            serverSuffix = serverSuffix,
            verifyXmppTls = verifyTls,
            socksPort = socksPort,
        )

        val newEngine = RtcVpnEngine(
            context = this,
            params = params,
            onState = { state, message ->
                if (activeSessionId.get() != sessionId) return@RtcVpnEngine
                currentState = state
                currentStatusText = message
                notifyState(state, message)
                updateNotification(message)
                if (state == RtcVpnEngine.State.CONNECTED && mode == MODE_VPN) {
                    thread(start = true, isDaemon = true, name = "rtcvpn-tun-start") {
                        if (activeSessionId.get() == sessionId) {
                            startTunBridge(socksPort)
                        }
                    }
                }
                if (state == RtcVpnEngine.State.DISCONNECTED || state == RtcVpnEngine.State.ERROR) {
                    stopTunBridge()
                }
            },
            log = ::appendLog,
        )
        engine = newEngine
        thread(start = true, isDaemon = true, name = "rtcvpn-connect") {
            newEngine.start()
        }
    }

    private fun startTunBridge(socksPort: Int) {
        synchronized(tunLock) {
            if (tunInterface != null) return
            try {
                val builder = Builder()
                    .setSession("ToDus VPN Cliente")
                    .setMtu(8500)
                    .addAddress("198.18.0.1", 15)
                    .addRoute("0.0.0.0", 0)
                    .addDnsServer("1.1.1.1")
                    // Obligatorio: auth/XMPP/TURN deben salir por la red física, nunca por tun0
                    .addDisallowedApplication(packageName)

                val pfd = builder.establish()
                if (pfd == null) {
                    appendLog("[vpn] no se pudo crear interfaz TUN (permiso revocado)")
                    return
                }
                tunInterface = pfd

                val configFile = File(filesDir, "hev-socks5-tunnel.yml")
                configFile.writeText(
                    """
                    tunnel:
                      name: tun0
                      mtu: 8500
                      multi-queue: false
                      ipv4: 198.18.0.1
                      ipv6: 'fc00::1'
                      icmp: 'off'
                    socks5:
                      address: 127.0.0.1
                      port: $socksPort
                      # Limitación conocida: LocalSocks5Server solo implementa TCP CONNECT (0x01)
                      # porque rtcvpn_server.py reenvía únicamente TCP (asyncio.open_connection).
                      udp: 'tcp'
                    misc:
                      task-stack-size: 20480
                      connect-timeout: 5000
                      read-write-timeout: 60000
                      log-file: stderr
                      log-level: warn
                    """.trimIndent()
                )

                appendLog("[vpn] interfaz tun0 activa (hev-socks5-tunnel -> 127.0.0.1:$socksPort)")
                tunnelThread = thread(start = true, isDaemon = true, name = "hev-tunnel") {
                    try {
                        val ok = TProxyService.TProxyStartService(configFile.absolutePath, pfd.fd)
                        appendLog("[vpn] TProxyStartService finalizó (ok=$ok)")
                    } catch (e: Throwable) {
                        appendLog("[vpn] error en hev-socks5-tunnel: ${e.message}")
                    }
                }
            } catch (e: Exception) {
                appendLog("[vpn] error creando TUN: ${e.message}")
            }
        }
    }

    private fun stopTunBridge() {
        synchronized(tunLock) {
            try {
                TProxyService.TProxyStopService()
            } catch (e: Throwable) {
                appendLog("[vpn] aviso al detener hev-socks5-tunnel: ${e.message}")
            }
            try {
                tunInterface?.close()
            } catch (e: Exception) {
                appendLog("[vpn] aviso al cerrar tun0: ${e.message}")
            }
            tunInterface = null
            tunnelThread = null
        }
    }

    private fun stopAll() {
        activeSessionId.incrementAndGet()
        stopTunBridge()
        engine?.stop()
        engine = null
        currentState = RtcVpnEngine.State.DISCONNECTED
        currentStatusText = "Desconectado"
        notifyState(currentState, currentStatusText)
    }

    override fun onRevoke() {
        appendLog("[vpn] permiso VPN revocado por el sistema")
        stopAll()
        stopSelf()
        super.onRevoke()
    }

    override fun onDestroy() {
        stopAll()
        super.onDestroy()
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(NotificationManager::class.java)
            if (mgr.getNotificationChannel(CHANNEL_ID) == null) {
                mgr.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL_ID,
                        "Estado VPN",
                        NotificationManager.IMPORTANCE_LOW,
                    )
                )
            }
        }
    }

    private fun buildNotification(text: String): Notification {
        ensureChannel()
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, RtcVpnService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_upload_done)
            .setContentTitle("ToDus VPN Cliente")
            .setContentText(text)
            .setOngoing(true)
            .setContentIntent(openIntent)
            .addAction(0, "Desconectar", stopIntent)
            .build()
    }

    private fun updateNotification(text: String) {
        val mgr = getSystemService(NotificationManager::class.java)
        mgr.notify(NOTIF_ID, buildNotification(text))
    }

    companion object {
        const val ACTION_START = "com.todusvpn.client.START"
        const val ACTION_STOP = "com.todusvpn.client.STOP"
        const val MODE_VPN = "vpn"
        const val MODE_SOCKS5 = "socks5"

        const val EXTRA_CLIENT_PHONE = "client_phone"
        const val EXTRA_CLIENT_SECRET = "client_secret"
        const val EXTRA_SERVER_PHONE = "server_phone"
        const val EXTRA_CLIENT_SUFFIX = "client_suffix"
        const val EXTRA_SERVER_SUFFIX = "server_suffix"
        const val EXTRA_VERIFY_TLS = "verify_tls"
        const val EXTRA_SOCKS_PORT = "socks_port"
        const val EXTRA_MODE = "mode"

        private const val CHANNEL_ID = "todus_vpn_status"
        private const val NOTIF_ID = 42

        @Volatile
        var currentState: RtcVpnEngine.State = RtcVpnEngine.State.DISCONNECTED

        @Volatile
        var currentStatusText: String = "Desconectado"

        private val logBuffer = CopyOnWriteArrayList<String>()
        private val listeners = CopyOnWriteArrayList<UiListener>()

        interface UiListener {
            fun onStateChanged(state: RtcVpnEngine.State, text: String)
            fun onLogAppended(line: String)
        }

        fun addListener(listener: UiListener) {
            listeners.add(listener)
        }

        fun removeListener(listener: UiListener) {
            listeners.remove(listener)
        }

        fun getLogs(): List<String> = logBuffer.toList()

        fun clearLogs() {
            logBuffer.clear()
        }

        private fun appendLog(line: String) {
            if (logBuffer.size > 250) {
                logBuffer.removeAt(0)
            }
            logBuffer.add(line)
            for (l in listeners) {
                l.onLogAppended(line)
            }
        }

        private fun notifyState(state: RtcVpnEngine.State, text: String) {
            for (l in listeners) {
                l.onStateChanged(state, text)
            }
        }
    }
}
