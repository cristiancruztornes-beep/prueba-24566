import {AndroidConfig} from '../types/android';

interface ProtocolDiagramProps {
  config: AndroidConfig;
}

export function ProtocolDiagram({config}: ProtocolDiagramProps) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
        <h3 className="text-sm font-semibold text-slate-900">
          Arquitectura real de la VPN cliente (Android → PC del socio)
        </h3>
        <span className="text-xs text-slate-500">
          Protocolo compatible con rtcvpn_server.py y xproto.py
        </span>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox="0 0 880 236"
          className="w-full min-w-[660px] h-auto block"
          role="img"
          aria-label="Diagrama de conexión entre la APK nativa Android y el servidor rtcvpn_server.py en la PC del socio"
        >
          <defs>
            <marker
              id="arrow-teal"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#0f766e" />
            </marker>
          </defs>

          {/* Phone container */}
          <rect
            x="16"
            y="16"
            width="498"
            height="204"
            rx="10"
            fill="#f8fafc"
            stroke="#cbd5e1"
            strokeWidth="1.25"
          />
          <text
            x="32"
            y="38"
            fill="#334155"
            fontSize="11.5"
            fontWeight="600"
            fontFamily="DM Sans, sans-serif"
          >
            Teléfono Android (APK Nativa · Kotlin + XML)
          </text>

          {/* Box 1: Apps -> VpnService */}
          <rect x="32" y="56" width="144" height="68" rx="7" fill="#ffffff" stroke="#0f172a" strokeWidth="1.25" />
          <text x="104" y="80" textAnchor="middle" fill="#0f172a" fontSize="12" fontWeight="700" fontFamily="DM Sans, sans-serif">
            VpnService (tun0)
          </text>
          <text x="104" y="98" textAnchor="middle" fill="#475569" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
            hev-socks5-tunnel
          </text>
          <text x="104" y="113" textAnchor="middle" fill="#64748b" fontSize="9.5" fontFamily="DM Sans, sans-serif">
            excluye esta app
          </text>

          {/* Arrow 1 -> 2 */}
          <line x1="176" y1="90" x2="198" y2="90" stroke="#0f766e" strokeWidth="1.75" markerEnd="url(#arrow-teal)" />

          {/* Box 2: SOCKS5 */}
          <rect x="202" y="56" width="136" height="68" rx="7" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.25" />
          <text x="270" y="80" textAnchor="middle" fill="#0f172a" fontSize="12" fontWeight="600" fontFamily="DM Sans, sans-serif">
            Proxy SOCKS5
          </text>
          <text x="270" y="98" textAnchor="middle" fill="#0f766e" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
            127.0.0.1:{config.socksPort}
          </text>
          <text x="270" y="113" textAnchor="middle" fill="#64748b" fontSize="9.5" fontFamily="DM Sans, sans-serif">
            TCP CONNECT
          </text>

          {/* Arrow 2 -> 3 */}
          <line x1="338" y1="90" x2="360" y2="90" stroke="#0f766e" strokeWidth="1.75" markerEnd="url(#arrow-teal)" />

          {/* Box 3: WebRTC DC */}
          <rect x="364" y="56" width="134" height="68" rx="7" fill="#ffffff" stroke="#0f766e" strokeWidth="1.5" />
          <text x="431" y="79" textAnchor="middle" fill="#0f172a" fontSize="12" fontWeight="700" fontFamily="DM Sans, sans-serif">
            WebRTC DC
          </text>
          <text x="431" y="97" textAnchor="middle" fill="#0f766e" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
            "todus-vpn"
          </text>
          <text x="431" y="113" textAnchor="middle" fill="#64748b" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
            relay-only · &gt;BIH
          </text>

          {/* Bottom bar: Auth & XMPP */}
          <rect x="32" y="144" width="222" height="58" rx="7" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.25" />
          <text x="46" y="166" fill="#0f172a" fontSize="11.5" fontWeight="600" fontFamily="DM Sans, sans-serif">
            TodusAuth (HTTPS)
          </text>
          <text x="46" y="185" fill="#475569" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
            {config.authHost}:443
          </text>

          <rect x="274" y="144" width="224" height="58" rx="7" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.25" />
          <text x="288" y="166" fill="#0f172a" fontSize="11.5" fontWeight="600" fontFamily="DM Sans, sans-serif">
            TodusXmpp (TLS)
          </text>
          <text x="288" y="185" fill="#475569" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
            {config.xmppHost}:{config.xmppPort}
          </text>

          {/* Arrow Phone -> TURN */}
          <line x1="498" y1="90" x2="548" y2="90" stroke="#0f766e" strokeWidth="2" markerEnd="url(#arrow-teal)" />
          <text x="523" y="81" textAnchor="middle" fill="#0f766e" fontSize="9.5" fontWeight="600" fontFamily="JetBrains Mono, monospace">
            TURN
          </text>

          {/* Arrow XMPP -> Partner */}
          <path
            d="M 498 173 L 700 173 L 700 148"
            fill="none"
            stroke="#64748b"
            strokeWidth="1.5"
            strokeDasharray="4 3"
            markerEnd="url(#arrow-teal)"
          />
          <text x="598" y="166" textAnchor="middle" fill="#475569" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
            CALL / ACCEPT / OFFER / ANSWER
          </text>

          {/* TURN box */}
          <rect x="554" y="60" width="96" height="60" rx="7" fill="#f1f5f9" stroke="#cbd5e1" strokeWidth="1.25" />
          <text x="602" y="86" textAnchor="middle" fill="#0f172a" fontSize="11.5" fontWeight="600" fontFamily="DM Sans, sans-serif">
            TURN toDus
          </text>
          <text x="602" y="104" textAnchor="middle" fill="#475569" fontSize="10" fontFamily="JetBrains Mono, monospace">
            UDP/TCP 3478
          </text>

          {/* Arrow TURN -> Partner */}
          <line x1="650" y1="90" x2="680" y2="90" stroke="#0f766e" strokeWidth="2" markerEnd="url(#arrow-teal)" />

          {/* Partner PC box */}
          <rect x="686" y="42" width="178" height="102" rx="8" fill="#ffffff" stroke="#0f172a" strokeWidth="1.5" />
          <text x="702" y="68" fill="#0f766e" fontSize="10.5" fontWeight="600" fontFamily="DM Sans, sans-serif">
            PC de tu socio
          </text>
          <text x="702" y="90" fill="#0f172a" fontSize="13.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">
            rtcvpn_server.py
          </text>
          <text x="702" y="110" fill="#475569" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
            {config.serverNumber}
          </text>
          <text x="702" y="128" fill="#64748b" fontSize="10" fontFamily="DM Sans, sans-serif">
            aiortc · solo TCP
          </text>
        </svg>
      </div>
    </div>
  );
}
