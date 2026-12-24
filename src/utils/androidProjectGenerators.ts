import {AndroidConfig, GeneratedFile} from '../types/android';
import {packageToPath} from './androidValidation';
import {generateProtocolFiles} from './androidProtocolGenerators';

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function generateSettingsGradle(config: AndroidConfig): string {
  const safeName = config.appName.replace(/"/g, '').trim() || 'ToDus VPN Cliente';
  return `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "${safeName}"
include(":app")
`;
}

export function generateRootBuildGradle(): string {
  return `plugins {
    id("com.android.application") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "1.9.24" apply false
}
`;
}

export function generateGradleProperties(): string {
  return `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
kotlin.code.style=official
`;
}

export function generateAppBuildGradle(config: AndroidConfig): string {
  const signingBlock = config.enableReleaseSigning
    ? `
    signingConfigs {
        create("release") {
            val keystorePath = System.getenv("KEYSTORE_PATH")
            if (!keystorePath.isNullOrBlank()) {
                storeFile = file(keystorePath)
                storePassword = System.getenv("KEYSTORE_PASSWORD") ?: ""
                keyAlias = System.getenv("KEY_ALIAS") ?: ""
                keyPassword = System.getenv("KEY_PASSWORD") ?: ""
            }
        }
    }`
    : '';

  const releaseSigningRef = config.enableReleaseSigning
    ? `\n            if (!System.getenv("KEYSTORE_PATH").isNullOrBlank()) {
                signingConfig = signingConfigs.getByName("release")
            }`
    : '';

  return `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "${config.packageId.trim()}"
    compileSdk = ${config.targetSdk}

    defaultConfig {
        applicationId = "${config.packageId.trim()}"
        minSdk = ${config.minSdk}
        targetSdk = ${config.targetSdk}
        versionCode = ${Math.max(1, Math.round(config.versionCode))}
        versionName = "${config.versionName.trim() || '1.0.0'}"
    }${signingBlock}

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )${releaseSigningRef}
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation(files("libs/hev-socks5-tunnel.aar"))
    implementation("io.getstream:stream-webrtc-android:1.3.10")
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
}
`;
}

export function generateManifest(config: AndroidConfig): string {
  const pkg = config.packageId.trim();
  return `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />

    <application
        android:allowBackup="false"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@style/Theme.ToDusVpn">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <service
            android:name="${pkg}.vpn.RtcVpnService"
            android:exported="false"
            android:foregroundServiceType="specialUse"
            android:permission="android.permission.BIND_VPN_SERVICE">
            <intent-filter>
                <action android:name="android.net.VpnService" />
            </intent-filter>
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="VPN client tunnel over WebRTC DataChannel" />
        </service>
    </application>
</manifest>
`;
}

export function generateRtcVpnServiceKt(config: AndroidConfig): string {
  const pkg = config.packageId.trim();
  const mtu = Math.max(1280, Math.min(9000, Math.round(config.vpnMtu || 8500)));
  return `package ${pkg}.vpn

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
import ${pkg}.MainActivity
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
                val clientSuffix = intent.getStringExtra(EXTRA_CLIENT_SUFFIX).orEmpty().ifBlank { "${config.clientResSuffix}" }
                val serverSuffix = intent.getStringExtra(EXTRA_SERVER_SUFFIX).orEmpty().ifBlank { "${config.serverResSuffix}" }
                val verifyTls = intent.getBooleanExtra(EXTRA_VERIFY_TLS, ${config.verifyXmppTls ? 'true' : 'false'})
                val socksPort = intent.getIntExtra(EXTRA_SOCKS_PORT, ${config.socksPort})
                val mode = intent.getStringExtra(EXTRA_MODE).orEmpty().ifBlank { "${config.defaultMode}" }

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
        appendLog("[vpn] iniciando modo=\$mode server=\$serverPhone socks5=127.0.0.1:\$socksPort")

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
                    .setSession("${config.appName.replace(/"/g, '').replace(/\\/g, '').trim() || 'ToDus VPN'}")
                    .setMtu(${mtu})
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
                      mtu: ${mtu}
                      multi-queue: false
                      ipv4: 198.18.0.1
                      ipv6: 'fc00::1'
                      icmp: 'off'
                    socks5:
                      address: 127.0.0.1
                      port: \$socksPort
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

                appendLog("[vpn] interfaz tun0 activa (hev-socks5-tunnel -> 127.0.0.1:\$socksPort)")
                tunnelThread = thread(start = true, isDaemon = true, name = "hev-tunnel") {
                    try {
                        val ok = TProxyService.TProxyStartService(configFile.absolutePath, pfd.fd)
                        appendLog("[vpn] TProxyStartService finalizó (ok=\$ok)")
                    } catch (e: Throwable) {
                        appendLog("[vpn] error en hev-socks5-tunnel: \${e.message}")
                    }
                }
            } catch (e: Exception) {
                appendLog("[vpn] error creando TUN: \${e.message}")
            }
        }
    }

    private fun stopTunBridge() {
        synchronized(tunLock) {
            try {
                TProxyService.TProxyStopService()
            } catch (e: Throwable) {
                appendLog("[vpn] aviso al detener hev-socks5-tunnel: \${e.message}")
            }
            try {
                tunInterface?.close()
            } catch (e: Exception) {
                appendLog("[vpn] aviso al cerrar tun0: \${e.message}")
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
            .setContentTitle("${config.appName.replace(/"/g, '')}")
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
        const val ACTION_START = "${pkg}.START"
        const val ACTION_STOP = "${pkg}.STOP"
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
`;
}

export function generateMainActivityKt(config: AndroidConfig): string {
  const pkg = config.packageId.trim();
  const initialServer = config.serverNumber.trim() || '53XXXXXXXX';
  const initialSecret = config.defaultSecretPlaceholder.trim();
  return `package ${pkg}

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.RadioButton
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import ${pkg}.vpn.RtcVpnEngine
import ${pkg}.vpn.RtcVpnService

class MainActivity : AppCompatActivity(), RtcVpnService.Companion.UiListener {
    private lateinit var inputClientPhone: EditText
    private lateinit var inputClientSecret: EditText
    private lateinit var inputServerPhone: EditText
    private lateinit var inputSocksPort: EditText
    private lateinit var radioVpn: RadioButton
    private lateinit var radioSocks5: RadioButton
    private lateinit var checkVerifyTls: CheckBox
    private lateinit var btnToggle: Button
    private lateinit var btnClearLogs: Button
    private lateinit var txtStatus: TextView
    private lateinit var txtLogs: TextView
    private lateinit var scrollLogs: ScrollView

    private val prefs by lazy { getSharedPreferences("todus_vpn_prefs", MODE_PRIVATE) }

    private val vpnPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            if (result.resultCode == RESULT_OK) {
                startServiceWithInputs()
            } else {
                Toast.makeText(this, "Se necesita permiso VPN para activar tun0", Toast.LENGTH_SHORT).show()
            }
        }

    private val notifPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) {
            // Continuar aunque el usuario niegue la notificación
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        inputClientPhone = findViewById(R.id.inputClientPhone)
        inputClientSecret = findViewById(R.id.inputClientSecret)
        inputServerPhone = findViewById(R.id.inputServerPhone)
        inputSocksPort = findViewById(R.id.inputSocksPort)
        radioVpn = findViewById(R.id.radioVpn)
        radioSocks5 = findViewById(R.id.radioSocks5)
        checkVerifyTls = findViewById(R.id.checkVerifyTls)
        btnToggle = findViewById(R.id.btnToggle)
        btnClearLogs = findViewById(R.id.btnClearLogs)
        txtStatus = findViewById(R.id.txtStatus)
        txtLogs = findViewById(R.id.txtLogs)
        scrollLogs = findViewById(R.id.scrollLogs)

        loadSavedFields()
        requestNotificationPermissionIfNeeded()

        btnToggle.setOnClickListener {
            if (RtcVpnService.currentState == RtcVpnEngine.State.CONNECTED ||
                RtcVpnService.currentState == RtcVpnEngine.State.CONNECTING
            ) {
                stopVpnService()
            } else {
                prepareAndStart()
            }
        }

        btnClearLogs.setOnClickListener {
            RtcVpnService.clearLogs()
            txtLogs.text = ""
        }
    }

    override fun onStart() {
        super.onStart()
        RtcVpnService.addListener(this)
        updateUi(RtcVpnService.currentState, RtcVpnService.currentStatusText)
        txtLogs.text = RtcVpnService.getLogs().joinToString("\\n")
        scrollLogs.post { scrollLogs.fullScroll(ScrollView.FOCUS_DOWN) }
    }

    override fun onStop() {
        RtcVpnService.removeListener(this)
        super.onStop()
    }

    private fun loadSavedFields() {
        inputClientPhone.setText(prefs.getString("client_phone", ""))
        inputClientSecret.setText(prefs.getString("client_secret", "${initialSecret}"))
        inputServerPhone.setText(prefs.getString("server_phone", "${initialServer}"))
        inputSocksPort.setText(prefs.getInt("socks_port", ${config.socksPort}).toString())
        val mode = prefs.getString("mode", "${config.defaultMode}")
        if (mode == RtcVpnService.MODE_SOCKS5) {
            radioSocks5.isChecked = true
        } else {
            radioVpn.isChecked = true
        }
        checkVerifyTls.isChecked = prefs.getBoolean("verify_tls", ${config.verifyXmppTls ? 'true' : 'false'})
    }

    private fun saveFields() {
        val port = inputSocksPort.text.toString().toIntOrNull() ?: ${config.socksPort}
        prefs.edit()
            .putString("client_phone", inputClientPhone.text.toString().trim())
            .putString("client_secret", inputClientSecret.text.toString().trim())
            .putString("server_phone", inputServerPhone.text.toString().trim())
            .putInt("socks_port", port)
            .putString("mode", if (radioSocks5.isChecked) RtcVpnService.MODE_SOCKS5 else RtcVpnService.MODE_VPN)
            .putBoolean("verify_tls", checkVerifyTls.isChecked)
            .apply()
    }

    private fun prepareAndStart() {
        val clientPhone = inputClientPhone.text.toString().trim()
        val serverPhone = inputServerPhone.text.toString().trim()
        val port = inputSocksPort.text.toString().toIntOrNull() ?: -1

        if (!PHONE_REGEX.matches(clientPhone)) {
            Toast.makeText(this, "Tu número debe tener 10 dígitos empezando con 53", Toast.LENGTH_SHORT).show()
            return
        }
        if (!PHONE_REGEX.matches(serverPhone)) {
            Toast.makeText(this, "El número del socio debe tener 10 dígitos empezando con 53", Toast.LENGTH_SHORT).show()
            return
        }
        if (port !in 1024..65535) {
            Toast.makeText(this, "Puerto SOCKS5 inválido (1024-65535)", Toast.LENGTH_SHORT).show()
            return
        }

        saveFields()

        if (radioVpn.isChecked) {
            val prep = VpnService.prepare(this)
            if (prep != null) {
                vpnPermissionLauncher.launch(prep)
                return
            }
        }
        startServiceWithInputs()
    }

    private fun startServiceWithInputs() {
        val intent = Intent(this, RtcVpnService::class.java).apply {
            action = RtcVpnService.ACTION_START
            putExtra(RtcVpnService.EXTRA_CLIENT_PHONE, inputClientPhone.text.toString().trim())
            putExtra(RtcVpnService.EXTRA_CLIENT_SECRET, inputClientSecret.text.toString().trim())
            putExtra(RtcVpnService.EXTRA_SERVER_PHONE, inputServerPhone.text.toString().trim())
            putExtra(RtcVpnService.EXTRA_CLIENT_SUFFIX, "${config.clientResSuffix}")
            putExtra(RtcVpnService.EXTRA_SERVER_SUFFIX, "${config.serverResSuffix}")
            putExtra(RtcVpnService.EXTRA_VERIFY_TLS, checkVerifyTls.isChecked)
            putExtra(RtcVpnService.EXTRA_SOCKS_PORT, inputSocksPort.text.toString().toIntOrNull() ?: ${config.socksPort})
            putExtra(
                RtcVpnService.EXTRA_MODE,
                if (radioSocks5.isChecked) RtcVpnService.MODE_SOCKS5 else RtcVpnService.MODE_VPN,
            )
        }
        ContextCompat.startForegroundService(this, intent)
    }

    private fun stopVpnService() {
        val intent = Intent(this, RtcVpnService::class.java).apply {
            action = RtcVpnService.ACTION_STOP
        }
        startService(intent)
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    override fun onStateChanged(state: RtcVpnEngine.State, text: String) {
        runOnUiThread { updateUi(state, text) }
    }

    override fun onLogAppended(line: String) {
        runOnUiThread {
            txtLogs.append(if (txtLogs.text.isEmpty()) line else "\\n\$line")
            scrollLogs.post { scrollLogs.fullScroll(ScrollView.FOCUS_DOWN) }
        }
    }

    private fun updateUi(state: RtcVpnEngine.State, text: String) {
        txtStatus.text = text
        val active = state == RtcVpnEngine.State.CONNECTED || state == RtcVpnEngine.State.CONNECTING
        btnToggle.text = if (active) "Desconectar" else "Conectar"
        val color = when (state) {
            RtcVpnEngine.State.CONNECTED -> 0xFF0F766E.toInt()
            RtcVpnEngine.State.CONNECTING -> 0xFFD97706.toInt()
            RtcVpnEngine.State.ERROR -> 0xFFDC2626.toInt()
            RtcVpnEngine.State.DISCONNECTED -> 0xFF475569.toInt()
        }
        txtStatus.setTextColor(color)
    }

    companion object {
        private val PHONE_REGEX = Regex("^53\\\\d{8}\$")
    }
}
`;
}

export function generateActivityMainXml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="@color/surface_bg"
    android:padding="16dp">

    <TextView
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:text="@string/app_name"
        android:textColor="@color/text_primary"
        android:textSize="22sp"
        android:textStyle="bold" />

    <TextView
        android:id="@+id/txtStatus"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="4dp"
        android:text="Desconectado"
        android:textColor="@color/text_muted"
        android:textSize="13sp"
        android:textStyle="bold" />

    <ScrollView
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="12dp">

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="vertical">

            <TextView
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:text="Tu número (53XXXXXXXX)"
                android:textColor="@color/text_secondary"
                android:textSize="12sp" />

            <EditText
                android:id="@+id/inputClientPhone"
                android:layout_width="match_parent"
                android:layout_height="44dp"
                android:hint="53XXXXXXXX"
                android:inputType="phone"
                android:fontFamily="monospace"
                android:textSize="14sp" />

            <TextView
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:layout_marginTop="8dp"
                android:text="Secreto de autenticación"
                android:textColor="@color/text_secondary"
                android:textSize="12sp" />

            <EditText
                android:id="@+id/inputClientSecret"
                android:layout_width="match_parent"
                android:layout_height="44dp"
                android:inputType="textPassword"
                android:fontFamily="monospace"
                android:textSize="13sp" />

            <TextView
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:layout_marginTop="8dp"
                android:text="Número del servidor (socio)"
                android:textColor="@color/text_secondary"
                android:textSize="12sp" />

            <EditText
                android:id="@+id/inputServerPhone"
                android:layout_width="match_parent"
                android:layout_height="44dp"
                android:hint="53XXXXXXXX"
                android:inputType="phone"
                android:fontFamily="monospace"
                android:textSize="14sp" />

            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:layout_marginTop="8dp"
                android:orientation="horizontal">

                <RadioGroup
                    android:layout_width="0dp"
                    android:layout_height="wrap_content"
                    android:layout_weight="1"
                    android:orientation="horizontal">

                    <RadioButton
                        android:id="@+id/radioVpn"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="VPN" />

                    <RadioButton
                        android:id="@+id/radioSocks5"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:layout_marginStart="8dp"
                        android:text="SOCKS5" />
                </RadioGroup>

                <EditText
                    android:id="@+id/inputSocksPort"
                    android:layout_width="84dp"
                    android:layout_height="42dp"
                    android:inputType="number"
                    android:gravity="end|center_vertical"
                    android:fontFamily="monospace"
                    android:hint="1080"
                    android:textSize="14sp" />
            </LinearLayout>

            <CheckBox
                android:id="@+id/checkVerifyTls"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:text="Verificar certificado TLS XMPP"
                android:textSize="13sp" />

            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:layout_marginTop="8dp"
                android:orientation="horizontal">

                <Button
                    android:id="@+id/btnToggle"
                    android:layout_width="0dp"
                    android:layout_height="46dp"
                    android:layout_weight="1"
                    android:backgroundTint="@color/brand_teal"
                    android:text="Conectar"
                    android:textColor="@android:color/white" />

                <Button
                    android:id="@+id/btnClearLogs"
                    style="?attr/materialButtonOutlinedStyle"
                    android:layout_width="wrap_content"
                    android:layout_height="46dp"
                    android:layout_marginStart="8dp"
                    android:text="Limpiar" />
            </LinearLayout>
        </LinearLayout>
    </ScrollView>

    <ScrollView
        android:id="@+id/scrollLogs"
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:layout_marginTop="12dp"
        android:background="@color/log_bg"
        android:padding="12dp">

        <TextView
            android:id="@+id/txtLogs"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:fontFamily="monospace"
            android:textColor="@color/log_text"
            android:textSize="11sp"
            android:textIsSelectable="true" />
    </ScrollView>
</LinearLayout>
`;
}

export function generateStringsXml(config: AndroidConfig): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${xmlEscape(config.appName.trim() || 'ToDus VPN Cliente')}</string>
</resources>
`;
}

