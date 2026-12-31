import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BindingSiteInterlockCheck,
  Campaign,
  CatalyticResidueDeclaration,
  IonizableGroupType,
  ProtonationDeclaration,
  ProtonationStateChoice,
  SeriesProtonationPolicy,
  ToolDefinition,
  WorkspaceFile,
} from '../types/workspace';
import { SmilesBuilder2D } from './SmilesBuilder2D';
import { bytesToText } from '../lib/provenance';
import { extractSmilesFromText, parsePdbOrPdbqtAtoms } from '../lib/chemistry';
import {
  analyzeReceptorCoCrystalDistance,
  detectIonizableGroups,
  extractCoCrystallizedLigands,
  suggestStateAtPh,
} from '../lib/interlocks';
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
  AlertTriangle,
  CheckCircle2,
  Crosshair,
} from 'lucide-react';

export interface ToolRunPayload {
  tool: ToolDefinition;
  prompt: string;
  ligandFileId?: string;
  receptorFileId?: string;
  boxFileId?: string;
  dlgFileId?: string;
  nullDlgFileId?: string;
  chargeModel?: 'Gasteiger' | 'Mulliken';
  smilesName?: string;
  smilesValue?: string;
  exhaustiveness?: number;
  useRawRmsdTable?: boolean;
  // Interlock #1: Protonation declaration
  protonation?: ProtonationDeclaration;
  applyProtonationToSeries?: boolean;
  // Interlock #3: Define box + catalytic residue & co-crystal distance
  boxName?: string;
  boxRole?: 'sitio_activo' | 'control_nulo';
  boxCenter?: [number, number, number];
  boxSize?: [number, number, number];
  catalyticResidue?: CatalyticResidueDeclaration;
  bindingSiteCheck?: BindingSiteInterlockCheck;
}

