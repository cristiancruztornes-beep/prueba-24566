import {AlertTriangle, CheckCircle2, ChevronRight} from 'lucide-react';
import {
  ANDROID_CHECKLIST,
  AndroidConfig,
  AndroidSectionId,
  ValidationIssue,
} from '../../types/android';
import {packageToPath} from '../../utils/androidValidation';
import {ProtocolDiagram} from '../ProtocolDiagram';

interface ConfigViewProps {
  config: AndroidConfig;
  issues: ValidationIssue[];
  completedSteps: string[];
  onChange: <K extends keyof AndroidConfig>(key: K, value: AndroidConfig[K]) => void;
  onToggleStep: (id: string) => void;
  onNavigate: (section: AndroidSectionId) => void;
}

export function ConfigView({
  config,
  issues,
  completedSteps,
  onChange,
  onToggleStep,
  onNavigate,
}: ConfigViewProps) {
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const pkgPath = packageToPath(config.packageId);

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 headline-balance">
          Cliente VPN nativo Android para rtcvpn-server
        </h1>
        <p className="text-sm sm:text-base text-slate-600 max-w-2xl">
          Genera un proyecto 100% nativo (Kotlin + vistas XML + <code className="font-mono text-slate-800">VpnService</code>)
          compatible con el protocolo real de <code className="font-mono text-slate-800">rtcvpn_server.py</code> y{' '}
          <code className="font-mono text-slate-800">xproto.py</code>, listo para compilar el{' '}
          <code className="font-mono text-slate-800">.apk</code> en GitHub Actions.
        </p>
      </div>

      {/* Validation banner */}
      {issues.length > 0 ? (
        <div
          className={`rounded-lg border p-4 space-y-2 ${
            errorCount > 0 ? 'border-red-200 bg-red-50/70' : 'border-amber-200 bg-amber-50/70'
          }`}
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${errorCount > 0 ? 'text-red-700' : 'text-amber-700'}`}
              aria-hidden="true"
            />
            <span>
              {errorCount > 0
                ? `${errorCount} error(es) por corregir`
                : 'Listo para generar con avisos'}
              {errorCount > 0 && warningCount > 0 ? ` · ${warningCount} aviso(s)` : ''}
            </span>
          </div>
          <ul className="space-y-1 text-xs text-slate-700 pl-6 list-disc">
            {issues.map((issue) => (
              <li key={`${issue.field}-${issue.message}`}>
                <button
                  type="button"
                  onClick={() => onNavigate(issue.section)}
                  className="text-left hover:underline"
                >
                  <span
                    className={
                      issue.severity === 'error'
                        ? 'font-medium text-red-800'
                        : 'font-medium text-amber-900'
                    }
                  >
                    {issue.severity === 'error' ? 'Error: ' : 'Aviso: '}
                  </span>
                  {issue.message}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="rounded-lg border border-teal-200 bg-teal-50/60 px-4 py-3 flex items-center gap-2.5 text-sm text-teal-900">
          <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
          <span>Validación estática correcta. La compilación real de Kotlin, Gradle y el APK se ejecuta en GitHub Actions.</span>
        </div>
      )}

      <ProtocolDiagram config={config} />

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Identity & Protocol Form */}
        <div className="xl:col-span-7 rounded-lg border border-slate-200 bg-white p-5 sm:p-6 space-y-6">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Identidad del APK y conexión</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Los cambios actualizan al instante los archivos Kotlin, XML, Gradle y el workflow de GitHub Actions.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Nombre visible de la app</span>
              <input
                type="text"
                value={config.appName}
                onChange={(e) => onChange('appName', e.target.value)}
                className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm text-slate-900"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">applicationId (paquete)</span>
              <input
                type="text"
                value={config.packageId}
                onChange={(e) => onChange('packageId', e.target.value)}
                spellCheck={false}
                className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm font-mono text-slate-900"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Versión (versionName)</span>
              <input
                type="text"
                value={config.versionName}
                onChange={(e) => onChange('versionName', e.target.value)}
                spellCheck={false}
                className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm font-mono text-slate-900 tabular-nums"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">versionCode</span>
              <input
                type="number"
                min={1}
                value={config.versionCode}
                onChange={(e) =>
                  onChange('versionCode', Math.max(1, Number(e.target.value) || 1))
                }
                className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm font-mono text-slate-900 tabular-nums"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">minSdk (Android mínimo)</span>
              <select
                value={config.minSdk}
                onChange={(e) => onChange('minSdk', Number(e.target.value))}
                className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm font-mono text-slate-900 tabular-nums"
              >
                <option value={29}>API 29 (Android 10 · mínimo requerido)</option>
                <option value={30}>API 30 (Android 11)</option>
                <option value={31}>API 31 (Android 12)</option>
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">
                Número servidor del socio (inicial)
              </span>
              <input
                type="text"
                value={config.serverNumber}
                onChange={(e) => onChange('serverNumber', e.target.value)}
                placeholder="53XXXXXXXX"
                spellCheck={false}
                className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm font-mono text-slate-900 tabular-nums"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Sufijo XMPP servidor</span>
              <input
                type="text"
                value={config.serverResSuffix}
                onChange={(e) => onChange('serverResSuffix', e.target.value)}
                spellCheck={false}
                className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm font-mono text-slate-900"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Sufijo XMPP cliente</span>
              <input
                type="text"
                value={config.clientResSuffix}
                onChange={(e) => onChange('clientResSuffix', e.target.value)}
                spellCheck={false}
                className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm font-mono text-slate-900"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Puerto SOCKS5 local</span>
              <input
                type="number"
                min={1024}
                max={65535}
                value={config.socksPort}
                onChange={(e) =>
                  onChange('socksPort', Math.max(1024, Math.min(65535, Number(e.target.value) || 1080)))
                }
                className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm font-mono text-slate-900 tabular-nums"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">MTU del túnel TUN</span>
              <input
                type="number"
                min={1280}
                max={9000}
                value={config.vpnMtu}
                onChange={(e) =>
                  onChange('vpnMtu', Math.max(1280, Math.min(9000, Number(e.target.value) || 8500)))
                }
                className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm font-mono text-slate-900 tabular-nums"
              />
            </label>
          </div>

          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">Modo inicial en la app</span>
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100">
                <button
                  type="button"
                  onClick={() => onChange('defaultMode', 'vpn')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    config.defaultMode === 'vpn'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  VPN del sistema (tun0)
                </button>
                <button
                  type="button"
                  onClick={() => onChange('defaultMode', 'socks5')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    config.defaultMode === 'socks5'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Solo SOCKS5 local
                </button>
              </div>
            </div>

            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={config.verifyXmppTls}
                onChange={(e) => onChange('verifyXmppTls', e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-700"
              />
              <span className="text-sm text-slate-800">
                Verificar certificado TLS de <code className="font-mono">{config.xmppHost}</code>
                <span className="block text-xs text-slate-500">
                  En <code className="font-mono">xproto.py</code> viene desactivado por defecto (<code className="font-mono">verify=False</code>). También puedes cambiarlo dentro del APK.
                </span>
              </span>
            </label>
          </div>
        </div>

        {/* Summary card */}
        <div className="xl:col-span-5 space-y-6">
          <div className="rounded-lg border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Resumen técnico del proyecto</h2>

            <dl className="divide-y divide-slate-100 text-xs">
              <div className="py-2.5 flex justify-between gap-3">
                <dt className="text-slate-500">Stack Android</dt>
                <dd className="font-mono text-slate-900 text-right">Kotlin + XML Views</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-3">
                <dt className="text-slate-500">WebRTC</dt>
                <dd className="font-mono text-slate-900 text-right">stream-webrtc-android 1.3.10</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-3">
                <dt className="text-slate-500">Túnel TUN</dt>
                <dd className="font-mono text-slate-900 text-right">hev-socks5-tunnel.aar</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-3">
                <dt className="text-slate-500">Compilación</dt>
                <dd className="font-mono text-slate-900 text-right">GitHub Actions · JDK 17</dd>
              </div>
              <div className="py-2.5 space-y-1">
                <dt className="text-slate-500">Ruta Kotlin</dt>
                <dd className="font-mono text-slate-900 break-all">app/src/main/java/{pkgPath}/</dd>
              </div>
            </dl>

            <div className="pt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onNavigate('protocolo')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <span>Ver protocolo Kotlin</span>
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('github')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                <span>Ver GitHub Actions</span>
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-950 space-y-1.5 leading-relaxed">
            <div className="font-semibold">Sobre tráfico UDP y DNS</div>
            <p>
              Tu servidor <code className="font-mono">rtcvpn_server.py</code> solo reenvía conexiones{' '}
              <strong>TCP</strong> (<code className="font-mono">asyncio.open_connection</code>). El modo VPN excluye esta app para evitar bucles con auth/XMPP/TURN; si una aplicación requiere UDP/DNS directo, usa el modo <strong>SOCKS5</strong> dentro de la propia APK.
            </p>
          </div>
        </div>
      </div>

      {/* Checklist */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Pasos para obtener tu APK</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Marca cada paso conforme avances. Se guarda localmente en este navegador.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-600 tabular-nums">
            {completedSteps.length} de {ANDROID_CHECKLIST.length} completados
          </span>
        </div>

        <ul className="divide-y divide-slate-100">
          {ANDROID_CHECKLIST.map((item, idx) => {
            const checked = completedSteps.includes(item.id);
            return (
              <li key={item.id} className="py-3 flex items-start justify-between gap-4">
                <label className="flex items-start gap-3 cursor-pointer flex-1 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleStep(item.id)}
                    className="mt-1 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-700 shrink-0"
                  />
                  <span className="min-w-0">
                    <span
                      className={`block text-sm font-medium ${
                        checked ? 'text-slate-400 line-through' : 'text-slate-900'
                      }`}
                    >
                      <span className="font-mono text-xs text-slate-400 mr-2 tabular-nums">
                        {String(idx + 1).padStart(2, '0')}.
                      </span>
                      {item.title}
                    </span>
                    <span className="block text-xs text-slate-500 mt-0.5">{item.detail}</span>
                  </span>
                </label>

                <button
                  type="button"
                  onClick={() => onNavigate(item.section)}
                  className="text-xs font-medium text-teal-800 hover:underline whitespace-nowrap shrink-0 mt-0.5"
                >
                  Ir a sección
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
