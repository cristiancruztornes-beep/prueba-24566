# ToDus VPN Cliente

Cliente VPN nativo Android (Kotlin + XML Views + `VpnService` + WebRTC DataChannel `todus-vpn`) compatible con `rtcvpn_server.py` y `xproto.py`.

## Compilar el APK en GitHub Actions (sin Android Studio ni ZIPs)

El proyecto Android nativo ya está en la raíz de este repositorio (`settings.gradle.kts`, `build.gradle.kts`, `gradle.properties`, `app/` y `.github/workflows/build-apk.yml`).

1. Sincroniza o sube este repositorio a GitHub (rama `main` o `master`).
2. Abre la pestaña **Actions** en GitHub; el workflow **Build Android APK** descargará `hev-socks5-tunnel.aar`, compilará con JDK 17 + Gradle 8.7 y publicará `app-debug.apk`.
3. (Opcional) Para publicarlo también en **Releases**, crea y sube el tag `v1.0.0`:
   ```bash
   git tag -a v1.0.0 -m "Release v1.0.0"
   git push origin v1.0.0
   ```

> Los archivos web (`package.json`, `vite.config.ts`, `index.html`, `src/`) solo existen para la vista previa de este entorno; Gradle y GitHub Actions los ignoran al compilar el APK.

## Uso en el teléfono

- Instala `app-debug.apk`.
- Introduce **tu número** (`53XXXXXXXX`), tu **secreto** y el **número del servidor** de tu socio (`53XXXXXXXX`).
- Elige modo **VPN** (sistema completo mediante `tun0` + `hev-socks5-tunnel`) o **SOCKS5** (proxy local `127.0.0.1:1080`).
- Pulsa **Conectar** y verifica en el panel inferior las líneas `[xmpp] conectado`, `[dc] state=OPEN` y `[vpn] interfaz tun0 activa`.

## Nota importante sobre UDP y DNS

`rtcvpn_server.py` solo reenvía conexiones **TCP** (`asyncio.open_connection`). El modo **VPN** excluye automáticamente la propia app (`addDisallowedApplication`) para evitar bucles con auth/XMPP/TURN; si una app depende de UDP/DNS directo, usa el modo **SOCKS5** o agrega soporte UDP/DNS-over-TCP en el servidor.
