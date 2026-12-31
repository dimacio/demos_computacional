import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Campaign, ToolDefinition, WorkspaceFile } from '../types/workspace';
import { SmilesBuilder2D } from './SmilesBuilder2D';
import { bytesToText } from '../lib/provenance';
import { extractSmilesFromText } from '../lib/chemistry';
import {
  X,
  Play,
  Loader2,
  Globe,
  FolderArchive,
  Plus,
  Download,
  Upload,
  RotateCcw,
} from 'lucide-react';

export interface ToolRunPayload {
  tool: ToolDefinition;
  prompt: string;
  ligandFileId?: string;
  smilesName?: string;
  smilesValue?: string;
}

interface ToolPromptModalProps {
  tool: ToolDefinition | null;
  files: WorkspaceFile[];
  onClose: () => void;
  onRun: (payload: ToolRunPayload) => Promise<void>;
}

function extractSmilesFromWorkspaceFile(file?: WorkspaceFile): string {
  if (!file) return '';
  const text = bytesToText(file.bytes);
  if (file.kind === 'smiles') return extractSmilesFromText(text);
  const remarkMatch = text.match(/REMARK\s+SMILES\s*=\s*(\S+)/i);
  if (remarkMatch) return remarkMatch[1].trim();
  const molMatch = text.match(/>\s*<SMILES>\s*\r?\n([^\r\n]+)/i);
  if (molMatch) return molMatch[1].trim();
  return '';
}

