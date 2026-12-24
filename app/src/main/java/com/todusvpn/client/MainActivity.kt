package com.todusvpn.client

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
import com.todusvpn.client.vpn.RtcVpnEngine
import com.todusvpn.client.vpn.RtcVpnService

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
        txtLogs.text = RtcVpnService.getLogs().joinToString("\n")
        scrollLogs.post { scrollLogs.fullScroll(ScrollView.FOCUS_DOWN) }
    }

    override fun onStop() {
        RtcVpnService.removeListener(this)
        super.onStop()
    }

    private fun loadSavedFields() {
        inputClientPhone.setText(prefs.getString("client_phone", ""))
        inputClientSecret.setText(prefs.getString("client_secret", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"))
        inputServerPhone.setText(prefs.getString("server_phone", "53XXXXXXXX"))
        inputSocksPort.setText(prefs.getInt("socks_port", 1080).toString())
        val mode = prefs.getString("mode", "vpn")
        if (mode == RtcVpnService.MODE_SOCKS5) {
            radioSocks5.isChecked = true
        } else {
            radioVpn.isChecked = true
        }
        checkVerifyTls.isChecked = prefs.getBoolean("verify_tls", false)
    }

    private fun saveFields() {
        val port = inputSocksPort.text.toString().toIntOrNull() ?: 1080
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
            putExtra(RtcVpnService.EXTRA_CLIENT_SUFFIX, "_Android")
            putExtra(RtcVpnService.EXTRA_SERVER_SUFFIX, "_Server")
            putExtra(RtcVpnService.EXTRA_VERIFY_TLS, checkVerifyTls.isChecked)
            putExtra(RtcVpnService.EXTRA_SOCKS_PORT, inputSocksPort.text.toString().toIntOrNull() ?: 1080)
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
            txtLogs.append(if (txtLogs.text.isEmpty()) line else "\n$line")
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
        private val PHONE_REGEX = Regex("^53\\d{8}$")
    }
}
