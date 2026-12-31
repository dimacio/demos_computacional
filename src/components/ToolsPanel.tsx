import React, { useMemo, useState } from 'react';
import { TOOL_CATALOG } from '../data/tpCampaign';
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
  Server,
  Sparkles,
} from 'lucide-react';

interface ToolsPanelProps {
  files: WorkspaceFile[];
  busyToolId: string | null;
  /** Cancela el cálculo en curso, si la herramienta lo admite (hoy: energías electrónicas). */
  onCancelTool?: () => void;
  onRunTool: (payload: ToolRunPayload) => Promise<void>;
  onOpenSmilesModal: (tool: ToolDefinition) => void;
}

export const ToolsPanel: React.FC<ToolsPanelProps> = ({
  files,
  busyToolId,
  onCancelTool,
  onRunTool,
  onOpenSmilesModal,
}) => {
  const [category, setCategory] = useState<ToolCategory>('chemistry');
  const [expandedToolId, setExpandedToolId] = useState<string | null>(null);

  // Per-tool editable prompt state
  const [prompts, setPrompts] = useState<Record<string, string>>({});
  const [ligandFileId, setLigandFileId] = useState('');
  const [receptorFileId, setReceptorFileId] = useState('');
  const [boxFileId, setBoxFileId] = useState('');
  const [dlgFileId, setDlgFileId] = useState('');
  const [nullDlgFileId, setNullDlgFileId] = useState('');
  const [chargeModel, setChargeModel] = useState<'Gasteiger' | 'Mulliken'>('Gasteiger');
  const [exhaustiveness, setExhaustiveness] = useState(8);
  const [useRawRmsdTable, setUseRawRmsdTable] = useState(false);

  const tools = useMemo(() => TOOL_CATALOG.filter((t) => t.category === category), [category]);

  const ligandCandidates = useMemo(
    () => files.filter((f) => ['smiles', 'mol3d', 'pdbqt'].includes(f.kind)),
    [files]
  );
  const receptorCandidates = useMemo(() => files.filter((f) => f.kind === 'pdb'), [files]);
  const boxCandidates = useMemo(() => files.filter((f) => f.kind === 'box'), [files]);
  const dlgCandidates = useMemo(() => files.filter((f) => f.kind === 'dlg'), [files]);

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
    setReceptorFileId(
      receptorCandidates.find((f) => f.selectedForContext)?.id || receptorCandidates[0]?.id || ''
    );
    setBoxFileId(
      boxCandidates.find((f) => f.name.includes('activo'))?.id || boxCandidates[0]?.id || ''
    );
    setDlgFileId(
      dlgCandidates.find((f) => f.name.includes('activo'))?.id || dlgCandidates[0]?.id || ''
    );
    setNullDlgFileId(
      dlgCandidates.find((f) => f.name.includes('nulo') || f.name.includes('null'))?.id ||
        dlgCandidates[1]?.id ||
        dlgCandidates[0]?.id ||
        ''
    );
    setChargeModel('Gasteiger');
    setUseRawRmsdTable(false);
  };

  const renderToolInputs = (tool: ToolDefinition) => {
    const needsLigand = [
      'geometry_3d',
      'minimize',
      'electronic',
      'descriptors',
      'prepare_pdbqt',
      'docking',
      'propose_modifications',
    ].includes(tool.id);
    const needsReceptor = [
      'docking',
      'interactions',
      'contact_map',
      'view_site',
      'view_boxes',
      'external_md',
      'external_mmgbsa',
    ].includes(tool.id);
    const needsBox = tool.id === 'docking';
    const needsDlg = [
      'read_results',
      'interactions',
      'contact_map',
      'view_site',
      'compare_null',
      'propose_modifications',
      'external_md',
      'external_mmgbsa',
    ].includes(tool.id);
    const needsNullDlg = tool.id === 'compare_null';

    if (!needsLigand && !needsReceptor && !needsBox && !needsDlg && tool.id !== 'prepare_pdbqt') {
      return null;
    }

    return (
      <div className="space-y-2 pt-1">
        {needsLigand && (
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
        )}

        {needsReceptor && (
          <div>
            <label className="block text-[11px] text-[#6a665e] mb-1">Receptor (.pdb)</label>
            <select
              value={receptorFileId}
              onChange={(e) => setReceptorFileId(e.target.value)}
              className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2 py-1.5 text-[11px] text-[#15130f] font-mono focus:outline-none focus:border-[#684d5e]"
            >
              {receptorCandidates.length === 0 && <option value="">Sin receptores PDB</option>}
              {receptorCandidates.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {needsBox && (
          <div>
            <label className="block text-[11px] text-[#6a665e] mb-1">Caja de docking</label>
            <select
              value={boxFileId}
              onChange={(e) => setBoxFileId(e.target.value)}
              className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2 py-1.5 text-[11px] text-[#15130f] font-mono focus:outline-none focus:border-[#684d5e]"
            >
              {boxCandidates.length === 0 && <option value="">Sin cajas</option>}
              {boxCandidates.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {tool.id === 'docking' && (
          <div>
            <label className="block text-[11px] text-[#6a665e] mb-1">Exhaustividad</label>
            <input
              type="number"
              min={4}
              max={16}
              value={exhaustiveness}
              onChange={(e) => setExhaustiveness(Number(e.target.value) || 8)}
              className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2 py-1.5 text-[11px] font-mono tabular-nums text-[#15130f] focus:outline-none focus:border-[#684d5e]"
            />
          </div>
        )}

        {tool.id === 'prepare_pdbqt' && (
          <div>
            <label className="block text-[11px] text-[#6a665e] mb-1">Modelo de cargas</label>
            <select
              value={chargeModel}
              onChange={(e) => setChargeModel(e.target.value as 'Gasteiger' | 'Mulliken')}
              className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2 py-1.5 text-[11px] text-[#15130f] font-mono focus:outline-none focus:border-[#684d5e]"
            >
              <option value="Gasteiger">Gasteiger</option>
              <option value="Mulliken">Mulliken</option>
            </select>
          </div>
        )}

        {needsDlg && (
          <div>
            <label className="block text-[11px] text-[#6a665e] mb-1">
              {needsNullDlg ? 'Docking sitio activo (.dlg)' : 'Archivo de docking (.dlg)'}
            </label>
            <select
              value={dlgFileId}
              onChange={(e) => setDlgFileId(e.target.value)}
              className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2 py-1.5 text-[11px] text-[#15130f] font-mono focus:outline-none focus:border-[#684d5e]"
            >
              {dlgCandidates.length === 0 && <option value="">Sin archivos .dlg</option>}
              {dlgCandidates.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {tool.id === 'read_results' && (
          <label className="flex items-start gap-2 pt-1 text-[11px] text-[#6a665e] cursor-pointer">
            <input
              type="checkbox"
              checked={useRawRmsdTable}
              onChange={(e) => setUseRawRmsdTable(e.target.checked)}
              className="mt-0.5 accent-[#684d5e]"
            />
            <span>Conservar RMSD TABLE original sin reagrupar a 1,0 Å (si el .dlg usa 2,0 Å)</span>
          </label>
        )}

        {needsNullDlg && (
          <div>
            <label className="block text-[11px] text-[#6a665e] mb-1">Docking control nulo (.dlg)</label>
            <select
              value={nullDlgFileId}
              onChange={(e) => setNullDlgFileId(e.target.value)}
              className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2 py-1.5 text-[11px] text-[#15130f] font-mono focus:outline-none focus:border-[#684d5e]"
            >
              {dlgCandidates.length === 0 && <option value="">Sin archivos .dlg</option>}
              {dlgCandidates.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
        )}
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
          const isHighlight = tool.id === 'propose_modifications';
          const isExternal = tool.executionMode === 'external_orchestration';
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
                  {isHighlight ? (
                    <Sparkles className="w-3.5 h-3.5 text-[#684d5e] shrink-0" />
                  ) : isExternal ? (
                    <Server className="w-3.5 h-3.5 text-[#6a665e] shrink-0" />
                  ) : tool.category === 'chemistry' ? (
                    <Atom className="w-3.5 h-3.5 text-[#6a665e] shrink-0" />
                  ) : (
                    <Cpu className="w-3.5 h-3.5 text-[#6a665e] shrink-0" />
                  )}
                  <span
                    className={`text-xs truncate ${
                      isExpanded
                        ? 'font-semibold text-[#684d5e]'
                        : isExternal
                        ? 'text-[#6a665e]'
                        : 'text-[#15130f]'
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

                  {tool.id === 'draw_smiles' || tool.id === 'define_box' ? (
                    <button
                      type="button"
                      disabled={Boolean(busyToolId)}
                      onClick={() => onOpenSmilesModal(tool)}
                      className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-50 transition-colors"
                    >
                      <Play className="w-3 h-3" />
                      {tool.id === 'define_box' ? 'Configurar caja (Interlock #3)' : 'Abrir editor 2D / SMILES'}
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
                            receptorFileId,
                            boxFileId,
                            dlgFileId,
                            nullDlgFileId,
                            chargeModel,
                            exhaustiveness,
                            useRawRmsdTable,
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