export const ToolPromptModal: React.FC<ToolPromptModalProps> = ({
  tool,
  files,
  onClose,
  onRun,
}) => {
  const [prompt, setPrompt] = useState('');
  const [ligandFileId, setLigandFileId] = useState('');
  const [running, setRunning] = useState(false);

  const ligandCandidates = files.filter((f) => ['smiles', 'mol3d'].includes(f.kind));

  useEffect(() => {
    if (!tool) return;
    setPrompt(tool.defaultPrompt);
    setLigandFileId(
      ligandCandidates.find((f) => f.selectedForContext)?.id || ligandCandidates[0]?.id || ''
    );
  }, [tool]);

  const selectedLigandFile = useMemo(
    () => files.find((f) => f.id === ligandFileId),
    [files, ligandFileId]
  );
  const selectedLigandSmiles = useMemo(
    () => extractSmilesFromWorkspaceFile(selectedLigandFile),
    [selectedLigandFile]
  );

  if (!tool) return null;

  const needsLigand = ['geometry_3d', 'minimize', 'electronic', 'descriptors'].includes(tool.id);
  const isDrawSmiles = tool.id === 'draw_smiles';

  const handleLaunch = async (extra?: { smilesName?: string; smilesValue?: string }) => {
    setRunning(true);
    try {
      await onRun({ tool, prompt, ligandFileId, ...extra });
      onClose();
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#15130f]/40 p-4">
      <div className="w-full max-w-2xl bg-[#ffffff] border border-[#d8d5cc] max-h-[92vh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-[#e2dfd5] flex items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-xs text-[#15130f]">{tool.name}</h3>
            <p className="text-xs text-[#6a665e] mt-1">{tool.shortDesc}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#6a665e] hover:text-[#15130f] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-[#15130f]">
                Encargo / Prompt de la herramienta (editable antes de lanzar)
              </label>
              <button
                type="button"
                onClick={() => setPrompt(tool.defaultPrompt)}
                className="text-[11px] text-[#6a665e] hover:text-[#684d5e] transition-colors"
              >
                Restaurar prompt
              </button>
            </div>
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full bg-[#f3f1e8] border border-[#e2dfd5] p-3 text-xs text-[#15130f] leading-relaxed focus:outline-none focus:border-[#684d5e]"
            />
            <div className="text-[11px] text-[#6a665e]">
              Este encargo quedará registrado en la procedencia del archivo generado ({tool.outputHint}).
            </div>
          </div>

          {isDrawSmiles ? (
            <SmilesBuilder2D
              onSave={(name, smiles) => {
                void handleLaunch({ smilesName: name, smilesValue: smiles });
              }}
            />
          ) : (
            needsLigand && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs text-[#6a665e] mb-1">Archivo de ligando</label>
                  <select
                    value={ligandFileId}
                    onChange={(e) => setLigandFileId(e.target.value)}
                    className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2.5 py-2 text-xs text-[#15130f] font-mono focus:outline-none focus:border-[#684d5e]"
                  >
                    {ligandCandidates.length === 0 && <option value="">Sin ligandos en el árbol</option>}
                    {ligandCandidates.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({f.sha256.slice(0, 6)})
                      </option>
                    ))}
                  </select>
                  {selectedLigandSmiles && (
                    <div className="text-[11px] text-[#6a665e] mt-1 font-mono break-all">
                      SMILES: {selectedLigandSmiles}
                    </div>
                  )}
                </div>
              </div>
            )
          )}

          {tool.category === 'notebook' && (
            <div className="bg-[#f3f1e8] border border-[#e2dfd5] p-3 text-xs text-[#6a665e]">
              Esta herramienta de cuaderno leerá exclusivamente los{' '}
              <span className="font-mono text-[#15130f] tabular-nums">
                {files.filter((f) => f.selectedForContext).length}
              </span>{' '}
              archivos marcados con casilla en el árbol izquierdo y depositará el documento generado como una nueva fuente citable.
            </div>
          )}
        </div>

        {!isDrawSmiles && (
          <div className="px-5 py-3 border-t border-[#e2dfd5] bg-[#f3f1e8] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs text-[#6a665e] hover:text-[#15130f] transition-colors"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={running}
              onClick={() => void handleLaunch()}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40 transition-colors"
            >
              {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              {running ? 'Ejecutando...' : 'Lanzar herramienta'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

interface PublicDbModalProps {
  open: boolean;
  onClose: () => void;
  onFetchPdb: (pdbId: string) => Promise<void>;
  onFetchPubChem: (query: string) => Promise<void>;
}

export const PublicDbModal: React.FC<PublicDbModalProps> = ({
  open,
  onClose,
  onFetchPdb,
  onFetchPubChem,
}) => {
  const [source, setSource] = useState<'pdb' | 'pubchem'>('pdb');
  const [query, setQuery] = useState('6LU7');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setLoading(true);
    setError(null);
    try {
      if (source === 'pdb') await onFetchPdb(query.trim());
      else await onFetchPubChem(query.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error en la descarga.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#15130f]/40 p-4">
      <div className="w-full max-w-md bg-[#ffffff] border border-[#d8d5cc]">
        <div className="px-5 py-3.5 border-b border-[#e2dfd5] flex items-center justify-between">
          <div className="flex items-center gap-2 font-display text-xs text-[#15130f]">
            <Globe className="w-4 h-4 text-[#684d5e]" />
            Base pública
          </div>
          <button type="button" onClick={onClose} className="text-[#6a665e] hover:text-[#15130f]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-1 bg-[#f3f1e8] p-1 border border-[#e2dfd5]">
            <button
              type="button"
              onClick={() => {
                setSource('pdb');
                setQuery('6LU7');
                setError(null);
              }}
              className={`py-1.5 text-xs transition-colors ${
                source === 'pdb'
                  ? 'bg-[#ffffff] text-[#684d5e] font-semibold border border-[#e2dfd5]'
                  : 'text-[#6a665e] hover:text-[#15130f] border border-transparent'
              }`}
            >
              RCSB PDB (Receptor)
            </button>
            <button
              type="button"
              onClick={() => {
                setSource('pubchem');
                setQuery('nirmatrelvir');
                setError(null);
              }}
              className={`py-1.5 text-xs transition-colors ${
                source === 'pubchem'
                  ? 'bg-[#ffffff] text-[#684d5e] font-semibold border border-[#e2dfd5]'
                  : 'text-[#6a665e] hover:text-[#15130f] border border-transparent'
              }`}
            >
              PubChem (Ligando)
            </button>
          </div>

          <div>
            <label className="block text-xs text-[#15130f] mb-1.5">
              {source === 'pdb' ? 'Código PDB (4 caracteres)' : 'Nombre del compuesto o CID de PubChem'}
            </label>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={source === 'pdb' ? 'ej. 6LU7, 7BQY, 1HSG' : 'ej. nirmatrelvir, ibuprofen, 2244'}
              className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-3 py-2 text-xs font-mono text-[#15130f] focus:outline-none focus:border-[#684d5e]"
            />
            <p className="text-[11px] text-[#6a665e] mt-1.5">
              El archivo se guarda byte a byte con su URL oficial y SHA-256 en el árbol de la izquierda.
            </p>
          </div>

          {error && (
            <div className="text-xs text-[#a0523a] bg-[#f3f1e8] border border-[#a0523a] px-3 py-2">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 text-xs text-[#6a665e] hover:text-[#15130f]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={loading || !query.trim()}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40"
            >
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Descargar al árbol
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface CampaignModalProps {
  open: boolean;
  campaigns: Campaign[];
  activeCampaign: Campaign;
  onClose: () => void;
  onSwitchCampaign: (id: string) => void;
  onCreateEmptyCampaign: (name: string) => void;
  onResetTpCampaign: () => void;
  onExportCampaign: () => void;
  onImportCampaign: (file: File) => Promise<void>;
}

export const CampaignModal: React.FC<CampaignModalProps> = ({
  open,
  campaigns,
  activeCampaign,
  onClose,
  onSwitchCampaign,
  onCreateEmptyCampaign,
  onResetTpCampaign,
  onExportCampaign,
  onImportCampaign,
}) => {
  const [newName, setNewName] = useState('');
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#15130f]/40 p-4">
      <div className="w-full max-w-xl bg-[#ffffff] border border-[#d8d5cc]">
        <div className="px-5 py-3.5 border-b border-[#e2dfd5] flex items-center justify-between">
          <div className="flex items-center gap-2 font-display text-xs text-[#15130f]">
            <FolderArchive className="w-4 h-4 text-[#684d5e]" />
            Campañas locales
          </div>
          <button type="button" onClick={onClose} className="text-[#6a665e] hover:text-[#15130f]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[80vh] overflow-y-auto">
          <p className="text-xs text-[#6a665e] leading-relaxed">
            Todo se guarda localmente en tu navegador (IndexedDB, byte a byte) para retomar cualquier campaña semanas después sin perder hashes ni citas. También podés exportar o importar un paquete completo.
          </p>

          <div className="space-y-2">
            <div className="text-xs font-medium text-[#15130f]">Campañas guardadas en esta máquina</div>
            <div className="border border-[#e2dfd5] divide-y divide-[#e2dfd5]">
              {campaigns.map((c) => {
                const isCurrent = c.id === activeCampaign.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      onSwitchCampaign(c.id);
                      onClose();
                    }}
                    className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                      isCurrent ? 'bg-[#f3f1e8]' : 'hover:bg-[#f3f1e8]/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className={`text-xs truncate ${isCurrent ? 'font-semibold text-[#684d5e]' : 'text-[#15130f]'}`}>
                        {c.name}
                      </div>
                      <div className="text-[11px] text-[#6a665e] font-mono tabular-nums mt-0.5">
                        {c.files.length} archivos · {c.messages.length} mensajes ·{' '}
                        {new Date(c.updatedAt).toLocaleDateString('es-AR')}
                      </div>
                    </div>
                    {isCurrent && <span className="text-[11px] font-mono text-[#684d5e] shrink-0">Activa</span>}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-[#15130f]">Nueva campaña vacía</div>
            <div className="flex gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Ej. Serie inhibidores kinasa — Mayo 2026"
                className="flex-1 bg-[#f3f1e8] border border-[#e2dfd5] px-3 py-2 text-xs text-[#15130f] placeholder:text-[#6a665e] focus:outline-none focus:border-[#684d5e]"
              />
              <button
                type="button"
                disabled={!newName.trim()}
                onClick={() => {
                  onCreateEmptyCampaign(newName.trim());
                  setNewName('');
                  onClose();
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#f3f1e8] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] disabled:opacity-40 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Crear
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-[#e2dfd5] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onExportCampaign}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Exportar paquete (.ligando.json)
              </button>

              <input
                ref={importInputRef}
                type="file"
                accept=".json,.ligando.json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    await onImportCampaign(file);
                    setImportStatus('Campaña importada y verificada byte a byte.');
                    onClose();
                  } catch (err) {
                    setImportStatus(err instanceof Error ? err.message : 'Error al importar.');
                  } finally {
                    e.target.value = '';
                  }
                }}
              />
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#f3f1e8] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                Importar paquete
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                onResetTpCampaign();
                onClose();
              }}
              className="flex items-center gap-1.5 px-3 py-2 text-xs text-[#6a665e] hover:text-[#a0523a] transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Recargar TP de ejemplo
            </button>
          </div>

          {importStatus && <div className="text-xs text-[#a0523a]">{importStatus}</div>}
        </div>
      </div>
    </div>
  );
};
