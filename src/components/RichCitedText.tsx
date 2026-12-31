import React from 'react';
import { WorkspaceFile } from '../types/workspace';
import { AlertTriangle, FileSearch } from 'lucide-react';

interface RichCitedTextProps {
  text: string;
  files: WorkspaceFile[];
  onOpenCitation: (fileId: string, lineNumber: number) => void;
}

/**
 * Renders text containing strict provenance citations [[value|fileName|line|expr]]
 * and explicit unbacked conjectures {{CONJETURA: ...}}.
 * Zero saturated color chips: clean underlined ink/celeste inline citations.
 */
export const RichCitedText: React.FC<RichCitedTextProps> = ({ text, files, onOpenCitation }) => {
  const resolveFile = (nameHint: string): WorkspaceFile | undefined => {
    const clean = nameHint.trim().toLowerCase();
    return (
      files.find((f) => f.name.toLowerCase() === clean) ||
      files.find((f) => f.name.toLowerCase().includes(clean)) ||
      files.find((f) => f.id === nameHint.trim())
    );
  };

  const renderInline = (line: string, keyPrefix: string): React.ReactNode[] => {
    const tokenRegex = /(\[\[[^[\]]+\]\]|\{\{CONJETURA:[^}]+\}\}|\*\*[^*]+\*\*|`[^`]+`)/g;
    const parts = line.split(tokenRegex);

    return parts.map((part, idx) => {
      const k = `${keyPrefix}_${idx}`;
      if (part.startsWith('[[') && part.endsWith(']]')) {
        const inner = part.slice(2, -2);
        const [val, fileName = '', lineStr = '1', expr = 'resultado'] = inner.split('|');
        const lineNum = Math.max(1, parseInt(lineStr.replace(/[^\d]/g, ''), 10) || 1);
        const target = resolveFile(fileName);

        if (target) {
          return (
            <button
              key={k}
              type="button"
              onClick={() => onOpenCitation(target.id, lineNum)}
              title={`Procedencia verificada · ${target.name} · Línea ${lineNum} · ${expr} · SHA-256 ${target.sha256.slice(0, 12)}`}
              className="inline-flex items-baseline gap-1 mx-0.5 px-1 py-0 font-mono text-[12px] tabular-nums text-[#15130f] bg-[#f3f1e8] border-b-2 border-[#63b4db] hover:text-[#684d5e] hover:border-[#684d5e] transition-colors cursor-pointer"
            >
              <span>{val.trim()}</span>
              <span className="text-[10px] text-[#6a665e] inline-flex items-center gap-0.5">
                <FileSearch className="w-2.5 h-2.5 inline" />
                L{lineNum}
              </span>
            </button>
          );
        }

        return (
          <span
            key={k}
            title={`Archivo citado no localizado en el árbol: ${fileName}`}
            className="inline-flex items-baseline gap-1 mx-0.5 px-1 py-0 font-mono text-[12px] tabular-nums text-[#a0523a] border-b border-dashed border-[#a0523a]"
          >
            {val.trim()}
            <span className="text-[10px]">(no verificable acá)</span>
          </span>
        );
      }

      if (part.startsWith('{{CONJETURA:') && part.endsWith('}}')) {
        const inner = part.slice(12, -2).trim();
        return (
          <span
            key={k}
            title="Cifra o hipótesis sin respaldo de herramienta o archivo en el árbol"
            className="inline-flex items-center gap-1 mx-0.5 px-1.5 py-0.5 text-[12px] bg-[#f3f1e8] text-[#15130f] border border-[#a0523a]"
          >
            <AlertTriangle className="w-3 h-3 text-[#a0523a] shrink-0" />
            <span className="text-[10px] font-mono text-[#a0523a]">Conjetura:</span>
            <span>{inner}</span>
          </span>
        );
      }

      if (part.startsWith('**') && part.endsWith('**')) {
        return (
          <strong key={k} className="font-semibold text-[#15130f]">
            {part.slice(2, -2)}
          </strong>
        );
      }

      if (part.startsWith('`') && part.endsWith('`')) {
        return (
          <code key={k} className="px-1 py-0.5 font-mono text-[12px] bg-[#f3f1e8] text-[#15130f] border border-[#e2dfd5]">
            {part.slice(1, -1)}
          </code>
        );
      }

      return <React.Fragment key={k}>{part}</React.Fragment>;
    });
  };

  const lines = text.split('\n');

  return (
    <div className="space-y-1.5 text-[13.5px] leading-relaxed text-[#15130f]">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1.5" />;

        if (trimmed.startsWith('### ')) {
          return (
            <h4 key={idx} className="text-sm font-semibold text-[#15130f] pt-2">
              {renderInline(trimmed.slice(4), `h3_${idx}`)}
            </h4>
          );
        }
        if (trimmed.startsWith('## ')) {
          return (
            <h3 key={idx} className="font-display text-xs text-[#15130f] pt-2.5 border-b border-[#e2dfd5] pb-1">
              {renderInline(trimmed.slice(3), `h2_${idx}`)}
            </h3>
          );
        }
        if (trimmed.startsWith('# ')) {
          return (
            <h2 key={idx} className="font-display text-sm text-[#15130f] pt-2">
              {renderInline(trimmed.slice(2), `h1_${idx}`)}
            </h2>
          );
        }
        if (trimmed.startsWith('- ') || trimmed.startsWith('• ') || trimmed.startsWith('* ')) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="text-[#684d5e] mt-1 text-xs">–</span>
              <div className="flex-1">{renderInline(trimmed.slice(2), `li_${idx}`)}</div>
            </div>
          );
        }
        if (/^\d+\.\s/.test(trimmed)) {
          const m = trimmed.match(/^(\d+\.)\s(.*)$/);
          if (m) {
            return (
              <div key={idx} className="flex items-start gap-2 pl-1">
                <span className="font-mono text-xs text-[#684d5e] mt-0.5 tabular-nums">{m[1]}</span>
                <div className="flex-1">{renderInline(m[2], `ol_${idx}`)}</div>
              </div>
            );
          }
        }
        return <p key={idx}>{renderInline(line, `p_${idx}`)}</p>;
      })}
    </div>
  );
};
