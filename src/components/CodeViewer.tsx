import {useState} from 'react';
import {Check, Copy, Download} from 'lucide-react';
import {copyTextToClipboard, downloadTextFile} from '../utils/download';

interface CodeViewerProps {
  title: string;
  content: string;
  filename?: string;
  languageLabel?: string;
  description?: string;
  showLineNumbers?: boolean;
  compact?: boolean;
}

export function CodeViewer({
  title,
  content,
  filename,
  languageLabel,
  description,
  showLineNumbers = true,
  compact = false,
}: CodeViewerProps) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  const lines = content.replace(/\n$/, '').split('\n');

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(content);
    if (ok) {
      setCopyError(false);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      setCopyError(true);
      window.setTimeout(() => setCopyError(false), 2500);
    }
  };

  const handleDownload = () => {
    if (!filename) return;
    downloadTextFile(filename, content);
  };

  return (
    <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 bg-slate-50/70">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <span className="font-mono truncate">{title}</span>
            {languageLabel ? (
              <>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs font-normal text-slate-500 whitespace-nowrap">
                  {languageLabel}
                </span>
              </>
            ) : null}
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="text-xs font-normal text-slate-500 tabular-nums whitespace-nowrap">
              {lines.length} {lines.length === 1 ? 'línea' : 'líneas'}
            </span>
          </div>
          {description ? (
            <p className="mt-0.5 text-xs text-slate-600">{description}</p>
          ) : null}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            aria-label={`Copiar ${title}`}
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                <span className="text-teal-800">Copiado</span>
              </>
            ) : copyError ? (
              <span className="text-red-700">No se pudo copiar</span>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Copiar</span>
              </>
            )}
          </button>

          {filename ? (
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              aria-label={`Descargar ${filename}`}
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Descargar</span>
            </button>
          ) : null}
        </div>
      </div>

      <div
        className={`code-scroll overflow-x-auto bg-slate-900 text-slate-100 ${
          compact ? 'max-h-72 overflow-y-auto' : 'max-h-[32rem] overflow-y-auto'
        }`}
      >
        <pre className="p-4 text-[13px] leading-6 font-mono m-0">
          <code>
            {lines.map((line, index) => (
              <span key={index} className="flex">
                {showLineNumbers ? (
                  <span
                    aria-hidden="true"
                    className="select-none w-9 pr-4 text-right text-slate-500 tabular-nums shrink-0"
                  >
                    {index + 1}
                  </span>
                ) : null}
                <span className="whitespace-pre flex-1">
                  {line === '' ? ' ' : line}
                </span>
              </span>
            ))}
          </code>
        </pre>
      </div>
    </section>
  );
}
