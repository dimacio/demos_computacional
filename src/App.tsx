import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AnalogProposalData,
  Campaign,
  CatalyticResidueDeclaration,
  ChatMessage,
  ChatToolTrace,
  DockingBox,
  ExternalReplicateDeclaration,
  FileKind,
  FileOrigin,
  InspectorTarget,
  MindMapData,
  PositiveControlConfig,
  PositiveControlEvaluation,
  ProtonationDeclaration,
  ToolDefinition,
  WorkspaceFile,
} from './types/workspace';
import {
  auditFileContent,
  base64ToBytes,
  buildNumberedPreview,
  bytesToText,
  computeSha256,
  extractReferenceBoxes,
  inferFileKind,
  textToBytes,
} from './lib/provenance';
import {
  buildContactMatrix,
  checkPoseStericClashes,
  compareActiveVsNull,
  computeDescriptorsFromSmiles,
  computeElectronicProperties,
  detectInteractions,
  extractSmilesFromText,
  generate3DConformerMol,
  minimizeGeometry3D,
  parseDlgFile,
  parsePdbOrPdbqtAtoms,
  preparePdbqtFromLigand,
  runLocalDocking,
  validateAndDepictSmiles,
} from './lib/chemistry';
import { motivoDeshabilitada, verificarHerramientaHabilitada } from './lib/herramientas';
import {
  TOOL_CATALOG,
  createCriteriaTomlFile,
  createHelpManualFile,
  createPreloadedTpCampaign,
} from './data/tpCampaign';
import {
  DEFAULT_CRITERIA_FILENAME,
  resolveCampaignCriteria,
  updateTomlKeyPreservingComments,
} from './lib/criteria';
import {
  exportCampaignToJson,
  importCampaignFromJson,
  loadAllCampaigns,
  saveCampaign,
} from './lib/storage';
import { PDBQT_CHARGE_MODEL } from './engines/obabel';
import { FileTreePanel } from './components/FileTreePanel';
import { ChatPanel } from './components/ChatPanel';
import { FileInspector } from './components/FileInspector';
import { ToolsPanel } from './components/ToolsPanel';
import { CampaignModal, PublicDbModal, ToolPromptModal, ToolRunPayload } from './components/Modals';
import { ExternalReplicatesModal } from './components/InterlockModals';
import { MdSelectionView } from './components/MdSelectionView';
import {
  analyzeReceptorCoCrystalDistance,
  buildRankingInterlockReport,
  agregarRemarkCargaProtonacion,
  compararProtonacionConCarga,
  detectIonizableGroups,
  evaluateCampaignInterlocks,
  evaluatePositiveControl,
} from './lib/interlocks';
import {
  CheckCircle2,
  XCircle,
  HelpCircle,
  ShieldCheck,
} from 'lucide-react';

type TopSection = 'workspace' | 'md_selection' | 'viewer3d' | 'audit';
type CenterView = 'chat' | 'inspector';

function sanitizeBaseName(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 36) || 'ligando';
}

