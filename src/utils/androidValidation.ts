import {AndroidConfig, ValidationIssue} from '../types/android';

export function packageToPath(packageId: string): string {
  return packageId.trim().replace(/\./g, '/');
}

export function isPlaceholderNumber(num: string): boolean {
  const t = num.trim();
  return /^53[xX*]{4,8}$/.test(t) || t.toUpperCase().includes('NUMERO');
}

export function isValidPhone53(num: string): boolean {
  return /^53\d{8}$/.test(num.trim());
}

export function validateAndroidConfig(config: AndroidConfig): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (!config.appName.trim()) {
    issues.push({
      field: 'appName',
      severity: 'error',
      message: 'El nombre de la aplicación no puede estar vacío.',
      section: 'config',
    });
  }

  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(config.packageId.trim())) {
    issues.push({
      field: 'packageId',
      severity: 'error',
      message:
        'El applicationId debe tener formato de paquete Android en minúsculas (ejemplo: com.todusvpn.client).',
      section: 'config',
    });
  }

  if (!/^\d+\.\d+(\.\d+)?$/.test(config.versionName.trim())) {
    issues.push({
      field: 'versionName',
      severity: 'warning',
      message: 'Usa un versionName estándar como 1.0.0.',
      section: 'config',
    });
  }

  if (!Number.isInteger(config.versionCode) || config.versionCode < 1) {
    issues.push({
      field: 'versionCode',
      severity: 'error',
      message: 'versionCode debe ser un entero mayor o igual a 1.',
      section: 'config',
    });
  }

  if (config.minSdk < 29 || config.minSdk > config.targetSdk) {
    issues.push({
      field: 'minSdk',
      severity: 'error',
      message: 'minSdk debe ser al menos 29 (Android 10) para compatibilidad con hev-socks5-tunnel.aar y no superar targetSdk.',
      section: 'config',
    });
  }

  const phone = config.serverNumber.trim();
  if (!phone) {
    issues.push({
      field: 'serverNumber',
      severity: 'warning',
      message: 'Puedes dejar 53XXXXXXXX y escribir el número real directamente en la app Android.',
      section: 'config',
    });
  } else if (isPlaceholderNumber(phone)) {
    issues.push({
      field: 'serverNumber',
      severity: 'warning',
      message: 'Se usa el marcador 53XXXXXXXX como valor inicial; cámbialo dentro del APK al conectar.',
      section: 'config',
    });
  } else if (!isValidPhone53(phone)) {
    issues.push({
      field: 'serverNumber',
      severity: 'error',
      message: 'El número del servidor debe tener 10 dígitos y comenzar con 53.',
      section: 'config',
    });
  }

  if (!Number.isInteger(config.socksPort) || config.socksPort < 1024 || config.socksPort > 65535) {
    issues.push({
      field: 'socksPort',
      severity: 'error',
      message: 'El puerto SOCKS5 local debe estar entre 1024 y 65535.',
      section: 'config',
    });
  }

  if (!Number.isInteger(config.vpnMtu) || config.vpnMtu < 1280 || config.vpnMtu > 9000) {
    issues.push({
      field: 'vpnMtu',
      severity: 'error',
      message: 'El MTU del túnel TUN debe estar entre 1280 y 9000 (recomendado: 8500 para hev-socks5-tunnel).',
      section: 'config',
    });
  }

  if (!Number.isInteger(config.xmppPort) || config.xmppPort < 1 || config.xmppPort > 65535) {
    issues.push({
      field: 'xmppPort',
      severity: 'error',
      message: 'El puerto XMPP debe estar entre 1 y 65535.',
      section: 'config',
    });
  }

  if (!config.verifyXmppTls) {
    issues.push({
      field: 'verifyXmppTls',
      severity: 'warning',
      message: 'La verificación TLS de XMPP está desactivada (igual que xproto.py por defecto). Actívala si el certificado de im.todus.cu valida correctamente en Android.',
      section: 'config',
    });
  }

  if (!config.githubUser.trim() || config.githubUser.trim().toUpperCase() === 'TU_USUARIO') {
    issues.push({
      field: 'githubUser',
      severity: 'warning',
      message: 'Define tu usuario de GitHub para completar los comandos git push.',
      section: 'github',
    });
  }

  if (!/^[a-zA-Z0-9._-]+$/.test(config.githubRepo.trim())) {
    issues.push({
      field: 'githubRepo',
      severity: 'error',
      message: 'El nombre del repositorio GitHub solo puede tener letras, números, puntos, guiones y guiones bajos.',
      section: 'github',
    });
  }

  return issues;
}
