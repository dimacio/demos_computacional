import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AnalogProposalData,
  Atom3D,
  CatalyticResidueDeclaration,
  ContactMatrixData,
  DockingBox,
  DockingCluster,
  InspectorTarget,
  InteractionType,
  MindMapData,
  MolecularInteraction,
  PositiveControlEvaluation,
  Verdict,
  WorkspaceFile,
} from '../types/workspace';
import { bytesToText, extractReferenceBoxes, findLineNumber } from '../lib/provenance';
import {
  ComputedDescriptors,
  ElectronicProperties,
  NullComparisonReport,
  checkPoseStericClashes,
  detectInteractions,
  extractSmilesFromText,
  parseDlgFile,
  parsePdbOrPdbqtAtoms,
  parseV2000Mol,
} from '../lib/chemistry';
import { LigandPose3D, Molecular3DViewer, detectReceptorHighlightRegion } from './Molecular3DViewer';
import { SmilesBuilder2D } from './SmilesBuilder2D';
import { RichCitedText } from './RichCitedText';
import { MindMapViewer } from './MindMapViewer';
import { ChmHelpViewer } from './ChmHelpViewer';
import { RankingView } from './RankingView';
import {
  RankingInterlockReport,
  analyzeReceptorCoCrystalDistance,
  detectExternalLengthAsymmetries,
  evaluatePositiveControl,
  isExternalResultFile,
} from '../lib/interlocks';
import {
  DEFAULT_CRITERIA_TOML,
  parseCriteriaToml,
  resolveCampaignCriteria,
} from '../lib/criteria';
import {
  CheckCircle2,
  XCircle,
  HelpCircle,
  Copy,
  Check,
  Download,
  FileSearch,
  Sparkles,
  Play,
  Plus,
  ShieldAlert,
  Box,
  ArrowLeft,
  AlertTriangle,
  RotateCcw,
  Save,
  SlidersHorizontal,
} from 'lucide-react';

interface FileInspectorProps {
  file: WorkspaceFile | null;
  allFiles: WorkspaceFile[];
  target: InspectorTarget | null;
  catalyticResidue?: CatalyticResidueDeclaration;
  onOpenCitation: (fileId: string, lineNumber: number, tab?: 'visual' | 'source' | 'audit') => void;
  onAdoptAnalog: (name: string, smiles: string, runPipeline: boolean) => Promise<void>;
  onQuickTool: (toolId: string) => void;
  onImportExternalResult: (file: File, parentJobId: string) => void;
  onDeclareCatalyticResidue?: (decl: CatalyticResidueDeclaration) => void;
  onSavePositiveControl?: (fileId: string, evaluation: PositiveControlEvaluation) => void;
  onSaveCriteriaToml?: (newTomlText: string) => Promise<void>;
  onOpenReplicatesModal?: (file: WorkspaceFile) => void;
  onRunNullControl?: () => void;
  onBackToChat?: () => void;
}

const INTERACTION_LABELS: Record<InteractionType, string> = {
  hbond: 'Puente de H',
  hydrophobic: 'Hidrofóbico',
  pi_stacking: 'Apilamiento π–π',
  halogen: 'Enlace halógeno',
  salt_bridge: 'Puente salino',
};