export function generateColorsXml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="brand_teal">#0F766E</color>
    <color name="surface_bg">#F8FAFC</color>
    <color name="text_primary">#0F172A</color>
    <color name="text_secondary">#334155</color>
    <color name="text_muted">#475569</color>
    <color name="log_bg">#0F172A</color>
    <color name="log_text">#E2E8F0</color>
</resources>
`;
}

export function generateThemesXml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.ToDusVpn" parent="Theme.Material3.Light.NoActionBar">
        <item name="colorPrimary">@color/brand_teal</item>
    </style>
</resources>
`;
}

export function generateProguardRules(): string {
  return `# Mantener clases JNI de hev-socks5-tunnel y WebRTC
-keep class hev.htproxy.** { *; }
-keep class org.webrtc.** { *; }
`;
}

export function generateGithubWorkflowYml(config: AndroidConfig): string {
  const branch = config.githubBranch.trim() || 'main';
  const signSteps = config.enableReleaseSigning
    ? `
      - name: Decodificar keystore opcional (si existe en Secrets)
        env:
          KEYSTORE_BASE64: \${{ secrets.KEYSTORE_BASE64 }}
        run: |
          if [ -n "$KEYSTORE_BASE64" ]; then
            echo "$KEYSTORE_BASE64" | base64 --decode > "\${{ runner.temp }}/release.jks"
            echo "KEYSTORE_PATH=\${{ runner.temp }}/release.jks" >> "$GITHUB_ENV"
          fi

      - name: Compilar Release APK (solo si hay keystore en Secrets)
        env:
          KEYSTORE_PASSWORD: \${{ secrets.KEYSTORE_PASSWORD }}
          KEY_ALIAS: \${{ secrets.KEY_ALIAS }}
          KEY_PASSWORD: \${{ secrets.KEY_PASSWORD }}
        run: |
          if [ -n "\${KEYSTORE_PATH:-}" ]; then
            gradle assembleRelease --no-daemon
          else
            echo "Sin KEYSTORE_BASE64 en Secrets; se omite assembleRelease."
          fi
`
    : '';

  return `name: Build Android APK

on:
  push:
    branches: ["${branch}"]
    tags: ["v*"]
  workflow_dispatch:

permissions:
  contents: write

jobs:
  build:
    runs-on: ubuntu-latest

    steps:
      - name: Clonar repositorio
        uses: actions/checkout@v4

      - name: Configurar JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: "17"

      - name: Descargar y verificar hev-socks5-tunnel.aar oficial
        run: |
          mkdir -p app/libs
          AAR_URL=$(curl -fsSL --retry 3 https://api.github.com/repos/heiher/hev-socks5-tunnel/releases/latest | python3 -c "import json,sys; data=json.load(sys.stdin); print(next((a['browser_download_url'] for a in data.get('assets',[]) if a['name'].endswith('hev-socks5-tunnel.aar')), ''))")
          if [ -z "$AAR_URL" ]; then
            echo "ERROR: No se encontró hev-socks5-tunnel.aar en el último release de heiher/hev-socks5-tunnel." >&2
            echo "Descárgalo manualmente desde https://github.com/heiher/hev-socks5-tunnel/releases y súbelo a app/libs/." >&2
            exit 1
          fi
          curl -fL --retry 3 "$AAR_URL" -o app/libs/hev-socks5-tunnel.aar
          unzip -t app/libs/hev-socks5-tunnel.aar >/dev/null
          python3 -c "import zipfile,sys; z=zipfile.ZipFile('app/libs/hev-socks5-tunnel.aar'); c=zipfile.ZipFile(z.open('classes.jar')); ok='hev/htproxy/TProxyService.class' in c.namelist(); print('TProxyService.class encontrado:', ok); sys.exit(0 if ok else 1)"
          ls -lh app/libs/hev-socks5-tunnel.aar

      - name: Aceptar licencias Android SDK
        run: |
          if [ -n "\${ANDROID_HOME:-}" ] && [ -x "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" ]; then
            yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses >/dev/null || true
          fi

      - name: Configurar Gradle 8.7
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: "8.7"

      - name: Compilar Debug APK
        run: gradle assembleDebug --no-daemon --stacktrace${signSteps}

      - name: Subir artefacto APK
        uses: actions/upload-artifact@v4
        with:
          name: ${config.githubRepo.trim() || 'todus-vpn-android'}-apk
          path: |
            app/build/outputs/apk/debug/*.apk
            app/build/outputs/apk/release/*.apk
          if-no-files-found: error

      - name: Publicar en GitHub Releases (solo al subir un tag v*)
        if: startsWith(github.ref, 'refs/tags/v')
        uses: softprops/action-gh-release@v2
        with:
          files: |
            app/build/outputs/apk/debug/*.apk
            app/build/outputs/apk/release/*.apk
          generate_release_notes: true
`;
}

