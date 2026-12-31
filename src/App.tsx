import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Campaign,
  ChatMessage,
  ChatToolTrace,
  FileKind,
  FileOrigin,
  InspectorTarget,
  MindMapData,
  ToolDefinition,
  WorkspaceFile,
} from './types/workspace';
import {
  auditFileContent,
  base64ToBytes,
  buildNumberedPreview,
  bytesToText,
  computeSha256,
  inferFileKind,
  textToBytes,
} from './lib/provenance';
import {
  computeDescriptorsFromSmiles,
  computeElectronicProperties,
  extractSmilesFromText,
  generate3DConformerMol,
  minimizeGeometry3D,
} from './lib/chemistry';
import { verificarHerramientaHabilitada } from './lib/herramientas';
import { TOOL_CATALOG, createCriteriaTomlFile, createHelpManualFile } from './data/tpCampaign';
import { DEFAULT_CRITERIA_FILENAME } from './lib/criteria';
import {
  exportCampaignToJson,
  importCampaignFromJson,
  loadAllCampaigns,
  saveCampaign,
} from './lib/storage';
import { FileTreePanel } from './components/FileTreePanel';
import { ChatPanel } from './components/ChatPanel';
import { FileInspector } from './components/FileInspector';
import { ToolsPanel } from './components/ToolsPanel';
import { CampaignModal, PublicDbModal, ToolPromptModal, ToolRunPayload } from './components/Modals';
import { CheckCircle2, XCircle, HelpCircle, ShieldCheck } from 'lucide-react';

type TopSection = 'workspace' | 'audit';
type CenterView = 'chat' | 'inspector';

function sanitizeBaseName(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 36) || 'ligando';
}

