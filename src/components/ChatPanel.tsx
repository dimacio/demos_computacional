import React, { useEffect, useRef, useState } from 'react';
import { ChatMessage, WorkspaceFile } from '../types/workspace';
import { RichCitedText } from './RichCitedText';
import { Send, Loader2, AlertCircle, Wrench, FileSearch, Eraser } from 'lucide-react';

interface ChatPanelProps {
  messages: ChatMessage[];
  files: WorkspaceFile[];
  isSending: boolean;
  error: string | null;
  onSendMessage: (text: string) => void;
  onOpenCitation: (fileId: string, lineNumber: number) => void;
  onClearChat: () => void;
}

const STARTER_PROMPTS = [
  '¿Cuál es el clogP, TPSA y refractividad del ligando que tengo tildado?',
  '¿Cumple los criterios de Lipinski? Citá la línea exacta de cada cifra.',
  'Generá la geometría 3D del ligando y contame cuánto bajó la energía MMFF94.',
];

export const ChatPanel: React.FC<ChatPanelProps> = ({
  messages,
  files,
  isSending,
  error,
  onSendMessage,
  onOpenCitation,
  onClearChat,
}) => {
  const [draft, setDraft] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const selectedFiles = files.filter((f) => f.selectedForContext);
  const flaggedSelected = selectedFiles.filter((f) => f.audit.verdict === 'rechaza');

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isSending]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || isSending) return;
    setDraft('');
    onSendMessage(text);
  };

  return (
    <div className="flex flex-col h-full bg-[#f3f1e8] min-w-0">
      {/* Quiet context summary strip */}
      <div className="px-5 py-2 border-b border-[#e2dfd5] bg-[#f3f1e8] flex items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 min-w-0 text-[#6a665e]">
          <span className="font-mono tabular-nums text-[#15130f] shrink-0">
            {selectedFiles.length} fuente{selectedFiles.length === 1 ? '' : 's'} en contexto
          </span>
          {flaggedSelected.length > 0 && (
            <>
              <span className="text-[#d8d5cc]">·</span>
              <span className="text-[#a0523a] truncate">
                {flaggedSelected.length} con discrepancia de auditoría
              </span>
            </>
          )}
          {selectedFiles.length === 0 && (
            <>
              <span className="text-[#d8d5cc]">·</span>
              <span className="text-[#a0523a] truncate">
                Marcá casillas en Archivos para dar contexto al chat
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onClearChat}
          title="Limpiar conversación"
          className="flex items-center gap-1 text-[11px] text-[#6a665e] hover:text-[#684d5e] transition-colors shrink-0"
        >
          <Eraser className="w-3.5 h-3.5" />
          Limpiar
        </button>
      </div>

      {/* Messages feed */}
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`space-y-1.5 ${
              msg.role === 'user' ? 'ml-auto max-w-[82%]' : 'max-w-[94%]'
            }`}
          >
            <div className="flex items-center gap-2 text-[11px] text-[#6a665e]">
              <span className={msg.role === 'user' ? 'text-[#15130f] font-medium' : 'text-[#684d5e] font-medium'}>
                {msg.role === 'user' ? 'Investigador' : 'Coordinador IA'}
              </span>
              <span className="text-[#d8d5cc]">·</span>
              <span className="font-mono tabular-nums">
                {new Date(msg.createdAt).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}
              </span>
              {msg.contextFileNames.length > 0 && msg.role === 'user' && (
                <>
                  <span className="text-[#d8d5cc]">·</span>
                  <span className="truncate max-w-[260px]">
                    {msg.contextFileNames.length} fuentes en contexto
                  </span>
                </>
              )}
            </div>

            <div
              className={`p-4 border ${
                msg.role === 'user'
                  ? 'bg-[#ffffff] border-[#d8d5cc] text-[#15130f]'
                  : 'bg-[#ffffff] border-[#e2dfd5] text-[#15130f]'
              }`}
            >
              {/* Local tool invocation traces */}
              {msg.toolTraces && msg.toolTraces.length > 0 && (
                <div className="mb-3 pb-2.5 border-b border-[#e2dfd5] space-y-1.5">
                  <div className="text-[11px] text-[#6a665e] flex items-center gap-1.5">
                    <Wrench className="w-3 h-3 text-[#684d5e]" />
                    <span>Herramientas ejecutadas localmente</span>
                  </div>
                  {msg.toolTraces.map((trace, idx) => (
                    <div
                      key={`${trace.toolName}_${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 bg-[#f3f1e8] border border-[#e2dfd5] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-medium text-[#15130f]">{trace.label}</span>
                        <span className="text-[#d8d5cc]">·</span>
                        <span className={trace.status === 'ok' ? 'text-[#6a665e]' : 'text-[#a0523a]'}>
                          {trace.summary}
                        </span>
                      </div>
                      {trace.outputFileId && trace.outputFileName && (
                        <button
                          type="button"
                          onClick={() => onOpenCitation(trace.outputFileId!, 1)}
                          className="inline-flex items-center gap-1 font-mono text-[#684d5e] border-b border-[#63b4db] hover:text-[#15130f] shrink-0"
                        >
                          <FileSearch className="w-3 h-3" />
                          {trace.outputFileName}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <RichCitedText text={msg.content} files={files} onOpenCitation={onOpenCitation} />
            </div>
          </div>
        ))}

        {isSending && (
          <div className="flex items-center gap-2 text-xs text-[#684d5e] bg-[#ffffff] border border-[#e2dfd5] px-3.5 py-2.5 w-fit">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Analizando fuentes seleccionadas y verificando herramientas locales...</span>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 text-xs text-[#a0523a] bg-[#ffffff] border border-[#a0523a] px-3.5 py-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#a0523a]" />
            <div>
              <div className="font-medium">Error al coordinar respuesta</div>
              <div className="mt-0.5 text-[#15130f]">{error}</div>
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Starter prompts + Composer */}
      <div className="p-4 border-t border-[#e2dfd5] bg-[#ffffff] space-y-2.5">
        {messages.length <= 2 && (
          <div className="flex flex-wrap gap-1.5">
            {STARTER_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={isSending}
                onClick={() => onSendMessage(q)}
                className="text-left text-[11px] px-2.5 py-1 bg-[#f3f1e8] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] hover:text-[#684d5e] transition-colors"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex items-end gap-2">
          <textarea
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
            placeholder="Preguntá sobre las fuentes marcadas (ej. «¿qué le falta para llegar al brazo 162–167?» o «calculá clogP»)..."
            className="flex-1 resize-none bg-[#f3f1e8] border border-[#e2dfd5] px-3 py-2 text-xs text-[#15130f] placeholder:text-[#6a665e] focus:outline-none focus:border-[#684d5e]"
          />
          <button
            type="submit"
            disabled={isSending || !draft.trim()}
            className="px-4 py-2.5 bg-[#684d5e] text-white text-xs font-medium hover:bg-[#553e4c] disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            Enviar
          </button>
        </form>
      </div>
    </div>
  );
};
