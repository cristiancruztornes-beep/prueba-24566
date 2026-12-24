import {Download} from 'lucide-react';
import {AndroidConfig} from '../../types/android';
import {generateAndroidGitCommands} from '../../utils/androidProjectGenerators';
import {CodeViewer} from '../CodeViewer';

interface InstallGuideViewProps {
  config: AndroidConfig;
  onChange: <K extends keyof AndroidConfig>(key: K, value: AndroidConfig[K]) => void;
  onDownloadZip: () => void;
}

export function InstallGuideView({
  config,
  onChange,
  onDownloadZip,
}: InstallGuideViewProps) {
  const cmds = generateAndroidGitCommands(config);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 headline-balance">
            Compilar en GitHub, instalar y conectar
          </h1>
          <p className="text-sm sm:text-base text-slate-600 max-w-2xl">
            Secuencia corta desde descargar el proyecto hasta ver el canal{' '}
            <code className="font-mono text-slate-800">"todus-vpn"</code> conectado a la PC de tu socio.
          </p>
        </div>

        <button
          type="button"
          onClick={onDownloadZip}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-teal-700 text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Descargar proyecto Android (.zip)</span>
        </button>
      </div>

      {/* Step-by-step instructions */}
      <ol className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
        <li className="p-5 space-y-1.5">
          <h2 className="text-sm font-semibold text-slate-900">
            01. Crea un repositorio nuevo en GitHub
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Entra en <code className="font-mono">github.com/new</code>, ponle de nombre{' '}
            <code className="font-mono text-slate-900">{config.githubRepo}</code> y déjalo vacío (sin README ni .gitignore).
          </p>
        </li>
        <li className="p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">
            02. Descomprime el .zip y sube el proyecto
          </h2>
          <CodeViewer
            title="Terminal en la carpeta del proyecto Android"
            languageLabel="bash"
            content={cmds.initPush}
            showLineNumbers={false}
            compact
          />
        </li>
        <li className="p-5 space-y-1.5">
          <h2 className="text-sm font-semibold text-slate-900">
            03. Descarga el APK compilado desde GitHub Actions
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Ve a tu repo en GitHub → pestaña <strong>Actions</strong> → abre la ejecución{' '}
            <strong>Build Android APK</strong> → baja el artefacto{' '}
            <code className="font-mono text-slate-900">{config.githubRepo}-apk</code> y descomprímelo para obtener{' '}
            <code className="font-mono text-slate-900">app-debug.apk</code>. También puedes relanzarlo cuando quieras con el botón <em>Run workflow</em>.
          </p>
        </li>
        <li className="p-5 space-y-1.5">
          <h2 className="text-sm font-semibold text-slate-900">
            04. Instala el APK y configura los 3 campos
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Copia <code className="font-mono">app-debug.apk</code> a tu teléfono e instálalo. Abre{' '}
            <strong>{config.appName}</strong>, ingresa <strong>tu número</strong> (<code className="font-mono">53XXXXXXXX</code>),
            tu <strong>secreto</strong> y el <strong>número del servidor de tu socio</strong>. Elige modo{' '}
            <strong>VPN</strong> (sistema completo) o <strong>SOCKS5</strong> (<code className="font-mono">127.0.0.1:{config.socksPort}</code>) y pulsa <strong>Conectar</strong>.
          </p>
        </li>
        <li className="p-5 space-y-1.5">
          <h2 className="text-sm font-semibold text-slate-900">
            05. Mensajes que confirman que ya funciona
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            En el visor de logs inferior del APK deberías ver en orden:{' '}
            <code className="font-mono text-slate-800">[auth] JWT obtenido</code> →{' '}
            <code className="font-mono text-slate-800">[xmpp] conectado</code> →{' '}
            <code className="font-mono text-slate-800">[turn] URIs recibidas</code> →{' '}
            <code className="font-mono text-slate-800">[dc] state=OPEN</code> →{' '}
            <code className="font-mono text-slate-800">[vpn] interfaz tun0 activa</code>.
          </p>
        </li>
      </ol>

      {/* Quick command reference for the partner's PC */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Comando de referencia para la PC de tu socio
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Debe usar el mismo sufijo <code className="font-mono">{config.serverResSuffix}</code> configurado en el APK.
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100">
            <button
              type="button"
              onClick={() => onChange('partnerOs', 'windows')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                config.partnerOs === 'windows'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Windows PowerShell
            </button>
            <button
              type="button"
              onClick={() => onChange('partnerOs', 'linux')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                config.partnerOs === 'linux'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Linux / macOS
            </button>
          </div>
        </div>

        <CodeViewer
          title={config.partnerOs === 'windows' ? 'PowerShell en PC del socio' : 'Terminal en PC del socio'}
          languageLabel={config.partnerOs === 'windows' ? 'powershell' : 'bash'}
          description="El socio debe ver: [xmpp] conectado como <numero>@im.todus.cu/..._Server"
          content={cmds.partnerServerCmd}
          showLineNumbers={false}
          compact
        />
      </section>
    </div>
  );
}
