import React, { useMemo, useRef, useState } from 'react';
import { Verdict, WorkspaceFile } from '../types/workspace';
import {
  Upload,
  Globe,
  Search,
  Trash2,
  FileText,
  Box,
  Atom,
  Table2,
  Sparkles,
  Server,
  BookOpen,
  BarChart3,
  SlidersHorizontal,
} from 'lucide-react';

interface FileTreePanelProps {
  files: WorkspaceFile[];
  activeFileId: string | null;
  onSelectFile: (fileId: string) => void;
  onToggleContext: (fileId: string) => void;
  onSetAllContext: (selected: boolean) => void;
  onUploadFiles: (fileList: FileList) => void;
  onOpenPublicDbModal: () => void;
  onDeleteFile: (fileId: string) => void;
}

const KIND_LABELS: Record<WorkspaceFile['kind'], string> = {
  smiles: 'SMILES',
  mol3d: '3D MOL',
  pdb: 'Receptor PDB',
  pdbqt: 'PDBQT',
  box: 'Caja',
  dlg: 'Docking DLG',
  descriptors: 'Descriptores',
  electronic: 'Electrónica',
  clusters: 'Clusters',
  interactions: 'Interacciones',
  contact_map: 'Contactos',
  null_comparison: 'Control nulo',
  ranking: 'Ranking',
  analog_proposal: 'Análogos',
  notebook_doc: 'Documento',
  mindmap: 'Mapa mental',
  external_job: 'Externo',
  help_manual: 'Manual (CHM)',
  criteria: 'Criterios TOML',
  raw: 'Archivo',
};

function StatusDot({ verdict }: { verdict: Verdict }) {
  if (verdict === 'acepta') {
    return (
      <span
        className="w-2 h-2 rounded-full bg-[#63b4db] shrink-0"
        title="Estado: Acepta (clic en el archivo para ver hash y auditoría)"
      />
    );
  }
  if (verdict === 'rechaza') {
    return (
      <span
        className="w-2 h-2 rounded-full bg-[#a0523a] shrink-0"
        title="Estado: Rechaza — discrepancia de contenido (clic para auditar)"
      />
    );
  }
  return (
    <span
      className="w-2 h-2 rounded-full bg-[#6a665e] shrink-0"
      title="Estado: No verificable acá (clic para ver detalle)"
    />
  );
}

function FileKindIcon({ kind }: { kind: WorkspaceFile['kind'] }) {
  const cls = 'w-3.5 h-3.5 text-[#6a665e] shrink-0';
  if (kind === 'box') return <Box className={cls} />;
  if (kind === 'smiles' || kind === 'mol3d' || kind === 'pdb' || kind === 'pdbqt') return <Atom className={cls} />;
  if (kind === 'contact_map' || kind === 'clusters' || kind === 'descriptors') return <Table2 className={cls} />;
  if (kind === 'ranking') return <BarChart3 className="w-3.5 h-3.5 text-[#684d5e] shrink-0" />;
  if (kind === 'analog_proposal') return <Sparkles className="w-3.5 h-3.5 text-[#684d5e] shrink-0" />;
  if (kind === 'external_job') return <Server className={cls} />;
  if (kind === 'help_manual') return <BookOpen className="w-3.5 h-3.5 text-[#684d5e] shrink-0" />;
  if (kind === 'criteria') return <SlidersHorizontal className="w-3.5 h-3.5 text-[#684d5e] shrink-0" />;
  return <FileText className={cls} />;
}