/** Campaña nueva: sólo los dos archivos precargados del entorno (criterios y manual). */
async function crearCampanaVacia(name: string, description: string): Promise<Campaign> {
  const now = new Date().toISOString();
  const criteriaFile = await createCriteriaTomlFile(undefined, now);
  const manualFile = await createHelpManualFile(now);
  return {
    id: `camp_${Date.now()}`,
    name,
    description,
    createdAt: now,
    updatedAt: now,
    files: [criteriaFile, manualFile],
    messages: [
      {
        id: `msg_${Date.now()}`,
        role: 'assistant',
        content:
          'Campaña nueva creada con `criterios_campana.toml` (umbrales editables y trazados por SHA-256) y `manual_ayuda.html` listos en Fuentes. Podés subir tus archivos (`.smi`, `.mol`, `.toml`), descargar desde **RCSB PDB / PubChem** o usar **Dibujar / pegar SMILES** en el panel derecho.',
        createdAt: now,
        contextFileIds: [criteriaFile.id, manualFile.id],
        contextFileNames: [criteriaFile.name, manualFile.name],
      },
    ],
  };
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
        const first = hydrated[0].files[0];
        if (first) setInspectorTarget({ fileId: first.id, tab: 'visual' });
      } else {
        const inicial = await crearCampanaVacia(
          'Campaña nueva',
          'Campaña vacía lista para subir estructuras o descargar desde PDB / PubChem.'
        );
        if (!active) return;
        await saveCampaign(inicial);
        setCampaigns([inicial]);
        setActiveCampaignId(inicial.id);
        const first = inicial.files[0];
        if (first) setInspectorTarget({ fileId: first.id, tab: 'visual' });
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
      const audit = auditFileContent(name, kind, bytes);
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
    (newFile: WorkspaceFile, openInInspector = true, sceneMode?: 'ligand3d') => {
      updateActiveCampaign((c) => ({ ...c, files: [...c.files, newFile] }));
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
      appendFileToCampaign(wf, true);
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
          const lig = pickFile(payload.ligandFileId, ['smiles', 'mol3d']);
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
          const lig = pickFile(payload.ligandFileId, ['smiles', 'mol3d']);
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
          const lig = pickFile(payload.ligandFileId, ['mol3d', 'smiles']);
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
          const lig = pickFile(payload.ligandFileId, ['smiles', 'mol3d']);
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

        // 6. Herramientas de cuaderno con IA (Resumen, Informe, Guía de estudio, Línea de tiempo, Mapa mental, Preguntas frecuentes)
        if (tool.category === 'notebook') {
          const selectedFiles = files.filter((f) => f.selectedForContext);
          if (selectedFiles.length === 0) {
            throw new Error('Marcá al menos una fuente en el panel izquierdo antes de ejecutar herramientas de cuaderno.');
          }

          const selectedPayload = selectedFiles.map((f) => ({
            id: f.id,
            name: f.name,
            kind: f.kind,
            sha256: f.sha256,
            origin: f.origin.type,
            auditVerdict: f.audit.verdict,
            auditFindings: f.audit.findings,
            numberedPreview: buildNumberedPreview(f, 80),
          }));

          const resp = await fetch('/api/agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              toolId: tool.id,
              prompt,
              selectedFiles: selectedPayload,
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
        const selectedFiles = fileList
          .filter((f) => f.selectedForContext)
          .map((f) => ({
            id: f.id,
            name: f.name,
            kind: f.kind,
            sha256: f.sha256,
            origin: f.origin.type,
            auditVerdict: f.audit.verdict,
            auditFindings: f.audit.findings,
            numberedPreview: buildNumberedPreview(f, 80),
          }));
        return { selectedFiles };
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
        };

        while (data.status === 'tool_calls' && Array.isArray(data.calls) && safetyRounds < 3) {
          safetyRounds++;
          const resultSteps: unknown[] = [];

          for (const call of data.calls as Array<{ id: string; name: string; arguments?: Record<string, unknown> }>) {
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
                  ligandFileId:
                    typeof args.fileId === 'string'
                      ? args.fileId
                      : typeof args.ligandFileId === 'string'
                      ? args.ligandFileId
                      : undefined,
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

  const handleSaveCriteriaToml = useCallback(
    async (newTomlText: string) => {
      if (!activeCampaign) return;
      const bytes = textToBytes(newTomlText);
      const sha256 = await computeSha256(bytes);
      const now = new Date().toISOString();
      const existing = activeCampaign.files.find((f) => f.kind === 'criteria');
      const targetName = existing?.name ?? DEFAULT_CRITERIA_FILENAME;
      const audit = auditFileContent(targetName, 'criteria', bytes);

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

  const handleCreateEmptyCampaign = useCallback(
    async (name: string) => {
      const camp = await crearCampanaVacia(
        name,
        'Campaña vacía lista para subir estructuras o descargar desde PDB / PubChem.'
      );
      await saveCampaign(camp);
      setCampaigns((prev) => [camp, ...prev]);
      setActiveCampaignId(camp.id);
      setInspectorTarget(null);
      setCenterView('chat');
      notify(`Campaña «${name}» creada.`);
    },
    [notify]
  );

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
              const target3d = activeCampaign.files.find((f) => f.kind === 'mol3d');
              if (target3d) {
                setInspectorTarget({ fileId: target3d.id, tab: 'visual', sceneMode: 'ligand3d' });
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
      {topSection === 'audit' ? (
        <main className="flex-1 overflow-y-auto p-6 max-w-6xl w-full mx-auto space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#e2dfd5] pb-4">
            <div>
              <h1 className="font-display text-sm text-[#15130f]">Auditoría de procedencia e integridad por contenido</h1>
              <p className="text-xs text-[#6a665e] mt-1.5 max-w-2xl">
                Cada archivo se conserva byte a byte con su hash SHA-256. El origen y el tipo se leen del contenido interno, nunca del nombre del archivo.
              </p>
            </div>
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
                onOpenCitation={(fid, line, tab) => handleOpenCitation(fid, line, tab)}
                onQuickTool={(toolId) => {
                  const t = TOOL_CATALOG.find((x) => x.id === toolId);
                  if (t) setActiveToolModal(t);
                }}
                onSaveCriteriaToml={handleSaveCriteriaToml}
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
          const first = next?.files[0];
          setInspectorTarget(first ? { fileId: first.id, tab: 'visual' } : null);
        }}
        onCreateEmptyCampaign={(name) => void handleCreateEmptyCampaign(name)}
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
