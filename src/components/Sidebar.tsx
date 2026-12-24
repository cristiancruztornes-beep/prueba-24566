import {useState} from 'react';
import {
  BookOpen,
  Code2,
  GitBranch,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  X,
} from 'lucide-react';
import {AndroidSectionId} from '../types/android';

interface NavItem {
  id: AndroidSectionId;
  label: string;
  subtitle: string;
  icon: typeof SlidersHorizontal;
}

export const NAV_ITEMS: NavItem[] = [
  {
    id: 'config',
    label: 'Configurar APK',
    subtitle: 'Paquete y protocolo',
    icon: SlidersHorizontal,
  },
  {
    id: 'protocolo',
    label: 'Protocolo Kotlin',
    subtitle: 'Auth, XMPP y WebRTC',
    icon: Code2,
  },
  {
    id: 'interfaz',
    label: 'VPN y UI nativa',
    subtitle: 'VpnService y XML',
    icon: Smartphone,
  },
  {
    id: 'github',
    label: 'GitHub Actions',
    subtitle: 'Gradle y build-apk.yml',
    icon: GitBranch,
  },
  {
    id: 'guia',
    label: 'Instalar y usar',
    subtitle: 'APK y PC del socio',
    icon: BookOpen,
  },
];

interface SidebarProps {
  activeSection: AndroidSectionId;
  onSelect: (id: AndroidSectionId) => void;
  completedCount: number;
  totalChecklist: number;
  issueCountBySection: Record<AndroidSectionId, {errors: number; warnings: number}>;
  onResetAll: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeSection,
  onSelect,
  completedCount,
  totalChecklist,
  issueCountBySection,
  onResetAll,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const [confirmReset, setConfirmReset] = useState(false);
  const progressPct = totalChecklist > 0 ? Math.round((completedCount / totalChecklist) * 100) : 0;

  const content = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-64">
      <div className="flex items-center justify-between px-5 h-16 border-b border-slate-200 shrink-0">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
          ToDus VPN APK
        </span>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100"
          aria-label="Cerrar menú"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-1" aria-label="Secciones del proyecto Android">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          const sectionIssues = issueCountBySection[item.id];
          const hasError = sectionIssues.errors > 0;
          const hasWarning = !hasError && sectionIssues.warnings > 0;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelect(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-left transition-colors ${
                isActive
                  ? 'bg-teal-50 text-teal-900'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
              aria-current={isActive ? 'page' : undefined}
            >
              <Icon
                className={`w-4 h-4 shrink-0 ${isActive ? 'text-teal-700' : 'text-slate-500'}`}
                aria-hidden="true"
              />
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium leading-tight whitespace-nowrap truncate">
                  {item.label}
                </span>
                <span className="block text-xs text-slate-500 leading-tight mt-0.5 truncate">
                  {item.subtitle}
                </span>
              </span>
              {hasError ? (
                <span className="text-xs font-mono font-semibold text-red-700 tabular-nums shrink-0">
                  {sectionIssues.errors}
                </span>
              ) : hasWarning ? (
                <span className="text-xs font-mono font-medium text-amber-700 tabular-nums shrink-0">
                  !
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-200 space-y-4 shrink-0">
        <div>
          <div className="flex items-baseline justify-between text-xs mb-1.5">
            <span className="font-medium text-slate-700">Progreso APK</span>
            <span className="font-mono text-slate-600 tabular-nums">
              {completedCount}/{totalChecklist}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
            <div
              className="h-full bg-teal-700 transition-transform origin-left duration-200"
              style={{transform: `scaleX(${progressPct / 100})`}}
            />
          </div>
        </div>

        {!confirmReset ? (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Restablecer valores</span>
          </button>
        ) : (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 space-y-2">
            <p className="text-xs text-amber-900 leading-snug">
              ¿Restaurar parámetros y desmarcar pasos?
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onResetAll();
                  setConfirmReset(false);
                }}
                className="flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 whitespace-nowrap"
              >
                Confirmar
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block sticky top-0 h-screen shrink-0">{content}</aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={onCloseMobile} aria-hidden="true" />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      ) : null}
    </>
  );
}