export const FileTreePanel: React.FC<FileTreePanelProps> = ({
  files,
  activeFileId,
  onSelectFile,
  onToggleContext,
  onSetAllContext,
  onUploadFiles,
  onOpenPublicDbModal,
  onDeleteFile,
}) => {
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'selected' | 'alerts'>('all');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const hasInterlockAlert = (f: WorkspaceFile) =>
    f.audit.verdict !== 'acepta' ||
    f.interlockMetadata?.positiveControl?.valid === false ||
    (f.interlockMetadata?.externalReplicates && !f.interlockMetadata.externalReplicates.complete) ||
    Boolean(f.interlockMetadata?.bindingSiteCheck?.exceeds15A);

  const selectedCount = useMemo(() => files.filter((f) => f.selectedForContext).length, [files]);
  const alertCount = useMemo(() => files.filter(hasInterlockAlert).length, [files]);

  const filteredFiles = useMemo(() => {
    return files.filter((f) => {
      if (filterMode === 'selected' && !f.selectedForContext) return false;
      if (filterMode === 'alerts' && !hasInterlockAlert(f)) return false;
      if (query.trim()) {
        const q = query.toLowerCase();
        return (
          f.name.toLowerCase().includes(q) ||
          KIND_LABELS[f.kind].toLowerCase().includes(q) ||
          f.sha256.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [files, filterMode, query]);

  return (
    <aside className="flex flex-col h-full bg-[#ffffff] border-r border-[#e2dfd5] min-w-0">
      {/* Panel header */}
      <div className="px-3.5 py-3 border-b border-[#e2dfd5] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-xs text-[#15130f]">Archivos</h2>
          <span className="text-[11px] font-mono text-[#6a665e] tabular-nums">
            {selectedCount}/{files.length}
          </span>
        </div>

        {/* Upload & Public DB actions */}
        <div className="grid grid-cols-2 gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onUploadFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs bg-[#f3f1e8] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-[#6a665e] shrink-0" />
            Subir
          </button>
          <button
            type="button"
            onClick={onOpenPublicDbModal}
            className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs bg-[#f3f1e8] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] transition-colors whitespace-nowrap"
          >
            <Globe className="w-3.5 h-3.5 text-[#6a665e] shrink-0" />
            PDB / PubChem
          </button>
        </div>

        {/* Search & filter controls */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#6a665e] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar archivo..."
            className="w-full bg-[#f3f1e8] border border-[#e2dfd5] pl-8 pr-2.5 py-1.5 text-xs text-[#15130f] placeholder:text-[#6a665e] focus:outline-none focus:border-[#684d5e]"
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1 bg-[#f3f1e8] p-0.5 border border-[#e2dfd5]">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`px-2 py-0.5 transition-colors whitespace-nowrap ${
                filterMode === 'all'
                  ? 'bg-[#ffffff] text-[#684d5e] font-medium border border-[#e2dfd5]'
                  : 'text-[#6a665e] hover:text-[#15130f] border border-transparent'
              }`}
            >
              Todos
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('selected')}
              className={`px-2 py-0.5 transition-colors whitespace-nowrap ${
                filterMode === 'selected'
                  ? 'bg-[#ffffff] text-[#684d5e] font-medium border border-[#e2dfd5]'
                  : 'text-[#6a665e] hover:text-[#15130f] border border-transparent'
              }`}
            >
              Contexto
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('alerts')}
              className={`px-2 py-0.5 transition-colors whitespace-nowrap ${
                filterMode === 'alerts'
                  ? 'bg-[#ffffff] text-[#a0523a] font-medium border border-[#e2dfd5]'
                  : 'text-[#6a665e] hover:text-[#15130f] border border-transparent'
              }`}
            >
              Alertas ({alertCount})
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-[#6a665e]">
            <button
              type="button"
              onClick={() => onSetAllContext(true)}
              className="hover:text-[#684d5e] transition-colors"
            >
              Todos
            </button>
            <span className="text-[#d8d5cc]">/</span>
            <button
              type="button"
              onClick={() => onSetAllContext(false)}
              className="hover:text-[#684d5e] transition-colors"
            >
              Ninguno
            </button>
          </div>
        </div>
      </div>

      {/* Minimalist file tree list: checkbox, name, type, single static status dot */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#e2dfd5]">
        {filteredFiles.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#6a665e]">
            No hay archivos que coincidan con el filtro actual.
          </div>
        ) : (
          filteredFiles.map((file) => {
            const isActive = file.id === activeFileId;
            return (
              <div
                key={file.id}
                className={`group flex items-center gap-2.5 px-3.5 py-2 transition-colors ${
                  isActive ? 'bg-[#f3f1e8]' : 'hover:bg-[#f3f1e8]/60'
                }`}
              >
                <input
                  type="checkbox"
                  checked={file.selectedForContext}
                  onChange={() => onToggleContext(file.id)}
                  aria-label={`Incluir ${file.name} en el contexto del chat`}
                  title="Incluir en el contexto del chat"
                  className="accent-[#684d5e] cursor-pointer shrink-0"
                />

                <button
                  type="button"
                  onClick={() => onSelectFile(file.id)}
                  className="flex-1 min-w-0 text-left flex items-center gap-2 py-0.5"
                >
                  <FileKindIcon kind={file.kind} />
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-xs truncate ${
                        isActive ? 'font-semibold text-[#684d5e]' : 'font-normal text-[#15130f]'
                      }`}
                      title={file.name}
                    >
                      {file.name}
                    </div>
                    <div className="text-[11px] text-[#6a665e] truncate">{KIND_LABELS[file.kind]}</div>
                  </div>
                </button>

                <StatusDot
                  verdict={
                    file.audit.verdict === 'rechaza' ||
                    file.interlockMetadata?.positiveControl?.valid === false ||
                    (file.interlockMetadata?.externalReplicates && !file.interlockMetadata.externalReplicates.complete)
                      ? 'rechaza'
                      : file.audit.verdict
                  }
                />

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteFile(file.id);
                  }}
                  title="Quitar archivo"
                  className="opacity-0 group-hover:opacity-100 p-1 text-[#6a665e] hover:text-[#a0523a] transition-opacity shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