export function generateAndroidGitignore(): string {
  return `*.iml
.gradle/
local.properties
.idea/
build/
app/build/
app/libs/*.aar
*.jks
*.keystore
.DS_Store
`;
}

export function generateAndroidReadme(config: AndroidConfig): string {
  const user = config.githubUser.trim() || 'TU_USUARIO';
  const repo = config.githubRepo.trim() || 'todus-vpn-android';
  const tag = config.releaseTag.trim() || 'v1.0.0';
  return `# ${config.appName}

Cliente VPN nativo Android (Kotlin + XML Views + \`VpnService\` + WebRTC DataChannel \`todus-vpn\`) compatible con \`rtcvpn_server.py\` y \`xproto.py\`.

## Compilar el APK en GitHub Actions (sin Android Studio)

1. Crea un repositorio en GitHub (\`https://github.com/${user}/${repo}\`).
2. Sube esta carpeta a la rama \`${config.githubBranch}\`.
3. Abre la pestaña **Actions** en GitHub; el workflow **Build Android APK** descargará \`hev-socks5-tunnel.aar\`, compilará con JDK 17 + Gradle 8.7 y publicará \`app-debug.apk\`.
4. (Opcional) Para publicarlo también en **Releases**, crea y sube el tag \`${tag}\`:
   \`\`\`bash
   git tag -a ${tag} -m "Release ${tag}"
   git push origin ${tag}
   \`\`\`

## Uso en el teléfono

- Instala \`app-debug.apk\`.
- Introduce **tu número** (\`53XXXXXXXX\`), tu **secreto** y el **número del servidor** de tu socio (\`53XXXXXXXX\`).
- Elige modo **VPN** (sistema completo mediante \`tun0\` + \`hev-socks5-tunnel\`) o **SOCKS5** (proxy local \`127.0.0.1:${config.socksPort}\`).
- Pulsa **Conectar** y verifica en el panel inferior las líneas \`[xmpp] conectado\`, \`[dc] state=OPEN\` y \`[vpn] interfaz tun0 activa\`.

## Nota importante sobre UDP y DNS

\`rtcvpn_server.py\` solo reenvía conexiones **TCP** (\`asyncio.open_connection\`). El modo **VPN** excluye automáticamente la propia app (\`addDisallowedApplication\`) para evitar bucles con auth/XMPP/TURN; si una app depende de UDP/DNS directo, usa el modo **SOCKS5** o agrega soporte UDP/DNS-over-TCP en el servidor.
`;
}