export default function App() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [activeCampaignId, setActiveCampaignId] = useState<string>('');
  const [loadingInit, setLoadingInit] = useState(true);

  const [topSection, setTopSection] = useState<TopSection>('workspace');
  const [centerView, setCenterView] = useState<CenterView>('chat');
  const [inspectorTarget, setInspectorTarget] = useState<InspectorTarget | null>(null);

  const [activeToolModal, setActiveToolModal] = useState<ToolDefinition | null>(null);
  const [publicDbOpen, setPublicDbOpen] = useState(false);
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [pendingExternalImport, setPendingExternalImport] = useState<{ file: File; parentJobId: string } | null>(null);
  const [editingReplicatesFile, setEditingReplicatesFile] = useState<WorkspaceFile | null>(null);

  const [busyToolId, setBusyToolId] = useState<string | null>(null);
  // Cancelación del cálculo electrónico en curso (GFN2-xTB corre en un worker que se puede terminar).
  const electronicAbortRef = useRef<AbortController | null>(null);
  const [isSendingChat, setIsSendingChat] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3600);
  }, []);

  // Boot campaigns from byte-exact IndexedDB or preload TP campaign
  useEffect(() => {
    let active = true;
    (async () => {
      const existing = await loadAllCampaigns();
      if (!active) return;
      if (existing.length > 0) {
        // Ensure existing saved campaigns expose both criterios_campana.toml and manual_ayuda.html
        const hydrated = await Promise.all(
          existing.map(async (camp) => {
            const hasManual = camp.files.some((f) => f.kind === 'help_manual');
            const hasCriteria = camp.files.some((f) => f.kind === 'criteria');
            if (hasManual && hasCriteria) return camp;
            const nextFiles = [...camp.files];
            if (!hasCriteria) {
              const timestamps = camp.files
                .map((f) => Date.parse(f.createdAt))
                .filter((t) => Number.isFinite(t));
              const earliestTs = timestamps.length > 0 ? Math.min(...timestamps) : Date.now();
              const predeclaredIso = new Date(earliestTs - 1000).toISOString();
              const criteriaFile = await createCriteriaTomlFile(undefined, predeclaredIso);
              nextFiles.unshift(criteriaFile);
            }
            if (!hasManual) {
              const manual = await createHelpManualFile();
              nextFiles.push(manual);
            }
            const updated: Campaign = { ...camp, files: nextFiles };
            await saveCampaign(updated);
            return updated;
          })
        );
        if (!active) return;
        setCampaigns(hydrated);
        setActiveCampaignId(hydrated[0].id);
        const firstDlg = hydrated[0].files.find((f) => f.kind === 'dlg') || hydrated[0].files[0];
        if (firstDlg) setInspectorTarget({ fileId: firstDlg.id, tab: 'visual' });
      } else {
        const preloaded = await createPreloadedTpCampaign();
        if (!active) return;
        await saveCampaign(preloaded);
        setCampaigns([preloaded]);
        setActiveCampaignId(preloaded.id);
        const firstDlg = preloaded.files.find((f) => f.kind === 'dlg') || preloaded.files[0];
        if (firstDlg) setInspectorTarget({ fileId: firstDlg.id, tab: 'visual' });
      }
      setLoadingInit(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const activeCampaign = useMemo(
    () => campaigns.find((c) => c.id === activeCampaignId) ?? campaigns[0] ?? null,
    [campaigns, activeCampaignId]
  );

  const updateActiveCampaign = useCallback(
    (updater: (c: Campaign) => Campaign) => {
      setCampaigns((prev) =>
        prev.map((c) => {
          if (c.id !== activeCampaignId) return c;
          const updated = { ...updater(c), updatedAt: new Date().toISOString() };
          void saveCampaign(updated);
          return updated;
        })
      );
    },
    [activeCampaignId]
  );

  const createWorkspaceFile = useCallback(
    async (
      name: string,
      kind: FileKind,
      bytes: Uint8Array,
      origin: FileOrigin,
      currentFiles: WorkspaceFile[],
      selectForContext = true
    ): Promise<WorkspaceFile> => {
      const sha256 = await computeSha256(bytes);
      const refBoxes = extractReferenceBoxes(currentFiles);
      const audit = auditFileContent(name, kind, bytes, refBoxes);
      const priorSameName = currentFiles.filter((f) => f.name === name);
      const version = priorSameName.length + 1;
      const finalName = version > 1 ? name.replace(/(\.[^.]+)$/, `_v${version}$1`) : name;

      return {
        id: `f_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: finalName,
        kind,
        bytes,
        byteLength: bytes.byteLength,
        sha256,
        createdAt: new Date().toISOString(),
        version,
        origin,
        audit,
        selectedForContext: selectForContext,
      };
    },
    []
  );

  const appendFileToCampaign = useCallback(
    (newFile: WorkspaceFile, openInInspector = true, sceneMode?: 'site' | 'boxes' | 'ligand3d') => {
      updateActiveCampaign((c) => {
        const nextFiles = [...c.files, newFile];
        // Re-audit if a new box was added
        const refBoxes = extractReferenceBoxes(nextFiles);
        const auditedFiles =
          newFile.kind === 'box'
            ? nextFiles.map((f) => ({ ...f, audit: auditFileContent(f.name, f.kind, f.bytes, refBoxes) }))
            : nextFiles;
        return { ...c, files: auditedFiles };
      });
      if (openInInspector) {
        setTopSection('workspace');
        setInspectorTarget({ fileId: newFile.id, tab: 'visual', sceneMode });
        setCenterView('inspector');
      }
    },
    [updateActiveCampaign]
  );

  const handleOpenCitation = useCallback(
    (fileId: string, lineNumber: number, tab?: 'visual' | 'source' | 'audit') => {
      setTopSection('workspace');
      setInspectorTarget({ fileId, lineNumber, tab: tab ?? (lineNumber > 1 ? 'source' : 'visual') });
      setCenterView('inspector');
    },
    []
  );

  // Byte-exact upload (§5: zero line-ending normalization)
  const handleUploadFiles = useCallback(
    async (fileList: FileList) => {
      if (!activeCampaign) return;
      let runningFiles = [...activeCampaign.files];
      let lastAdded: WorkspaceFile | null = null;

      for (const rawFile of Array.from(fileList)) {
        const arrayBuf = await rawFile.arrayBuffer();
        const bytes = new Uint8Array(arrayBuf);
        const preview = bytesToText(bytes.subarray(0, 1200));
        const kind = inferFileKind(rawFile.name, preview);
        const wf = await createWorkspaceFile(
          rawFile.name,
          kind,
          bytes,
          { type: 'uploaded', parentFileIds: [] },
          runningFiles,
          true
        );
        runningFiles = [...runningFiles, wf];
        lastAdded = wf;
      }

      updateActiveCampaign((c) => ({ ...c, files: runningFiles }));
      if (lastAdded) {
        setTopSection('workspace');
        setInspectorTarget({ fileId: lastAdded.id, tab: lastAdded.audit.verdict === 'rechaza' ? 'audit' : 'visual' });
        setCenterView('inspector');
        notify(`Archivo «${lastAdded.name}» incorporado (SHA-256 ${lastAdded.sha256.slice(0, 8)}).`);
      }
    },
    [activeCampaign, createWorkspaceFile, updateActiveCampaign, notify]
  );

  const handleFetchPdb = useCallback(
    async (pdbId: string) => {
      if (!activeCampaign) return;
      const resp = await fetch(`/api/fetch-pdb/${encodeURIComponent(pdbId)}`);
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Error al descargar de RCSB PDB.');
      const bytes = base64ToBytes(data.base64);
      const wf = await createWorkspaceFile(
        data.fileName,
        'pdb',
        bytes,
        { type: 'downloaded', sourceUrl: data.sourceUrl, parentFileIds: [] },
        activeCampaign.files,
        true
      );
      appendFileToCampaign(wf, true, 'site');
      notify(`Receptor ${wf.name} descargado desde RCSB PDB.`);
    },
    [activeCampaign, createWorkspaceFile, appendFileToCampaign, notify]
  );

  const handleFetchPubChem = useCallback(
    async (query: string) => {
      if (!activeCampaign) return;
      const resp = await fetch(`/api/fetch-pubchem?q=${encodeURIComponent(query)}`);
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Error al consultar PubChem.');
      const bytes = textToBytes(data.content);
      const wf = await createWorkspaceFile(
        data.fileName,
        'smiles',
        bytes,
        { type: 'downloaded', sourceUrl: data.sourceUrl, parentFileIds: [] },
        activeCampaign.files,
        true
      );
      appendFileToCampaign(wf, true);
      notify(`Ligando ${wf.name} descargado desde PubChem (CID ${data.cid ?? 'N/D'}).`);
    },
    [activeCampaign, createWorkspaceFile, appendFileToCampaign, notify]
  );

  // Extract SMILES from any ligand file in the tree
  const resolveLigandSmiles = (file: WorkspaceFile): string => {
    const text = bytesToText(file.bytes);
    if (file.kind === 'smiles') return extractSmilesFromText(text);
    const remarkMatch = text.match(/SMILES\s*=\s*(\S+)/i);
    if (remarkMatch) return remarkMatch[1];
    const sdfMatch = text.match(/> <SMILES>\r?\n([^\r\n]+)/);
    if (sdfMatch) return sdfMatch[1].trim();
    return extractSmilesFromText(text);
  };

  // Core local + AI tool executor (used by BOTH the editable-prompt right panel AND Gemini function calling!)
  const executeToolAction = useCallback(
    async (
      payload: ToolRunPayload,
      filesSnapshot?: WorkspaceFile[],
      openOutputInInspector = true
    ): Promise<{ createdFile?: WorkspaceFile; summary: string }> => {
      if (!activeCampaign) throw new Error('No hay campaña activa.');
      const files = filesSnapshot ?? activeCampaign.files;
      const { tool, prompt } = payload;

      // Defensa en profundidad: una herramienta deshabilitada no se despacha nunca.
      const habilitada = verificarHerramientaHabilitada(tool);
      if (!habilitada.ok) throw new Error(habilitada.motivo);

      const pickFile = (id: string | undefined, kinds: FileKind[], nameHint?: string) => {
        if (id) {
          const exact = files.find((f) => f.id === id);
          if (exact) return exact;
        }
        if (nameHint) {
          const byHint = files.find((f) => kinds.includes(f.kind) && f.name.toLowerCase().includes(nameHint));
          if (byHint) return byHint;
        }
        return (
          files.find((f) => kinds.includes(f.kind) && f.selectedForContext) ||
          files.find((f) => kinds.includes(f.kind))
        );
      };

      setBusyToolId(tool.id);
      try {
        // 1. Draw / paste SMILES
        if (tool.id === 'draw_smiles') {
          const smi = payload.smilesValue?.trim();
          if (!smi) throw new Error('Ingresá un SMILES válido.');
          const base = sanitizeBaseName(payload.smilesName || 'ligando_nuevo');
          const content = `${smi}\t${base}\n# Creado en Entorno de Diseño de Ligandos\n`;
          const wf = await createWorkspaceFile(
            `${base}.smi`,
            'smiles',
            textToBytes(content),
            { type: 'generated', toolId: tool.id, toolLabel: tool.name, parentFileIds: [], promptUsed: prompt },
            files,
            true
          );
          appendFileToCampaign(wf, openOutputInInspector);
          return { createdFile: wf, summary: `Estructura 2D guardada como ${wf.name}` };
        }

        // 2. Descriptors
        if (tool.id === 'descriptors') {
          const lig = pickFile(payload.ligandFileId, ['smiles', 'mol3d', 'pdbqt']);
          if (!lig) throw new Error('No hay un archivo de ligando en el árbol.');
          const smiles = resolveLigandSmiles(lig);
          const desc = computeDescriptorsFromSmiles(smiles);
          const outName = `${sanitizeBaseName(lig.name)}_descriptores.json`;
          const wf = await createWorkspaceFile(
            outName,
            'descriptors',
            textToBytes(JSON.stringify(desc, null, 2) + '\n'),
            { type: 'generated', toolId: tool.id, toolLabel: tool.name, parentFileIds: [lig.id], promptUsed: prompt },
            files,
            true
          );
          appendFileToCampaign(wf, openOutputInInspector);
          return {
            createdFile: wf,
            summary: `MW ${desc.molecularWeight} Da, cLogP ${desc.clogP}, TPSA ${desc.tpsa} Å², MR ${desc.molarRefractivity}`,
          };
        }

        // 3. Geometry 3D (MMFF94)
        if (tool.id === 'geometry_3d') {
          const lig = pickFile(payload.ligandFileId, ['smiles', 'mol3d', 'pdbqt']);
          if (!lig) throw new Error('Seleccioná un ligando para generar su confórmero 3D.');
          const smiles = resolveLigandSmiles(lig);
          const base = sanitizeBaseName(lig.name);
          const conf = generate3DConformerMol(smiles, base);
          const wf = await createWorkspaceFile(
            `${base}_conf3d.mol`,
            'mol3d',
            textToBytes(conf.molBlock),
            { type: 'generated', toolId: tool.id, toolLabel: tool.name, parentFileIds: [lig.id], promptUsed: prompt },
            files,
            true
          );
          appendFileToCampaign(wf, openOutputInInspector, 'ligand3d');
          return { createdFile: wf, summary: `Confórmero 3D MMFF94 generado (${conf.atoms.length} átomos, con hidrógenos)` };
        }

        // 4. Minimize
        if (tool.id === 'minimize') {
          const lig = pickFile(payload.ligandFileId, ['mol3d', 'smiles', 'pdbqt']);
          if (!lig) throw new Error('Seleccioná un ligando para minimizar.');
          const base = sanitizeBaseName(lig.name);
          const minRes = minimizeGeometry3D(bytesToText(lig.bytes), lig.kind, `${base}_min`, lig.name);
          const wf = await createWorkspaceFile(
            `${base}_minimizado.mol`,
            'mol3d',
            textToBytes(minRes.molBlock),
            { type: 'generated', toolId: tool.id, toolLabel: tool.name, parentFileIds: [lig.id], promptUsed: prompt },
            files,
            true
          );
          appendFileToCampaign(wf, openOutputInInspector, 'ligand3d');
          return {
            createdFile: wf,
            summary: `Energía ${minRes.initialEnergy} → ${minRes.finalEnergy} kcal/mol (ΔE ${minRes.deltaEnergy}, RMSD ${minRes.rmsdShift} Å)`,
          };
        }

        // 5. Electronic energies (HOMO / LUMO / Gap / Dipole)
        if (tool.id === 'electronic') {
          const lig = pickFile(payload.ligandFileId, ['smiles', 'mol3d', 'pdbqt']);
          if (!lig) throw new Error('Seleccioná un ligando para el cálculo electrónico.');
          const smiles = resolveLigandSmiles(lig);
          const abort = new AbortController();
          electronicAbortRef.current = abort;
          let el: Awaited<ReturnType<typeof computeElectronicProperties>>;
          try {
            el = await computeElectronicProperties(smiles, { signal: abort.signal });
          } finally {
            if (electronicAbortRef.current === abort) electronicAbortRef.current = null;
          }
          const outName = `${sanitizeBaseName(lig.name)}_electronica.json`;
          const wf = await createWorkspaceFile(
            outName,
            'electronic',
            textToBytes(JSON.stringify(el, null, 2) + '\n'),
            { type: 'generated', toolId: tool.id, toolLabel: tool.name, parentFileIds: [lig.id], promptUsed: prompt },
            files,
            true
          );
          appendFileToCampaign(wf, openOutputInInspector);
          return {
            createdFile: wf,
            summary: el.converged
              ? `HOMO ${el.homoEv} eV, LUMO ${el.lumoEv} eV, Gap ${el.gapEv} eV, Dipolo ${el.dipoleDebye} D (${el.method})`
              : `No verificable: ${el.cause}`,
          };
        }

        // 6. Prepare PDBQT (Interlock #1: blocking protonation check)
        if (tool.id === 'prepare_pdbqt') {
          const lig = pickFile(payload.ligandFileId, ['smiles', 'mol3d', 'pdbqt']);
          if (!lig) throw new Error('Seleccioná un ligando para preparar PDBQT.');
          const smiles = resolveLigandSmiles(lig);
          const base = sanitizeBaseName(lig.name);
          const crit = resolveCampaignCriteria(files).criteria;
          const targetPh =
            payload.protonation?.ph ?? activeCampaign.seriesProtonationPolicy?.ph ?? crit.protonacion.pH;
          const ionHits = detectIonizableGroups(smiles, targetPh, {
            pkaMin: crit.protonacion.pka_min,
            pkaMax: crit.protonacion.pka_max,
          });

          let resolvedProtonation: ProtonationDeclaration;
          if (payload.protonation) {
            resolvedProtonation = payload.protonation;
          } else if (ionHits.length === 0) {
            resolvedProtonation = {
              ph: targetPh,
              groupsDetected: [],
              decisions: {},
              appliedToSeries: false,
              declared: true,
              declaredAt: new Date().toISOString(),
            };
          } else if (
            activeCampaign.seriesProtonationPolicy &&
            ionHits.every((h) => Boolean(activeCampaign.seriesProtonationPolicy?.decisions[h.type]))
          ) {
            resolvedProtonation = {
              ph: activeCampaign.seriesProtonationPolicy.ph,
              groupsDetected: ionHits,
              decisions: activeCampaign.seriesProtonationPolicy.decisions,
              appliedToSeries: true,
              declared: true,
              declaredAt: new Date().toISOString(),
            };
          } else {
            // Block silent generation! Open modal if invoked interactively
            if (openOutputInInspector) {
              setActiveToolModal(tool);
            }
            throw new Error(
              `Bloqueado por Interlock #1 (protonación): «${lig.name}» posee ${ionHits
                .map((h) => h.label)
                .join(', ')}. Declarar pH de trabajo y estado de protonación en el diálogo antes de generar el PDBQT.`
            );
          }

          if (payload.applyProtonationToSeries && resolvedProtonation.declared && ionHits.length > 0) {
            const nextPolicy = {
              ph: resolvedProtonation.ph,
              decisions: {
                ...(activeCampaign.seriesProtonationPolicy?.decisions ?? {}),
                ...resolvedProtonation.decisions,
              },
              updatedAt: new Date().toISOString(),
            };
            updateActiveCampaign((c) => ({ ...c, seriesProtonationPolicy: nextPolicy }));
          }

          const prep = await preparePdbqtFromLigand(smiles, base, resolvedProtonation);
          // El nombre no declara el método de cargas: eso lo dice el contenido (REMARK CHARGE_MODEL).
          const outName = `${base}.pdbqt`;
          // Interlock #1: la carga que implica la protonación declarada contra la que dio Open Babel.
          // Si difieren, el archivo se crea igual con la discrepancia escrita en su propio contenido
          // (REMARK PROTONATION_CHARGE_CHECK): el auditor la lee de ahí y sobrevive a re-auditar.
          // Ningún valor se corrige.
          const pdbqtText = resolvedProtonation.declared
            ? agregarRemarkCargaProtonacion(
                prep.pdbqtText,
                compararProtonacionConCarga(resolvedProtonation, prep.totalCharge, prep.parentFormalCharge),
                resolvedProtonation.ph,
                prep.totalCharge
              )
            : prep.pdbqtText;
          const wf = await createWorkspaceFile(
            outName,
            'pdbqt',
            textToBytes(pdbqtText),
            { type: 'generated', toolId: tool.id, toolLabel: tool.name, parentFileIds: [lig.id], promptUsed: prompt },
            files,
            true
          );
          wf.interlockMetadata = { protonation: resolvedProtonation };
          wf.lineageNotes = [
            resolvedProtonation.declared
              ? `Interlock #1: protonación declarada a pH ${resolvedProtonation.ph.toFixed(1)} (${
                  Object.keys(resolvedProtonation.decisions).length > 0
                    ? Object.entries(resolvedProtonation.decisions)
                        .map(([k, v]) => `${k}=${v}`)
                        .join(', ')
                    : 'sin grupos ionizables'
                })${resolvedProtonation.appliedToSeries ? ' [política de serie]' : ''}.`
              : `Interlock #1: usuario omitió declarar protonación para ${ionHits.map((h) => h.label).join(', ')} — archivo marcado incompleto.`,
          ];
          appendFileToCampaign(wf, openOutputInInspector, 'ligand3d');
          return {
            createdFile: wf,
            summary: resolvedProtonation.declared
              ? `PDBQT listo (pH ${resolvedProtonation.ph.toFixed(1)}, carga: ${PDBQT_CHARGE_MODEL} según Open Babel, que en iones difiere del modelo de ese nombre; ${prep.nTorsions} torsiones)`
              : `PDBQT generado INCOMPLETO (sin protonación declarada · Interlock #1)`,
          };
        }

        // 6b. Define Box (Interlock #3: catalytic residue & co-crystal distance > 15 Å)
        if (tool.id === 'define_box') {
          const rec = pickFile(payload.receptorFileId, ['pdb']);
          if (!rec) throw new Error('Se requiere un receptor (.pdb) para definir la caja.');
          const boxRole = payload.boxRole ?? 'sitio_activo';
          const boxName = payload.boxName?.trim() || (boxRole === 'control_nulo' ? 'Caja control nulo' : 'Caja sitio activo');
          const center = payload.boxCenter ?? [10.4, 12.2, 13.8];
          const size = payload.boxSize ?? [16.0, 16.0, 16.0];

          const catDecl = payload.catalyticResidue ?? activeCampaign.catalyticResidue;
          if (payload.catalyticResidue) {
            updateActiveCampaign((c) => ({ ...c, catalyticResidue: payload.catalyticResidue }));
          }
          const crit = resolveCampaignCriteria(files).criteria;
          const siteCheck =
            payload.bindingSiteCheck ??
            (catDecl
              ? analyzeReceptorCoCrystalDistance(
                  bytesToText(rec.bytes),
                  catDecl,
                  crit.sitio.distancia_maxima_catalitico
                )
              : undefined);

          const boxObj: DockingBox = {
            name: boxName,
            role: boxRole,
            center,
            size,
            description:
              siteCheck?.exceeds15A && siteCheck.warning
                ? `${boxName} · ADVERTENCIA INTERLOCK #3: ${siteCheck.warning}`
                : `${boxName} sobre ${rec.name}`,
          };
          const outName = `caja_${sanitizeBaseName(boxName)}.json`;
          const wf = await createWorkspaceFile(
            outName,
            'box',
            textToBytes(JSON.stringify(boxObj, null, 2) + '\n'),
            { type: 'generated', toolId: tool.id, toolLabel: tool.name, parentFileIds: [rec.id], promptUsed: prompt },
            files,
            true
          );
          if (siteCheck) {
            wf.interlockMetadata = { bindingSiteCheck: siteCheck };
            wf.lineageNotes = [
              siteCheck.exceeds15A
                ? `Interlock #3 (ADVERTENCIA > 15 Å): ${siteCheck.warning}${
                    siteCheck.acknowledgedByUser ? ' [confirmado por usuario]' : ''
                  }`
                : `Interlock #3: residuo catalítico ${siteCheck.catalyticResidueLabel}${
                    siteCheck.distanceAngstrom !== undefined
                      ? ` · HETATM ${siteCheck.coCrystalHetName} a ${siteCheck.distanceAngstrom.toFixed(1)} Å`
                      : ' · sin HETATM orgánico co-cristalizado'
                  }.`,
            ];
          }
          appendFileToCampaign(wf, openOutputInInspector, 'boxes');
          return {
            createdFile: wf,
            summary: `Caja «${boxName}» (${boxRole === 'control_nulo' ? 'control nulo' : 'sitio activo'}) guardada`,
          };
        }

        // 6c. Rank Ligands (Interlocks #6 & #7: Spearman ρ + LE + Missing Null Control)
        if (tool.id === 'rank_ligands') {
          const report = buildRankingInterlockReport(files);
          const wf = await createWorkspaceFile(
            'ranking_ligandos.json',
            'ranking',
            textToBytes(JSON.stringify(report, null, 2) + '\n'),
            {
              type: 'generated',
              toolId: tool.id,
              toolLabel: tool.name,
              parentFileIds: report.rows.map((r) => r.fileId),
              promptUsed: prompt,
            },
            files,
            true
          );
          wf.lineageNotes = [
            report.spearmanRhoSize !== null
              ? `Interlock #6: Spearman ρ(ΔG, HA) = ${report.spearmanRhoSize.toFixed(3)}${
                  report.sizeBiasAlert
                    ? ' — el ranking está dominado por el tamaño; ordenar por LE (|ρ| > 0,5)'
                    : ''
                }.`
              : `Interlock #6: N = ${report.rows.length} (< 3 ligandos para Spearman ρ).`,
            report.missingNullControl
              ? report.nonConvergentNullFiles.length > 0
                ? 'Interlock #7(b): control nulo no evaluable: el docking no converge ahí (0 controles nulos convergentes).'
                : 'Interlock #7(a): sin control de sitio (0 controles nulos verificados).'
              : `Interlock #7: ${report.convergentNullCount} control(es) nulo(s) convergente(s) verificado(s).`,
          ];
          appendFileToCampaign(wf, openOutputInInspector);
          return {
            createdFile: wf,
            summary: `Ranking generado (${report.rows.length} ligandos${
              report.spearmanRhoSize !== null ? ` · ρ=${report.spearmanRhoSize.toFixed(2)}` : ''
            }${report.missingNullControl ? ' · SIN CONTROL NULO' : ''})`,
          };
        }

        // 7. Docking
        if (tool.id === 'docking') {
          const lig = pickFile(payload.ligandFileId, ['pdbqt', 'mol3d', 'smiles']);
          const rec = pickFile(payload.receptorFileId, ['pdb']);
          const boxFile = pickFile(payload.boxFileId, ['box'], 'activo');
          if (!lig || !rec || !boxFile) {
            throw new Error('Se requieren un ligando, un receptor (.pdb) y una caja de docking (.json).');
          }
          const box = JSON.parse(bytesToText(boxFile.bytes)) as DockingBox;
          const dockRes = runLocalDocking({
            ligandName: lig.name,
            ligandText: bytesToText(lig.bytes),
            ligandKind: lig.kind,
            receptorText: bytesToText(rec.bytes),
            box,
            exhaustiveness: payload.exhaustiveness ?? 8,
          });
          const roleTag = box.role === 'control_nulo' ? 'control_nulo' : 'sitio_activo';
          const outName = `docking_${sanitizeBaseName(lig.name)}_${roleTag}.dlg`;
          const wf = await createWorkspaceFile(
            outName,
            'dlg',
            textToBytes(dockRes.dlgText),
            {
              type: 'generated',
              toolId: tool.id,
              toolLabel: tool.name,
              parentFileIds: [lig.id, rec.id, boxFile.id],
              promptUsed: prompt,
            },
            files,
            true
          );
          appendFileToCampaign(wf, openOutputInInspector, 'site');
          return {
            createdFile: wf,
            summary: `9 poses generadas · Mejor ΔG ${dockRes.bestEnergy.toFixed(2)} kcal/mol`,
          };
        }

        // 8. Read results (clusters)
        if (tool.id === 'read_results') {
          const dlg = pickFile(payload.dlgFileId, ['dlg'], 'activo');
          if (!dlg) throw new Error('No hay ningún archivo .dlg para analizar.');
          const crit = resolveCampaignCriteria(files).criteria;
          const parsed = parseDlgFile(bytesToText(dlg.bytes), {
            rmsdCutoff: crit.pose.rmstol,
            minPopulationPct: Number((crit.pose.poblacion_minima * 100).toFixed(2)),
            useRawRmsdTable: Boolean(payload.useRawRmsdTable),
          });
          if (parsed.parseStatus !== 'ok') {
            throw new Error(parsed.errorReason || `No verificable acá: no se reconoció el formato de ${dlg.name}.`);
          }
          const chosenRank = parsed.chosenCluster?.rank ?? parsed.chosenCluster?.clusterId ?? 1;
          const chosenEnergy = parsed.chosenPose?.energy ?? parsed.chosenCluster?.bestEnergy ?? 0;
          const populationStatus = parsed.chosenClusterMeetsMinPopulation
            ? 'con población suficiente'
            : 'sin población suficiente';
          const report = {
            sourceDlgFileName: dlg.name,
            sourceDlgFileId: dlg.id,
            sourceDlgSha256: dlg.sha256,
            detectedFormat: parsed.format,
            clusteringSource: parsed.clusteringSource,
            clusteringSourceLabel: parsed.clusteringSourceLabel,
            rmsdCutoffAngstrom: parsed.rmsdCutoffUsed,
            minPopulationPct: parsed.minPopulationPct,
            chosenClusterMeetsMinPopulation: parsed.chosenClusterMeetsMinPopulation,
            populationStatus,
            totalPoses: parsed.poses.length,
            boxCenter: parsed.boxCenter ?? null,
            chosenClusterRank: chosenRank,
            chosenClusterId: chosenRank,
            chosenClusterSize: parsed.chosenCluster?.size ?? 0,
            chosenClusterPopulationPct: parsed.chosenCluster?.populationPct ?? 0,
            chosenPoseRank: parsed.chosenPose?.rank ?? 1,
            chosenPoseEnergy: chosenEnergy,
            clusters: parsed.clusters,
          };
          const outName = `${sanitizeBaseName(dlg.name)}_clusters.json`;
          const wf = await createWorkspaceFile(
            outName,
            'clusters',
            textToBytes(JSON.stringify(report, null, 2) + '\n'),
            { type: 'generated', toolId: tool.id, toolLabel: tool.name, parentFileIds: [dlg.id], promptUsed: prompt },
            files,
            true
          );
          appendFileToCampaign(wf, openOutputInInspector);
          return {
            createdFile: wf,
            summary: `${parsed.clusters.length} clusters (${parsed.clusteringSourceLabel}) · Elegido #${chosenRank} (${parsed.chosenCluster?.size ?? 0}/${parsed.poses.length}, ${chosenEnergy.toFixed(2)} kcal/mol${parsed.chosenClusterMeetsMinPopulation ? '' : ' · sin población suficiente'})`,
          };
        }

        // 9. Interactions (with I9 steric-clash check: < 2.2 Å -> pose no física)
        if (tool.id === 'interactions') {
          const dlg = pickFile(payload.dlgFileId, ['dlg'], 'activo');
          const rec = pickFile(payload.receptorFileId, ['pdb']);
          if (!dlg || !rec) throw new Error('Se requieren un archivo .dlg y un receptor .pdb.');
          const crit = resolveCampaignCriteria(files).criteria;
          const parsed = parseDlgFile(bytesToText(dlg.bytes), {
            rmsdCutoff: crit.pose.rmstol,
            minPopulationPct: Number((crit.pose.poblacion_minima * 100).toFixed(2)),
          });
          if (parsed.parseStatus !== 'ok') {
            throw new Error(parsed.errorReason || `No verificable acá: no se reconoció el formato de ${dlg.name}.`);
          }
          const pose = parsed.chosenPose ?? parsed.poses[0];
          if (!pose || pose.atoms.length === 0) {
            throw new Error('No verificable acá: el .dlg no contiene coordenadas atómicas legibles en la pose elegida.');
          }
          const recAtoms = parsePdbOrPdbqtAtoms(bytesToText(rec.bytes));
          const interactions = detectInteractions(pose.atoms, recAtoms);
          const minHeavy = crit.geometria.distancia_minima_pesados;
          const stericClash = checkPoseStericClashes(pose.atoms, recAtoms, minHeavy);
          const armCount = interactions.filter((i) => i.inArm162_167).length;
          const outPayload = {
            sourceDlgFileName: dlg.name,
            sourceDlgFileId: dlg.id,
            receptorFileName: rec.name,
            chosenPoseRank: pose.rank,
            chosenPoseEnergy: pose.energy,
            totalInteractions: interactions.length,
            arm162_167Count: armCount,
            minNonBondedDistance: stericClash.minDistanceAngstrom,
            stericClashCount: stericClash.clashCount,
            isNonPhysicalPose: stericClash.hasClash,
            verdictLabel: stericClash.verdictLabel ?? 'físicamente posible',
            stericClashes: stericClash.clashes,
            interactions,
          };
          const outName = `${sanitizeBaseName(dlg.name)}_interacciones.json`;
          const wf = await createWorkspaceFile(
            outName,
            'interactions',
            textToBytes(JSON.stringify(outPayload, null, 2) + '\n'),
            {
              type: 'generated',
              toolId: tool.id,
              toolLabel: tool.name,
              parentFileIds: [dlg.id, rec.id],
              promptUsed: prompt,
            },
            files,
            true
          );
          wf.interlockMetadata = { stericClash };
          wf.lineageNotes = [
            stericClash.hasClash
              ? `Interlock #9 (RECHAZA): pose no física: interpenetra el receptor (distancia mínima ${stericClash.minDistanceAngstrom?.toFixed(2)} Å < ${minHeavy.toFixed(2)} Å; ${stericClash.clashCount} choques estéricos).`
              : `Interlock #9 (OK): distancia mínima entre átomos pesados no enlazados ${stericClash.minDistanceAngstrom?.toFixed(2) ?? 'N/D'} Å (≥ ${minHeavy.toFixed(2)} Å).`,
          ];
          appendFileToCampaign(wf, openOutputInInspector);
          return {
            createdFile: wf,
            summary: stericClash.hasClash
              ? `pose no física: interpenetra el receptor (d_min ${stericClash.minDistanceAngstrom?.toFixed(2)} Å < ${minHeavy.toFixed(1)} Å; ${stericClash.clashCount} choques)`
              : `${interactions.length} interacciones (${armCount} en brazo 162–167; d_min ${stericClash.minDistanceAngstrom?.toFixed(2) ?? 'N/D'} Å)`,
          };
        }

        // 10. Contact map
        if (tool.id === 'contact_map') {
          const dlg = pickFile(payload.dlgFileId, ['dlg'], 'activo');
          const rec = pickFile(payload.receptorFileId, ['pdb']);
          if (!dlg || !rec) throw new Error('Se requieren un archivo .dlg y un receptor .pdb.');
          const parsed = parseDlgFile(bytesToText(dlg.bytes));
          if (parsed.parseStatus !== 'ok') {
            throw new Error(parsed.errorReason || `No verificable acá: no se reconoció el formato de ${dlg.name}.`);
          }
          const pose = parsed.chosenPose ?? parsed.poses[0];
          if (!pose || pose.atoms.length === 0) {
            throw new Error('No verificable acá: no se encontraron coordenadas atómicas en el .dlg.');
          }
          const recAtoms = parsePdbOrPdbqtAtoms(bytesToText(rec.bytes));
          const matrix = buildContactMatrix(pose.atoms, recAtoms);
          const outName = `${sanitizeBaseName(dlg.name)}_mapa_contactos.json`;
          const wf = await createWorkspaceFile(
            outName,
            'contact_map',
            textToBytes(JSON.stringify(matrix, null, 2) + '\n'),
            {
              type: 'generated',
              toolId: tool.id,
              toolLabel: tool.name,
              parentFileIds: [dlg.id, rec.id],
              promptUsed: prompt,
            },
            files,
            true
          );
          appendFileToCampaign(wf, openOutputInInspector);
          return {
            createdFile: wf,
            summary: `Matriz ${matrix.ligandAtoms.length}×${matrix.residues.length} · Distancia mín. a brazo 162–167: ${matrix.arm162_167MinDistance} Å (${matrix.closestArmResidue})`,
          };
        }

        // 11 & 12. View Site / View Boxes
        if (tool.id === 'view_site' || tool.id === 'view_boxes') {
          const targetFile =
            tool.id === 'view_boxes'
              ? pickFile(payload.boxFileId, ['box', 'pdb'])
              : pickFile(payload.dlgFileId, ['dlg', 'pdb']);
          if (targetFile) {
            setTopSection('workspace');
            setInspectorTarget({
              fileId: targetFile.id,
              tab: 'visual',
              sceneMode: tool.id === 'view_boxes' ? 'boxes' : 'site',
            });
            setCenterView('inspector');
          }
          return {
            summary:
              tool.id === 'view_boxes'
                ? 'Visor 3D abierto con superposición de cajas (sitio activo y control nulo)'
                : 'Visor 3D del sitio activo abierto con poses e interacciones',
          };
        }

        // 13. Compare with null control
        if (tool.id === 'compare_null') {
          const activeDlg = pickFile(payload.dlgFileId, ['dlg'], 'activo');
          const nullDlg = pickFile(payload.nullDlgFileId, ['dlg'], 'nulo');
          if (!activeDlg || !nullDlg) {
            throw new Error('Se requieren dos archivos .dlg (sitio activo y control nulo).');
          }
          const crit = resolveCampaignCriteria(files).criteria;
          const report = compareActiveVsNull(activeDlg, nullDlg, {
            rmsdCutoff: crit.pose.rmstol,
            minPopulationPct: Number((crit.pose.poblacion_minima * 100).toFixed(2)),
            deltaMinimoKcal: crit.control_nulo.delta_minimo,
          });
          const wf = await createWorkspaceFile(
            'comparacion_control_nulo.json',
            'null_comparison',
            textToBytes(JSON.stringify(report, null, 2) + '\n'),
            {
              type: 'generated',
              toolId: tool.id,
              toolLabel: tool.name,
              parentFileIds: [activeDlg.id, nullDlg.id],
              promptUsed: prompt,
            },
            files,
            true
          );
          appendFileToCampaign(wf, openOutputInInspector);
          return {
            createdFile: wf,
            summary: `Veredicto: ${report.verdict} · ΔΔG ${report.deltaDeltaG.toFixed(2)} kcal/mol`,
          };
        }

        // 14. Propose modifications (§4.3 — Hybrid local contact geometry + Gemini medicinal chemistry design)
        if (tool.id === 'propose_modifications') {
          const lig = pickFile(payload.ligandFileId, ['smiles', 'pdbqt', 'mol3d']);
          const dlg = pickFile(payload.dlgFileId, ['dlg'], 'activo');
          const rec = pickFile(payload.receptorFileId, ['pdb']);
          if (!lig || !dlg || !rec) {
            throw new Error('Se requieren ligando, receptor PDB y docking .dlg para proponer modificaciones.');
          }
          const baseSmiles = resolveLigandSmiles(lig);
          const parsedDlg = parseDlgFile(bytesToText(dlg.bytes));
          if (parsedDlg.parseStatus !== 'ok') {
            throw new Error(parsedDlg.errorReason || `No verificable acá: no se reconoció el formato de ${dlg.name}.`);
          }
          const pose = parsedDlg.chosenPose ?? parsedDlg.poses[0];
          const recAtoms = parsePdbOrPdbqtAtoms(bytesToText(rec.bytes));
          const interactions = pose ? detectInteractions(pose.atoms, recAtoms) : [];
          const contactMap = pose ? buildContactMatrix(pose.atoms, recAtoms) : null;

          const extraContext = JSON.stringify(
            {
              baseLigandName: lig.name,
              baseSmiles,
              chosenPoseEnergyKcalMol: pose?.energy,
              arm162_167MinDistanceAngstrom: contactMap?.arm162_167MinDistance,
              closestArmResidue: contactMap?.closestArmResidue,
              currentInteractions: interactions.slice(0, 15).map((i) => ({
                type: i.type,
                ligandAtom: i.ligandAtom,
                residue: `${i.residueName}${i.residueSeq}`,
                distanceAngstrom: i.distance,
                inArm162_167: i.inArm162_167,
              })),
            },
            null,
            2
          );

          const interlockSnapshot = evaluateCampaignInterlocks({ ...activeCampaign, files });
          const selectedPayload = files
            .filter((f) => f.selectedForContext || f.id === lig.id || f.id === dlg.id)
            .map((f) => {
              const policy = interlockSnapshot.filePolicies[f.id];
              const blocked = policy && !policy.citable;
              const preview = blocked
                ? `[BLOQUEADO POR INTERLOCK #8 — ${policy.blockedReason}]`
                : policy?.mustDeclareDiscrepancy
                ? `[ALERTA INTERLOCK — DECLARAR DISCREPANCIA ANTES DE CITAR: ${policy.warnings.join(' | ')}]\n\n${buildNumberedPreview(f, 70)}`
                : buildNumberedPreview(f, 70);
              return {
                id: f.id,
                name: f.name,
                kind: f.kind,
                sha256: f.sha256,
                origin: f.origin.type,
                auditVerdict: f.audit.verdict,
                auditFindings: f.audit.findings,
                numberedPreview: preview,
                citationPolicy: policy,
              };
            });

          const resp = await fetch('/api/agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              toolId: 'propose_modifications',
              prompt,
              selectedFiles: selectedPayload,
              interlocks: interlockSnapshot,
              extraContext,
            }),
          });
          const result = await resp.json();
          if (!resp.ok) throw new Error(result.error || 'Error al generar propuestas de modificaciones.');

          const rawProposals = Array.isArray(result.data?.proposals) ? result.data.proposals : [];
          // Validate EVERY proposed SMILES locally via OpenChemLib and compute real descriptors!
          const enrichedProposals = rawProposals.map((p: Record<string, unknown>) => {
            const smi = String(p.smiles || '').trim();
            const dep = validateAndDepictSmiles(smi);
            let mw: number | undefined;
            let clogP: number | undefined;
            let tpsa: number | undefined;
            if (dep.valid) {
              const d = computeDescriptorsFromSmiles(dep.canonicalSmiles);
              mw = d.molecularWeight;
              clogP = d.clogP;
              tpsa = d.tpsa;
            }
            return {
              name: String(p.name || 'Análogo propuesto'),
              smiles: dep.valid ? dep.canonicalSmiles : smi,
              validSmiles: dep.valid,
              svg: dep.svg,
              mw,
              clogP,
              tpsa,
              modificationVector: String(p.modificationVector || ''),
              targetResidues: Array.isArray(p.targetResidues) ? p.targetResidues.map(String) : ['Glu166'],
              gainedInteraction: String(p.gainedInteraction || ''),
              riskOfLoss: String(p.riskOfLoss || ''),
              structuralRationale: String(p.structuralRationale || ''),
            };
          });

          const finalData: AnalogProposalData = {
            baseLigandName: lig.name,
            baseSmiles,
            summary: String(result.data?.summary || ''),
            targetRegionDiagnosis: String(result.data?.targetRegionDiagnosis || ''),
            proposals: enrichedProposals,
          };

          const wf = await createWorkspaceFile(
            `propuesta_analogos_${sanitizeBaseName(lig.name)}.json`,
            'analog_proposal',
            textToBytes(JSON.stringify(finalData, null, 2) + '\n'),
            {
              type: 'generated',
              toolId: tool.id,
              toolLabel: tool.name,
              parentFileIds: [lig.id, dlg.id, rec.id],
              promptUsed: prompt,
            },
            files,
            true
          );
          appendFileToCampaign(wf, true);
          return {
            createdFile: wf,
            summary: `${enrichedProposals.length} análogos propuestos y validados con OpenChemLib`,
          };
        }

        // 15 & 16. External orchestration jobs (MD / MM-GBSA — never fake running locally!)
        if (tool.id === 'external_md' || tool.id === 'external_mmgbsa') {
          const dlg = pickFile(payload.dlgFileId, ['dlg'], 'activo');
          const rec = pickFile(payload.receptorFileId, ['pdb']);
          const isMd = tool.id === 'external_md';
          const jobSpec = {
            externalEngine: isMd ? 'GROMACS 2025 / OpenMM 8 (GPU externa)' : 'gmx_MMPBSA / AmberTools MM-GBSA',
            localExecutionStatus: 'no_verificable',
            reason: 'Cálculo fuera de alcance del navegador (§7). Orquestar en clúster o Colab y reimportar resultado con su hash.',
            prompt,
            inputs: [
              rec ? { name: rec.name, sha256: rec.sha256, role: 'receptor' } : null,
              dlg ? { name: dlg.name, sha256: dlg.sha256, role: 'docking_pose' } : null,
            ].filter(Boolean),
            recommendedParameters: isMd
              ? { forceField: 'AMBER99SB-ILDN + GAFF2', solvent: 'TIP3P', ions: '0.15 M NaCl', durationNs: 100, dtFs: 2.0 }
              : { method: 'GB-OBC2 (igb=5)', saltConcentrationM: 0.15, frameIntervalNs: 0.5 },
            createdAt: new Date().toISOString(),
          };
          const outName = isMd ? 'encargo_dinamica_molecular.json' : 'encargo_mmgbsa_externo.json';
          const wf = await createWorkspaceFile(
            outName,
            'external_job',
            textToBytes(JSON.stringify(jobSpec, null, 2) + '\n'),
            {
              type: 'generated',
              toolId: tool.id,
              toolLabel: tool.name,
              parentFileIds: [rec?.id, dlg?.id].filter((x): x is string => Boolean(x)),
              promptUsed: prompt,
            },
            files,
            true
          );
          appendFileToCampaign(wf, true);
          return {
            createdFile: wf,
            summary: `Encargo externo generado (veredicto local: No verificable acá)`,
          };
        }

        // 17-22. Notebook AI Agents (Resumen, Informe, Guía de estudio, Línea de tiempo, Mapa mental, Preguntas frecuentes)
        if (tool.category === 'notebook') {
          const selectedFiles = files.filter((f) => f.selectedForContext);
          if (selectedFiles.length === 0) {
            throw new Error('Marcá al menos una fuente en el panel izquierdo antes de ejecutar herramientas de cuaderno.');
          }

          const interlockSnapshot = evaluateCampaignInterlocks({ ...activeCampaign, files });
          const selectedPayload = selectedFiles.map((f) => {
            const policy = interlockSnapshot.filePolicies[f.id];
            const blocked = policy && !policy.citable;
            const preview = blocked
              ? `[BLOQUEADO POR INTERLOCK #8 — ${policy.blockedReason}]`
              : policy?.mustDeclareDiscrepancy
              ? `[ALERTA INTERLOCK — DECLARAR DISCREPANCIA ANTES DE CITAR: ${policy.warnings.join(' | ')}]\n\n${buildNumberedPreview(f, 80)}`
              : buildNumberedPreview(f, 80);
            return {
              id: f.id,
              name: f.name,
              kind: f.kind,
              sha256: f.sha256,
              origin: f.origin.type,
              auditVerdict: f.audit.verdict,
              auditFindings: f.audit.findings,
              numberedPreview: preview,
              citationPolicy: policy,
            };
          });

          const resp = await fetch('/api/agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              toolId: tool.id,
              prompt,
              selectedFiles: selectedPayload,
              interlocks: interlockSnapshot,
            }),
          });
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.error || 'Error al ejecutar herramienta de cuaderno.');

          if (tool.id === 'notebook_mindmap') {
            const mm = data.data as MindMapData;
            const wf = await createWorkspaceFile(
              'mapa_mental_campana.json',
              'mindmap',
              textToBytes(JSON.stringify(mm, null, 2) + '\n'),
              {
                type: 'generated',
                toolId: tool.id,
                toolLabel: tool.name,
                parentFileIds: selectedFiles.map((f) => f.id),
                promptUsed: prompt,
              },
              files,
              true
            );
            appendFileToCampaign(wf, true);
            return { createdFile: wf, summary: `Mapa mental interactivo creado (${mm.nodes?.length ?? 0} nodos)` };
          }

          const nameMap: Record<string, string> = {
            notebook_summary: 'resumen_campana.md',
            notebook_report: 'informe_tp_completo.md',
            notebook_study_guide: 'guia_estudio_catedra.md',
            notebook_timeline: 'linea_de_tiempo.md',
            notebook_faq: 'preguntas_frecuentes.md',
          };
          const outName = nameMap[tool.id] || `${tool.id}.md`;
          const wf = await createWorkspaceFile(
            outName,
            'notebook_doc',
            textToBytes(String(data.text || '') + '\n'),
            {
              type: 'generated',
              toolId: tool.id,
              toolLabel: tool.name,
              parentFileIds: selectedFiles.map((f) => f.id),
              promptUsed: prompt,
            },
            files,
            true
          );
          appendFileToCampaign(wf, true);
          return { createdFile: wf, summary: `Documento ${wf.name} generado y agregado al árbol` };
        }

        throw new Error(`Herramienta no reconocida: ${tool.id}`);
      } finally {
        setBusyToolId(null);
      }
    },
    [activeCampaign, createWorkspaceFile, appendFileToCampaign]
  );

  // Adopt a proposed analog directly into the file tree (and optionally run PDBQT + Docking + Contact Map!)
  const handleAdoptAnalog = useCallback(
    async (analogName: string, smiles: string, runPipeline: boolean) => {
      if (!activeCampaign) return;
      const base = sanitizeBaseName(analogName);
      const smiTool = TOOL_CATALOG.find((t) => t.id === 'draw_smiles')!;
      let currentFiles = [...activeCampaign.files];

      const smiRes = await executeToolAction(
        {
          tool: smiTool,
          prompt: `Incorporar análogo propuesto «${analogName}» desde propuesta de modificaciones.`,
          smilesName: base,
          smilesValue: smiles,
        },
        currentFiles
      );
      if (!smiRes.createdFile) return;
      currentFiles = [...currentFiles, smiRes.createdFile];

      if (!runPipeline) {
        notify(`Análogo «${smiRes.createdFile.name}» incorporado al árbol.`);
        return;
      }

      const prepTool = TOOL_CATALOG.find((t) => t.id === 'prepare_pdbqt')!;
      const prepRes = await executeToolAction(
        {
          tool: prepTool,
          prompt: `Preparar PDBQT con las cargas que percibe Open Babel para el análogo ${smiRes.createdFile.name}.`,
          ligandFileId: smiRes.createdFile.id,
        },
        currentFiles
      );
      if (!prepRes.createdFile) return;
      currentFiles = [...currentFiles, prepRes.createdFile];

      const dockTool = TOOL_CATALOG.find((t) => t.id === 'docking')!;
      const dockMotivo = motivoDeshabilitada(dockTool);
      if (dockMotivo) {
        notify(`Pipeline detenido tras Preparar PDBQT para ${analogName}. ${dockMotivo}`);
        return;
      }
      const rec = currentFiles.find((f) => f.kind === 'pdb');
      const activeBox = currentFiles.find((f) => f.kind === 'box' && f.name.includes('activo'));
      if (rec && activeBox) {
        const dockRes = await executeToolAction(
          {
            tool: dockTool,
            prompt: `Dockear el análogo ${prepRes.createdFile.name} en el sitio activo para verificar contacto con brazo 162–167.`,
            ligandFileId: prepRes.createdFile.id,
            receptorFileId: rec.id,
            boxFileId: activeBox.id,
          },
          currentFiles
        );
        if (dockRes.createdFile) {
          currentFiles = [...currentFiles, dockRes.createdFile];
          const cmTool = TOOL_CATALOG.find((t) => t.id === 'contact_map')!;
          await executeToolAction(
            {
              tool: cmTool,
              prompt: `Evaluar mapa de contactos y distancia al brazo 162–167 para ${dockRes.createdFile.name}.`,
              dlgFileId: dockRes.createdFile.id,
              receptorFileId: rec.id,
            },
            currentFiles
          );
          notify(`Pipeline completado para ${analogName}: SMILES → PDBQT → Docking → Mapa de contactos.`);
        }
      }
    },
    [activeCampaign, executeToolAction, notify]
  );

  // Chat coordinator with client-in-the-loop local chemistry function calling!
  const handleSendChat = useCallback(
    async (userText: string) => {
      if (!activeCampaign) return;
      setChatError(null);
      setIsSendingChat(true);

      const selected = activeCampaign.files.filter((f) => f.selectedForContext);
      const userMsg: ChatMessage = {
        id: `msg_${Date.now()}_u`,
        role: 'user',
        content: userText,
        createdAt: new Date().toISOString(),
        contextFileIds: selected.map((f) => f.id),
        contextFileNames: selected.map((f) => f.name),
      };

      updateActiveCampaign((c) => ({ ...c, messages: [...c.messages, userMsg] }));

      const buildHarnessPayload = (fileList: WorkspaceFile[]) => {
        const snapshot = evaluateCampaignInterlocks({ ...activeCampaign, files: fileList });
        const selectedFiles = fileList
          .filter((f) => f.selectedForContext)
          .map((f) => {
            const policy = snapshot.filePolicies[f.id];
            const blocked = policy && !policy.citable;
            const preview = blocked
              ? `[BLOQUEADO POR INTERLOCK #8 — ${policy.blockedReason} Contenido numérico oculto hasta declarar n, estadístico y longitud en ns.]`
              : policy?.mustDeclareDiscrepancy
              ? `[ALERTA INTERLOCK — NO CITAR SIN DECLARAR DISCREPANCIA: ${policy.warnings.join(' | ')}]\n\n${buildNumberedPreview(f, 80)}`
              : buildNumberedPreview(f, 80);
            return {
              id: f.id,
              name: f.name,
              kind: f.kind,
              sha256: f.sha256,
              origin: f.origin.type,
              auditVerdict: f.audit.verdict,
              auditFindings: f.audit.findings,
              numberedPreview: preview,
              citationPolicy: policy,
            };
          });
        return { selectedFiles, interlocks: snapshot };
      };

      try {
        let workingFiles = [...activeCampaign.files];
        const historyPayload = activeCampaign.messages.slice(-8).map((m) => ({
          role: m.role,
          content: m.content,
        }));

        const initialHarness = buildHarnessPayload(workingFiles);
        const firstResp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userMessage: userText,
            history: historyPayload,
            selectedFiles: initialHarness.selectedFiles,
            interlocks: initialHarness.interlocks,
          }),
        });
        let data = await firstResp.json();
        if (!firstResp.ok) throw new Error(data.error || 'Error del servidor al procesar el chat.');

        const toolTraces: ChatToolTrace[] = [];
        let continuationSteps: unknown[] = [];
        let safetyRounds = 0;

        const fnToToolId: Record<string, string> = {
          run_descriptors: 'descriptors',
          run_geometry_3d: 'geometry_3d',
          run_minimize: 'minimize',
          run_electronic: 'electronic',
          run_prepare_pdbqt: 'prepare_pdbqt',
          run_read_results: 'read_results',
          run_interactions: 'interactions',
          run_contact_map: 'contact_map',
          run_compare_null: 'compare_null',
          run_rank_ligands: 'rank_ligands',
        };

        while (data.status === 'tool_calls' && Array.isArray(data.calls) && safetyRounds < 3) {
          safetyRounds++;
          const resultSteps: unknown[] = [];

          for (const call of data.calls as Array<{ id: string; name: string; arguments?: Record<string, unknown> }>) {
            if (call.name === 'get_interlocks_status') {
              const snap = evaluateCampaignInterlocks({ ...activeCampaign, files: workingFiles });
              toolTraces.push({
                toolName: 'get_interlocks_status',
                label: 'Estado de los 8 interlocks',
                status: 'ok',
                summary: `Activo: ${snap.rankingActiveCount}, Nulo: ${snap.rankingNullCount}, Bloqueados #8: ${snap.externalMissingReplicates.length}`,
              });
              resultSteps.push({
                type: 'function_result',
                call_id: call.id,
                name: call.name,
                result: JSON.stringify(snap),
              });
              continue;
            }

            const mappedToolId = fnToToolId[call.name];
            const toolDef = TOOL_CATALOG.find((t) => t.id === mappedToolId);
            if (!toolDef) {
              resultSteps.push({
                type: 'function_result',
                call_id: call.id,
                name: call.name,
                result: JSON.stringify({ error: `Herramienta desconocida: ${call.name}` }),
              });
              continue;
            }

            try {
              const args = call.arguments ?? {};
              const execRes = await executeToolAction(
                {
                  tool: toolDef,
                  prompt: `Invocado por el coordinador IA ante consulta: "${userText}"`,
                  ligandFileId: typeof args.fileId === 'string' ? args.fileId : typeof args.ligandFileId === 'string' ? args.ligandFileId : undefined,
                  receptorFileId: typeof args.receptorFileId === 'string' ? args.receptorFileId : undefined,
                  boxFileId: typeof args.boxFileId === 'string' ? args.boxFileId : undefined,
                  dlgFileId: typeof args.dlgFileId === 'string' ? args.dlgFileId : typeof args.activeDlgFileId === 'string' ? args.activeDlgFileId : undefined,
                  nullDlgFileId: typeof args.nullDlgFileId === 'string' ? args.nullDlgFileId : undefined,
                },
                workingFiles,
                false
              );

              if (execRes.createdFile) {
                workingFiles = [...workingFiles, execRes.createdFile];
              }

              toolTraces.push({
                toolName: call.name,
                label: toolDef.name,
                outputFileId: execRes.createdFile?.id,
                outputFileName: execRes.createdFile?.name,
                status: 'ok',
                summary: execRes.summary,
              });

              resultSteps.push({
                type: 'function_result',
                call_id: call.id,
                name: call.name,
                result: JSON.stringify({
                  status: 'ok',
                  summary: execRes.summary,
                  outputFileName: execRes.createdFile?.name,
                  outputFileSha256: execRes.createdFile?.sha256,
                  numberedPreview: execRes.createdFile ? buildNumberedPreview(execRes.createdFile, 90) : '',
                }),
              });
            } catch (toolErr) {
              const errMsg = toolErr instanceof Error ? toolErr.message : 'Error ejecutando herramienta local.';
              toolTraces.push({
                toolName: call.name,
                label: toolDef.name,
                status: 'error',
                summary: errMsg,
              });
              resultSteps.push({
                type: 'function_result',
                call_id: call.id,
                name: call.name,
                result: JSON.stringify({ error: errMsg }),
              });
            }
          }

          continuationSteps = [...continuationSteps, ...(data.modelSteps ?? []), ...resultSteps];

          const nextHarness = buildHarnessPayload(workingFiles);
          const nextResp = await fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userMessage: userText,
              history: historyPayload,
              selectedFiles: nextHarness.selectedFiles,
              interlocks: nextHarness.interlocks,
              continuationSteps,
            }),
          });
          data = await nextResp.json();
          if (!nextResp.ok) throw new Error(data.error || 'Error al sintetizar resultados de herramientas.');
        }

        const assistantMsg: ChatMessage = {
          id: `msg_${Date.now()}_a`,
          role: 'assistant',
          content: String(data.text || 'No se generó respuesta.'),
          createdAt: new Date().toISOString(),
          contextFileIds: workingFiles.filter((f) => f.selectedForContext).map((f) => f.id),
          contextFileNames: workingFiles.filter((f) => f.selectedForContext).map((f) => f.name),
          toolTraces: toolTraces.length > 0 ? toolTraces : undefined,
        };

        updateActiveCampaign((c) => ({ ...c, messages: [...c.messages, assistantMsg] }));
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'No se pudo completar la consulta.');
      } finally {
        setIsSendingChat(false);
      }
    },
    [activeCampaign, updateActiveCampaign, executeToolAction]
  );

  // Interlock #8: intercept external result import with mandatory replicates modal
  const handleImportExternalResult = useCallback((rawFile: File, parentJobId: string) => {
    setPendingExternalImport({ file: rawFile, parentJobId });
  }, []);

  const handleConfirmExternalReplicates = useCallback(
    async (decl: ExternalReplicateDeclaration | null) => {
      if (!activeCampaign) return;
      // Case A: Completing an external result import
      if (pendingExternalImport) {
        const { file: rawFile, parentJobId } = pendingExternalImport;
        setPendingExternalImport(null);
        const bytes = new Uint8Array(await rawFile.arrayBuffer());
        const preview = bytesToText(bytes.subarray(0, 1200));
        const kind = inferFileKind(rawFile.name, preview);
        const wf = await createWorkspaceFile(
          rawFile.name,
          kind,
          bytes,
          { type: 'uploaded', toolLabel: 'Resultado externo importado', parentFileIds: [parentJobId] },
          activeCampaign.files,
          true
        );
        const effectiveDecl: ExternalReplicateDeclaration = decl ?? {
          nReplicates: 0,
          statistic: 'unica_replica',
          lengthNs: 0,
          complete: false,
          singleReplicateWarning: false,
          declaredAt: new Date().toISOString(),
        };
        wf.interlockMetadata = {
          externalSourceJobId: parentJobId,
          externalReplicates: effectiveDecl,
        };
        wf.lineageNotes = [
          effectiveDecl.complete
            ? `Interlock #8: n = ${effectiveDecl.nReplicates}, estadístico = ${effectiveDecl.statistic}, longitud = ${effectiveDecl.lengthNs} ns${
                effectiveDecl.singleReplicateWarning ? ' [MUESTRA DE TAMAÑO UNO]' : ''
              }.`
            : 'Interlock #8: importado incompleto (sin réplicas/estadístico/ns) — bloqueado para citas y comparaciones.',
        ];
        appendFileToCampaign(wf, true);
        notify(
          effectiveDecl.complete
            ? `Resultado externo «${wf.name}» incorporado (n=${effectiveDecl.nReplicates}, ${effectiveDecl.lengthNs} ns).`
            : `«${wf.name}» importado incompleto (bloqueado para cita hasta declarar réplicas).`
        );
        return;
      }

      // Case B: Updating an existing external result's replicate declaration
      if (editingReplicatesFile && decl) {
        const targetId = editingReplicatesFile.id;
        setEditingReplicatesFile(null);
        updateActiveCampaign((c) => ({
          ...c,
          files: c.files.map((f) =>
            f.id !== targetId
              ? f
              : {
                  ...f,
                  interlockMetadata: {
                    ...f.interlockMetadata,
                    externalReplicates: decl,
                  },
                  lineageNotes: [
                    ...(f.lineageNotes ?? []),
                    `Interlock #8 actualizado: n = ${decl.nReplicates}, estadístico = ${decl.statistic}, longitud = ${decl.lengthNs} ns${
                      decl.singleReplicateWarning ? ' [MUESTRA DE TAMAÑO UNO]' : ''
                    }.`,
                  ],
                }
          ),
        }));
        notify(`Declaración Interlock #8 guardada (n=${decl.nReplicates}, ${decl.lengthNs} ns).`);
      }
    },
    [activeCampaign, pendingExternalImport, editingReplicatesFile, createWorkspaceFile, appendFileToCampaign, updateActiveCampaign, notify]
  );

  // Interlock #3: declare catalytic residue once per campaign
  const handleDeclareCatalyticResidue = useCallback(
    (decl: CatalyticResidueDeclaration) => {
      updateActiveCampaign((c) => ({ ...c, catalyticResidue: decl }));
      notify(`Residuo catalítico declarado para la campaña: ${decl.resName}${decl.resSeq}:${decl.chain ?? 'A'}.`);
    },
    [updateActiveCampaign, notify]
  );

  // Interlock #4: persist thermodynamic positive control evaluation onto .dlg file
  const handleSavePositiveControl = useCallback(
    (fileId: string, evaluation: PositiveControlEvaluation) => {
      updateActiveCampaign((c) => ({
        ...c,
        files: c.files.map((f) =>
          f.id !== fileId
            ? f
            : {
                ...f,
                interlockMetadata: {
                  ...f.interlockMetadata,
                  positiveControl: evaluation,
                },
                lineageNotes: [
                  ...(f.lineageNotes ?? []),
                  `Interlock #4 (${evaluation.valid ? 'VÁLIDO' : 'NO UTILIZABLE'}): ${evaluation.reason}`,
                ],
              }
        ),
      }));
      notify(
        evaluation.valid
          ? `Control positivo coherente (K_i est. ${evaluation.estimatedKiFormatted ?? ''}, ~${evaluation.foldFactor ?? 1}×).`
          : `Interlock #4: ΔG incoherente con la actividad conocida (~${Math.round(evaluation.foldFactor ?? 0)}× > 100×).`
      );
    },
    [updateActiveCampaign, notify]
  );

  const handleUpdatePositiveControlConfig = useCallback(
    (cfg: PositiveControlConfig) => {
      updateActiveCampaign((c) => {
        const crit = resolveCampaignCriteria(c.files).criteria;
        const target = cfg.dlgFileId ? c.files.find((f) => f.id === cfg.dlgFileId) : undefined;
        let evalRes: PositiveControlEvaluation | undefined;
        if (target) {
          const parsed = parseDlgFile(bytesToText(target.bytes), {
            rmsdCutoff: crit.pose.rmstol,
            minPopulationPct: Number((crit.pose.poblacion_minima * 100).toFixed(2)),
          });
          if (parsed.parseStatus === 'ok' && parsed.chosenPose) {
            evalRes = evaluatePositiveControl({
              observedDeltaG: parsed.chosenPose.energy,
              activityType: cfg.activityType,
              activityValue: cfg.activityValue,
              activityUnit: cfg.activityUnit,
              rmsdCrystalAngstrom: cfg.rmsdCrystalAngstrom ?? 0,
              temperatureK: crit.scoring.temperatura_K,
              maxOrdersOfMagnitude: crit.scoring.ordenes_dG_actividad,
            });
          }
        }
        return {
          ...c,
          positiveControlConfig: cfg,
          files:
            target && evalRes
              ? c.files.map((f) =>
                  f.id !== target.id
                    ? f
                    : {
                        ...f,
                        interlockMetadata: { ...f.interlockMetadata, positiveControl: evalRes },
                        lineageNotes: [
                          ...(f.lineageNotes ?? []),
                          `Interlock #4 (${evalRes.valid ? 'VÁLIDO' : 'NO UTILIZABLE'}): ${evalRes.reason}`,
                        ],
                      }
                )
              : c.files,
        };
      });
      notify('Control positivo actualizado en el encargo (Interlock #4).');
    },
    [updateActiveCampaign, notify]
  );

  const handleSaveCriteriaToml = useCallback(
    async (newTomlText: string) => {
      if (!activeCampaign) return;
      const bytes = textToBytes(newTomlText);
      const sha256 = await computeSha256(bytes);
      const now = new Date().toISOString();
      const existing = activeCampaign.files.find((f) => f.kind === 'criteria');
      const targetName = existing?.name ?? DEFAULT_CRITERIA_FILENAME;
      const audit = auditFileContent(targetName, 'criteria', bytes, []);

      updateActiveCampaign((c) => {
        const hasExisting = c.files.some((f) => f.kind === 'criteria');
        const nextFiles = hasExisting
          ? c.files.map((f) =>
              f.kind !== 'criteria'
                ? f
                : {
                    ...f,
                    bytes,
                    byteLength: bytes.byteLength,
                    sha256,
                    version: f.version + 1,
                    createdAt: now,
                    audit,
                  }
            )
          : [
              {
                id: `f_criteria_${Date.now()}`,
                name: targetName,
                kind: 'criteria' as const,
                bytes,
                byteLength: bytes.byteLength,
                sha256,
                createdAt: now,
                version: 1,
                origin: { type: 'uploaded' as const, parentFileIds: [] },
                audit,
                selectedForContext: true,
              },
              ...c.files,
            ];
        return { ...c, files: nextFiles, mdDeltaThreshold: undefined };
      });

      notify(
        audit.verdict === 'acepta'
          ? `${targetName} guardado · SHA-256 ${sha256.slice(0, 12)}…`
          : `${targetName} guardado con errores de validación · SHA-256 ${sha256.slice(0, 12)}…`
      );
    },
    [activeCampaign, updateActiveCampaign, notify]
  );

  const handleUpdateDeltaThreshold = useCallback(
    (threshold: number) => {
      const deltaMinPositive = Number(Math.abs(threshold).toFixed(2));
      const existing = activeCampaign?.files.find((f) => f.kind === 'criteria');
      if (existing) {
        const updatedToml = updateTomlKeyPreservingComments(
          bytesToText(existing.bytes),
          'control_nulo',
          'delta_minimo',
          deltaMinPositive
        );
        void handleSaveCriteriaToml(updatedToml);
      } else {
        updateActiveCampaign((c) => ({ ...c, mdDeltaThreshold: -deltaMinPositive }));
        notify(`Umbral Δ (real − nulo) actualizado a ≤ ${(-deltaMinPositive).toFixed(2)} kcal/mol.`);
      }
    },
    [activeCampaign, handleSaveCriteriaToml, updateActiveCampaign, notify]
  );

  const handleSaveMdSelectionExport = useCallback(
    async (fileName: string, content: string, kind: 'notebook_doc' | 'raw') => {
      if (!activeCampaign) return;
      const wf = await createWorkspaceFile(
        fileName,
        kind,
        textToBytes(content),
        {
          type: 'generated',
          toolId: 'md_selection_export',
          toolLabel: 'Selección para MD',
          parentFileIds: activeCampaign.files.filter((f) => f.kind === 'dlg').map((f) => f.id),
        },
        activeCampaign.files,
        true
      );
      appendFileToCampaign(wf, false);
      notify(`Tabla de selección MD guardada en Fuentes (${wf.name} · SHA ${wf.sha256.slice(0, 8)}).`);
    },
    [activeCampaign, createWorkspaceFile, appendFileToCampaign, notify]
  );

  const handleCreateEmptyCampaign = useCallback(async (name: string) => {
    const now = new Date().toISOString();
    const criteriaFile = await createCriteriaTomlFile(undefined, now);
    const manualFile = await createHelpManualFile(now);
    const camp: Campaign = {
      id: `camp_${Date.now()}`,
      name,
      description: 'Campaña vacía lista para subir estructuras o descargar desde PDB / PubChem.',
      createdAt: now,
      updatedAt: now,
      files: [criteriaFile, manualFile],
      messages: [
        {
          id: `msg_${Date.now()}`,
          role: 'assistant',
          content:
            'Campaña nueva creada con `criterios_campana.toml` (umbrales de go/no-go editables y trazados por SHA-256) y `manual_ayuda.html` listos en Fuentes. Podés subir tus archivos (`.smi`, `.pdb`, `.pdbqt`, `.dlg`, `.toml`), descargar desde **RCSB PDB / PubChem** o usar **Dibujar / pegar SMILES** en el panel derecho.',
          createdAt: now,
          contextFileIds: [criteriaFile.id, manualFile.id],
          contextFileNames: [criteriaFile.name, manualFile.name],
        },
      ],
    };
    await saveCampaign(camp);
    setCampaigns((prev) => [camp, ...prev]);
    setActiveCampaignId(camp.id);
    setInspectorTarget(null);
    setCenterView('chat');
    notify(`Campaña «${name}» creada.`);
  }, [notify]);

  const handleOpenHelp = useCallback(async () => {
    if (!activeCampaign) return;
    let manual = activeCampaign.files.find((f) => f.kind === 'help_manual');
    if (!manual) {
      manual = await createHelpManualFile();
      updateActiveCampaign((c) => ({ ...c, files: [...c.files, manual!] }));
    }
    setTopSection('workspace');
    setInspectorTarget({ fileId: manual.id, tab: 'visual' });
    setCenterView('inspector');
  }, [activeCampaign, updateActiveCampaign]);

  const handleResetTpCampaign = useCallback(async () => {
    const fresh = await createPreloadedTpCampaign();
    fresh.id = `camp_tp_${Date.now()}`;
    await saveCampaign(fresh);
    setCampaigns((prev) => [fresh, ...prev]);
    setActiveCampaignId(fresh.id);
    const firstDlg = fresh.files.find((f) => f.kind === 'dlg') || fresh.files[0];
    setInspectorTarget(firstDlg ? { fileId: firstDlg.id, tab: 'visual' } : null);
    setCenterView('chat');
    notify('Campaña precargada del Trabajo Práctico restaurada.');
  }, [notify]);

  const handleExportCampaign = useCallback(() => {
    if (!activeCampaign) return;
    const json = exportCampaignToJson(activeCampaign);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeBaseName(activeCampaign.name)}.ligando.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Paquete de campaña exportado byte a byte.');
  }, [activeCampaign, notify]);

  const handleImportCampaignFile = useCallback(
    async (file: File) => {
      const text = await file.text();
      const { campaign, verifiedCount, mismatchCount } = await importCampaignFromJson(text);
      await saveCampaign(campaign);
      setCampaigns((prev) => [campaign, ...prev]);
      setActiveCampaignId(campaign.id);
      const firstFile = campaign.files[0];
      setInspectorTarget(firstFile ? { fileId: firstFile.id, tab: 'visual' } : null);
      setCenterView('chat');
      notify(
        `Campaña restaurada: ${verifiedCount} archivos verificados${
          mismatchCount > 0 ? `, ${mismatchCount} con discrepancia de hash` : ' sin alteraciones'
        }.`
      );
    },
    [notify]
  );

  // Create deliberate false-null test file so users can test §5 content-over-filename audit live
  const handleGenerateFalseNullDemo = useCallback(async () => {
    if (!activeCampaign) return;
    const activeDlg = activeCampaign.files.find((f) => f.kind === 'dlg' && f.name.includes('activo'));
    if (!activeDlg) return;
    const wf = await createWorkspaceFile(
      'prueba_control_null_falso.dlg',
      'dlg',
      new Uint8Array(activeDlg.bytes),
      { type: 'uploaded', parentFileIds: [] },
      activeCampaign.files,
      false
    );
    appendFileToCampaign(wf, true);
    setInspectorTarget({ fileId: wf.id, tab: 'audit' });
    setTopSection('workspace');
    notify('Discrepancia detectada por contenido: archivo _null apunta al sitio activo.');
  }, [activeCampaign, createWorkspaceFile, appendFileToCampaign, notify]);

  if (loadingInit || !activeCampaign) {
    return (
      <div className="h-screen w-screen bg-[#f3f1e8] flex items-center justify-center text-xs font-mono text-[#6a665e]">
        Inicializando árbol de procedencia y campaña local...
      </div>
    );
  }

  const activeFile = activeCampaign.files.find((f) => f.id === inspectorTarget?.fileId) ?? null;

  return (
    <div className="h-screen w-screen flex flex-col bg-[#f3f1e8] text-[#15130f] overflow-hidden">
      {/* Strict 3-Zone Top Bar */}
      <header className="h-12 shrink-0 flex items-center justify-between gap-8 px-5 bg-[#ffffff] border-b border-[#e2dfd5]">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => {
            setTopSection('workspace');
            setCenterView('chat');
          }}
          className="font-display text-xs tracking-normal text-[#15130f] hover:text-[#684d5e] transition-colors whitespace-nowrap shrink-0"
        >
          Entorno de Diseño de Ligandos
        </button>

        {/* Zone 2: 4 single-line clean text nav links */}
        <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-[#6a665e]">
          <button
            type="button"
            onClick={() => {
              setTopSection('workspace');
              setCenterView('chat');
            }}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              topSection === 'workspace' && centerView === 'chat'
                ? 'text-[#684d5e] border-[#684d5e]'
                : 'border-transparent hover:text-[#15130f]'
            }`}
          >
            Espacio
          </button>
          <button
            type="button"
            onClick={() => {
              const target3d =
                activeCampaign.files.find((f) => f.kind === 'dlg' && f.name.includes('activo')) ||
                activeCampaign.files.find((f) => f.kind === 'pdb');
              if (target3d) {
                setInspectorTarget({ fileId: target3d.id, tab: 'visual', sceneMode: 'site' });
              }
              setTopSection('workspace');
              setCenterView('inspector');
            }}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              topSection === 'workspace' && centerView === 'inspector' && activeFile?.kind !== 'help_manual'
                ? 'text-[#684d5e] border-[#684d5e]'
                : 'border-transparent hover:text-[#15130f]'
            }`}
          >
            Visor 3D
          </button>
          <button
            type="button"
            onClick={() => setTopSection('md_selection')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              topSection === 'md_selection'
                ? 'text-[#684d5e] border-[#684d5e]'
                : 'border-transparent hover:text-[#15130f]'
            }`}
          >
            Selección MD
          </button>
          <button
            type="button"
            onClick={() => setTopSection('audit')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              topSection === 'audit'
                ? 'text-[#684d5e] border-[#684d5e]'
                : 'border-transparent hover:text-[#15130f]'
            }`}
          >
            Auditoría
          </button>
          <button
            type="button"
            onClick={() => setPublicDbOpen(true)}
            className="py-1 border-b-2 border-transparent hover:text-[#15130f] transition-colors whitespace-nowrap shrink-0"
          >
            Cargar datos
          </button>
          <button
            type="button"
            onClick={() => void handleOpenHelp()}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              topSection === 'workspace' && centerView === 'inspector' && activeFile?.kind === 'help_manual'
                ? 'text-[#684d5e] border-[#684d5e]'
                : 'border-transparent hover:text-[#15130f]'
            }`}
          >
            Ayuda
          </button>
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setCampaignModalOpen(true)}
            className="px-3.5 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] transition-colors whitespace-nowrap shrink-0"
          >
            Campañas
          </button>
        </div>
      </header>

      {/* Main 3-Panel Scientific Workbench */}
      {topSection === 'md_selection' ? (
        <MdSelectionView
          campaign={activeCampaign}
          onInspectFile={(fid, ln, tab) => handleOpenCitation(fid, ln ?? 1, tab)}
          onUpdateCatalyticResidue={handleDeclareCatalyticResidue}
          onUpdatePositiveControlConfig={handleUpdatePositiveControlConfig}
          onUpdateDeltaThreshold={handleUpdateDeltaThreshold}
          onSaveExportToWorkspace={(fn, content, kind) => void handleSaveMdSelectionExport(fn, content, kind)}
          onRunNullControl={() => {
            const dockTool = TOOL_CATALOG.find((t) => t.id === 'docking');
            const dockMotivo = dockTool ? motivoDeshabilitada(dockTool) : undefined;
            if (dockMotivo) {
              notify(dockMotivo);
            } else if (dockTool) {
              setTopSection('workspace');
              setActiveToolModal(dockTool);
            }
          }}
        />
      ) : topSection === 'audit' ? (
        <main className="flex-1 overflow-y-auto p-6 max-w-6xl w-full mx-auto space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#e2dfd5] pb-4">
            <div>
              <h1 className="font-display text-sm text-[#15130f]">Auditoría de procedencia e integridad por contenido</h1>
              <p className="text-xs text-[#6a665e] mt-1.5 max-w-2xl">
                Cada archivo se conserva byte a byte con su hash SHA-256. El origen y tipo (modelo de cargas, centro de caja activo vs. nulo) se leen del contenido interno, nunca del nombre del archivo.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleGenerateFalseNullDemo()}
              className="px-3.5 py-2 text-xs font-medium bg-[#ffffff] border border-[#a0523a] text-[#a0523a] hover:bg-[#f3f1e8] transition-colors whitespace-nowrap"
            >
              Probar detección: inyectar falso _null
            </button>
          </div>

          <div className="border border-[#e2dfd5] bg-[#ffffff] overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#f3f1e8] text-[#6a665e] border-b border-[#e2dfd5]">
                <tr>
                  <th className="px-3.5 py-2.5 font-medium">Archivo</th>
                  <th className="px-3.5 py-2.5 font-medium">SHA-256</th>
                  <th className="px-3.5 py-2.5 font-medium">Bytes</th>
                  <th className="px-3.5 py-2.5 font-medium">Origen detectado en contenido</th>
                  <th className="px-3.5 py-2.5 font-medium">Veredicto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e2dfd5]">
                {activeCampaign.files.map((f) => (
                  <tr
                    key={f.id}
                    onClick={() => {
                      setInspectorTarget({ fileId: f.id, tab: 'audit' });
                      setTopSection('workspace');
                      setCenterView('inspector');
                    }}
                    className="hover:bg-[#f3f1e8] cursor-pointer"
                  >
                    <td className="px-3.5 py-2.5 font-mono text-[#15130f]">{f.name}</td>
                    <td className="px-3.5 py-2.5 font-mono text-[#6a665e] tabular-nums">{f.sha256.slice(0, 16)}…</td>
                    <td className="px-3.5 py-2.5 font-mono text-[#6a665e] tabular-nums">
                      {f.byteLength.toLocaleString('es-AR')}
                    </td>
                    <td className="px-3.5 py-2.5 text-[#15130f]">
                      {f.audit.discrepancies.length > 0
                        ? f.audit.discrepancies[0]
                        : f.audit.findings[1] || f.audit.findings[0]}
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      {f.audit.verdict === 'acepta' ? (
                        <span className="inline-flex items-center gap-1 text-[#15130f]">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#63b4db]" /> Acepta
                        </span>
                      ) : f.audit.verdict === 'rechaza' ? (
                        <span className="inline-flex items-center gap-1 text-[#a0523a] font-medium">
                          <XCircle className="w-3.5 h-3.5" /> Rechaza
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#6a665e]">
                          <HelpCircle className="w-3.5 h-3.5" /> No verificable acá
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </main>
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* LEFT PANEL: Minimalist File Tree */}
          <div className="w-[260px] xl:w-[290px] shrink-0 h-full">
            <FileTreePanel
              files={activeCampaign.files}
              activeFileId={centerView === 'inspector' ? inspectorTarget?.fileId ?? null : null}
              onSelectFile={(fileId) => {
                setInspectorTarget({ fileId, tab: 'visual' });
                setCenterView('inspector');
              }}
              onToggleContext={(fileId) =>
                updateActiveCampaign((c) => ({
                  ...c,
                  files: c.files.map((f) =>
                    f.id === fileId ? { ...f, selectedForContext: !f.selectedForContext } : f
                  ),
                }))
              }
              onSetAllContext={(selected) =>
                updateActiveCampaign((c) => ({
                  ...c,
                  files: c.files.map((f) => ({ ...f, selectedForContext: selected })),
                }))
              }
              onUploadFiles={(list) => void handleUploadFiles(list)}
              onOpenPublicDbModal={() => setPublicDbOpen(true)}
              onDeleteFile={(fileId) => {
                updateActiveCampaign((c) => ({
                  ...c,
                  files: c.files.filter((f) => f.id !== fileId),
                }));
                if (inspectorTarget?.fileId === fileId) {
                  setInspectorTarget(null);
                  setCenterView('chat');
                }
              }}
            />
          </div>

          {/* CENTER PANEL: Strictly Single Column (Chat by default; FileInspector opens over Chat on click) */}
          <section className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
            {centerView === 'inspector' && activeFile ? (
              <FileInspector
                file={activeFile}
                allFiles={activeCampaign.files}
                target={inspectorTarget}
                catalyticResidue={activeCampaign.catalyticResidue}
                onOpenCitation={(fid, line, tab) => handleOpenCitation(fid, line, tab)}
                onAdoptAnalog={handleAdoptAnalog}
                onQuickTool={(toolId) => {
                  const t = TOOL_CATALOG.find((x) => x.id === toolId);
                  if (t) setActiveToolModal(t);
                }}
                onImportExternalResult={(f, jobId) => handleImportExternalResult(f, jobId)}
                onDeclareCatalyticResidue={handleDeclareCatalyticResidue}
                onSavePositiveControl={handleSavePositiveControl}
                onSaveCriteriaToml={handleSaveCriteriaToml}
                onOpenReplicatesModal={(f) => setEditingReplicatesFile(f)}
                onRunNullControl={() => {
                  const hasNullBox = activeCampaign.files.some((f) => f.kind === 'box' && f.audit.detectedBoxRole === 'control_nulo');
                  const targetTool = TOOL_CATALOG.find((x) => x.id === (hasNullBox ? 'docking' : 'define_box'));
                  const motivo = targetTool ? motivoDeshabilitada(targetTool) : undefined;
                  if (motivo) notify(motivo);
                  else if (targetTool) setActiveToolModal(targetTool);
                }}
                onBackToChat={() => setCenterView('chat')}
              />
            ) : (
              <ChatPanel
                messages={activeCampaign.messages}
                files={activeCampaign.files}
                isSending={isSendingChat}
                error={chatError}
                onSendMessage={(text) => void handleSendChat(text)}
                onOpenCitation={(fid, line) => handleOpenCitation(fid, line)}
                onClearChat={() =>
                  updateActiveCampaign((c) => ({
                    ...c,
                    messages: [],
                  }))
                }
              />
            )}
          </section>

          {/* RIGHT PANEL: Minimalist Expandable Tools */}
          <div className="w-[260px] xl:w-[290px] shrink-0 h-full">
            <ToolsPanel
              files={activeCampaign.files}
              busyToolId={busyToolId}
              onCancelTool={() => electronicAbortRef.current?.abort()}
              onRunTool={async (payload) => {
                try {
                  const res = await executeToolAction(payload);
                  notify(res.summary);
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Error al ejecutar herramienta.');
                }
              }}
              onOpenSmilesModal={(tool) => setActiveToolModal(tool)}
            />
          </div>
        </div>
      )}

      {/* Modals */}
      <ToolPromptModal
        tool={activeToolModal}
        files={activeCampaign.files}
        catalyticResidue={activeCampaign.catalyticResidue}
        seriesProtonationPolicy={activeCampaign.seriesProtonationPolicy}
        onClose={() => setActiveToolModal(null)}
        onRun={async (payload) => {
          try {
            const res = await executeToolAction(payload);
            notify(res.summary);
          } catch (err) {
            notify(err instanceof Error ? err.message : 'Error al ejecutar herramienta.');
          }
        }}
      />

      <ExternalReplicatesModal
        open={Boolean(pendingExternalImport || editingReplicatesFile)}
        fileName={pendingExternalImport?.file.name ?? editingReplicatesFile?.name ?? ''}
        initialDeclaration={editingReplicatesFile?.interlockMetadata?.externalReplicates}
        existingFiles={activeCampaign.files}
        allowIncompleteImport={Boolean(pendingExternalImport)}
        onClose={() => {
          setPendingExternalImport(null);
          setEditingReplicatesFile(null);
        }}
        onConfirm={(decl) => void handleConfirmExternalReplicates(decl)}
      />

      <PublicDbModal
        open={publicDbOpen}
        onClose={() => setPublicDbOpen(false)}
        onFetchPdb={handleFetchPdb}
        onFetchPubChem={handleFetchPubChem}
      />

      <CampaignModal
        open={campaignModalOpen}
        campaigns={campaigns}
        activeCampaign={activeCampaign}
        onClose={() => setCampaignModalOpen(false)}
        onSwitchCampaign={(id) => {
          setActiveCampaignId(id);
          const next = campaigns.find((c) => c.id === id);
          const first = next?.files.find((f) => f.kind === 'dlg') || next?.files[0];
          setInspectorTarget(first ? { fileId: first.id, tab: 'visual' } : null);
        }}
        onCreateEmptyCampaign={(name) => void handleCreateEmptyCampaign(name)}
        onResetTpCampaign={() => void handleResetTpCampaign()}
        onExportCampaign={handleExportCampaign}
        onImportCampaign={handleImportCampaignFile}
      />

      {/* Non-intrusive completion toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2 bg-[#ffffff] border border-[#684d5e] px-3.5 py-2 text-xs text-[#15130f] shadow-md max-w-md">
          <ShieldCheck className="w-4 h-4 text-[#684d5e] shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