function VerdictBanner({ verdict, detail }: { verdict: Verdict; detail?: string }) {
  if (verdict === 'acepta') {
    return (
      <div className="flex items-start gap-2.5 bg-[#ffffff] border border-[#e2dfd5] border-l-4 border-l-[#63b4db] px-3.5 py-2.5 text-xs">
        <CheckCircle2 className="w-4 h-4 text-[#63b4db] shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-[#15130f]">Veredicto: Acepta</span>
          {detail && <p className="text-[#6a665e] mt-0.5 leading-relaxed">{detail}</p>}
        </div>
      </div>
    );
  }
  if (verdict === 'rechaza') {
    return (
      <div className="flex items-start gap-2.5 bg-[#ffffff] border border-[#a0523a] border-l-4 border-l-[#a0523a] px-3.5 py-2.5 text-xs">
        <XCircle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-[#a0523a]">Veredicto: Rechaza</span>
          {detail && <p className="text-[#15130f] mt-0.5 leading-relaxed">{detail}</p>}
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2.5 bg-[#ffffff] border border-[#e2dfd5] border-l-4 border-l-[#a0523a] px-3.5 py-2.5 text-xs">
      <HelpCircle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
      <div>
        <span className="font-semibold text-[#15130f]">Veredicto: No verificable acá</span>
        {detail && <p className="text-[#6a665e] mt-0.5 leading-relaxed">{detail}</p>}
      </div>
    </div>
  );
}

function MetricCell({
  label,
  value,
  unit,
  file,
  lineNumber,
  expression,
  onJump,
}: {
  label: string;
  value: string;
  unit?: string;
  file: WorkspaceFile;
  lineNumber: number;
  expression: string;
  onJump: (line: number) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onJump(lineNumber)}
      title={`Procedencia · ${file.name} · Línea ${lineNumber} · ${expression} · SHA-256 ${file.sha256.slice(0, 12)}`}
      className="text-left bg-[#ffffff] border border-[#e2dfd5] hover:border-[#684d5e] p-3 transition-colors group"
    >
      <div className="text-[11px] text-[#6a665e]">{label}</div>
      <div className="mt-1 flex items-baseline gap-1.5 flex-wrap">
        <span className="text-lg font-mono font-semibold text-[#15130f] tabular-nums group-hover:text-[#684d5e] transition-colors">
          {value}
        </span>
        {unit && <span className="text-[11px] font-mono text-[#6a665e]">{unit}</span>}
      </div>
      <div className="mt-1.5 text-[10px] font-mono text-[#6a665e] flex items-center gap-1">
        <FileSearch className="w-2.5 h-2.5 text-[#63b4db]" />
        <span>
          L{lineNumber} · {file.sha256.slice(0, 8)}
        </span>
      </div>
    </button>
  );
}

export const FileInspector: React.FC<FileInspectorProps> = ({
  file,
  allFiles,
  target,
  catalyticResidue,
  onOpenCitation,
  onAdoptAnalog,
  onQuickTool,
  onImportExternalResult,
  onDeclareCatalyticResidue,
  onSavePositiveControl,
  onSaveCriteriaToml,
  onOpenReplicatesModal,
  onRunNullControl,
  onBackToChat,
}) => {
  const [tab, setTab] = useState<'visual' | 'source' | 'audit'>('visual');
  const [copiedHash, setCopiedHash] = useState(false);
  const [intFilter, setIntFilter] = useState<InteractionType | 'all'>('all');
  const [adoptingIdx, setAdoptingIdx] = useState<number | null>(null);
  const [useRawRmsdTable, setUseRawRmsdTable] = useState(false);
  const [criteriaDraft, setCriteriaDraft] = useState('');
  const [savingCriteria, setSavingCriteria] = useState(false);
  const lineRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const extImportRef = useRef<HTMLInputElement | null>(null);

  // Interlock #3 inline catalytic residue editor state
  const [editingCat, setEditingCat] = useState(false);
  const [catNameInput, setCatNameInput] = useState(catalyticResidue?.resName ?? 'CYS');
  const [catSeqInput, setCatSeqInput] = useState(String(catalyticResidue?.resSeq ?? 145));
  const [catChainInput, setCatChainInput] = useState(catalyticResidue?.chain ?? 'A');

  // Interlock #4 inline positive control (redocking) form state
  const [showPcForm, setShowPcForm] = useState(false);
  const [pcType, setPcType] = useState<'IC50' | 'Ki' | 'Kd'>('IC50');
  const [pcValue, setPcValue] = useState('');
  const [pcUnit, setPcUnit] = useState<'nM' | 'uM' | 'mM' | 'M'>('uM');
  const [pcRmsd, setPcRmsd] = useState('');

  useEffect(() => {
    setUseRawRmsdTable(false);
    setShowPcForm(false);
    if (file?.kind === 'criteria') {
      setCriteriaDraft(bytesToText(file.bytes));
    }
    const existingPc = file?.interlockMetadata?.positiveControl;
    if (existingPc) {
      setPcType(existingPc.activityType);
      setPcValue(String(existingPc.activityValue));
      setPcUnit(existingPc.activityUnit);
      setPcRmsd(String(existingPc.rmsdCrystalAngstrom));
    } else {
      setPcValue('');
      setPcRmsd('');
    }
  }, [file?.id, file?.sha256]);

  useEffect(() => {
    if (catalyticResidue) {
      setCatNameInput(catalyticResidue.resName ?? '');
      setCatSeqInput(String(catalyticResidue.resSeq));
      setCatChainInput(catalyticResidue.chain ?? 'A');
    }
  }, [catalyticResidue?.resName, catalyticResidue?.resSeq, catalyticResidue?.chain]);

  useEffect(() => {
    if (target?.tab) {
      setTab(target.tab);
    } else if (target?.lineNumber && target.lineNumber > 1) {
      setTab('source');
    } else {
      setTab('visual');
    }
  }, [target?.fileId, target?.lineNumber, target?.tab]);

  useEffect(() => {
    if (tab === 'source' && target?.lineNumber) {
      const el = lineRefs.current[target.lineNumber];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }, [tab, target?.lineNumber, file?.id]);

  const rawText = useMemo(() => (file ? bytesToText(file.bytes) : ''), [file]);
  const lines = useMemo(() => rawText.split(/\r?\n/), [rawText]);

  const receptorFile = useMemo(
    () =>
      allFiles.find((f) => f.kind === 'pdb') ??
      allFiles.find((f) => f.kind === 'pdbqt' && /receptor|prot|mpro|target/i.test(f.name)) ??
      null,
    [allFiles]
  );

  const receptorText = useMemo(
    () => (receptorFile ? bytesToText(receptorFile.bytes) : ''),
    [receptorFile]
  );

  const receptorFormat: 'pdb' | 'pdbqt' = receptorFile?.kind === 'pdbqt' ? 'pdbqt' : 'pdb';

  const receptorAtoms = useMemo(
    () => (receptorText ? parsePdbOrPdbqtAtoms(receptorText) : []),
    [receptorText]
  );

  const resolvedCriteria = useMemo(() => resolveCampaignCriteria(allFiles), [allFiles]);
  const activeCriteria = resolvedCriteria.criteria;
  const activeMinPopPct = Number((activeCriteria.pose.poblacion_minima * 100).toFixed(2));

  const referenceBoxes = useMemo(() => extractReferenceBoxes(allFiles), [allFiles]);

  const activeDlgPoses = useMemo(() => {
    const dlg =
      (file?.kind === 'dlg' ? file : null) ||
      allFiles.find((f) => f.kind === 'dlg' && f.name.includes('activo')) ||
      allFiles.find((f) => f.kind === 'dlg');
    if (!dlg) return [];
    const parsed = parseDlgFile(bytesToText(dlg.bytes), {
      rmsdCutoff: activeCriteria.pose.rmstol,
      minPopulationPct: activeMinPopPct,
    });
    const ordered = parsed.chosenPose
      ? [parsed.chosenPose, ...parsed.poses.filter((p) => p !== parsed.chosenPose)]
      : parsed.poses;
    return ordered.slice(0, 5).map((p, i) => ({
      label: `Pose ${p.rank} (${p.energy.toFixed(2)} kcal/mol)`,
      atoms: p.atoms,
      primary: i === 0,
    }));
  }, [allFiles, file, activeCriteria.pose.rmstol, activeMinPopPct]);

  const activeInteractions = useMemo(() => {
    if (activeDlgPoses.length === 0 || receptorAtoms.length === 0) return [];
    return detectInteractions(activeDlgPoses[0].atoms, receptorAtoms);
  }, [activeDlgPoses, receptorAtoms]);

  if (!file) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-[#f3f1e8] text-[#6a665e]">
        <p className="text-sm text-[#15130f]">Seleccioná un archivo del árbol izquierdo para inspeccionarlo</p>
        <p className="text-xs mt-1 max-w-md">
          Podés ver estructuras 2D, el visor molecular 3D del receptor y ligando, cajas de docking, matrices de contactos, auditoría de contenido y el texto exacto línea por línea.
        </p>
      </div>
    );
  }

  const jumpToLine = (lineNum: number) => {
    onOpenCitation(file.id, lineNum, 'source');
  };

  const handleDownloadExactBytes = () => {
    const copy = new Uint8Array(file.bytes.byteLength);
    copy.set(file.bytes);
    const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyHash = () => {
    navigator.clipboard?.writeText(file.sha256);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 1500);
  };

  const renderExternalInterlock8Banner = () => {
    if (!isExternalResultFile(file)) return null;
    const rep = file.interlockMetadata?.externalReplicates;
    const asymAlerts = detectExternalLengthAsymmetries(allFiles).filter(
      (a) => a.fileA === file.name || a.fileB === file.name
    );

    if (!rep || !rep.complete) {
      return (
        <div className="mb-4 border-2 border-[#a0523a] bg-[#ffffff] p-3.5 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 flex-1 min-w-[220px]">
            <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
            <div className="text-xs text-[#15130f]">
              <div className="font-semibold text-[#a0523a]">
                Interlock #8 — Bloqueado para citas y comparaciones (faltan réplicas)
              </div>
              <p className="text-[11px] text-[#6a665e] mt-0.5">
                Podés inspeccionar este archivo, pero el chat tiene bloqueadas sus cifras hasta declarar número de réplicas (n), estadístico y longitud (ns).
              </p>
            </div>
          </div>
          {onOpenReplicatesModal && (
            <button
              type="button"
              onClick={() => onOpenReplicatesModal(file)}
              className="px-3 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] shrink-0"
            >
              Declarar réplicas (n, estadístico, ns)
            </button>
          )}
        </div>
      );
    }

    return (
      <div className="mb-4 space-y-2">
        <div className="bg-[#ffffff] border border-[#e2dfd5] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-[#15130f]">
            <span className="text-[#6a665e]">Interlock #8 (réplicas): </span>
            <span className="font-mono font-medium">
              n = {rep.nReplicates} · {rep.statistic} · {rep.lengthNs} ns
            </span>
          </div>
          {onOpenReplicatesModal && (
            <button
              type="button"
              onClick={() => onOpenReplicatesModal(file)}
              className="text-[11px] text-[#684d5e] hover:underline"
            >
              Editar declaración
            </button>
          )}
        </div>

        {rep.singleReplicateWarning && (
          <div className="border border-[#a0523a] bg-[#f3f1e8] p-3 flex items-start gap-2 text-xs">
            <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-[#a0523a]">Muestra de tamaño uno (n = 1):</span>{' '}
              <span className="text-[#15130f]">
                esto no es un resultado estadístico sino una sola corrida ({rep.lengthNs} ns). Corré ≥ 3 réplicas independientes antes de reportar una cifra.
              </span>
            </div>
          </div>
        )}

        {asymAlerts.map((a, idx) => (
          <div key={idx} className="border border-[#a0523a] bg-[#f3f1e8] p-3 flex items-start gap-2 text-xs">
            <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
            <span className="text-[#15130f]">{a.message}</span>
          </div>
        ))}
      </div>
    );
  };

  const renderVisualBody = () => {
    // 1. SMILES 2D
    if (file.kind === 'smiles') {
      const smiles = extractSmilesFromText(rawText);
      return (
        <div className="space-y-4">
          <SmilesBuilder2D initialSmiles={smiles} readOnly />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onQuickTool('descriptors')}
              className="px-3 py-1.5 text-xs bg-[#ffffff] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] hover:text-[#684d5e] transition-colors"
            >
              Calcular descriptores
            </button>
            <button
              type="button"
              onClick={() => onQuickTool('geometry_3d')}
              className="px-3 py-1.5 text-xs bg-[#ffffff] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] hover:text-[#684d5e] transition-colors"
            >
              Generar geometría 3D
            </button>
            <button
              type="button"
              onClick={() => onQuickTool('prepare_pdbqt')}
              className="px-3 py-1.5 text-xs bg-[#ffffff] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] hover:text-[#684d5e] transition-colors"
            >
              Preparar PDBQT
            </button>
          </div>
        </div>
      );
    }

    // 2. 3D MOL / PDBQT / PDB / BOX
    if (file.kind === 'mol3d' || file.kind === 'pdbqt' || file.kind === 'pdb' || file.kind === 'box') {
      let ligandPosesToShow: LigandPose3D[] = activeDlgPoses;
      let interactionsToShow: MolecularInteraction[] = activeInteractions;
      let boxesToShow: DockingBox[] = referenceBoxes;
      let sceneMode: 'site' | 'boxes' | 'ligand3d' = target?.sceneMode ?? 'site';
      let currentReceptorId: string | undefined = receptorFile?.id;
      let currentReceptorName: string | undefined = receptorFile?.name;
      let currentReceptorText = receptorText;
      let currentReceptorFormat: 'pdb' | 'pdbqt' = receptorFormat;
      let currentReceptorAtoms = receptorAtoms;

      if (file.kind === 'mol3d') {
        const parsed = parseV2000Mol(rawText);
        ligandPosesToShow = [{ label: file.name, atoms: parsed.atoms, rawText, format: 'sdf', primary: true }];
        interactionsToShow = [];
        boxesToShow = [];
        sceneMode = 'ligand3d';
      } else if (file.kind === 'pdbqt') {
        const atoms = parsePdbOrPdbqtAtoms(rawText);
        const isProteinPdbqt =
          atoms.length > 100 &&
          atoms.some((a) => /^(ALA|GLY|VAL|LEU|ILE|SER|THR|CYS|MET|HIS|ASP|GLU|ASN|GLN|LYS|ARG|PHE|TYR|TRP|PRO)$/i.test(a.resName));
        if (isProteinPdbqt) {
          currentReceptorId = file.id;
          currentReceptorName = file.name;
          currentReceptorText = rawText;
          currentReceptorFormat = 'pdbqt';
          currentReceptorAtoms = atoms;
          const pairedDlg = allFiles.find(
            (f) => f.kind === 'dlg' && f.origin.parentFileIds.includes(file.id)
          );
          if (!pairedDlg) {
            ligandPosesToShow = [];
            interactionsToShow = [];
          }
          sceneMode = 'site';
        } else {
          ligandPosesToShow = [{ label: file.name, atoms, rawText, format: 'pdbqt', primary: true }];
          interactionsToShow = [];
          boxesToShow = [];
          sceneMode = 'ligand3d';
        }
      } else if (file.kind === 'pdb') {
        currentReceptorId = file.id;
        currentReceptorName = file.name;
        currentReceptorText = rawText;
        currentReceptorFormat = 'pdb';
        currentReceptorAtoms = parsePdbOrPdbqtAtoms(rawText);

        // Only overlay a .dlg pose onto this .pdb if it was explicitly docked against this receptor
        // or if this is the sole receptor in the campaign (prevents Mpro poses hijacking 7LBR camera!)
        const pdbFiles = allFiles.filter((f) => f.kind === 'pdb');
        const pairedDlg = allFiles.find(
          (f) => f.kind === 'dlg' && f.origin.parentFileIds.includes(file.id)
        );
        if (pairedDlg) {
          const parsedPaired = parseDlgFile(bytesToText(pairedDlg.bytes), {
            rmsdCutoff: activeCriteria.pose.rmstol,
            minPopulationPct: activeMinPopPct,
          });
          const orderedPaired = parsedPaired.chosenPose
            ? [parsedPaired.chosenPose, ...parsedPaired.poses.filter((p) => p !== parsedPaired.chosenPose)]
            : parsedPaired.poses;
          ligandPosesToShow = orderedPaired.slice(0, 5).map((p, i) => ({
            label: `Pose ${p.rank} (${p.energy.toFixed(2)} kcal/mol)`,
            atoms: p.atoms,
            primary: i === 0,
          }));
          interactionsToShow =
            ligandPosesToShow.length > 0 && currentReceptorAtoms.length > 0
              ? detectInteractions(ligandPosesToShow[0].atoms, currentReceptorAtoms)
              : [];
        } else if (pdbFiles.length > 1) {
          ligandPosesToShow = [];
          interactionsToShow = [];
        } else if (ligandPosesToShow.length > 0 && currentReceptorAtoms.length > 0) {
          interactionsToShow = detectInteractions(ligandPosesToShow[0].atoms, currentReceptorAtoms);
        }

        // Filter reference boxes to only those spatially compatible with this PDB's coordinate bounds
        if (currentReceptorAtoms.length > 0) {
          let minX = Infinity, maxX = -Infinity;
          let minY = Infinity, maxY = -Infinity;
          let minZ = Infinity, maxZ = -Infinity;
          for (const a of currentReceptorAtoms) {
            if (a.x < minX) minX = a.x;
            if (a.x > maxX) maxX = a.x;
            if (a.y < minY) minY = a.y;
            if (a.y > maxY) maxY = a.y;
            if (a.z < minZ) minZ = a.z;
            if (a.z > maxZ) maxZ = a.z;
          }
          const margin = 20;
          boxesToShow = referenceBoxes.filter((b) => {
            const [cx, cy, cz] = b.center;
            return (
              cx >= minX - margin && cx <= maxX + margin &&
              cy >= minY - margin && cy <= maxY + margin &&
              cz >= minZ - margin && cz <= maxZ + margin
            );
          });
        }
      } else if (file.kind === 'box') {
        sceneMode = 'boxes';
      }

      let boxInfo: DockingBox | null = null;
      if (file.kind === 'box') {
        try {
          boxInfo = JSON.parse(rawText) as DockingBox;
        } catch {
          boxInfo = null;
        }
      }

      const pdbSiteCheck =
        file.kind === 'pdb' && catalyticResidue
          ? analyzeReceptorCoCrystalDistance(
              rawText,
              catalyticResidue,
              activeCriteria.sitio.distancia_maxima_catalitico
            )
          : undefined;

      return (
        <div className="space-y-4">
          {file.audit.discrepancies.length > 0 && (
            <VerdictBanner verdict="rechaza" detail={file.audit.discrepancies.join(' ')} />
          )}

          {/* INTERLOCK #3: Catalytic residue + co-crystal HETATM distance check on PDB */}
          {file.kind === 'pdb' && (
            <div className="space-y-2">
              <div className="bg-[#ffffff] border border-[#e2dfd5] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="text-[#6a665e]">Residuo catalítico (Interlock #3): </span>
                  {catalyticResidue ? (
                    <span className="font-mono font-medium text-[#15130f]">
                      {catalyticResidue.resName}
                      {catalyticResidue.resSeq}
                      {catalyticResidue.chain ? `:${catalyticResidue.chain}` : ''}
                    </span>
                  ) : (
                    <span className="text-[#a0523a] font-medium">Sin declarar</span>
                  )}
                  {pdbSiteCheck?.coCrystalHetName && pdbSiteCheck.distanceAngstrom !== undefined && (
                    <span className="ml-2 text-[11px] font-mono text-[#6a665e]">
                      · HETATM {pdbSiteCheck.coCrystalHetName} a{' '}
                      <strong className={pdbSiteCheck.exceeds15A ? 'text-[#a0523a]' : 'text-[#15130f]'}>
                        {pdbSiteCheck.distanceAngstrom.toFixed(1)} Å
                      </strong>
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  {onDeclareCatalyticResidue && (
                    <button
                      type="button"
                      onClick={() => setEditingCat((v) => !v)}
                      className="text-[11px] text-[#684d5e] hover:underline"
                    >
                      {editingCat ? 'Cerrar' : catalyticResidue ? 'Cambiar residuo' : 'Declarar residuo'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onQuickTool('define_box')}
                    className="px-2.5 py-1 text-[11px] bg-[#f3f1e8] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e]"
                  >
                    Definir caja
                  </button>
                </div>
              </div>

              {editingCat && onDeclareCatalyticResidue && (
                <div className="bg-[#ffffff] border border-[#e2dfd5] p-3 flex flex-wrap items-end gap-2 text-xs">
                  <div>
                    <label className="block text-[10px] text-[#6a665e]">Residuo</label>
                    <input
                      type="text"
                      value={catNameInput}
                      onChange={(e) => setCatNameInput(e.target.value)}
                      className="w-20 bg-[#f3f1e8] border border-[#e2dfd5] px-2 py-1 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#6a665e]">Número</label>
                    <input
                      type="number"
                      value={catSeqInput}
                      onChange={(e) => setCatSeqInput(e.target.value)}
                      className="w-20 bg-[#f3f1e8] border border-[#e2dfd5] px-2 py-1 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#6a665e]">Cadena</label>
                    <input
                      type="text"
                      value={catChainInput}
                      onChange={(e) => setCatChainInput(e.target.value)}
                      className="w-14 bg-[#f3f1e8] border border-[#e2dfd5] px-2 py-1 font-mono text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const seq = parseInt(catSeqInput, 10);
                      if (!Number.isFinite(seq) || seq <= 0) return;
                      onDeclareCatalyticResidue({
                        resName: (catNameInput || 'RES').trim().toUpperCase(),
                        resSeq: seq,
                        chain: (catChainInput || 'A').trim().toUpperCase(),
                        declaredAt: new Date().toISOString(),
                      });
                      setEditingCat(false);
                    }}
                    className="px-3 py-1 bg-[#684d5e] text-white text-xs hover:bg-[#553e4c]"
                  >
                    Guardar para campaña
                  </button>
                </div>
              )}

              {pdbSiteCheck?.exceeds15A && (
                <div className="border-2 border-[#a0523a] bg-[#ffffff] p-3 flex items-start gap-2.5 text-xs">
                  <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[#a0523a]">
                      Interlock #3 — Este ligando no está en el sitio catalítico ({pdbSiteCheck.distanceAngstrom?.toFixed(1)} Å &gt; {activeCriteria.sitio.distancia_maxima_catalitico.toFixed(1)} Å)
                    </div>
                    <p className="text-[11px] text-[#6a665e] mt-0.5">{pdbSiteCheck.warning}</p>
                    <p className="text-[11px] text-[#15130f] mt-1">
                      <strong>Qué hacer:</strong> al definir la caja de sitio activo, centrala en {pdbSiteCheck.catalyticResidueLabel} y no en el HETATM co-cristalizado.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          {boxInfo && (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
              <MetricCell
                label="Rol de caja"
                value={boxInfo.role === 'control_nulo' ? 'Control nulo' : 'Sitio activo'}
                file={file}
                lineNumber={findLineNumber(rawText, '"role"')}
                expression="box.role"
                onJump={jumpToLine}
              />
              <MetricCell
                label="Centro (X, Y, Z)"
                value={boxInfo.center.map((n) => n.toFixed(1)).join(', ')}
                unit="Å"
                file={file}
                lineNumber={findLineNumber(rawText, '"center"')}
                expression="box.center"
                onJump={jumpToLine}
              />
              <MetricCell
                label="Dimensiones"
                value={boxInfo.size.map((n) => n.toFixed(0)).join('×')}
                unit="Å"
                file={file}
                lineNumber={findLineNumber(rawText, '"size"')}
                expression="box.size"
                onJump={jumpToLine}
              />
            </div>
          )}

          <div className="h-[420px] border border-[#e2dfd5]">
            <Molecular3DViewer
              receptorId={currentReceptorId}
              receptorName={currentReceptorName}
              receptorText={currentReceptorText}
              receptorFormat={currentReceptorFormat}
              receptorAtoms={currentReceptorAtoms}
              ligandPoses={ligandPosesToShow}
              interactions={sceneMode === 'site' ? interactionsToShow : []}
              boxes={boxesToShow}
              catalyticResidue={catalyticResidue}
              initialMode={sceneMode}
            />
          </div>
        </div>
      );
    }

    // 3. DOCKING .DLG (AutoDock-GPU + Vina auto-detection)
    if (file.kind === 'dlg') {
      const parsed = parseDlgFile(rawText, {
        rmsdCutoff: activeCriteria.pose.rmstol,
        minPopulationPct: activeMinPopPct,
        useRawRmsdTable,
      });

      if (parsed.parseStatus !== 'ok') {
        return (
          <div className="space-y-4">
            <VerdictBanner
              verdict="no_verificable"
              detail={
                parsed.errorReason ||
                'No verificable acá: el archivo .dlg no coincide con formato AutoDock-GPU ni Vina.'
              }
            />
            {file.audit.discrepancies.length > 0 && (
              <VerdictBanner verdict="rechaza" detail={file.audit.discrepancies.join(' ')} />
            )}
            <div className="bg-[#ffffff] border border-[#e2dfd5] p-4 text-xs text-[#6a665e] space-y-2">
              <p>
                Abrí la pestaña <strong className="text-[#15130f]">Texto</strong> para inspeccionar el contenido exacto
                línea por línea o <strong className="text-[#15130f]">Auditoría y linaje</strong> para revisar los
                hallazgos del parser.
              </p>
            </div>
          </div>
        );
      }

      const isGpu = parsed.format === 'autodock_gpu';
      const chosenRank = parsed.chosenCluster?.rank ?? parsed.chosenCluster?.clusterId ?? 1;
      const chosenEnergy = parsed.chosenPose?.energy ?? parsed.chosenCluster?.bestEnergy ?? parsed.poses[0]?.energy ?? 0;
      const absMinEnergy = parsed.poses[0]?.energy ?? chosenEnergy;
      const orderedPoses3d = parsed.chosenPose
        ? [parsed.chosenPose, ...parsed.poses.filter((p) => p !== parsed.chosenPose)]
        : parsed.poses;
      const poses3d = orderedPoses3d.slice(0, 5).map((p, idx) => ({
        label:
          isGpu && p.run
            ? `Pose ${p.rank} · Run ${p.run} (${p.energy.toFixed(2)} kcal/mol)`
            : `Pose ${p.rank} (${p.energy.toFixed(2)} kcal/mol)`,
        atoms: p.atoms,
        primary: idx === 0,
      }));
      const poseInts =
        parsed.chosenPose && receptorAtoms.length > 0
          ? detectInteractions(parsed.chosenPose.atoms, receptorAtoms)
          : [];
      const boxLine = findLineNumber(rawText, /BOX_CENTER|grid\s*center/i);

      return (
        <div className="space-y-4">
          {file.audit.discrepancies.length > 0 && (
            <VerdictBanner verdict="rechaza" detail={file.audit.discrepancies.join(' ')} />
          )}

          {/* Clustering source declaration bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] border border-[#e2dfd5] px-3.5 py-2 text-xs">
            <div className="text-[#15130f]">
              <span className="text-[#6a665e]">Agrupamiento: </span>
              <span className="font-mono font-medium">{parsed.clusteringSourceLabel}</span>
              <span className="text-[#d8d5cc] mx-2">·</span>
              <span className="font-mono tabular-nums text-[#15130f]">{parsed.clusters.length} clusters</span>
              {!parsed.chosenClusterMeetsMinPopulation && (
                <>
                  <span className="text-[#d8d5cc] mx-2">·</span>
                  <span className="text-[#a0523a]">Sin población suficiente (&lt; {activeMinPopPct}% · se elige menor ΔG)</span>
                </>
              )}
            </div>
            {isGpu && parsed.dlgRmsdTolerance && parsed.dlgRmsdTolerance > activeCriteria.pose.rmstol + 0.01 && (
              <label className="flex items-center gap-1.5 text-[11px] text-[#6a665e] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={useRawRmsdTable}
                  onChange={(e) => setUseRawRmsdTable(e.target.checked)}
                  className="accent-[#684d5e]"
                />
                Usar RMSD TABLE original sin reagrupar ({parsed.dlgRmsdTolerance.toFixed(1)} Å)
              </label>
            )}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
            <MetricCell
              label="ΔG pose elegida"
              value={chosenEnergy.toFixed(2)}
              unit={
                Math.abs(chosenEnergy - absMinEnergy) > 0.005
                  ? `kcal/mol (mín. ${absMinEnergy.toFixed(2)})`
                  : 'kcal/mol'
              }
              file={file}
              lineNumber={parsed.chosenPose?.lineNumber ?? parsed.poses[0]?.lineNumber ?? 1}
              expression="chosen_cluster.best_energy"
              onJump={jumpToLine}
            />
            <MetricCell
              label={
                parsed.chosenClusterMeetsMinPopulation
                  ? `Cluster elegido (≥${activeMinPopPct}%)`
                  : 'Cluster elegido (sin población)'
              }
              value={parsed.chosenCluster ? `#${chosenRank}` : 'N/D'}
              unit={
                parsed.chosenCluster
                  ? `${parsed.chosenCluster.size}/${parsed.poses.length} (${parsed.chosenCluster.populationPct}%)${
                      parsed.chosenClusterMeetsMinPopulation ? '' : ' · sin población suficiente'
                    }`
                  : ''
              }
              file={file}
              lineNumber={parsed.chosenCluster?.lineNumber ?? 1}
              expression={
                parsed.clusteringSource === 'rmsd_table'
                  ? `RMSD_TABLE_${parsed.rmsdCutoffUsed.toFixed(1)}A`
                  : `cluster_${parsed.rmsdCutoffUsed.toFixed(1)}A_pop10`
              }
              onJump={jumpToLine}
            />
            <MetricCell
              label={isGpu ? 'Corridas / Clusters' : 'Poses / Clusters'}
              value={`${parsed.poses.length} / ${parsed.clusters.length}`}
              unit={`RMSD ≤ ${parsed.rmsdCutoffUsed.toFixed(1)} Å`}
              file={file}
              lineNumber={parsed.poses[0]?.lineNumber ?? 1}
              expression={isGpu ? 'count(DOCKED) / clusters' : 'count(MODEL)'}
              onJump={jumpToLine}
            />
            <MetricCell
              label="Centro caja (Grid center)"
              value={parsed.boxCenter ? parsed.boxCenter.map((v) => v.toFixed(1)).join(', ') : 'No declarado'}
              unit={parsed.boxCenter ? 'Å' : ''}
              file={file}
              lineNumber={boxLine}
              expression={isGpu ? 'Grid center' : 'BOX_CENTER'}
              onJump={jumpToLine}
            />
          </div>

          {/* INTERLOCK #7(b): Non-convergent null control */}
          {file.audit.detectedBoxRole === 'control_nulo' && !parsed.chosenClusterMeetsMinPopulation && (
            <div className="border-2 border-[#a0523a] bg-[#ffffff] p-3 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-[#a0523a]">
                  Interlock #7(b) — control nulo no evaluable: el docking no converge ahí
                </div>
                <p className="text-[11px] text-[#15130f] mt-0.5 leading-relaxed">
                  Ningún cluster en esta caja nula alcanza el {activeMinPopPct} % de las corridas (población máxima:{' '}
                  <strong className="font-mono">{parsed.chosenCluster?.populationPct.toFixed(1) ?? '0.0'}%</strong>). Un ΔG sin convergencia es ruido y <strong>NO cuenta como aprobado</strong> para discriminar contra el sitio activo.
                </p>
              </div>
            </div>
          )}

          {/* INTERLOCK #9: Non-physical pose (heavy-atom steric clash with receptor) */}
          {receptorAtoms.length > 0 && parsed.chosenPose && parsed.chosenPose.atoms.length > 0 && (() => {
            const minHeavy = activeCriteria.geometria.distancia_minima_pesados;
            const clash = checkPoseStericClashes(parsed.chosenPose.atoms, receptorAtoms, minHeavy);
            if (!clash.hasClash) return null;
            return (
              <div className="border-2 border-[#a0523a] bg-[#ffffff] p-3 text-xs flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-[#a0523a]">
                    Interlock #9 — pose no física: interpenetra el receptor
                  </div>
                  <p className="text-[11px] text-[#15130f] mt-0.5 leading-relaxed">
                    Distancia mínima entre átomos pesados ligando–receptor:{' '}
                    <strong className="font-mono text-[#a0523a]">{clash.minDistanceAngstrom?.toFixed(2)} Å</strong> (&lt; {minHeavy.toFixed(2)} Å;{' '}
                    <strong className="font-mono">{clash.clashCount}</strong> choque(s) estérico(s), ej.{' '}
                    <span className="font-mono">
                      {clash.clashes
                        .slice(0, 3)
                        .map((c) => `${c.ligandAtom}–${c.receptorResidue}.${c.receptorAtom} (${c.distance.toFixed(2)} Å)`)
                        .join(', ')}
                    </span>
                    ). Esta pose no es apta para MD.
                  </p>
                </div>
              </div>
            );
          })()}

          {/* INTERLOCK #4: Positive Control (Redocking) Thermodynamic Coherence */}
          <div className="space-y-2">
            {file.interlockMetadata?.positiveControl && (
              <div
                className={`p-3.5 border text-xs ${
                  file.interlockMetadata.positiveControl.valid
                    ? 'bg-[#ffffff] border-[#e2dfd5] border-l-4 border-l-[#63b4db]'
                    : 'bg-[#ffffff] border-2 border-[#a0523a]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2 flex-1">
                    {file.interlockMetadata.positiveControl.valid ? (
                      <CheckCircle2 className="w-4 h-4 text-[#63b4db] shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
                    )}
                    <div>
                      <div
                        className={`font-semibold ${
                          file.interlockMetadata.positiveControl.valid ? 'text-[#15130f]' : 'text-[#a0523a]'
                        }`}
                      >
                        {file.interlockMetadata.positiveControl.valid
                          ? 'Interlock #4 — Control positivo coherente (VÁLIDO)'
                          : 'Interlock #4 — ΔG incoherente con la actividad conocida'}
                      </div>
                      <p className="text-[11px] text-[#15130f] mt-1 leading-relaxed">
                        {file.interlockMetadata.positiveControl.reason}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-3 font-mono text-[11px] text-[#6a665e]">
                        <span>ΔG obs: {file.interlockMetadata.positiveControl.observedDeltaG.toFixed(2)} kcal/mol</span>
                        <span>·</span>
                        {file.interlockMetadata.positiveControl.estimatedKiFormatted && (
                          <>
                            <span>Kᵢ est: {file.interlockMetadata.positiveControl.estimatedKiFormatted}</span>
                            <span>·</span>
                          </>
                        )}
                        {file.interlockMetadata.positiveControl.foldFactor !== undefined && (
                          <>
                            <span className={file.interlockMetadata.positiveControl.valid ? 'text-[#15130f]' : 'text-[#a0523a] font-semibold'}>
                              factor: ~{file.interlockMetadata.positiveControl.foldFactor >= 100 ? Math.round(file.interlockMetadata.positiveControl.foldFactor) : file.interlockMetadata.positiveControl.foldFactor.toFixed(1)}×
                            </span>
                            <span>·</span>
                          </>
                        )}
                        <span>ΔG esp: {file.interlockMetadata.positiveControl.expectedDeltaG.toFixed(2)} kcal/mol</span>
                        <span>·</span>
                        <span>RMSD cristal: {file.interlockMetadata.positiveControl.rmsdCrystalAngstrom.toFixed(2)} Å</span>
                      </div>
                    </div>
                  </div>
                  {onSavePositiveControl && (
                    <button
                      type="button"
                      onClick={() => setShowPcForm((v) => !v)}
                      className="text-[11px] text-[#684d5e] hover:underline shrink-0"
                    >
                      {showPcForm ? 'Cerrar' : 'Reevaluar'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {!file.interlockMetadata?.positiveControl && onSavePositiveControl && (
              <div className="bg-[#ffffff] border border-[#e2dfd5] px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                <span className="text-[#6a665e]">
                  ¿Este <span className="font-mono">.dlg</span> es un redocking de control positivo?
                </span>
                <button
                  type="button"
                  onClick={() => setShowPcForm((v) => !v)}
                  className="text-[#684d5e] font-medium hover:underline"
                >
                  {showPcForm ? 'Cancelar' : 'Validar control positivo (Interlock #4)'}
                </button>
              </div>
            )}

            {showPcForm && onSavePositiveControl && (
              <div className="bg-[#ffffff] border border-[#d8d5cc] p-3.5 space-y-3 text-xs">
                <div className="font-semibold text-[#15130f]">
                  Validación termodinámica de redocking (Interlock #4)
                </div>
                <p className="text-[11px] text-[#6a665e]">
                  Ingresá la actividad experimental del co-cristal y el RMSD cristalográfico. Se calcula Kᵢ = exp(ΔG / RT) (T = {activeCriteria.scoring.temperatura_K.toFixed(2)} K) para ΔG = {chosenEnergy.toFixed(2)} kcal/mol. Si difiere en más de {activeCriteria.scoring.ordenes_dG_actividad} órdenes de magnitud (&gt; {Math.pow(10, activeCriteria.scoring.ordenes_dG_actividad)}×), se marca «ΔG incoherente con la actividad conocida» aunque el RMSD sea bajo.
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label className="block text-[10px] text-[#6a665e] mb-0.5">Tipo</label>
                    <select
                      value={pcType}
                      onChange={(e) => setPcType(e.target.value as 'IC50' | 'Ki' | 'Kd')}
                      className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2 py-1.5 text-xs font-mono"
                    >
                      <option value="IC50">IC₅₀</option>
                      <option value="Ki">Kᵢ</option>
                      <option value="Kd">K_d</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#6a665e] mb-0.5">Valor *</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={pcValue}
                      onChange={(e) => setPcValue(e.target.value)}
                      placeholder="Ej. 2.8"
                      className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2 py-1.5 text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#6a665e] mb-0.5">Unidad</label>
                    <select
                      value={pcUnit}
                      onChange={(e) => setPcUnit(e.target.value as 'nM' | 'uM' | 'mM' | 'M')}
                      className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2 py-1.5 text-xs font-mono"
                    >
                      <option value="nM">nM</option>
                      <option value="uM">µM</option>
                      <option value="mM">mM</option>
                      <option value="M">M</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#6a665e] mb-0.5">RMSD cristal (Å) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={pcRmsd}
                      onChange={(e) => setPcRmsd(e.target.value)}
                      placeholder="Ej. 0.85"
                      className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2 py-1.5 text-xs font-mono tabular-nums"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPcForm(false)}
                    className="px-3 py-1.5 text-xs text-[#6a665e] hover:text-[#15130f]"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={!parseFloat(pcValue) || Number.isNaN(parseFloat(pcRmsd))}
                    onClick={() => {
                      const val = parseFloat(pcValue);
                      const rmsd = parseFloat(pcRmsd);
                      if (!Number.isFinite(val) || val <= 0 || !Number.isFinite(rmsd) || rmsd < 0) return;
                      const evalRes = evaluatePositiveControl({
                        observedDeltaG: chosenEnergy,
                        activityType: pcType,
                        activityValue: val,
                        activityUnit: pcUnit,
                        rmsdCrystalAngstrom: rmsd,
                        temperatureK: activeCriteria.scoring.temperatura_K,
                        maxOrdersOfMagnitude: activeCriteria.scoring.ordenes_dG_actividad,
                      });
                      onSavePositiveControl(file.id, evalRes);
                      setShowPcForm(false);
                    }}
                    className="px-3.5 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40"
                  >
                    Evaluar y registrar en linaje
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="h-[360px] border border-[#e2dfd5]">
            <Molecular3DViewer
              receptorId={receptorFile?.id}
              receptorName={receptorFile?.name}
              receptorText={receptorText}
              receptorFormat={receptorFormat}
              receptorAtoms={receptorAtoms}
              ligandPoses={poses3d}
              interactions={poseInts}
              boxes={referenceBoxes}
              catalyticResidue={catalyticResidue}
              initialMode={target?.sceneMode ?? 'site'}
            />
          </div>

          <div className="border border-[#e2dfd5] bg-[#ffffff] overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#f3f1e8] text-[#6a665e] border-b border-[#e2dfd5]">
                <tr>
                  <th className="px-3 py-2 font-medium">Rank</th>
                  {isGpu && <th className="px-3 py-2 font-medium">Run</th>}
                  {isGpu && <th className="px-3 py-2 font-medium">Cluster</th>}
                  <th className="px-3 py-2 font-medium">Afinidad (kcal/mol)</th>
                  <th className="px-3 py-2 font-medium">{isGpu ? 'Cluster RMSD (Å)' : 'RMSD l.b. (Å)'}</th>
                  <th className="px-3 py-2 font-medium">{isGpu ? 'Ref RMSD (Å)' : 'RMSD u.b. (Å)'}</th>
                  <th className="px-3 py-2 font-medium">Línea .dlg</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e2dfd5] font-mono tabular-nums">
                {parsed.poses.map((p) => (
                  <tr key={`${p.rank}_${p.run ?? 0}`} className="hover:bg-[#f3f1e8]">
                    <td className="px-3 py-2 text-[#15130f]">#{p.rank}</td>
                    {isGpu && <td className="px-3 py-2 text-[#15130f]">{p.run ?? '–'}</td>}
                    {isGpu && (
                      <td className="px-3 py-2 text-[#6a665e]">
                        {p.clusterRank ? `#${p.clusterRank}.${p.subRank ?? 1}` : '–'}
                      </td>
                    )}
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => jumpToLine(p.lineNumber)}
                        className="text-[#15130f] border-b-2 border-[#63b4db] hover:text-[#684d5e]"
                      >
                        {p.energy.toFixed(2)}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-[#6a665e]">{p.rmsdLower.toFixed(2)}</td>
                    <td className="px-3 py-2 text-[#6a665e]">{p.rmsdUpper.toFixed(2)}</td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => jumpToLine(p.lineNumber)}
                        className="text-[#6a665e] hover:text-[#684d5e]"
                      >
                        L{p.lineNumber}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    // 4. DESCRIPTORS
    if (file.kind === 'descriptors') {
      try {
        const d = JSON.parse(rawText) as ComputedDescriptors;
        return (
          <div className="space-y-4">
            <VerdictBanner
              verdict={d.lipinskiVerdict}
              detail={`Fórmula ${d.formula} · ${d.lipinskiViolations} violaciones de la regla de Lipinski (${d.heavyAtoms} átomos pesados). Clic en cualquier métrica para abrir su línea exacta.`}
            />
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              <MetricCell
                label="Masa molecular"
                value={d.molecularWeight.toFixed(2)}
                unit="Da"
                file={file}
                lineNumber={findLineNumber(rawText, '"molecularWeight"')}
                expression="molecularWeight"
                onJump={jumpToLine}
              />
              <MetricCell
                label="cLogP (Wildman-Crippen)"
                value={d.clogP.toFixed(2)}
                file={file}
                lineNumber={findLineNumber(rawText, '"clogP"')}
                expression="OpenChemLib.logP"
                onJump={jumpToLine}
              />
              <MetricCell
                label="TPSA"
                value={d.tpsa.toFixed(2)}
                unit="Å²"
                file={file}
                lineNumber={findLineNumber(rawText, '"tpsa"')}
                expression="OpenChemLib.polarSurfaceArea"
                onJump={jumpToLine}
              />
              <MetricCell
                label="Refractividad molar"
                value={d.molarRefractivity.toFixed(2)}
                unit="cm³/mol"
                file={file}
                lineNumber={findLineNumber(rawText, '"molarRefractivity"')}
                expression="molarRefractivity"
                onJump={jumpToLine}
              />
              <MetricCell
                label="Dadores puente H (HBD)"
                value={String(d.hbd)}
                file={file}
                lineNumber={findLineNumber(rawText, '"hbd"')}
                expression="donorCount"
                onJump={jumpToLine}
              />
              <MetricCell
                label="Aceptores puente H (HBA)"
                value={String(d.hba)}
                file={file}
                lineNumber={findLineNumber(rawText, '"hba"')}
                expression="acceptorCount"
                onJump={jumpToLine}
              />
              <MetricCell
                label="Enlaces rotables"
                value={String(d.rotatableBonds)}
                file={file}
                lineNumber={findLineNumber(rawText, '"rotatableBonds"')}
                expression="rotatableBondCount"
                onJump={jumpToLine}
              />
              <MetricCell
                label="Violaciones Lipinski"
                value={String(d.lipinskiViolations)}
                unit="/ 4"
                file={file}
                lineNumber={findLineNumber(rawText, '"lipinskiViolations"')}
                expression="lipinskiViolations"
                onJump={jumpToLine}
              />
            </div>
          </div>
        );
      } catch {
        return <p className="text-xs text-[#a0523a]">No se pudo interpretar el archivo de descriptores.</p>;
      }
    }

    // 5. ELECTRONIC ENERGIES (HOMO / LUMO / GAP / DIPOLE)
    if (file.kind === 'electronic') {
      try {
        const el = JSON.parse(rawText) as ElectronicProperties;
        if (
          el.converged !== true ||
          el.homoEv === undefined ||
          el.lumoEv === undefined ||
          el.gapEv === undefined ||
          el.dipoleDebye === undefined
        ) {
          return (
            <div className="space-y-2 border border-[#a0523a] bg-[#fbf3ef] p-4">
              <p className="text-xs font-semibold text-[#a0523a]">No verificable: sin HOMO, LUMO ni gap</p>
              <p className="text-xs text-[#6a665e]">
                {el.cause ??
                  'Este archivo no trae un cálculo GFN2-xTB convergido (por ejemplo, es de una versión anterior que no corría el método que decía).'}
              </p>
            </div>
          );
        }
        return (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              <MetricCell
                label="HOMO"
                value={el.homoEv.toFixed(2)}
                unit="eV"
                file={file}
                lineNumber={findLineNumber(rawText, '"homoEv"')}
                expression="E_HOMO"
                onJump={jumpToLine}
              />
              <MetricCell
                label="LUMO"
                value={el.lumoEv.toFixed(2)}
                unit="eV"
                file={file}
                lineNumber={findLineNumber(rawText, '"lumoEv"')}
                expression="E_LUMO"
                onJump={jumpToLine}
              />
              <MetricCell
                label="Gap HOMO–LUMO"
                value={el.gapEv.toFixed(2)}
                unit="eV"
                file={file}
                lineNumber={findLineNumber(rawText, '"gapEv"')}
                expression="E_LUMO - E_HOMO"
                onJump={jumpToLine}
              />
              <MetricCell
                label="Momento dipolar"
                value={el.dipoleDebye.toFixed(2)}
                unit="D"
                file={file}
                lineNumber={findLineNumber(rawText, '"dipoleDebye"')}
                expression="mu_3D"
                onJump={jumpToLine}
              />
            </div>

            {/* Orbital energy level schematic */}
            <div className="bg-[#ffffff] border border-[#e2dfd5] p-4">
              <div className="text-xs text-[#6a665e] mb-3">Diagrama de orbitales frontera ({el.method})</div>
              <svg viewBox="0 0 500 150" className="w-full h-[140px]">
                <line x1={60} y1={35} x2={260} y2={35} stroke="#a0523a" strokeWidth={2.5} />
                <text x={275} y={39} fill="#a0523a" fontSize="12" fontFamily="IBM Plex Mono, monospace">
                  LUMO {el.lumoEv.toFixed(2)} eV
                </text>

                <line x1={160} y1={42} x2={160} y2={108} stroke="#684d5e" strokeWidth={1.5} strokeDasharray="4 3" />
                <text x={172} y={79} fill="#684d5e" fontSize="12" fontFamily="IBM Plex Mono, monospace">
                  ΔE = {el.gapEv.toFixed(2)} eV (η = {(el.hardnessEv ?? el.gapEv / 2).toFixed(2)} eV)
                </text>

                <line x1={60} y1={115} x2={260} y2={115} stroke="#63b4db" strokeWidth={2.5} />
                <text x={275} y={119} fill="#15130f" fontSize="12" fontFamily="IBM Plex Mono, monospace">
                  HOMO {el.homoEv.toFixed(2)} eV (carga {el.charge}, {el.nElectrons} e⁻)
                </text>
              </svg>
            </div>
          </div>
        );
      } catch {
        return <p className="text-xs text-[#a0523a]">Error al leer archivo de energías electrónicas.</p>;
      }
    }

    // 6. CLUSTERS
    if (file.kind === 'clusters') {
      try {
        const payload = JSON.parse(rawText) as {
          sourceDlgFileName: string;
          sourceDlgFileId: string;
          clusteringSourceLabel?: string;
          rmsdCutoffAngstrom: number;
          chosenClusterMeetsMinPopulation?: boolean;
          chosenClusterRank?: number;
          chosenClusterId: number;
          boxCenter?: [number, number, number] | null;
          clusters: DockingCluster[];
        };
        const chosenRank = payload.chosenClusterRank ?? payload.chosenClusterId;
        const sourceLabel =
          payload.clusteringSourceLabel ?? `Clustering RMSD ≤ ${payload.rmsdCutoffAngstrom} Å`;
        return (
          <div className="space-y-4">
            <div className="text-xs text-[#15130f] flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] border border-[#e2dfd5] px-3.5 py-2.5">
              <span>
                <span className="font-mono">{sourceLabel}</span> sobre{' '}
                <strong className="font-mono text-[#684d5e]">{payload.sourceDlgFileName}</strong> ·{' '}
                <span className="font-mono tabular-nums">{payload.clusters.length} clusters</span> · Elegido:{' '}
                <strong className="font-mono text-[#15130f]">#{chosenRank}</strong>
                {payload.chosenClusterMeetsMinPopulation === false && (
                  <>
                    {' · '}
                    <span className="text-[#a0523a] font-medium">Sin población suficiente</span>
                  </>
                )}
                {payload.boxCenter && (
                  <>
                    {' · '}Centro caja:{' '}
                    <span className="font-mono text-[#6a665e]">
                      ({payload.boxCenter.map((v) => v.toFixed(1)).join(', ')}) Å
                    </span>
                  </>
                )}
              </span>
              <button
                type="button"
                onClick={() => onOpenCitation(payload.sourceDlgFileId, 1, 'visual')}
                className="text-[#684d5e] border-b border-[#63b4db] hover:text-[#15130f] font-mono shrink-0"
              >
                Abrir .dlg
              </button>
            </div>

            <div className="border border-[#e2dfd5] bg-[#ffffff] overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#f3f1e8] text-[#6a665e] border-b border-[#e2dfd5]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Rank / Cluster</th>
                    <th className="px-3 py-2 font-medium">Población</th>
                    <th className="px-3 py-2 font-medium">Mejor ΔG (kcal/mol)</th>
                    <th className="px-3 py-2 font-medium">ΔG media</th>
                    <th className="px-3 py-2 font-medium">Pose representativa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e2dfd5] font-mono tabular-nums">
                  {payload.clusters.map((cl, idx) => {
                    const clRank = cl.rank ?? cl.clusterId ?? idx + 1;
                    const isChosen = clRank === chosenRank || cl.clusterId === payload.chosenClusterId;
                    return (
                      <tr key={`${clRank}_${idx}`} className={isChosen ? 'bg-[#f3f1e8]' : 'hover:bg-[#f3f1e8]/60'}>
                        <td className="px-3 py-2 text-[#15130f] font-medium">
                          #{clRank}{' '}
                          {isChosen && <span className="text-[#684d5e] font-sans font-semibold">(elegido)</span>}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <div className="w-24 h-2 bg-[#f3f1e8] border border-[#e2dfd5]">
                              <div
                                className={isChosen ? 'h-full bg-[#684d5e]' : 'h-full bg-[#63b4db]'}
                                style={{ width: `${Math.min(100, cl.populationPct)}%` }}
                              />
                            </div>
                            <span className="text-[#15130f]">
                              {cl.populationPct.toFixed(1)}% ({cl.size})
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            onClick={() => onOpenCitation(payload.sourceDlgFileId, cl.lineNumber, 'source')}
                            className="text-[#15130f] border-b-2 border-[#63b4db] hover:text-[#684d5e]"
                          >
                            {cl.bestEnergy.toFixed(2)}
                          </button>
                        </td>
                        <td className="px-3 py-2 text-[#6a665e]">{cl.meanEnergy.toFixed(2)}</td>
                        <td className="px-3 py-2 text-[#6a665e]">
                          {cl.representativeRun ? `Run ${cl.representativeRun} (Pose #${cl.representativePoseRank})` : `Modo #${cl.representativePoseRank}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      } catch {
        return <p className="text-xs text-[#a0523a]">Error al leer clusters.</p>;
      }
    }

    // 7. INTERACTIONS (with I9 steric-clash alert < 2.2 Å)
    if (file.kind === 'interactions') {
      try {
        const payload = JSON.parse(rawText) as {
          sourceDlgFileName: string;
          receptorFileName: string;
          interactions: MolecularInteraction[];
          arm162_167Count: number;
          minNonBondedDistance?: number | null;
          stericClashCount?: number;
          isNonPhysicalPose?: boolean;
        };
        const visible =
          intFilter === 'all'
            ? payload.interactions
            : payload.interactions.filter((i) => i.type === intFilter);
        const minHeavy = activeCriteria.geometria.distancia_minima_pesados;
        const intClashes = payload.interactions.filter((i) => i.distance < minHeavy);
        const minIntDist =
          payload.interactions.length > 0
            ? Math.min(...payload.interactions.map((i) => i.distance))
            : Infinity;
        const minDist = Math.min(
          minIntDist,
          typeof payload.minNonBondedDistance === 'number' ? payload.minNonBondedDistance : Infinity
        );
        const clashCount = Math.max(payload.stericClashCount ?? 0, intClashes.length);
        const hasStericClash = Boolean(payload.isNonPhysicalPose) || clashCount > 0 || (Number.isFinite(minDist) && minDist < minHeavy);

        const activeRegion = detectReceptorHighlightRegion(
          receptorText,
          receptorAtoms,
          payload.receptorFileName || receptorFile?.name,
          catalyticResidue
        );
        const isMproArm = activeRegion?.kind === 'arm162';

        return (
          <div className="space-y-4">
            {hasStericClash && (
              <div className="border-2 border-[#a0523a] bg-[#ffffff] p-3.5 text-xs flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-[#a0523a]">
                    Interlock #9 — pose no física: interpenetra el receptor
                  </div>
                  <p className="text-[11px] text-[#15130f] mt-1 leading-relaxed">
                    Se detectaron <strong className="font-mono text-[#a0523a]">{clashCount}</strong> contacto(s) entre átomos pesados no enlazados por debajo de <strong>{minHeavy.toFixed(2)} Å</strong> (distancia mínima:{' '}
                    <strong className="font-mono text-[#a0523a]">
                      {Number.isFinite(minDist) ? `${minDist.toFixed(2)} Å` : `< ${minHeavy.toFixed(2)} Å`}
                    </strong>
                    ). Eso es un choque estérico, no una interacción física; el veredicto del archivo pasa a <strong>Rechaza</strong>.
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] border border-[#e2dfd5] px-3.5 py-2.5 text-xs">
              <div className="text-[#15130f]">
                <strong className="font-mono text-[#684d5e] tabular-nums">{payload.interactions.length}</strong>{' '}
                interacciones detectadas
                {isMproArm && (
                  <>
                    {' '}· <strong className="font-mono text-[#a0523a] tabular-nums">{payload.arm162_167Count}</strong> en brazo 162–167
                  </>
                )}
                {Number.isFinite(minDist) && (
                  <>
                    {' '}· d<sub>mín</sub>:{' '}
                    <strong className={`font-mono tabular-nums ${hasStericClash ? 'text-[#a0523a]' : 'text-[#15130f]'}`}>
                      {minDist.toFixed(2)} Å
                    </strong>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => onQuickTool('view_site')}
                className="flex items-center gap-1 text-[#684d5e] border-b border-[#63b4db] hover:text-[#15130f] font-mono"
              >
                <Box className="w-3.5 h-3.5 text-[#63b4db]" />
                Ver en 3D
              </button>
            </div>

            <div className="flex flex-wrap gap-1 bg-[#ffffff] p-1 border border-[#e2dfd5] text-[11px]">
              {(['all', 'hbond', 'hydrophobic', 'pi_stacking', 'halogen', 'salt_bridge'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setIntFilter(k)}
                  className={`px-2.5 py-1 transition-colors ${
                    intFilter === k
                      ? 'bg-[#684d5e] text-white'
                      : 'text-[#6a665e] hover:text-[#15130f] hover:bg-[#f3f1e8]'
                  }`}
                >
                  {k === 'all' ? 'Todas' : INTERACTION_LABELS[k]}
                </button>
              ))}
            </div>

            <div className="border border-[#e2dfd5] bg-[#ffffff] overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#f3f1e8] text-[#6a665e] border-b border-[#e2dfd5]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Tipo</th>
                    <th className="px-3 py-2 font-medium">Átomo ligando</th>
                    <th className="px-3 py-2 font-medium">Residuo receptor</th>
                    <th className="px-3 py-2 font-medium">Distancia (Å)</th>
                    <th className="px-3 py-2 font-medium">Región</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e2dfd5] font-mono tabular-nums">
                  {visible.map((inter) => {
                    const isClash = inter.distance < minHeavy;
                    return (
                      <tr
                        key={inter.id}
                        className={isClash ? 'bg-[#a0523a]/5 hover:bg-[#a0523a]/10' : 'hover:bg-[#f3f1e8]'}
                      >
                        <td className="px-3 py-2 font-sans text-[#15130f]">{INTERACTION_LABELS[inter.type]}</td>
                        <td className="px-3 py-2 text-[#684d5e]">{inter.ligandAtom}</td>
                        <td className="px-3 py-2 text-[#15130f]">
                          {inter.residueName}
                          {inter.residueSeq}.{inter.receptorAtom}
                        </td>
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            onClick={() => jumpToLine(findLineNumber(rawText, `"id": "${inter.id}"`))}
                            className={`border-b-2 hover:text-[#684d5e] ${
                              isClash
                                ? 'text-[#a0523a] font-semibold border-[#a0523a]'
                                : 'text-[#15130f] border-[#63b4db]'
                            }`}
                          >
                            {inter.distance.toFixed(2)} Å
                          </button>
                          {isClash && (
                            <span className="ml-1.5 font-sans text-[10px] text-[#a0523a] font-medium">
                              choque &lt; {minHeavy.toFixed(2)} Å
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-sans">
                          {isMproArm && inter.inArm162_167 ? (
                            <span className="text-[#a0523a] font-medium">Brazo 162–167</span>
                          ) : activeRegion && activeRegion.resi.includes(inter.residueSeq) ? (
                            <span className="text-[#a0523a] font-medium">{activeRegion.label}</span>
                          ) : (
                            <span className="text-[#6a665e]">Bolsillo central</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {visible.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-3 py-4 text-center font-sans text-[#6a665e]">
                        Sin interacciones de este tipo bajo los cortes geométricos actuales.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      } catch {
        return <p className="text-xs text-[#a0523a]">Error al interpretar interacciones.</p>;
      }
    }

    // 8. CONTACT MAP (LIGAND x RESIDUE HEATMAP MATRIX)
    if (file.kind === 'contact_map') {
      try {
        const cm = JSON.parse(rawText) as ContactMatrixData;
        const cellLookup = new Map<string, ContactMatrixData['cells'][number]>();
        for (const c of cm.cells) {
          cellLookup.set(`${c.ligandAtom}|${c.residueLabel}`, c);
        }

        const cellBg = (dist: number) => {
          if (dist <= 3.2) return 'bg-[#684d5e] text-white font-semibold';
          if (dist <= 4.0) return 'bg-[#63b4db]/35 text-[#15130f] font-medium';
          if (dist <= 5.0) return 'bg-[#f3f1e8] text-[#a0523a]';
          if (dist <= 6.5) return 'bg-[#ffffff] text-[#6a665e]';
          return 'bg-[#ffffff] text-[#d8d5cc]';
        };

        const cmRegion = detectReceptorHighlightRegion(
          receptorText,
          receptorAtoms,
          receptorFile?.name,
          catalyticResidue
        );
        const cmIsMpro = cmRegion?.kind === 'arm162';

        return (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <MetricCell
                label={cmIsMpro ? 'Distancia mín. al brazo 162–167' : 'Distancia mín. a región objetivo'}
                value={cm.arm162_167MinDistance.toFixed(2)}
                unit="Å"
                file={file}
                lineNumber={findLineNumber(rawText, '"arm162_167MinDistance"')}
                expression="min_dist(target_region)"
                onJump={jumpToLine}
              />
              <MetricCell
                label={cmIsMpro ? 'Residuo más cercano del brazo' : 'Residuo más cercano'}
                value={cm.closestArmResidue}
                file={file}
                lineNumber={findLineNumber(rawText, '"closestArmResidue"')}
                expression="argmin(target_region)"
                onJump={jumpToLine}
              />
              <div className="bg-[#ffffff] border border-[#e2dfd5] p-3 flex flex-col justify-between">
                <div className="text-[11px] text-[#6a665e]">Siguiente paso de diseño</div>
                <button
                  type="button"
                  onClick={() => onQuickTool('propose_modifications')}
                  className="mt-2 flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Proponer modificaciones
                </button>
              </div>
            </div>

            <div className="border border-[#e2dfd5] overflow-x-auto bg-[#ffffff]">
              <table className="w-full text-[11px] font-mono tabular-nums border-collapse">
                <thead>
                  <tr className="border-b border-[#e2dfd5] bg-[#f3f1e8]">
                    <th className="p-2 text-left text-[#6a665e] sticky left-0 bg-[#f3f1e8]">Ligando \ Residuo</th>
                    {cm.residues.map((res) => (
                      <th
                        key={res.label}
                        className={`p-2 text-center font-medium ${
                          res.inArm162_167 ? 'text-[#a0523a] border-b-2 border-b-[#a0523a]' : 'text-[#15130f]'
                        }`}
                      >
                        {res.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {cm.ligandAtoms.map((atomName) => (
                    <tr key={atomName} className="border-b border-[#e2dfd5]">
                      <td className="p-2 font-semibold text-[#15130f] bg-[#f3f1e8] sticky left-0">{atomName}</td>
                      {cm.residues.map((res) => {
                        const cell = cellLookup.get(`${atomName}|${res.label}`);
                        const d = cell?.distance ?? 9.9;
                        return (
                          <td
                            key={`${atomName}_${res.label}`}
                            title={`${atomName} ↔ ${res.label}: ${d.toFixed(2)} Å (${cell?.interactionType ?? 'none'})`}
                            className={`p-1.5 text-center border border-[#e2dfd5] ${cellBg(d)}`}
                          >
                            {d.toFixed(1)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#6a665e] font-mono">
              <span>Escala de distancia (Å):</span>
              <span className="text-[#684d5e] font-semibold">≤ 3.2 contacto fuerte</span>
              <span className="text-[#15130f] border-b-2 border-[#63b4db]">3.2–4.0 contacto directo</span>
              <span className="text-[#a0523a]">4.0–5.0 alcanzable por extensión</span>
              <span className="text-[#6a665e]">&gt; 5.0 lejano</span>
            </div>
          </div>
        );
      } catch {
        return <p className="text-xs text-[#a0523a]">Error al leer matriz de contactos.</p>;
      }
    }

    // 9. NULL CONTROL COMPARISON
    if (file.kind === 'null_comparison') {
      try {
        const rep = JSON.parse(rawText) as NullComparisonReport;
        return (
          <div className="space-y-4">
            <VerdictBanner verdict={rep.verdict} detail={rep.reason} />

            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              <MetricCell
                label="ΔG sitio activo"
                value={rep.activeBestEnergy.toFixed(2)}
                unit="kcal/mol"
                file={file}
                lineNumber={findLineNumber(rawText, '"activeBestEnergy"')}
                expression="activeBestEnergy"
                onJump={jumpToLine}
              />
              <MetricCell
                label="ΔG control nulo"
                value={rep.nullBestEnergy.toFixed(2)}
                unit="kcal/mol"
                file={file}
                lineNumber={findLineNumber(rawText, '"nullBestEnergy"')}
                expression="nullBestEnergy"
                onJump={jumpToLine}
              />
              <MetricCell
                label="Margen real (ΔΔG)"
                value={rep.deltaDeltaG.toFixed(2)}
                unit="kcal/mol"
                file={file}
                lineNumber={findLineNumber(rawText, '"deltaDeltaG"')}
                expression="dG_active - dG_null"
                onJump={jumpToLine}
              />
              <MetricCell
                label="Separación de cajas"
                value={rep.boxSeparationAngstrom !== null ? rep.boxSeparationAngstrom.toFixed(1) : 'N/D'}
                unit="Å"
                file={file}
                lineNumber={findLineNumber(rawText, '"boxSeparationAngstrom"')}
                expression="dist(center_active, center_null)"
                onJump={jumpToLine}
              />
            </div>

            <div className="bg-[#ffffff] border border-[#e2dfd5] p-3.5 text-xs space-y-2">
              <div className="text-[#15130f] font-medium">Archivos auditados en esta comparación</div>
              <div className="flex flex-wrap gap-3 font-mono text-[11px]">
                <button
                  type="button"
                  onClick={() => onOpenCitation(rep.activeFileId, 1, 'source')}
                  className="text-[#15130f] border-b border-[#63b4db] hover:text-[#684d5e]"
                >
                  Activo: {rep.activeFileName} ({rep.activeSha256.slice(0, 8)})
                </button>
                <span className="text-[#d8d5cc]">·</span>
                <button
                  type="button"
                  onClick={() => onOpenCitation(rep.nullFileId, 1, 'source')}
                  className="text-[#a0523a] border-b border-[#a0523a]/50 hover:text-[#15130f]"
                >
                  Nulo: {rep.nullFileName} ({rep.nullSha256.slice(0, 8)})
                </button>
              </div>
            </div>
          </div>
        );
      } catch {
        return <p className="text-xs text-[#a0523a]">Error al leer reporte de control nulo.</p>;
      }
    }

    // 9b. RANKING DE LIGANDOS (INTERLOCKS #6 y #7)
    if (file.kind === 'ranking') {
      try {
        const rep = JSON.parse(rawText) as RankingInterlockReport;
        return (
          <RankingView
            report={rep}
            onInspectFile={(fid, ln) => onOpenCitation(fid, ln ?? 1, ln && ln > 1 ? 'source' : 'visual')}
            onRunNullControl={onRunNullControl}
          />
        );
      } catch {
        return <p className="text-xs text-[#a0523a]">Error al leer archivo de ranking.</p>;
      }
    }

    // 10. PROPOSE MODIFICATIONS (§4.3)
    if (file.kind === 'analog_proposal') {
      try {
        const data = JSON.parse(rawText) as AnalogProposalData;
        return (
          <div className="space-y-4">
            <div className="bg-[#ffffff] border border-[#e2dfd5] p-4 space-y-2">
              <div className="text-xs font-semibold text-[#684d5e]">Diagnóstico estructural del objetivo</div>
              <RichCitedText text={data.targetRegionDiagnosis} files={allFiles} onOpenCitation={onOpenCitation} />
              <div className="pt-2 border-t border-[#e2dfd5]">
                <RichCitedText text={data.summary} files={allFiles} onOpenCitation={onOpenCitation} />
              </div>
            </div>

            <div className="space-y-3">
              {data.proposals.map((prop, idx) => (
                <div key={idx} className="bg-[#ffffff] border border-[#e2dfd5] p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-[#15130f]">{prop.name}</h4>
                      <div className="text-xs font-mono text-[#6a665e] mt-0.5">{prop.modificationVector}</div>
                    </div>
                    <div className="text-xs font-mono text-[#a0523a]">
                      Objetivo: {prop.targetResidues.join(', ')}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                    <div className="lg:col-span-5 bg-[#f3f1e8] border border-[#e2dfd5] p-3 flex flex-col items-center">
                      {prop.validSmiles && prop.svg ? (
                        <div
                          className="mol-svg-light w-full flex justify-center bg-[#ffffff] border border-[#e2dfd5] p-2"
                          dangerouslySetInnerHTML={{ __html: prop.svg }}
                        />
                      ) : (
                        <div className="text-xs text-[#a0523a] py-8">SMILES no validado por OpenChemLib</div>
                      )}
                      <div className="mt-2 w-full text-[10.5px] font-mono text-[#6a665e] truncate text-center" title={prop.smiles}>
                        {prop.smiles}
                      </div>
                      {prop.validSmiles && (
                        <div className="mt-1.5 flex items-center gap-2 text-[11px] font-mono tabular-nums text-[#15130f]">
                          <span>MW {prop.mw?.toFixed(1)} Da</span>
                          <span className="text-[#d8d5cc]">·</span>
                          <span>cLogP {prop.clogP?.toFixed(2)}</span>
                          <span className="text-[#d8d5cc]">·</span>
                          <span>TPSA {prop.tpsa?.toFixed(1)} Å²</span>
                        </div>
                      )}
                    </div>

                    <div className="lg:col-span-7 space-y-2.5 text-xs">
                      <div>
                        <span className="text-[#684d5e] font-semibold">Contacto que busca ganar: </span>
                        <span className="text-[#15130f]">{prop.gainedInteraction}</span>
                      </div>
                      <div>
                        <span className="text-[#a0523a] font-semibold">Riesgo de pérdida / compromiso: </span>
                        <span className="text-[#15130f]">{prop.riskOfLoss}</span>
                      </div>
                      <div className="pt-1.5 border-t border-[#e2dfd5]">
                        <RichCitedText
                          text={prop.structuralRationale}
                          files={allFiles}
                          onOpenCitation={onOpenCitation}
                        />
                      </div>

                      {prop.validSmiles && (
                        <div className="pt-2 flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={adoptingIdx !== null}
                            onClick={async () => {
                              setAdoptingIdx(idx);
                              try {
                                await onAdoptAnalog(prop.name, prop.smiles, false);
                              } finally {
                                setAdoptingIdx(null);
                              }
                            }}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#ffffff] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] disabled:opacity-40"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Incorporar al árbol (.smi)
                          </button>
                          <button
                            type="button"
                            disabled={adoptingIdx !== null}
                            onClick={async () => {
                              setAdoptingIdx(idx);
                              try {
                                await onAdoptAnalog(prop.name, prop.smiles, true);
                              } finally {
                                setAdoptingIdx(null);
                              }
                            }}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40"
                          >
                            <Play className="w-3.5 h-3.5" />
                            {adoptingIdx === idx ? 'Evaluando...' : 'Incorporar y dockear contra sitio activo'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      } catch {
        return <p className="text-xs text-[#a0523a]">Error al interpretar propuesta de modificaciones.</p>;
      }
    }

    // 11. MINDMAP
    if (file.kind === 'mindmap') {
      try {
        const data = JSON.parse(rawText) as MindMapData;
        return (
          <MindMapViewer
            data={data}
            files={allFiles}
            onOpenFile={(fid) => onOpenCitation(fid, 1, 'visual')}
          />
        );
      } catch {
        return <p className="text-xs text-[#a0523a]">Error al leer mapa mental.</p>;
      }
    }

    // 12. EXTERNAL ORCHESTRATION JOB (MD / MM-GBSA)
    if (file.kind === 'external_job') {
      return (
        <div className="space-y-4">
          <VerdictBanner
            verdict="no_verificable"
            detail="Dinámica molecular y MM-GBSA no corren en el navegador (§7). Este archivo orquesta el encargo reproducible con hashes SHA-256 para ejecutarlo en clúster/Colab y reimportar el resultado preservando su procedencia."
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleDownloadExactBytes}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#ffffff] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e]"
            >
              <Download className="w-3.5 h-3.5 text-[#684d5e]" />
              Descargar paquete de encargo (.json)
            </button>

            <input
              ref={extImportRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  onImportExternalResult(f, file.id);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              onClick={() => extImportRef.current?.click()}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c]"
            >
              Importar resultado externo con procedencia
            </button>
          </div>
          <pre className="p-4 bg-[#ffffff] border border-[#e2dfd5] text-xs font-mono text-[#15130f] overflow-x-auto">
            {rawText}
          </pre>
        </div>
      );
    }

    // 13. CHM HELP MANUAL (integrated viewer + standalone HTML download)
    if (file.kind === 'help_manual') {
      return <ChmHelpViewer onDownloadHtml={handleDownloadExactBytes} />;
    }

    // 13b. CAMPAIGN GO/NO-GO CRITERIA (TOML editable with comments + SHA-256)
    if (file.kind === 'criteria') {
      const currentText = criteriaDraft || rawText;
      const liveParsed = parseCriteriaToml(currentText);
      const isDirty = criteriaDraft !== rawText;
      const c = liveParsed.criteria;

      return (
        <div className="space-y-4">
          <div className="bg-[#ffffff] border border-[#e2dfd5] px-4 py-3 flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#15130f]">
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#684d5e]" />
                <span>Criterios de go/no-go en TOML (comentarios y hash SHA-256 trazables)</span>
              </div>
              <p className="text-[11px] text-[#6a665e] leading-relaxed max-w-2xl">
                Cada umbral rige en vivo los 9 interlocks y la vista «Selección para MD». Los comentarios explican la razón de cada corte y el veredicto registra el hash SHA-256 exacto de este archivo.
              </p>
              <div className="text-[11px] font-mono text-[#6a665e]">
                Hash activo:{' '}
                <span className="text-[#15130f]">{file.sha256}</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleDownloadExactBytes}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#ffffff] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e]"
              >
                <Download className="w-3.5 h-3.5 text-[#6a665e]" />
                Descargar .toml
              </button>
              <button
                type="button"
                onClick={() => setCriteriaDraft(DEFAULT_CRITERIA_TOML)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#f3f1e8] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e]"
                title="Restaurar el archivo criterios_campana.toml predeterminado en el editor"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#6a665e]" />
                Restaurar base
              </button>
              {onSaveCriteriaToml && (
                <button
                  type="button"
                  disabled={!isDirty || savingCriteria}
                  onClick={async () => {
                    setSavingCriteria(true);
                    try {
                      await onSaveCriteriaToml(criteriaDraft);
                    } finally {
                      setSavingCriteria(false);
                    }
                  }}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingCriteria ? 'Guardando...' : 'Guardar y recalcular SHA-256'}
                </button>
              )}
            </div>
          </div>

          {!liveParsed.valid && (
            <div className="border-2 border-[#a0523a] bg-[#ffffff] p-3 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold text-[#a0523a]">
                  Criterios inválidos — bloquea «Listo para MD» hasta corregir
                </div>
                <ul className="list-disc pl-4 text-[11px] text-[#15130f] space-y-0.5">
                  {liveParsed.errors.map((err, idx) => (
                    <li key={idx}>{err}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {liveParsed.warnings.length > 0 && (
            <div className="border border-[#d8d5cc] bg-[#ffffff] p-3 text-[11px] text-[#6a665e] space-y-0.5">
              {liveParsed.warnings.map((w, idx) => (
                <div key={idx}>Aviso TOML: {w}</div>
              ))}
            </div>
          )}

          {/* Parsed thresholds summary grid */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
            <div className="bg-[#ffffff] border border-[#e2dfd5] p-2.5">
              <div className="text-[10px] text-[#6a665e]">[pose]</div>
              <div className="font-mono text-[#15130f] mt-0.5 tabular-nums">
                rmstol {c.pose.rmstol.toFixed(1)} Å · pob ≥ {(c.pose.poblacion_minima * 100).toFixed(0)}%
              </div>
            </div>
            <div className="bg-[#ffffff] border border-[#e2dfd5] p-2.5">
              <div className="text-[10px] text-[#6a665e]">[geometria] / [sitio]</div>
              <div className="font-mono text-[#15130f] mt-0.5 tabular-nums">
                pesados ≥ {c.geometria.distancia_minima_pesados.toFixed(1)} Å · cat ≤ {c.sitio.distancia_maxima_catalitico.toFixed(1)} Å
              </div>
            </div>
            <div className="bg-[#ffffff] border border-[#e2dfd5] p-2.5">
              <div className="text-[10px] text-[#6a665e]">[scoring]</div>
              <div className="font-mono text-[#15130f] mt-0.5 tabular-nums">
                |ρ| &gt; {c.scoring.rho_tamano_alerta} · ±{c.scoring.ordenes_dG_actividad} órd. · {c.scoring.temperatura_K} K
              </div>
            </div>
            <div className="bg-[#ffffff] border border-[#e2dfd5] p-2.5">
              <div className="text-[10px] text-[#6a665e]">[protonacion] / [replicas] / [control_nulo]</div>
              <div className="font-mono text-[#15130f] mt-0.5 tabular-nums">
                pH {c.protonacion.pH} ({c.protonacion.pka_min}–{c.protonacion.pka_max}) · {c.replicas.estadistico} · Δ ≥ {c.control_nulo.delta_minimo.toFixed(1)}
              </div>
            </div>
          </div>

          {/* Editable TOML editor preserving all comments */}
          <div className="bg-[#ffffff] border border-[#e2dfd5]">
            <div className="px-3.5 py-2 border-b border-[#e2dfd5] bg-[#f3f1e8] flex items-center justify-between text-[11px] font-mono text-[#6a665e]">
              <span>{file.name} {isDirty ? '· (modificado sin guardar)' : '· (sincronizado con veredicto)'}</span>
              <span>{liveParsed.valid ? 'TOML válido' : `${liveParsed.errors.length} error(es)`}</span>
            </div>
            <textarea
              value={criteriaDraft}
              onChange={(e) => setCriteriaDraft(e.target.value)}
              spellCheck={false}
              rows={26}
              className="w-full p-4 bg-[#ffffff] text-[#15130f] font-mono text-xs leading-relaxed focus:outline-none resize-y"
              aria-label="Editor de criterios_campana.toml"
            />
          </div>
        </div>
      );
    }

    // 14. NOTEBOOK DOC / MARKDOWN / RAW
    return (
      <div className="bg-[#ffffff] border border-[#e2dfd5] p-5">
        <RichCitedText text={rawText} files={allFiles} onOpenCitation={onOpenCitation} />
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full bg-[#f3f1e8] min-w-0">
      {/* Inspector Header + On-Demand Provenance Bar */}
      <div className="px-4 py-2.5 border-b border-[#e2dfd5] bg-[#ffffff] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-3 min-w-0">
            {onBackToChat && (
              <button
                type="button"
                onClick={onBackToChat}
                className="mt-0.5 inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-[#f3f1e8] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] hover:text-[#684d5e] transition-colors shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-[#684d5e]" />
                Volver al chat
              </button>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-[#15130f] truncate font-mono">{file.name}</h3>
                <span className="text-[11px] font-mono text-[#6a665e]">v{file.version}</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-[#6a665e] tabular-nums mt-0.5">
                <span>SHA-256: {file.sha256.slice(0, 16)}…</span>
                <button
                  type="button"
                  onClick={copyHash}
                  className="text-[#684d5e] hover:text-[#15130f] inline-flex items-center gap-0.5"
                  title="Copiar hash SHA-256 completo"
                >
                  {copiedHash ? <Check className="w-3 h-3 text-[#63b4db]" /> : <Copy className="w-3 h-3" />}
                </button>
                <span className="text-[#d8d5cc]">·</span>
                <span>{file.byteLength.toLocaleString('es-AR')} bytes</span>
                <span className="text-[#d8d5cc]">·</span>
                <span>{new Date(file.createdAt).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}</span>
                <span className="text-[#d8d5cc]">·</span>
                <span
                  className={
                    file.audit.verdict === 'acepta'
                      ? 'text-[#15130f]'
                      : file.audit.verdict === 'rechaza'
                      ? 'text-[#a0523a] font-medium'
                      : 'text-[#6a665e]'
                  }
                >
                  {file.audit.verdict === 'acepta'
                    ? 'Acepta'
                    : file.audit.verdict === 'rechaza'
                    ? 'Rechaza'
                    : 'No verificable acá'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-0.5 bg-[#f3f1e8] p-0.5 border border-[#e2dfd5] text-xs">
              <button
                type="button"
                onClick={() => setTab('visual')}
                className={`px-2.5 py-1 transition-colors whitespace-nowrap ${
                  tab === 'visual' ? 'bg-[#684d5e] text-white' : 'text-[#6a665e] hover:text-[#15130f]'
                }`}
              >
                Vista científica
              </button>
              <button
                type="button"
                onClick={() => setTab('source')}
                className={`px-2.5 py-1 transition-colors whitespace-nowrap ${
                  tab === 'source' ? 'bg-[#684d5e] text-white' : 'text-[#6a665e] hover:text-[#15130f]'
                }`}
              >
                Texto ({lines.length}L)
              </button>
              <button
                type="button"
                onClick={() => setTab('audit')}
                className={`px-2.5 py-1 transition-colors whitespace-nowrap ${
                  tab === 'audit' ? 'bg-[#684d5e] text-white' : 'text-[#6a665e] hover:text-[#15130f]'
                }`}
              >
                Auditoría y linaje
              </button>
            </div>

            <button
              type="button"
              onClick={handleDownloadExactBytes}
              title="Descargar archivo byte a byte sin modificar"
              className="p-1.5 bg-[#ffffff] border border-[#e2dfd5] text-[#6a665e] hover:text-[#15130f] hover:border-[#684d5e]"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Inspector Body */}
      <div className="flex-1 overflow-y-auto p-4">
        {tab === 'visual' && (
          <>
            {renderExternalInterlock8Banner()}
            {renderVisualBody()}
          </>
        )}

        {tab === 'source' && (
          <div className="border border-[#e2dfd5] bg-[#ffffff] font-mono text-xs overflow-x-auto">
            {lines.map((line, i) => {
              const lineNum = i + 1;
              const isHighlighted = target?.fileId === file.id && target?.lineNumber === lineNum;
              return (
                <div
                  key={lineNum}
                  ref={(el) => {
                    lineRefs.current[lineNum] = el;
                  }}
                  className={`flex items-start px-3 py-0.5 leading-5 ${
                    isHighlighted
                      ? 'bg-[#f3f1e8] text-[#15130f] border-y border-[#684d5e]'
                      : 'hover:bg-[#f3f1e8]/60 text-[#15130f]'
                  }`}
                >
                  <span className="w-12 shrink-0 select-none text-right pr-3 text-[#6a665e] tabular-nums">
                    {lineNum}
                  </span>
                  <span className="whitespace-pre">{line || ' '}</span>
                </div>
              );
            })}
          </div>
        )}

        {tab === 'audit' && (
          <div className="space-y-4">
            <VerdictBanner
              verdict={file.audit.verdict}
              detail={
                file.audit.discrepancies.length > 0
                  ? file.audit.discrepancies.join(' ')
                  : 'El contenido del archivo coincide con las declaraciones verificables.'
              }
            />

            <div className="bg-[#ffffff] border border-[#e2dfd5] p-4 space-y-3 text-xs">
              <div className="font-semibold text-[#15130f]">Procedencia criptográfica y linaje</div>
              <dl className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <dt className="text-[#6a665e]">Hash SHA-256 (byte a byte)</dt>
                  <dd className="font-mono text-[#15130f] break-all mt-0.5">{file.sha256}</dd>
                </div>
                <div>
                  <dt className="text-[#6a665e]">Origen registrado</dt>
                  <dd className="text-[#15130f] mt-0.5">
                    {file.origin.type === 'generated'
                      ? `Generado por «${file.origin.toolLabel}»`
                      : file.origin.type === 'downloaded'
                      ? `Descargado desde ${file.origin.sourceUrl}`
                      : file.origin.type === 'preloaded'
                      ? 'Campaña base precargada del TP'
                      : 'Subido localmente por el usuario'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#6a665e]">Ingreso</dt>
                  <dd className="font-mono text-[#15130f] mt-0.5">{new Date(file.createdAt).toLocaleString('es-AR')}</dd>
                </div>
                <div>
                  <dt className="text-[#6a665e]">Archivos padre</dt>
                  <dd className="mt-0.5 flex flex-wrap gap-2">
                    {file.origin.parentFileIds.length === 0 ? (
                      <span className="text-[#6a665e]">Ninguno (fuente primaria)</span>
                    ) : (
                      file.origin.parentFileIds.map((pid) => {
                        const parent = allFiles.find((f) => f.id === pid);
                        return parent ? (
                          <button
                            key={pid}
                            type="button"
                            onClick={() => onOpenCitation(parent.id, 1, 'visual')}
                            className="font-mono text-[#684d5e] border-b border-[#63b4db] hover:text-[#15130f]"
                          >
                            {parent.name}
                          </button>
                        ) : (
                          <span key={pid} className="font-mono text-[#6a665e]">
                            {pid}
                          </span>
                        );
                      })
                    )}
                  </dd>
                </div>
              </dl>

              {file.origin.promptUsed && (
                <div className="pt-3 border-t border-[#e2dfd5]">
                  <div className="text-[#6a665e] mb-1">Prompt / encargo usado al generar este archivo</div>
                  <div className="bg-[#f3f1e8] border border-[#e2dfd5] p-3 text-[#15130f] leading-relaxed">
                    {file.origin.promptUsed}
                  </div>
                </div>
              )}
            </div>

            <div className="bg-[#ffffff] border border-[#e2dfd5] p-4 space-y-2 text-xs">
              <div className="font-semibold text-[#15130f] flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-[#684d5e]" />
                Hallazgos del auditor de contenido
              </div>
              <ul className="space-y-1.5 text-[#15130f]">
                {file.audit.findings.map((finding, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="text-[#63b4db]">–</span>
                    <span>{finding}</span>
                  </li>
                ))}
              </ul>
              {file.audit.discrepancies.length > 0 && (
                <div className="mt-2 pt-2 border-t border-[#a0523a]/30 space-y-1 text-[#a0523a]">
                  {file.audit.discrepancies.map((d, i) => (
                    <div key={i}>{d}</div>
                  ))}
                </div>
              )}
            </div>

            {((file.lineageNotes && file.lineageNotes.length > 0) || file.interlockMetadata) && (
              <div className="bg-[#ffffff] border border-[#e2dfd5] p-4 space-y-2 text-xs">
                <div className="font-semibold text-[#15130f]">Registro de interlocks en linaje</div>
                {file.lineageNotes && file.lineageNotes.length > 0 && (
                  <ul className="space-y-1 text-[#15130f]">
                    {file.lineageNotes.map((note, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="text-[#684d5e]">•</span>
                        <span>{note}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {file.interlockMetadata?.protonation && (
                  <div className="text-[11px] font-mono text-[#6a665e] pt-1">
                    Interlock #1 · pH {file.interlockMetadata.protonation.ph.toFixed(1)} ·{' '}
                    {file.interlockMetadata.protonation.declared ? 'declarado' : 'omitido (incompleto)'}
                  </div>
                )}
                {file.interlockMetadata?.bindingSiteCheck && (
                  <div className="text-[11px] font-mono text-[#6a665e]">
                    Interlock #3 · Catalítico {file.interlockMetadata.bindingSiteCheck.catalyticResidueLabel}
                    {file.interlockMetadata.bindingSiteCheck.distanceAngstrom !== undefined
                      ? ` · HETATM a ${file.interlockMetadata.bindingSiteCheck.distanceAngstrom.toFixed(1)} Å`
                      : ''}
                  </div>
                )}
                {file.interlockMetadata?.positiveControl && (
                  <div
                    className={`text-[11px] font-mono ${
                      file.interlockMetadata.positiveControl.valid ? 'text-[#6a665e]' : 'text-[#a0523a]'
                    }`}
                  >
                    Interlock #4 · {file.interlockMetadata.positiveControl.valid ? 'VÁLIDO' : 'NO UTILIZABLE'} · ΔG obs{' '}
                    {file.interlockMetadata.positiveControl.observedDeltaG.toFixed(2)} vs esp{' '}
                    {file.interlockMetadata.positiveControl.expectedDeltaG.toFixed(2)} kcal/mol
                  </div>
                )}
                {file.interlockMetadata?.externalReplicates && (
                  <div
                    className={`text-[11px] font-mono ${
                      file.interlockMetadata.externalReplicates.complete ? 'text-[#6a665e]' : 'text-[#a0523a]'
                    }`}
                  >
                    Interlock #8 ·{' '}
                    {file.interlockMetadata.externalReplicates.complete
                      ? `n = ${file.interlockMetadata.externalReplicates.nReplicates} · ${file.interlockMetadata.externalReplicates.statistic} · ${file.interlockMetadata.externalReplicates.lengthNs} ns`
                      : 'INCOMPLETO (bloqueado para cita)'}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