export function generateAndroidGitCommands(config: AndroidConfig) {
  const user = config.githubUser.trim() || 'TU_USUARIO';
  const repo = config.githubRepo.trim() || 'todus-vpn-android';
  const branch = config.githubBranch.trim() || 'main';
  const tag = config.releaseTag.trim() || 'v1.0.0';
  return {
    initPush: [
      'git init',
      'git add .',
      `git commit -m "Initial commit: ${repo}"`,
      `git branch -M ${branch}`,
      `git remote add origin https://github.com/${user}/${repo}.git`,
      `git push -u origin ${branch}`,
    ].join('\n'),
    releaseTag: [
      `git tag -a ${tag} -m "Release ${tag}"`,
      `git push origin ${tag}`,
    ].join('\n'),
    partnerServerCmd:
      config.partnerOs === 'windows'
        ? [
            'python -m venv .venv',
            '.venv\\Scripts\\activate',
            'pip install -r requirements.txt',
            `python rtcvpn_server.py ${config.serverNumber.trim() || '53XXXXXXXX'} --suffix ${config.serverResSuffix.trim() || '_Server'}`,
          ].join('\n')
        : [
            'python3 -m venv .venv',
            'source .venv/bin/activate',
            'pip install -r requirements.txt',
            `python3 rtcvpn_server.py ${config.serverNumber.trim() || '53XXXXXXXX'} --suffix ${config.serverResSuffix.trim() || '_Server'}`,
          ].join('\n'),
  };
}

