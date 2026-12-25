import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyToClipboard } from '../utils/crypto';

interface CodeBlockProps {
  title?: string;
  code: string;
  language?: string;
  className?: string;
}

export function CodeBlock({ title, code, language, className = '' }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className={`bg-slate-950 rounded-xl overflow-hidden border border-slate-800 ${className}`}>
      {(title || language) && (
        <div className="flex items-center justify-between gap-4 px-4 py-2.5 border-b border-slate-800/80 bg-slate-900/60">
          <div className="flex items-center gap-2 text-xs text-slate-400 font-mono min-w-0">
            {title && <span className="truncate text-slate-300">{title}</span>}
            {title && language && <span aria-hidden="true">·</span>}
            {language && <span className="lowercase">{language}</span>}
          </div>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                Tersalin
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Salin
              </>
            )}
          </button>
        </div>
      )}
      <div className="relative">
        {!title && !language && (
          <button
            type="button"
            onClick={handleCopy}
            className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/90 hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Tersalin' : 'Salin'}
          </button>
        )}
        <pre className="p-4 overflow-x-auto text-[13px] leading-relaxed font-mono text-slate-100">
          <code>{code}</code>
        </pre>
      </div>
    </div>
  );
}