interface ToolPromptModalProps {
  tool: ToolDefinition | null;
  files: WorkspaceFile[];
  catalyticResidue?: CatalyticResidueDeclaration;
  seriesProtonationPolicy?: SeriesProtonationPolicy;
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
  catalyticResidue,
  seriesProtonationPolicy,
  onClose,
  onRun,
}) => {
  const [prompt, setPrompt] = useState('');
  const [ligandFileId, setLigandFileId] = useState('');
  const [receptorFileId, setReceptorFileId] = useState('');
  const [boxFileId, setBoxFileId] = useState('');
  const [dlgFileId, setDlgFileId] = useState('');
  const [nullDlgFileId, setNullDlgFileId] = useState('');
  const [chargeModel, setChargeModel] = useState<'Gasteiger' | 'Mulliken'>('Gasteiger');
  const [exhaustiveness, setExhaustiveness] = useState(8);
  const [useRawRmsdTable, setUseRawRmsdTable] = useState(false);
  const [running, setRunning] = useState(false);

  // Interlock #1 state
  const [protonationPh, setProtonationPh] = useState<number>(seriesProtonationPolicy?.ph ?? 7.4);
  const [protonationDecisions, setProtonationDecisions] = useState<
    Partial<Record<IonizableGroupType, ProtonationStateChoice>>
  >({});
  const [applyToSeries, setApplyToSeries] = useState<boolean>(true);
  const [protonationConfirmed, setProtonationConfirmed] = useState<boolean>(false);
  const [protonationBypassed, setProtonationBypassed] = useState<boolean>(false);
  const [overrideSeriesPolicy, setOverrideSeriesPolicy] = useState<boolean>(false);

  // Interlock #3 state (define_box)
  const [boxName, setBoxName] = useState('Sitio activo');
  const [boxRole, setBoxRole] = useState<'sitio_activo' | 'control_nulo'>('sitio_activo');
  const [boxCenter, setBoxCenter] = useState<[string, string, string]>(['10.4', '12.2', '13.8']);
  const [boxSize, setBoxSize] = useState<[string, string, string]>(['16.0', '16.0', '16.0']);
  const [catResName, setCatResName] = useState(catalyticResidue?.resName ?? 'CYS');
  const [catResSeq, setCatResSeq] = useState(String(catalyticResidue?.resSeq ?? 145));
  const [catChain, setCatChain] = useState(catalyticResidue?.chain ?? 'A');
  const [siteWarningAck, setSiteWarningAck] = useState(false);

  const ligandCandidates = files.filter((f) => ['smiles', 'mol3d', 'pdbqt'].includes(f.kind));
  const receptorCandidates = files.filter((f) => f.kind === 'pdb');
  const boxCandidates = files.filter((f) => f.kind === 'box');
  const dlgCandidates = files.filter((f) => f.kind === 'dlg');

  useEffect(() => {
    if (!tool) return;
    setPrompt(tool.defaultPrompt);
    const defaultLig = ligandCandidates.find((f) => f.selectedForContext)?.id || ligandCandidates[0]?.id || '';
    const defaultRec = receptorCandidates.find((f) => f.selectedForContext)?.id || receptorCandidates[0]?.id || '';
    setLigandFileId(defaultLig);
    setReceptorFileId(defaultRec);
    setBoxFileId(boxCandidates.find((f) => f.name.includes('activo'))?.id || boxCandidates[0]?.id || '');
    setDlgFileId(dlgCandidates.find((f) => f.name.includes('activo'))?.id || dlgCandidates[0]?.id || '');
    setNullDlgFileId(
      dlgCandidates.find((f) => f.name.includes('nulo') || f.name.includes('null'))?.id ||
        dlgCandidates[1]?.id ||
        dlgCandidates[0]?.id ||
        ''
    );
    setChargeModel('Gasteiger');
    setUseRawRmsdTable(false);
    setProtonationPh(seriesProtonationPolicy?.ph ?? 7.4);
    setProtonationConfirmed(false);
    setProtonationBypassed(false);
    setOverrideSeriesPolicy(false);
    setApplyToSeries(true);

    setBoxName('Caja sitio activo');
    setBoxRole('sitio_activo');
    setCatResName(catalyticResidue?.resName ?? 'CYS');
    setCatResSeq(String(catalyticResidue?.resSeq ?? 145));
    setCatChain(catalyticResidue?.chain ?? 'A');
    setSiteWarningAck(false);
  }, [tool]);

  // Interlock #1: live ionizable group detection for prepare_pdbqt
  const selectedLigandFile = useMemo(
    () => files.find((f) => f.id === ligandFileId),
    [files, ligandFileId]
  );
  const selectedLigandSmiles = useMemo(
    () => extractSmilesFromWorkspaceFile(selectedLigandFile),
    [selectedLigandFile]
  );
  const ionizableHits = useMemo(() => {
    if (tool?.id !== 'prepare_pdbqt' || !selectedLigandSmiles) return [];
    return detectIonizableGroups(selectedLigandSmiles, protonationPh);
  }, [tool?.id, selectedLigandSmiles, protonationPh]);

  const seriesPolicyCoversAll = useMemo(() => {
    if (!seriesProtonationPolicy || ionizableHits.length === 0 || overrideSeriesPolicy) return false;
    return ionizableHits.every((h) => Boolean(seriesProtonationPolicy.decisions[h.type]));
  }, [seriesProtonationPolicy, ionizableHits, overrideSeriesPolicy]);

  useEffect(() => {
    if (tool?.id !== 'prepare_pdbqt') return;
    const next: Partial<Record<IonizableGroupType, ProtonationStateChoice>> = {};
    for (const h of ionizableHits) {
      if (seriesPolicyCoversAll && seriesProtonationPolicy?.decisions[h.type]) {
        next[h.type] = seriesProtonationPolicy.decisions[h.type];
      } else {
        next[h.type] = suggestStateAtPh(h.type, h.approxPka, protonationPh);
      }
    }
    setProtonationDecisions(next);
    setProtonationConfirmed(seriesPolicyCoversAll);
    setProtonationBypassed(false);
  }, [tool?.id, ligandFileId, protonationPh, seriesPolicyCoversAll]);

  // Interlock #3: live co-crystal distance analysis for define_box (and receptor awareness in docking)
  const selectedReceptorFile = useMemo(
    () => files.find((f) => f.id === receptorFileId),
    [files, receptorFileId]
  );
  const selectedReceptorText = useMemo(
    () => (selectedReceptorFile ? bytesToText(selectedReceptorFile.bytes) : ''),
    [selectedReceptorFile]
  );
  const coCrystalLigands = useMemo(() => {
    if (!selectedReceptorText || (tool?.id !== 'define_box' && tool?.id !== 'docking')) return [];
    return extractCoCrystallizedLigands(selectedReceptorText);
  }, [selectedReceptorText, tool?.id]);

  const currentCatalyticDecl = useMemo<CatalyticResidueDeclaration | undefined>(() => {
    const seq = parseInt(catResSeq, 10);
    if (!Number.isFinite(seq) || seq <= 0) return catalyticResidue;
    return {
      resName: (catResName || 'RES').trim().toUpperCase(),
      resSeq: seq,
      chain: (catChain || 'A').trim().toUpperCase(),
      declaredAt: catalyticResidue?.declaredAt ?? new Date().toISOString(),
    };
  }, [catResName, catResSeq, catChain, catalyticResidue]);

  const bindingSiteCheck = useMemo<BindingSiteInterlockCheck | undefined>(() => {
    if (!selectedReceptorText || !currentCatalyticDecl) return undefined;
    if (tool?.id !== 'define_box' && tool?.id !== 'docking') return undefined;
    return analyzeReceptorCoCrystalDistance(selectedReceptorText, currentCatalyticDecl);
  }, [selectedReceptorText, currentCatalyticDecl, tool?.id]);

  if (!tool) return null;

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
    'define_box',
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
  const isDrawSmiles = tool.id === 'draw_smiles';
  const isDefineBox = tool.id === 'define_box';

  const centerOnCatalyticResidue = () => {
    if (!selectedReceptorText || !currentCatalyticDecl) return;
    const atoms = parsePdbOrPdbqtAtoms(selectedReceptorText).filter(
      (a) =>
        !a.isHet &&
        a.resSeq === currentCatalyticDecl.resSeq &&
        (!currentCatalyticDecl.chain || a.chain.toUpperCase() === currentCatalyticDecl.chain.toUpperCase())
    );
    const target =
      atoms.find((a) => ['SG', 'OG', 'OG1', 'NE2', 'CA'].includes(a.name.toUpperCase())) ?? atoms[0];
    if (target) {
      setBoxCenter([target.x.toFixed(2), target.y.toFixed(2), target.z.toFixed(2)]);
    }
  };

  const centerOnCoCrystal = () => {
    const het = coCrystalLigands[0];
    if (!het || het.atoms.length === 0) return;
    const cx = het.atoms.reduce((s, a) => s + a.x, 0) / het.atoms.length;
    const cy = het.atoms.reduce((s, a) => s + a.y, 0) / het.atoms.length;
    const cz = het.atoms.reduce((s, a) => s + a.z, 0) / het.atoms.length;
    setBoxCenter([cx.toFixed(2), cy.toFixed(2), cz.toFixed(2)]);
  };

  // Blocking conditions
  const protonationBlocked =
    tool.id === 'prepare_pdbqt' &&
    ionizableHits.length > 0 &&
    !protonationConfirmed &&
    !protonationBypassed;

  const boxSiteBlocked =
    isDefineBox &&
    Boolean(bindingSiteCheck?.exceeds15A) &&
    boxRole === 'sitio_activo' &&
    !siteWarningAck;

  const handleLaunch = async (extra?: { smilesName?: string; smilesValue?: string }) => {
    setRunning(true);
    try {
      let protonation: ProtonationDeclaration | undefined;
      if (tool.id === 'prepare_pdbqt') {
        if (ionizableHits.length === 0) {
          protonation = {
            ph: protonationPh,
            groupsDetected: [],
            decisions: {},
            appliedToSeries: false,
            declared: true,
            declaredAt: new Date().toISOString(),
          };
        } else if (protonationConfirmed) {
          protonation = {
            ph: protonationPh,
            groupsDetected: ionizableHits,
            decisions: protonationDecisions,
            appliedToSeries: applyToSeries,
            declared: true,
            declaredAt: new Date().toISOString(),
          };
        } else if (protonationBypassed) {
          protonation = {
            ph: protonationPh,
            groupsDetected: ionizableHits,
            decisions: {},
            appliedToSeries: false,
            declared: false,
            bypassed: true,
            declaredAt: new Date().toISOString(),
          };
        }
      }

      const parsedCenter: [number, number, number] = [
        parseFloat(boxCenter[0]) || 0,
        parseFloat(boxCenter[1]) || 0,
        parseFloat(boxCenter[2]) || 0,
      ];
      const parsedSize: [number, number, number] = [
        Math.max(4, parseFloat(boxSize[0]) || 16),
        Math.max(4, parseFloat(boxSize[1]) || 16),
        Math.max(4, parseFloat(boxSize[2]) || 16),
      ];

      await onRun({
        tool,
        prompt,
        ligandFileId,
        receptorFileId,
        boxFileId,
        dlgFileId,
        nullDlgFileId,
        chargeModel,
        exhaustiveness,
        useRawRmsdTable,
        protonation,
        applyProtonationToSeries: tool.id === 'prepare_pdbqt' && protonationConfirmed && applyToSeries,
        boxName: isDefineBox ? boxName.trim() || 'Caja definida' : undefined,
        boxRole: isDefineBox ? boxRole : undefined,
        boxCenter: isDefineBox ? parsedCenter : undefined,
        boxSize: isDefineBox ? parsedSize : undefined,
        catalyticResidue: isDefineBox ? currentCatalyticDecl : undefined,
        bindingSiteCheck: isDefineBox
          ? bindingSiteCheck
            ? { ...bindingSiteCheck, acknowledgedByUser: siteWarningAck }
            : undefined
          : undefined,
        ...extra,
      });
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
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {needsLigand && (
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
                  </div>
                )}

                {needsReceptor && (
                  <div>
                    <label className="block text-xs text-[#6a665e] mb-1">Archivo de receptor (.pdb)</label>
                    <select
                      value={receptorFileId}
                      onChange={(e) => setReceptorFileId(e.target.value)}
                      className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2.5 py-2 text-xs text-[#15130f] font-mono focus:outline-none focus:border-[#684d5e]"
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
                    <label className="block text-xs text-[#6a665e] mb-1">Caja de docking</label>
                    <select
                      value={boxFileId}
                      onChange={(e) => setBoxFileId(e.target.value)}
                      className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2.5 py-2 text-xs text-[#15130f] font-mono focus:outline-none focus:border-[#684d5e]"
                    >
                      {boxCandidates.length === 0 && <option value="">Sin cajas definidas</option>}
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
                    <label className="block text-xs text-[#6a665e] mb-1">Exhaustividad de búsqueda</label>
                    <input
                      type="number"
                      min={4}
                      max={16}
                      value={exhaustiveness}
                      onChange={(e) => setExhaustiveness(Number(e.target.value) || 8)}
                      className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2.5 py-2 text-xs font-mono tabular-nums text-[#15130f] focus:outline-none focus:border-[#684d5e]"
                    />
                  </div>
                )}

                {tool.id === 'prepare_pdbqt' && (
                  <div>
                    <label className="block text-xs text-[#6a665e] mb-1">Modelo de cargas parciales</label>
                    <select
                      value={chargeModel}
                      onChange={(e) => setChargeModel(e.target.value as 'Gasteiger' | 'Mulliken')}
                      className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2.5 py-2 text-xs text-[#15130f] font-mono focus:outline-none focus:border-[#684d5e]"
                    >
                      <option value="Gasteiger">Gasteiger (estándar AutoDock)</option>
                      <option value="Mulliken">Mulliken (declarado en cabecera)</option>
                    </select>
                  </div>
                )}

                {needsDlg && (
                  <div>
                    <label className="block text-xs text-[#6a665e] mb-1">
                      {needsNullDlg ? 'Docking sitio activo (.dlg)' : 'Archivo de docking (.dlg)'}
                    </label>
                    <select
                      value={dlgFileId}
                      onChange={(e) => setDlgFileId(e.target.value)}
                      className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2.5 py-2 text-xs text-[#15130f] font-mono focus:outline-none focus:border-[#684d5e]"
                    >
                      {dlgCandidates.length === 0 && <option value="">Sin archivos .dlg</option>}
                      {dlgCandidates.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} ({f.audit.verdict})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {needsNullDlg && (
                  <div>
                    <label className="block text-xs text-[#6a665e] mb-1">Docking control nulo (.dlg)</label>
                    <select
                      value={nullDlgFileId}
                      onChange={(e) => setNullDlgFileId(e.target.value)}
                      className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2.5 py-2 text-xs text-[#15130f] font-mono focus:outline-none focus:border-[#684d5e]"
                    >
                      {dlgCandidates.length === 0 && <option value="">Sin archivos .dlg</option>}
                      {dlgCandidates.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} ({f.audit.verdict})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {tool.id === 'read_results' && (
                  <div className="md:col-span-2">
                    <label className="flex items-center gap-2 text-xs text-[#6a665e] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={useRawRmsdTable}
                        onChange={(e) => setUseRawRmsdTable(e.target.checked)}
                        className="accent-[#684d5e]"
                      />
                      <span>Conservar RMSD TABLE original sin reagrupar a 1,0 Å (si el .dlg usa 2,0 Å)</span>
                    </label>
                  </div>
                )}
              </div>

              {/* INTERLOCK #1: Protonación por compuesto (bloqueante en prepare_pdbqt) */}
              {tool.id === 'prepare_pdbqt' && selectedLigandSmiles && (
                ionizableHits.length > 0 ? (
                  <div className="border border-[#a0523a] bg-[#f3f1e8] p-3.5 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
                        <div>
                          <div className="text-xs font-semibold text-[#a0523a]">
                            Interlock #1 — Grupos ionizables detectados ({ionizableHits.length})
                          </div>
                          <p className="text-[11px] text-[#15130f] mt-0.5">
                            Declarar el pH de trabajo y el estado de cada grupo antes de generar el PDBQT. No se generará el archivo en silencio porque protonar mal invierte el ranking.
                          </p>
                        </div>
                      </div>
                      <div className="shrink-0">
                        <label className="block text-[10px] text-[#6a665e]">pH trabajo</label>
                        <input
                          type="number"
                          step="0.1"
                          min={1}
                          max={14}
                          value={protonationPh}
                          onChange={(e) => {
                            setProtonationPh(Number(e.target.value) || 7.4);
                            setOverrideSeriesPolicy(true);
                          }}
                          className="w-16 bg-[#ffffff] border border-[#e2dfd5] px-2 py-1 text-xs font-mono tabular-nums text-[#15130f]"
                        />
                      </div>
                    </div>

                    {seriesPolicyCoversAll ? (
                      <div className="bg-[#ffffff] border border-[#e2dfd5] px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 text-[#15130f]">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#684d5e] shrink-0" />
                          <span>
                            Política de serie aplicada (pH {seriesProtonationPolicy?.ph.toFixed(1)}):{' '}
                            <span className="font-mono text-[11px]">
                              {ionizableHits.map((h) => `${h.type}=${protonationDecisions[h.type]}`).join(', ')}
                            </span>
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setOverrideSeriesPolicy(true)}
                          className="text-[11px] text-[#684d5e] hover:underline shrink-0"
                        >
                          Cambiar
                        </button>
                      </div>
                    ) : (
                      <div className="bg-[#ffffff] border border-[#e2dfd5] divide-y divide-[#e2dfd5]">
                        {ionizableHits.map((hit) => (
                          <div key={hit.type} className="p-2.5 flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium text-[#15130f]">
                                {hit.label}{' '}
                                <span className="font-mono text-[11px] text-[#6a665e]">
                                  (×{hit.count} · pKₐ ≈ {hit.approxPka.toFixed(1)})
                                </span>
                              </div>
                              <div className="text-[11px] text-[#6a665e] mt-0.5">{hit.note}</div>
                            </div>
                            <select
                              value={protonationDecisions[hit.type] ?? hit.suggestedStateAt74}
                              onChange={(e) =>
                                setProtonationDecisions((prev) => ({
                                  ...prev,
                                  [hit.type]: e.target.value as ProtonationStateChoice,
                                }))
                              }
                              className="bg-[#f3f1e8] border border-[#e2dfd5] px-2 py-1 text-xs font-mono text-[#15130f] focus:outline-none focus:border-[#684d5e]"
                            >
                              <option value="protonado">Protonado (+)</option>
                              <option value="desprotonado">Desprotonado (−)</option>
                              <option value="neutro">Neutro (0)</option>
                            </select>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="space-y-1.5 pt-1">
                      <label className="flex items-center gap-2 text-xs text-[#15130f] cursor-pointer font-medium">
                        <input
                          type="checkbox"
                          checked={protonationConfirmed}
                          onChange={(e) => {
                            setProtonationConfirmed(e.target.checked);
                            if (e.target.checked) setProtonationBypassed(false);
                          }}
                          className="accent-[#684d5e]"
                        />
                        <span>
                          Confirmo pH {protonationPh.toFixed(1)} y los estados seleccionados (se escribirán en REMARK del PDBQT)
                        </span>
                      </label>

                      {protonationConfirmed && (
                        <label className="flex items-center gap-2 text-[11px] text-[#6a665e] cursor-pointer pl-5">
                          <input
                            type="checkbox"
                            checked={applyToSeries}
                            onChange={(e) => setApplyToSeries(e.target.checked)}
                            className="accent-[#684d5e]"
                          />
                          <span>Aplicar esta decisión automáticamente a toda la serie para estos mismos grupos</span>
                        </label>
                      )}

                      {!protonationConfirmed && (
                        <label className="flex items-center gap-2 text-[11px] text-[#a0523a] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={protonationBypassed}
                            onChange={(e) => setProtonationBypassed(e.target.checked)}
                            className="accent-[#a0523a]"
                          />
                          <span>Continuar sin declarar — el PDBQT quedará marcado como incompleto en el linaje</span>
                        </label>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="bg-[#f3f1e8] border border-[#e2dfd5] px-3 py-2 text-[11px] text-[#6a665e] flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#684d5e] shrink-0" />
                    <span>
                      Interlock #1: sin grupos ionizables detectados en este ligando. Se registrará pH {protonationPh.toFixed(1)} y estado neutro en el encabezado PDBQT.
                    </span>
                  </div>
                )
              )}

              {/* INTERLOCK #3: Definir caja sobre receptor + chequeo de sitio catalítico */}
              {isDefineBox && (
                <div className="border border-[#e2dfd5] bg-[#f3f1e8] p-3.5 space-y-3">
                  <div className="text-xs font-semibold text-[#15130f]">
                    Geometría de la caja y residuo catalítico (Interlock #3)
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-[#6a665e] mb-1">Nombre de la caja</label>
                      <input
                        type="text"
                        value={boxName}
                        onChange={(e) => setBoxName(e.target.value)}
                        className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2.5 py-1.5 text-xs text-[#15130f]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#6a665e] mb-1">Rol de la caja</label>
                      <select
                        value={boxRole}
                        onChange={(e) => setBoxRole(e.target.value as 'sitio_activo' | 'control_nulo')}
                        className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2.5 py-1.5 text-xs text-[#15130f]"
                      >
                        <option value="sitio_activo">Sitio activo (catalítico)</option>
                        <option value="control_nulo">Control nulo (sitio señuelo)</option>
                      </select>
                    </div>
                  </div>

                  {/* Catalytic residue (declared once per campaign) */}
                  <div className="bg-[#ffffff] border border-[#e2dfd5] p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[#15130f]">
                        Residuo catalítico de la campaña (se declara una vez)
                      </span>
                      <button
                        type="button"
                        onClick={centerOnCatalyticResidue}
                        className="flex items-center gap-1 text-[11px] text-[#684d5e] hover:underline"
                      >
                        <Crosshair className="w-3 h-3" />
                        Centrar caja en este residuo
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] text-[#6a665e]">Residuo</label>
                        <input
                          type="text"
                          value={catResName}
                          onChange={(e) => setCatResName(e.target.value)}
                          placeholder="CYS"
                          className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2 py-1 text-xs font-mono text-[#15130f]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#6a665e]">Número</label>
                        <input
                          type="number"
                          value={catResSeq}
                          onChange={(e) => setCatResSeq(e.target.value)}
                          placeholder="145"
                          className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2 py-1 text-xs font-mono tabular-nums text-[#15130f]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#6a665e]">Cadena</label>
                        <input
                          type="text"
                          value={catChain}
                          onChange={(e) => setCatChain(e.target.value)}
                          placeholder="A"
                          className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2 py-1 text-xs font-mono text-[#15130f]"
                        />
                      </div>
                    </div>

                    {coCrystalLigands.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#e2dfd5] text-[11px]">
                        <span className="text-[#6a665e]">
                          Ligando co-cristalizado detectado:{' '}
                          <span className="font-mono text-[#15130f]">
                            {coCrystalLigands[0].resName} {coCrystalLigands[0].chain}:{coCrystalLigands[0].resSeq}
                          </span>
                          {bindingSiteCheck?.distanceAngstrom !== undefined && (
                            <>
                              {' '}
                              · distancia a {bindingSiteCheck.catalyticResidueLabel}:{' '}
                              <span
                                className={`font-mono font-semibold ${
                                  bindingSiteCheck.exceeds15A ? 'text-[#a0523a]' : 'text-[#15130f]'
                                }`}
                              >
                                {bindingSiteCheck.distanceAngstrom.toFixed(1)} Å
                              </span>
                            </>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={centerOnCoCrystal}
                          className="text-[#684d5e] hover:underline"
                        >
                          Centrar en HETATM
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Hard-data warning when HETATM is > 15 Å from catalytic residue */}
                  {bindingSiteCheck?.exceeds15A && (
                    <div className="border border-[#a0523a] bg-[#ffffff] p-3 space-y-2">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
                        <div className="text-xs text-[#15130f]">
                          <div className="font-semibold text-[#a0523a]">
                            Interlock #3 — Este ligando no está en el sitio catalítico ({bindingSiteCheck.distanceAngstrom?.toFixed(1)} Å &gt; 15 Å)
                          </div>
                          <p className="text-[11px] text-[#6a665e] mt-1 leading-relaxed">
                            {bindingSiteCheck.warning}
                          </p>
                          <p className="text-[11px] text-[#15130f] mt-1">
                            <strong>Qué hacer:</strong> usá «Centrar caja en este residuo» para apuntar al sitio catalítico, o cambiá el rol a control nulo si querés usar ese sitio distante como referencia.
                          </p>
                        </div>
                      </div>
                      {boxRole === 'sitio_activo' && (
                        <label className="flex items-center gap-2 text-[11px] text-[#a0523a] cursor-pointer pt-1">
                          <input
                            type="checkbox"
                            checked={siteWarningAck}
                            onChange={(e) => setSiteWarningAck(e.target.checked)}
                            className="accent-[#a0523a]"
                          />
                          <span>Verifiqué las coordenadas de la caja y quiero registrar esta advertencia en el linaje</span>
                        </label>
                      )}
                    </div>
                  )}

                  {/* Center & size inputs */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-[#6a665e] mb-1">Centro (X, Y, Z) en Å</label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {[0, 1, 2].map((idx) => (
                          <input
                            key={idx}
                            type="number"
                            step="0.1"
                            value={boxCenter[idx]}
                            onChange={(e) => {
                              const next: [string, string, string] = [...boxCenter] as [string, string, string];
                              next[idx] = e.target.value;
                              setBoxCenter(next);
                            }}
                            className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2 py-1 text-xs font-mono tabular-nums text-[#15130f]"
                          />
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#6a665e] mb-1">Tamaño (X, Y, Z) en Å</label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {[0, 1, 2].map((idx) => (
                          <input
                            key={idx}
                            type="number"
                            step="0.5"
                            value={boxSize[idx]}
                            onChange={(e) => {
                              const next: [string, string, string] = [...boxSize] as [string, string, string];
                              next[idx] = e.target.value;
                              setBoxSize(next);
                            }}
                            className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2 py-1 text-xs font-mono tabular-nums text-[#15130f]"
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Passive Interlock #3 reminder when docking on a receptor whose co-crystal is > 15 Å */}
              {tool.id === 'docking' && bindingSiteCheck?.exceeds15A && (
                <div className="border border-[#a0523a] bg-[#f3f1e8] p-3 flex items-start gap-2 text-xs">
                  <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#a0523a]">
                      Aviso Interlock #3 en este receptor ({bindingSiteCheck.distanceAngstrom?.toFixed(1)} Å &gt; 15 Å)
                    </div>
                    <p className="text-[11px] text-[#6a665e] mt-0.5">
                      {bindingSiteCheck.warning} Verificá que la caja seleccionada apunte al sitio catalítico y no al HETATM distante.
                    </p>
                  </div>
                </div>
              )}
            </div>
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
          <div className="px-5 py-3 border-t border-[#e2dfd5] bg-[#f3f1e8] flex items-center justify-between gap-2">
            <div className="text-[11px] text-[#a0523a]">
              {protonationBlocked
                ? 'Confirmá el estado de protonación (o marcá omisión explícita) para continuar.'
                : boxSiteBlocked
                ? 'Confirmá la advertencia de sitio catalítico (Interlock #3) antes de guardar la caja.'
                : ''}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs text-[#6a665e] hover:text-[#15130f] transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={running || protonationBlocked || boxSiteBlocked}
                onClick={() => void handleLaunch()}
                className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40 transition-colors"
              >
                {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                {running ? 'Ejecutando...' : 'Lanzar herramienta'}
              </button>
            </div>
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