export function generateAllAndroidFiles(config: AndroidConfig): GeneratedFile[] {
  const pkgPath = packageToPath(config.packageId);
  return [
    {
      id: 'settings-gradle',
      filename: 'settings.gradle.kts',
      zipPath: 'settings.gradle.kts',
      language: 'kotlin',
      content: generateSettingsGradle(config),
      description: 'Repositorios Google y Maven Central.',
    },
    {
      id: 'root-build-gradle',
      filename: 'build.gradle.kts',
      zipPath: 'build.gradle.kts',
      language: 'kotlin',
      content: generateRootBuildGradle(),
      description: 'AGP 8.5.2 + Kotlin 1.9.24.',
    },
    {
      id: 'gradle-properties',
      filename: 'gradle.properties',
      zipPath: 'gradle.properties',
      language: 'properties',
      content: generateGradleProperties(),
      description: 'Opciones JVM y AndroidX.',
    },
    {
      id: 'app-build-gradle',
      filename: 'app/build.gradle.kts',
      zipPath: 'app/build.gradle.kts',
      language: 'kotlin',
      content: generateAppBuildGradle(config),
      description: 'Dependencias nativas: stream-webrtc-android:1.3.10 + hev-socks5-tunnel.aar.',
    },
    {
      id: 'proguard-rules',
      filename: 'proguard-rules.pro',
      zipPath: 'app/proguard-rules.pro',
      language: 'text',
      content: generateProguardRules(),
      description: 'Reglas keep para JNI WebRTC y hev-socks5-tunnel.',
    },
    {
      id: 'manifest',
      filename: 'AndroidManifest.xml',
      zipPath: 'app/src/main/AndroidManifest.xml',
      language: 'xml',
      content: generateManifest(config),
      description: 'Permisos de red, notificaciones y servicio VpnService.',
    },
    {
      id: 'vpn-service',
      filename: 'RtcVpnService.kt',
      zipPath: `app/src/main/java/${pkgPath}/vpn/RtcVpnService.kt`,
      language: 'kotlin',
      content: generateRtcVpnServiceKt(config),
      description: 'VpnService en primer plano con hev-socks5-tunnel y exclusión anti-bucle.',
    },
    {
      id: 'main-activity',
      filename: 'MainActivity.kt',
      zipPath: `app/src/main/java/${pkgPath}/MainActivity.kt`,
      language: 'kotlin',
      content: generateMainActivityKt(config),
      description: 'Actividad nativa con guardado local, validación y logs en vivo.',
    },
    {
      id: 'activity-main-xml',
      filename: 'activity_main.xml',
      zipPath: 'app/src/main/res/layout/activity_main.xml',
      language: 'xml',
      content: generateActivityMainXml(),
      description: 'Interfaz XML nativa ligera (sin Compose ni WebView).',
    },
    {
      id: 'strings-xml',
      filename: 'strings.xml',
      zipPath: 'app/src/main/res/values/strings.xml',
      language: 'xml',
      content: generateStringsXml(config),
      description: 'Nombre visible de la app.',
    },
    {
      id: 'colors-xml',
      filename: 'colors.xml',
      zipPath: 'app/src/main/res/values/colors.xml',
      language: 'xml',
      content: generateColorsXml(),
      description: 'Paleta de colores nativa.',
    },
    {
      id: 'themes-xml',
      filename: 'themes.xml',
      zipPath: 'app/src/main/res/values/themes.xml',
      language: 'xml',
      content: generateThemesXml(),
      description: 'Tema Material 3 clásico.',
    },
    ...generateProtocolFiles(config),
    {
      id: 'github-workflow',
      filename: 'build-apk.yml',
      zipPath: '.github/workflows/build-apk.yml',
      language: 'yaml',
      content: generateGithubWorkflowYml(config),
      description: 'Workflow GitHub Actions para compilar el APK automáticamente.',
    },
    {
      id: 'android-gitignore',
      filename: '.gitignore',
      zipPath: '.gitignore',
      language: 'text',
      content: generateAndroidGitignore(),
      description: 'Exclusiones estándar de Gradle y keystores.',
    },
    {
      id: 'android-readme',
      filename: 'README.md',
      zipPath: 'README.md',
      language: 'markdown',
      content: generateAndroidReadme(config),
      description: 'Instrucciones de compilación en GitHub Actions y uso.',
    },
  ];
}
