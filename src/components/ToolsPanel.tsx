import React, { useMemo, useState } from 'react';
import { TOOL_CATALOG } from '../data/herramientas-catalogo';
import { herramientasOfrecidas } from '../lib/herramientas';
import { ToolCategory, ToolDefinition, WorkspaceFile } from '../types/workspace';
import { ToolRunPayload } from './Modals';
import {
  Atom,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Cpu,
  FlaskConical,
  Loader2,
  Play,
  RotateCcw,
} from 'lucide-react';

interface ToolsPanelProps {
  files: WorkspaceFile[];
  busyToolId: string | null;
  /** Cancela el cálculo en curso, si la herramienta lo admite (hoy: energías electrónicas). */
  onCancelTool?: () => void;
  onRunTool: (payload: ToolRunPayload) => Promise<void>;
  onOpenSmilesModal: (tool: ToolDefinition) => void;
  /** Abre el panel de solvatación (soluto, temperatura, solventes, cola y «Ordenar»). */
  onOpenSolvatacion?: () => void;
}

export const ToolsPanel: React.FC<ToolsPanelProps> = ({
  files,
  busyToolId,
  onCancelTool,
  onRunTool,
  onOpenSmilesModal,
  onOpenSolvatacion,
}) => {
  const [category, setCategory] = useState<ToolCategory>('chemistry');
  const [expandedToolId, setExpandedToolId] = useState<string | null>(null);

  // Per-tool editable prompt state
  const [prompts, setPrompts] = useState<Record<string, string>>({});
  const [ligandFileId, setLigandFileId] = useState('');

  const tools = useMemo(
    () => herramientasOfrecidas(TOOL_CATALOG).filter((t) => t.category === category),
    [category]
  );

  const ligandCandidates = useMemo(
    () => files.filter((f) => ['smiles', 'mol3d'].includes(f.kind)),
    [files]
  );

  const handleToggleTool = (tool: ToolDefinition) => {
    if (expandedToolId === tool.id) {
      setExpandedToolId(null);
      return;
    }
    setExpandedToolId(tool.id);
    setPrompts((prev) => (prev[tool.id] !== undefined ? prev : { ...prev, [tool.id]: tool.defaultPrompt }));
    setLigandFileId(
      ligandCandidates.find((f) => f.selectedForContext)?.id || ligandCandidates[0]?.id || ''
    );
  };

  const renderToolInputs = (tool: ToolDefinition) => {
    const needsLigand = ['geometry_3d', 'minimize', 'electronic', 'descriptors'].includes(tool.id);
    if (!needsLigand) return null;

    return (
      <div className="space-y-2 pt-1">
        <div>
          <label className="block text-[11px] text-[#6a665e] mb-1">Ligando</label>
          <select
            value={ligandFileId}
            onChange={(e) => setLigandFileId(e.target.value)}
            className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2 py-1.5 text-[11px] text-[#15130f] font-mono focus:outline-none focus:border-[#684d5e]"
          >
            {ligandCandidates.length === 0 && <option value="">Sin ligandos</option>}
            {ligandCandidates.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>
      </div>
    );
  };

  return (
    <aside className="flex flex-col h-full bg-[#ffffff] border-l border-[#e2dfd5] min-w-0">
      <div className="px-3.5 py-3 border-b border-[#e2dfd5] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-xs text-[#15130f]">Herramientas</h2>
        </div>

        <div className="grid grid-cols-2 gap-1 bg-[#f3f1e8] p-1 border border-[#e2dfd5]">
          <button
            type="button"
            onClick={() => {
              setCategory('chemistry');
              setExpandedToolId(null);
            }}
            className={`flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs transition-colors whitespace-nowrap ${
              category === 'chemistry'
                ? 'bg-[#ffffff] text-[#684d5e] font-semibold border border-[#e2dfd5]'
                : 'text-[#6a665e] hover:text-[#15130f] border border-transparent'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5 shrink-0" />
            Química
          </button>
          <button
            type="button"
            onClick={() => {
              setCategory('notebook');
              setExpandedToolId(null);
            }}
            className={`flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs transition-colors whitespace-nowrap ${
              category === 'notebook'
                ? 'bg-[#ffffff] text-[#684d5e] font-semibold border border-[#e2dfd5]'
                : 'text-[#6a665e] hover:text-[#15130f] border border-transparent'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            Cuaderno
          </button>
        </div>
      </div>

      {/* Minimalist tools list: only tool name when collapsed; description + editable prompt + launch inline on expand */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#e2dfd5]">
        {tools.map((tool) => {
          const isExpanded = expandedToolId === tool.id;
          const isBusy = busyToolId === tool.id;
          const currentPrompt = prompts[tool.id] ?? tool.defaultPrompt;

          return (
            <div key={tool.id} className={isExpanded ? 'bg-[#f3f1e8]' : ''}>
              <button
                type="button"
                onClick={() => handleToggleTool(tool)}
                className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                  isExpanded ? 'text-[#684d5e]' : 'hover:bg-[#f3f1e8]/70'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {tool.category === 'chemistry' ? (
                    <Atom className="w-3.5 h-3.5 text-[#6a665e] shrink-0" />
                  ) : (
                    <Cpu className="w-3.5 h-3.5 text-[#6a665e] shrink-0" />
                  )}
                  <span
                    className={`text-xs truncate ${
                      isExpanded ? 'font-semibold text-[#684d5e]' : 'text-[#15130f]'
                    }`}
                  >
                    {tool.name}
                  </span>
                </div>
                {isBusy ? (
                  <Loader2 className="w-3.5 h-3.5 text-[#684d5e] animate-spin shrink-0" />
                ) : isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 text-[#684d5e] shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-[#6a665e] shrink-0" />
                )}
              </button>

              {isExpanded && (
                <div className="px-3.5 pb-3.5 pt-1.5 space-y-2.5 border-t border-[#d8d5cc]">
                  <p className="text-[11px] text-[#6a665e] leading-relaxed">{tool.shortDesc}</p>

                  {tool.id === 'solvation' || tool.id === 'solvent_order' ? (
                    <button
                      type="button"
                      disabled={!onOpenSolvatacion}
                      onClick={() => onOpenSolvatacion?.()}
                      className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-50 transition-colors"
                    >
                      <Play className="w-3 h-3" />
                      Abrir panel de solvatación
                    </button>
                  ) : tool.id === 'draw_smiles' ? (
                    <button
                      type="button"
                      disabled={Boolean(busyToolId)}
                      onClick={() => onOpenSmilesModal(tool)}
                      className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-50 transition-colors"
                    >
                      <Play className="w-3 h-3" />
                      Abrir editor 2D / SMILES
                    </button>
                  ) : (
                    <>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] text-[#6a665e]">Encargo editable</label>
                          <button
                            type="button"
                            onClick={() =>
                              setPrompts((prev) => ({ ...prev, [tool.id]: tool.defaultPrompt }))
                            }
                            title="Restaurar prompt por defecto"
                            className="inline-flex items-center gap-1 text-[11px] text-[#6a665e] hover:text-[#684d5e]"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            Restaurar
                          </button>
                        </div>
                        <textarea
                          rows={3}
                          value={currentPrompt}
                          onChange={(e) =>
                            setPrompts((prev) => ({ ...prev, [tool.id]: e.target.value }))
                          }
                          className="w-full bg-[#ffffff] border border-[#e2dfd5] p-2 text-[11px] text-[#15130f] leading-relaxed focus:outline-none focus:border-[#684d5e]"
                        />
                      </div>

                      {renderToolInputs(tool)}

                      <button
                        type="button"
                        disabled={Boolean(busyToolId)}
                        onClick={() =>
                          void onRunTool({
                            tool,
                            prompt: currentPrompt,
                            ligandFileId,
                          })
                        }
                        className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-50 transition-colors"
                      >
                        {isBusy ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Ejecutando...
                          </>
                        ) : (
                          <>
                            <Play className="w-3 h-3" />
                            Ejecutar
                          </>
                        )}
                      </button>
                      {isBusy && tool.id === 'electronic' && onCancelTool && (
                        <button
                          type="button"
                          onClick={onCancelTool}
                          className="w-full px-3 py-1.5 text-xs font-medium border border-[#a0523a] text-[#a0523a] hover:bg-[#fbf3ef] transition-colors"
                        >
                          Cancelar cálculo
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
};
