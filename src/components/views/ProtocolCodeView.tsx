import {useState} from 'react';
import {AndroidConfig} from '../../types/android';
import {generateProtocolFiles} from '../../utils/androidProtocolGenerators';
import {CodeViewer} from '../CodeViewer';

interface ProtocolCodeViewProps {
  config: AndroidConfig;
}

export function ProtocolCodeView({config}: ProtocolCodeViewProps) {
  const files = generateProtocolFiles(config);
  const [selectedId, setSelectedId] = useState(files[0]?.id ?? 'rtc-engine');
  const active = files.find((f) => f.id === selectedId) ?? files[0];

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 headline-balance">
          Protocolo Kotlin compatible con tu servidor
        </h1>
        <p className="text-sm sm:text-base text-slate-600 max-w-2xl">
          Implementación directa de <code className="font-mono text-slate-800">auth_token</code>,{' '}
          <code className="font-mono text-slate-800">TodusXmpp</code>, tramas binarias{' '}
          <code className="font-mono text-slate-800">&gt;BIH</code>, DataChannel{' '}
          <code className="font-mono text-slate-800">"todus-vpn"</code> relay-only y proxy SOCKS5 local.
        </p>
      </div>

      {/* File selector tabs */}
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
              {file.filename}
            </button>
          );
        })}
      </div>

      <CodeViewer
        title={active.zipPath}
        filename={active.filename}
        languageLabel="Kotlin"
        description={active.description}
        content={active.content}
      />

      {/* Protocol reference table */}
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">
            Tramas binarias verificadas en rtcvpn_server.py
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse min-w-[520px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="py-2 px-4 w-20 text-right">Tipo</th>
                <th className="py-2 px-4 w-32">Nombre</th>
                <th className="py-2 px-4 w-36">Dirección</th>
                <th className="py-2 px-4">Payload</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              <tr>
                <td className="py-2 px-4 text-right tabular-nums text-slate-900">0</td>
                <td className="py-2 px-4 text-teal-800 font-medium">OPEN</td>
                <td className="py-2 px-4 font-sans text-slate-600">APK → Servidor</td>
                <td className="py-2 px-4 text-slate-700">UTF-8 &quot;host:port&quot;</td>
              </tr>
              <tr>
                <td className="py-2 px-4 text-right tabular-nums text-slate-900">1</td>
                <td className="py-2 px-4 text-teal-800 font-medium">DATA</td>
                <td className="py-2 px-4 font-sans text-slate-600">Bidireccional</td>
                <td className="py-2 px-4 text-slate-700">Bytes TCP (≤ 16384 B)</td>
              </tr>
              <tr>
                <td className="py-2 px-4 text-right tabular-nums text-slate-900">2</td>
                <td className="py-2 px-4 text-teal-800 font-medium">CLOSE</td>
                <td className="py-2 px-4 font-sans text-slate-600">Bidireccional</td>
                <td className="py-2 px-4 text-slate-700">Vacío</td>
              </tr>
              <tr>
                <td className="py-2 px-4 text-right tabular-nums text-slate-900">3</td>
                <td className="py-2 px-4 text-teal-800 font-medium">OPEN_ERROR</td>
                <td className="py-2 px-4 font-sans text-slate-600">Servidor → APK</td>
                <td className="py-2 px-4 text-slate-700">[código 1B][mensaje UTF-8]</td>
              </tr>
              <tr>
                <td className="py-2 px-4 text-right tabular-nums text-slate-900">4</td>
                <td className="py-2 px-4 text-teal-800 font-medium">OPEN_OK</td>
                <td className="py-2 px-4 font-sans text-slate-600">Servidor → APK</td>
                <td className="py-2 px-4 text-slate-700">Vacío</td>
              </tr>
              <tr>
                <td className="py-2 px-4 text-right tabular-nums text-slate-900">5</td>
                <td className="py-2 px-4 text-teal-800 font-medium">PING</td>
                <td className="py-2 px-4 font-sans text-slate-600">APK → Servidor</td>
                <td className="py-2 px-4 text-slate-700">Vacío (cada {config.pingIntervalSec} s)</td>
              </tr>
              <tr>
                <td className="py-2 px-4 text-right tabular-nums text-slate-900">6</td>
                <td className="py-2 px-4 text-teal-800 font-medium">PONG</td>
                <td className="py-2 px-4 font-sans text-slate-600">Servidor → APK</td>
                <td className="py-2 px-4 text-slate-700">Vacío</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
