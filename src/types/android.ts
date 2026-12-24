export type AndroidSectionId =
  | 'config'
  | 'protocolo'
  | 'interfaz'
  | 'github'
  | 'guia';

export type ClientTransportMode = 'vpn' | 'socks5';
export type PartnerOs = 'windows' | 'linux';
export type ValidationSeverity = 'error' | 'warning';

export interface AndroidConfig {
  appName: string;
  packageId: string;
  versionName: string;
  versionCode: number;
  minSdk: number;
  targetSdk: number;

  // Protocol settings (from rtcvpn_server.py & xproto.py)
  serverNumber: string;
  authHost: string;
  xmppHost: string;
  xmppPort: number;
  clientResSuffix: string;
  serverResSuffix: string;
  verifyXmppTls: boolean;
  defaultSecretPlaceholder: string;
  socksPort: number;
  vpnMtu: number;
  defaultMode: ClientTransportMode;
  pingIntervalSec: number;

  // GitHub Actions build settings
  githubUser: string;
  githubRepo: string;
  githubBranch: string;
  releaseTag: string;
  enableReleaseSigning: boolean;

  // Partner PC reference
  partnerOs: PartnerOs;
}

export interface GeneratedFile {
  id: string;
  filename: string;
  zipPath: string;
  language: string;
  content: string;
  description: string;
}

export interface ValidationIssue {
  field: string;
  severity: ValidationSeverity;
  message: string;
  section: AndroidSectionId;
}

export interface ChecklistItem {
  id: string;
  title: string;
  detail: string;
  section: AndroidSectionId;
}

export const DEFAULT_ANDROID_CONFIG: AndroidConfig = {
  appName: 'ToDus VPN Cliente',
  packageId: 'com.todusvpn.client',
  versionName: '1.0.0',
  versionCode: 1,
  minSdk: 29,
  targetSdk: 34,

  serverNumber: '53XXXXXXXX',
  authHost: 'auth.todus.cu',
  xmppHost: 'im.todus.cu',
  xmppPort: 1756,
  clientResSuffix: '_Android',
  serverResSuffix: '_Server',
  verifyXmppTls: false,
  defaultSecretPlaceholder: 'a'.repeat(32),
  socksPort: 1080,
  vpnMtu: 8500,
  defaultMode: 'vpn',
  pingIntervalSec: 25,

  githubUser: 'TU_USUARIO',
  githubRepo: 'todus-vpn-android',
  githubBranch: 'main',
  releaseTag: 'v1.0.0',
  enableReleaseSigning: false,

  partnerOs: 'windows',
};

export const ANDROID_CHECKLIST: ChecklistItem[] = [
  {
    id: 'cfg-package',
    title: 'Revisar nombre, paquete y número del servidor',
    detail: 'Confirmar applicationId, puerto SOCKS5 y sufijos XMPP compatibles con rtcvpn_server.py.',
    section: 'config',
  },
  {
    id: 'download-zip',
    title: 'Descargar el proyecto Android nativo (.zip)',
    detail: 'Descomprimir la carpeta en tu equipo antes de crear el repositorio en GitHub.',
    section: 'github',
  },
  {
    id: 'push-github',
    title: 'Subir el código a GitHub',
    detail: 'Crear repositorio y ejecutar git push para activar el workflow build-apk.yml.',
    section: 'github',
  },
  {
    id: 'download-apk',
    title: 'Descargar app-debug.apk desde Actions',
    detail: 'Esperar a que termine la compilación (JDK 17 + Gradle 8.7) y bajar el artefacto.',
    section: 'guia',
  },
  {
    id: 'partner-up',
    title: 'Confirmar servidor activo en PC del socio',
    detail: 'Verificar que tu socio ve [xmpp] conectado como <numero>@im.todus.cu/..._Server.',
    section: 'guia',
  },
  {
    id: 'install-connect',
    title: 'Instalar el APK y probar conexión',
    detail: 'Ingresar tu número, secreto y número del socio en la app y revisar logs [dc]/[vpn].',
    section: 'guia',
  },
];
