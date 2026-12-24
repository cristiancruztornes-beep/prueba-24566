import {useState} from 'react';
import {AndroidConfig} from '../../types/android';
import {
  generateActivityMainXml,
  generateColorsXml,
  generateMainActivityKt,
  generateManifest,
  generateRtcVpnServiceKt,
  generateStringsXml,
  generateThemesXml,
} from '../../utils/androidProjectGenerators';
import {packageToPath} from '../../utils/androidValidation';
import {CodeViewer} from '../CodeViewer';

interface NativeUiViewProps {
  config: AndroidConfig;
}

export function NativeUiView({config}: NativeUiViewProps) {
  const pkgPath = packageToPath(config.packageId);

  const files = [
    {
      id: 'vpn-service',
      label: 'RtcVpnService.kt',
      path: `app/src/main/java/${pkgPath}/vpn/RtcVpnService.kt`,
      language: 'Kotlin',
      description:
        'Servicio VpnService en primer plano con hev-socks5-tunnel.aar y addDisallowedApplication(packageName) para evitar bucles.',
      content: generateRtcVpnServiceKt(config),
    },
    {
      id: 'main-activity',
      label: 'MainActivity.kt',
      path: `app/src/main/java/${pkgPath}/MainActivity.kt`,
      language: 'Kotlin',
      description:
        'Pantalla nativa con guardado local (SharedPreferences), permiso VPN/notificaciones y visor de logs en vivo.',
      content: generateMainActivityKt(config),
    },
    {
      id: 'activity-xml',
      label: 'activity_main.xml',
      path: 'app/src/main/res/layout/activity_main.xml',
      language: 'XML',
      description: 'Interfaz nativa ligera sin Jetpack Compose ni WebView.',
      content: generateActivityMainXml(),
    },
    {
      id: 'manifest',
      label: 'AndroidManifest.xml',
      path: 'app/src/main/AndroidManifest.xml',
      language: 'XML',
      description: 'Permisos INTERNET, FOREGROUND_SERVICE_SPECIAL_USE, POST_NOTIFICATIONS y BIND_VPN_SERVICE.',
      content: generateManifest(config),
    },
    {
      id: 'strings',
      label: 'strings / colors / themes',
      path: 'app/src/main/res/values/',
      language: 'XML',
      description: 'Recursos de texto, paleta y tema Material 3.',
      content: `<!-- res/values/strings.xml -->\n${generateStringsXml(config)}\n<!-- res/values/colors.xml -->\n${generateColorsXml()}\n<!-- res/values/themes.xml -->\n${generateThemesXml()}`,
    },
  ];

  const [selectedId, setSelectedId] = useState(files[0].id);
  const active = files.find((f) => f.id === selectedId) ?? files[0];

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 headline-balance">
          VpnService e interfaz Android nativa
        </h1>
        <p className="text-sm sm:text-base text-slate-600 max-w-2xl">
          Componentes nativos en Kotlin y XML clásico: compilación rápida, APK liviano y sin sobrecarga de frameworks híbridos ni Compose.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5 p-1 rounded-lg bg-slate-100 border border-slate-200">
        {files.map((file) => {
          const isActive = file.id === active.id;
          return (
            <button
              key={file.id}
              type="button"
              onClick={() => setSelectedId(file.id)}
              className={`px-3 py-1.5 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {file.label}
            </button>
          );
        })}
      </div>

      <CodeViewer
        title={active.path}
        filename={active.id === 'strings' ? 'values-bundle.xml' : active.label}
        languageLabel={active.language}
        description={active.description}
        content={active.content}
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-2">
          <h2 className="text-sm font-semibold text-slate-900">Por qué excluye la propia app</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            <code className="font-mono text-slate-800">addDisallowedApplication(packageName)</code> evita que
            las conexiones HTTPS (<code className="font-mono">{config.authHost}:443</code>), XMPP (
            <code className="font-mono">{config.xmppHost}:{config.xmppPort}</code>) y TURN entren en bucle
            dentro de <code className="font-mono">tun0</code>.
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-2">
          <h2 className="text-sm font-semibold text-slate-900">Credenciales locales en el teléfono</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Tu teléfono, secreto y número del servidor del socio se guardan en{' '}
            <code className="font-mono text-slate-800">SharedPreferences</code> dentro del dispositivo.
            Puedes cambiar de servidor sin recompilar el APK.
          </p>
        </div>
      </div>
    </div>
  );
}
