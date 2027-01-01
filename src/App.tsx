import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Campaign,
  ChatMessage,
  ProtonationDeclaration,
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
  buildNumberedPreview,
  bytesToText,
  computeSha256,
  inferFileKind,
  textToBytes,
} from './lib/provenance';
import { contextoDeclaracion, declaracionDeArchivo } from './lib/calculos';
import { ejecutarPaso, PasoBloqueado, sanitizeBaseName, TIPOS_ADMITIDOS, type HerramientaImplementada } from './lib/experimentos/ejecutor';
import { crearColaRegistro, grabarBloqueo } from './lib/experimentos/colaRegistro';
import {
  correrSolventeDelPanel,
  crearColaDeSolvatacion,
  ordenarDesdeElPanel,
  preguntarUnaVezPorTanda,
  type ColaDeSolvatacion,
  type EntornoDelPanel,
  type EstadoCola,
  type SolventeElegido,
} from './lib/solvatacion/cola';
import { SolvatacionPanel, type PedidoSolvatacion } from './components/SolvatacionPanel';
import { leerExperimento, type DiferenciaR1 } from './lib/experimentos/formato';
import {
  FaltaDeclaracion,
  MuestraAusente,
  RepeticionBloqueadaR1,
  aplicarMetodo,
  archivoDeMetodo,
  contarQueDifieren,
  metodoDesdeExperimento,
  registrarRepeticionCancelada,
  repetirExperimento,
} from './lib/experimentos/repeticion';
import {
  asegurarArchivosBase,
  crearCampanaVacia,
  puedeBorrarse,
  reemplazarArchivoCriterios,
  registrarIntentoBloqueado,
} from './lib/campanaBase';
import { InterlockError } from './lib/interlocks';
import type { VeredictoInterlock } from './lib/harnessContenido';
import { DeclaracionIonizacionModal, RepeticionR1Modal, type PedidoDeclaracionIonizacion, type PedidoRepeticionR1 } from './components/InterlockModals';
import { armarArchivoParaModelo } from './lib/contextoArchivos';
import { verificarHerramientaHabilitada } from './lib/herramientas';
import { despacharPropuestaDelModelo, trazaDePropuesta, type Propuesta } from './lib/propuestas';
import {
  aceptarDesdePanel,
  confirmarDesdeVentana,
  contarPendientes,
  guardarDeclaracion,
  notaS1,
  prepararRevisionIonizacion,
  rechazarDesdePanel,
  aplicarDecisionACampana,
  type PedidoDePropuesta,
} from './lib/propuestasUi';
import { PropuestasPanel } from './components/PropuestasPanel';
import { TOOL_CATALOG, createHelpManualFile } from './data/herramientas-catalogo';
import {
  apartarArchivosRetirados,
  exportCampaignToJson,
  importCampaignFromJson,
  loadAllCampaigns,
  saveCampaign,
  type ArchivoOmitido,
} from './lib/storage';
import { FileTreePanel } from './components/FileTreePanel';
import { ChatPanel } from './components/ChatPanel';
import { FileInspector } from './components/FileInspector';
import { ToolsPanel } from './components/ToolsPanel';
import { CampaignModal, PublicDbModal, ToolPromptModal, ToolRunPayload } from './components/Modals';
import { CheckCircle2, XCircle, HelpCircle, ShieldCheck } from 'lucide-react';

type TopSection = 'workspace' | 'audit';
type CenterView = 'chat' | 'inspector' | 'solvatacion';

const MENSAJE_SIN_LIGANDO: Record<HerramientaImplementada, string> = {
  descriptors: 'No hay un archivo de ligando en el árbol.',
  geometry_3d: 'Seleccioná un ligando para generar su confórmero 3D.',
  minimize: 'Seleccioná un ligando para minimizar.',
  electronic: 'Seleccioná un ligando para el cálculo electrónico.',
};

function esHerramientaDeCalculo(id: string): id is HerramientaImplementada {
  return Object.hasOwn(MENSAJE_SIN_LIGANDO, id);
}

/** Resumen de los veredictos del harness para el linaje del archivo de salida. */
function notaVeredictos(veredictos: VeredictoInterlock[]): string {
  const sha = veredictos[0]?.criteriosSha256;
  return `Harness: ${veredictos.map((v) => `${v.regla} ${v.estado}`).join(', ')} · criterios ${
    veredictos[0]?.criteriosArchivo ?? 'sin archivo'
  } (SHA-256 ${sha ? sha.slice(0, 12) : 'ausente'}).`;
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

  const [busyToolId, setBusyToolId] = useState<string | null>(null);
  // Cancelación del cálculo electrónico en curso (GFN2-xTB corre en un worker que se puede terminar).
  const electronicAbortRef = useRef<AbortController | null>(null);
  // Solvatación: la cola de la tanda en curso (de a un solvente; ver `solvatacion/cola.ts`), su estado y el último mensaje.
  const colaSolvatacionRef = useRef<ColaDeSolvatacion<SolventeElegido> | null>(null);
  const [estadoSolvatacion, setEstadoSolvatacion] = useState<EstadoCola>({ pendientes: [], terminados: [] });
  const [mensajeSolvatacion, setMensajeSolvatacion] = useState<string | null>(null);
  const [ordenando, setOrdenando] = useState(false);
  // Las campañas vigentes y la cola del registro de pasos. `registrarPaso` es
  // asíncrono (SHA-256) y un actualizador de estado de React no puede esperar,
  // así que el experimento se calcula antes de actualizar, a partir de la campaña
  // vigente (no de la captura de un cierre, que en el chat queda vieja), y los
  // registros se encolan para que dos pasos seguidos no partan del mismo estado.
  const campaignsRef = useRef<Campaign[]>([]);
  const [isSendingChat, setIsSendingChat] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** Archivos de campañas viejas que la app ya no sabe mostrar (issue #19). */
  const [filesOmitted, setFilesOmitted] = useState<ArchivoOmitido[]>([]);
  // Propuestas de la IA mal formadas que se descartaron al abrir o importar (mismo aviso que los archivos apartados).
  const [propuestasDescartadas, setPropuestasDescartadas] = useState(0);
  /** Interlock S1: cálculo en espera de la declaración de ionización. */
  const [pedidoS1, setPedidoS1] = useState<
    | (PedidoDeclaracionIonizacion & { fileId: string; payload: ToolRunPayload; metodo?: undefined; solvatacion?: undefined })
    | (PedidoDeclaracionIonizacion & { fileId: string; payload?: undefined; metodo: { metodoId: string; muestraId: string }; solvatacion?: undefined })
    // Un solvente de la cola de solvatación espera la declaración: `responder` le devuelve la declaración o null.
    | (PedidoDeclaracionIonizacion & { fileId: string; payload?: undefined; metodo?: undefined; solvatacion: { responder: (d: ProtonationDeclaration | null) => void } })
    | null
  >(null);

  /** Regla R1: repetición de un experimento en espera de la confirmación del usuario (o error que impide repetir). */
  const [pedidoR1, setPedidoR1] = useState<(PedidoRepeticionR1 & { archivoId: string }) | null>(null);
  const [repitiendo, setRepitiendo] = useState(false);
  const [aplicando, setAplicando] = useState(false);

  // Propuestas de la IA (issue #23): el panel y la ventana de S1 abierta desde una propuesta.
  const [propuestasOpen, setPropuestasOpen] = useState(false);
  const [pedidoPropuesta, setPedidoPropuesta] = useState<PedidoDePropuesta | null>(null);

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
      const { campaigns: existing, omittedFiles, propuestasDescartadas: malas } = await loadAllCampaigns();
      if (!active) return;
      if (malas > 0) setPropuestasDescartadas(malas);
      if (omittedFiles.length > 0) {
        setFilesOmitted(omittedFiles);
      }
      if (existing.length > 0) {
        // Las campañas guardadas tienen que tener su archivo de criterios (harness,
        // I-019; una campaña vieja trae el de la etapa anterior apartado y recibe
        // el nuevo) y su manual_ayuda.html en Fuentes.
        const hydrated = await Promise.all(
          existing.map(async (camp) => {
            const { campaign: updated, cambiada } = await asegurarArchivosBase(camp);
            if (cambiada) await saveCampaign(updated);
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
          'Campaña vacía lista para subir estructuras o descargar un compuesto de PubChem.'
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

  useEffect(() => {
    campaignsRef.current = campaigns;
  }, [campaigns]);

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

  // Cola de registro de pasos (ver `colaRegistro.ts`): lee y escribe la campaña vigente en `campaignsRef`.
  const colaRegistro = useMemo(
    () =>
      crearColaRegistro({
        leer: (id) => campaignsRef.current.find((c) => c.id === id),
        escribir: (id, aplicar) => {
          campaignsRef.current = campaignsRef.current.map((c) => (c.id === id ? aplicar(c) : c));
        },
      }),
    []
  );

  const appendFileToCampaign = useCallback(
    (newFile: WorkspaceFile, openInInspector = true, sceneMode?: 'ligand3d', aplicar?: (c: Campaign) => Campaign) => {
      updateActiveCampaign((c) => {
        const base = aplicar ? aplicar(c) : c;
        return base.files.some((f) => f.id === newFile.id) ? base : { ...base, files: [...base.files, newFile] };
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

      // Corrección M1: un archivo subido que se aparta por su nombre (el de
      // criterios de la etapa anterior) se aparta ya, con aviso; no queda en
      // Fuentes hasta la próxima carga.
      const subidos = runningFiles.filter((f) => !activeCampaign.files.includes(f));
      const { retirados: apartadosAhora, omitidos } = apartarArchivosRetirados(subidos);
      if (apartadosAhora.length > 0) {
        const ids = new Set(apartadosAhora.map((f) => f.id));
        runningFiles = runningFiles.filter((f) => !ids.has(f.id));
        setFilesOmitted(omitidos);
        if (lastAdded && ids.has(lastAdded.id)) lastAdded = null;
      }
      updateActiveCampaign((c) => ({
        ...c,
        files: runningFiles,
        ...(apartadosAhora.length > 0
          ? { archivosRetirados: [...(c.archivosRetirados ?? []), ...apartadosAhora] }
          : {}),
      }));
      if (lastAdded) {
        setTopSection('workspace');
        setInspectorTarget({ fileId: lastAdded.id, tab: lastAdded.audit.verdict === 'rechaza' ? 'audit' : 'visual' });
        setCenterView('inspector');
        notify(`Archivo «${lastAdded.name}» incorporado (SHA-256 ${lastAdded.sha256.slice(0, 8)}).`);
      }
    },
    [activeCampaign, createWorkspaceFile, updateActiveCampaign, notify]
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
      // Archivo de entrada del cálculo gobernado en curso: si un interlock lo
      // bloquea, el intento queda en su linaje (corrección I3).
      let ligandoEnCurso: WorkspaceFile | undefined;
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

        // 2-5. Cálculos (descriptores, geometría 3D, minimización, electrónica): los corre el ejecutor de pasos.
        if (esHerramientaDeCalculo(tool.id)) {
          const lig = pickFile(payload.ligandFileId, TIPOS_ADMITIDOS[tool.id]);
          if (!lig) throw new Error(MENSAJE_SIN_LIGANDO[tool.id]);
          // Descriptores no tiene interlocks: no hay intento bloqueado que registrar.
          if (tool.id !== 'descriptors') ligandoEnCurso = lig;
          let abort: AbortController | undefined;
          if (tool.id === 'electronic') {
            abort = new AbortController();
            electronicAbortRef.current = abort;
          }
          let paso: Awaited<ReturnType<typeof ejecutarPaso>>;
          try {
            paso = await ejecutarPaso(tool.id, lig, { tipo: 'muestra' }, { files, signal: abort?.signal });
          } finally {
            if (abort && electronicAbortRef.current === abort) electronicAbortRef.current = null;
          }
          const wf = await createWorkspaceFile(
            paso.archivo.nombre,
            paso.archivo.kind,
            paso.archivo.bytes,
            { type: 'generated', toolId: tool.id, toolLabel: tool.name, parentFileIds: [lig.id], promptUsed: prompt },
            files,
            true
          );
          if (tool.id !== 'descriptors') wf.lineageNotes = [notaVeredictos(paso.veredictos)];
          const escena = tool.id === 'geometry_3d' || tool.id === 'minimize' ? 'ligand3d' : undefined;
          // El paso se graba en el experimento de su muestra dentro del mismo cambio de estado que agrega la salida.
          // El archivo de experimento queda en el árbol y NO abre el inspector: sólo la salida lo abre.
          let aviso = '';
          let agregada = false;
          try {
            await colaRegistro.grabar(activeCampaign.id, lig, paso.registro, wf, (aplicar) => {
              appendFileToCampaign(wf, openOutputInInspector, escena, aplicar);
              agregada = true;
            });
          } catch (errRegistro) {
            const motivo = errRegistro instanceof Error ? errRegistro.message : String(errRegistro);
            console.error('[experimento] No se pudo grabar el paso:', errRegistro);
            aviso = ` AVISO: el cálculo se hizo, pero no se pudo grabar el paso en el experimento: ${motivo}`;
          }
          if (!agregada) appendFileToCampaign(wf, openOutputInInspector, escena);
          return { createdFile: wf, summary: paso.resumen + aviso };
        }

        // 6. Herramientas de cuaderno con IA (Resumen, Informe, Guía de estudio, Línea de tiempo, Mapa mental, Preguntas frecuentes)
        if (tool.category === 'notebook') {
          const selectedFiles = files.filter((f) => f.selectedForContext);
          if (selectedFiles.length === 0) {
            throw new Error('Marcá al menos una fuente en el panel izquierdo antes de ejecutar herramientas de cuaderno.');
          }

          const selectedPayload = selectedFiles.map((f) =>
            armarArchivoParaModelo(f, buildNumberedPreview(f, 80))
          );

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
      } catch (e) {
        // El ejecutor envuelve el control que frenó el paso; para la interfaz sigue siendo el InterlockError.
        const err = e instanceof PasoBloqueado ? e.causa : e;
        if (err instanceof InterlockError && ligandoEnCurso) {
          const lig = ligandoEnCurso;
          const conIntento = (c: Campaign): Campaign => ({
            ...c,
            files: registrarIntentoBloqueado(c.files, lig.id, tool.id, err),
          });
          // El paso bloqueado también queda en el experimento (sin números), junto con la nota de intento.
          let registrado = false;
          let aviso: string | undefined;
          if (e instanceof PasoBloqueado) {
            const r = await grabarBloqueo(colaRegistro, activeCampaign.id, lig, e.registro, (aplicar) => {
              updateActiveCampaign((c) => aplicar(conIntento(c)));
            });
            registrado = r.grabado;
            if (!r.grabado) aviso = r.aviso;
          }
          if (!registrado) {
            // No se pudo grabar el bloqueo en el experimento: queda dicho en el linaje y se le avisa al usuario.
            updateActiveCampaign((c) => {
              const con = conIntento(c);
              return aviso
                ? { ...con, files: con.files.map((f) => (f.id === lig.id ? { ...f, lineageNotes: [...(f.lineageNotes ?? []), aviso] } : f)) }
                : con;
            });
            if (aviso) notify(aviso);
          }
        }
        throw err;
      } finally {
        setBusyToolId(null);
      }
    },
    [activeCampaign, createWorkspaceFile, appendFileToCampaign, updateActiveCampaign, colaRegistro, notify]
  );

  /**
   * Corre una herramienta desde el panel. Si el interlock S1 la bloquea por falta
   * de declaración (o por una declaración que no vale para esta estructura), abre
   * la ventana de declaración; al declarar, vuelve a correrla con la declaración
   * guardada en el archivo de ligando.
   */
  const ejecutarDesdePanel = useCallback(
    async (payload: ToolRunPayload) => {
      try {
        const res = await executeToolAction(payload);
        notify(res.summary);
      } catch (err) {
        if (err instanceof InterlockError && err.regla === 'S1' && activeCampaign) {
          const files = activeCampaign.files;
          const lig =
            files.find((f) => f.id === payload.ligandFileId) ??
            files.find((f) => ['smiles', 'mol3d'].includes(f.kind) && f.selectedForContext) ??
            files.find((f) => ['smiles', 'mol3d'].includes(f.kind));
          if (lig) {
            const ctx = contextoDeclaracion(lig, payload.tool.id, files);
            if (ctx.criteriosValidos && !ctx.bloqueadaPorSal && (ctx.grupos.length > 0 || ctx.requiereConstanciaCarga)) {
              setPedidoS1({
                ...ctx,
                fileName: lig.name,
                motivo: err.message,
                inicial: declaracionDeArchivo(lig),
                payload: { ...payload, ligandFileId: lig.id },
                fileId: lig.id,
              });
              return;
            }
          }
        }
        notify(err instanceof Error ? err.message : 'Error al ejecutar herramienta.');
      }
    },
    [activeCampaign, executeToolAction, notify]
  );

  /**
   * Aplica un método a una muestra (sólo desde el inspector; el chat no puede). Calcula sobre
   * la campaña vigente y aplica salidas, experimento nuevo y huella en UN cambio de estado, por
   * la cola de registro. Si S1 pide una declaración que la ventana puede recoger, la abre una
   * vez; al declarar, `handleDeclararIonizacion` vuelve a llamar acá con los archivos ya
   * declarados (`archivosDeclarados`).
   */
  const aplicarDesdeInspector = useCallback(
    async (metodoId: string, muestraId: string, archivosDeclarados?: WorkspaceFile[]) => {
      if (!activeCampaign) return;
      const campaignId = activeCampaign.id;
      const camp = campaignsRef.current.find((c) => c.id === campaignId);
      const files = archivosDeclarados ?? camp?.files;
      const archivoMetodo = files?.find((f) => f.id === metodoId);
      const muestra = files?.find((f) => f.id === muestraId);
      if (!camp || !files || !archivoMetodo || !muestra) {
        notify('No se puede aplicar el método: el método o la muestra ya no están en la campaña.');
        return;
      }
      const antes = { files, experimentosEscritos: camp.experimentosEscritos };
      setAplicando(true);
      try {
        const r = await aplicarMetodo(archivoMetodo, muestra, antes, { ahora: new Date().toISOString() });
        await colaRegistro.aplicar(campaignId, antes, r.campana, (aplicar) => updateActiveCampaign((c) => aplicar(c)));
        setTopSection('workspace');
        setInspectorTarget({ fileId: r.experimento.id, tab: 'visual' });
        setCenterView('inspector');
        notify(
          r.detenidoEn !== undefined
            ? `Método aplicado a ${muestra.name}: se detuvo en el paso ${r.detenidoEn} por un control; los pasos siguientes figuran como no corridos (detalle en ${r.experimento.name}).`
            : `Método aplicado a ${muestra.name}: detalle en ${r.experimento.name}.`
        );
      } catch (e) {
        if (e instanceof FaltaDeclaracion) {
          const ctx = contextoDeclaracion(muestra, e.herramienta, files);
          setPedidoS1({
            ...ctx,
            fileName: muestra.name,
            motivo: e.message,
            inicial: declaracionDeArchivo(muestra),
            fileId: muestra.id,
            metodo: { metodoId, muestraId },
          });
        } else {
          notify(e instanceof Error ? e.message : 'Error al aplicar el método.');
        }
      } finally {
        setAplicando(false);
      }
    },
    [activeCampaign, colaRegistro, updateActiveCampaign, notify]
  );

  // Solvatación: la lógica vive en `solvatacion/cola.ts`; acá sólo se le da la campaña vigente y el estado.
  const entornoSolvatacion = useMemo<EntornoDelPanel>(
    () => ({
      leer: (id) => campaignsRef.current.find((c) => c.id === id),
      crearArchivo: (nombre, kind, bytes, origen, files, seleccionar) => createWorkspaceFile(nombre, kind, bytes, origen, files, seleccionar),
      agregarArchivo: (id, f) => {
        campaignsRef.current = campaignsRef.current.map((c) => (c.id === id ? { ...c, files: [...c.files, f] } : c));
        appendFileToCampaign(f, false);
      },
      agregarSalida: (f, abrir, aplicar) => appendFileToCampaign(f, abrir, undefined, aplicar),
      aplicar: (aplicar) => updateActiveCampaign((c) => aplicar(c)),
      actualizarArchivo: (id, fileId, cambio) => {
        const enCampana = (c: Campaign): Campaign => ({ ...c, files: c.files.map((g) => (g.id === fileId ? cambio(g) : g)) });
        campaignsRef.current = campaignsRef.current.map((c) => (c.id === id ? enCampana(c) : c));
        updateActiveCampaign(enCampana);
      },
      // La ventana de S1 de siempre; cancelar la tanda la cierra.
      pedirDeclaracionS1: (pedido, fileId, signal) =>
        new Promise((responder) => {
          const alCancelar = () => {
            setPedidoS1(null);
            responder(null);
          };
          signal.addEventListener('abort', alCancelar, { once: true });
          setPedidoS1({
            ...pedido,
            fileId,
            solvatacion: {
              responder: (d) => {
                signal.removeEventListener('abort', alCancelar);
                responder(d);
              },
            },
          });
        }),
      registro: colaRegistro,
      avisar: notify,
    }),
    [createWorkspaceFile, appendFileToCampaign, updateActiveCampaign, colaRegistro, notify]
  );

  /** «Calcular en estos solventes»: una cola nueva para esta tanda, de a un solvente. */
  const encolarSolvatacion = useCallback(
    (pedido: PedidoSolvatacion) => {
      if (!activeCampaign) return;
      const campaignId = activeCampaign.id;
      setMensajeSolvatacion(null);
      // Si el usuario cierra la ventana de S1, en esta tanda no se vuelve a abrir.
      const entornoTanda: EntornoDelPanel = { ...entornoSolvatacion, pedirDeclaracionS1: preguntarUnaVezPorTanda(entornoSolvatacion.pedirDeclaracionS1) };
      const cola = crearColaDeSolvatacion<SolventeElegido>({
        correrUno: (solvente, signal) =>
          correrSolventeDelPanel(entornoTanda, { campaignId, solutoId: pedido.solutoId, temperaturaK: pedido.temperaturaK, solvente, signal }),
        alCambiar: setEstadoSolvatacion,
      });
      colaSolvatacionRef.current = cola;
      cola.encolar(pedido.solventes);
    },
    [activeCampaign, entornoSolvatacion]
  );

  const ordenarSolventes = useCallback(
    async (solutoId: string, temperaturaK: number) => {
      if (!activeCampaign) return;
      setOrdenando(true);
      setMensajeSolvatacion(null);
      try {
        const texto = await ordenarDesdeElPanel(entornoSolvatacion, { campaignId: activeCampaign.id, solutoId, temperaturaK });
        setMensajeSolvatacion(texto);
      } finally {
        setOrdenando(false);
      }
    },
    [activeCampaign, entornoSolvatacion]
  );

  /** Guarda un experimento como método (sólo desde el inspector; el chat no puede). */
  const guardarMetodoDesdeInspector = useCallback(
    async (archivoId: string) => {
      if (!activeCampaign) return;
      const camp = campaignsRef.current.find((c) => c.id === activeCampaign.id);
      const archivoExp = camp?.files.find((f) => f.id === archivoId);
      if (!camp || !archivoExp) {
        notify('No se puede guardar el método: el experimento ya no está en la campaña.');
        return;
      }
      try {
        const ahora = new Date().toISOString();
        const metodo = metodoDesdeExperimento(leerExperimento(bytesToText(archivoExp.bytes), archivoExp.name), archivoExp, ahora);
        const archivo = await archivoDeMetodo(metodo, archivoExp, camp.files, ahora);
        appendFileToCampaign(archivo);
        notify(`Método guardado: ${archivo.name} (${metodo.pasos.length} paso(s), sin ionización ni resultados). Aplicalo desde su inspector con «Aplicar a…».`);
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Error al guardar el método.');
      }
    },
    [activeCampaign, appendFileToCampaign, notify]
  );

  const handleDeclararIonizacion = useCallback(
    async (decl: ProtonationDeclaration) => {
      if (!activeCampaign || !pedidoS1) return;
      // Un solvente de la cola de solvatación: la cola guarda la declaración en el archivo y vuelve a correr ese solvente.
      if (pedidoS1.solvatacion) {
        setPedidoS1(null);
        pedidoS1.solvatacion.responder(decl);
        return;
      }
      const { payload, metodo, fileId, criteriosArchivo, criteriosSha256 } = pedidoS1;
      setPedidoS1(null);
      const files = guardarDeclaracion(activeCampaign.files, fileId, decl, notaS1(decl, criteriosArchivo, criteriosSha256));
      updateActiveCampaign((c) => ({
        ...c,
        files: c.files.map((f) => (f.id === fileId ? files.find((g) => g.id === fileId) ?? f : f)),
      }));
      // Un método que esperaba la declaración se vuelve a aplicar (una sola vez por ventana; S1 corre de nuevo dentro de cada paso).
      if (metodo) {
        await aplicarDesdeInspector(metodo.metodoId, metodo.muestraId, files);
        return;
      }
      try {
        const res = await executeToolAction(payload, files);
        notify(res.summary);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Error al ejecutar herramienta.');
      }
    },
    [activeCampaign, pedidoS1, updateActiveCampaign, executeToolAction, aplicarDesdeInspector, notify]
  );

  /**
   * Repite un experimento (sólo desde el inspector; el chat no puede). Calcula sobre la
   * campaña vigente y aplica salidas, experimento nuevo y huella en UN cambio de estado,
   * por la cola de registro. Ante `R1` abre la ventana con la lista; al confirmar vuelve
   * a llamar con exactamente esa lista, y si la lista cambió entre tanto R1 bloquea de nuevo.
   */
  const repetirDesdeInspector = useCallback(
    async (archivoId: string, confirmacion?: { diferencias: DiferenciaR1[] }) => {
      if (!activeCampaign) return;
      const campaignId = activeCampaign.id;
      const camp = campaignsRef.current.find((c) => c.id === campaignId);
      const archivoExp = camp?.files.find((f) => f.id === archivoId);
      if (!camp || !archivoExp) {
        notify(
          !camp
            ? 'No se puede repetir: la campaña ya no está.'
            : 'No se puede repetir: el experimento ya no está en la campaña (¿se borró mientras se abría la ventana?).'
        );
        setPedidoR1(null);
        return;
      }
      const antes = { files: camp.files, experimentosEscritos: camp.experimentosEscritos };
      setPedidoR1(null);
      setRepitiendo(true);
      try {
        const r = await repetirExperimento(archivoExp, antes, { confirmacion, ahora: new Date().toISOString() });
        await colaRegistro.aplicar(campaignId, antes, r.campana, (aplicar) => updateActiveCampaign((c) => aplicar(c)));
        setTopSection('workspace');
        setInspectorTarget({ fileId: r.experimento.id, tab: 'visual' });
        setCenterView('inspector');
        const nuevo = leerExperimento(bytesToText(r.experimento.bytes), r.experimento.name);
        const valores = nuevo.pasos.flatMap((p) => p.comparacion ?? []);
        const difieren = contarQueDifieren(nuevo);
        const comparacion = `${valores.length - difieren} valores idénticos y ${difieren} que difieren (detalle en ${r.experimento.name}).`;
        notify(
          r.detenidoEn !== undefined
            ? `Repetición detenida en el paso ${r.detenidoEn} por un control; los pasos siguientes figuran como no corridos. ${comparacion}`
            : `Repetición terminada: ${comparacion}`
        );
      } catch (e) {
        if (e instanceof RepeticionBloqueadaR1) {
          setPedidoR1({ archivoId, archivoNombre: archivoExp.name, diferencias: e.diferencias });
        } else if (e instanceof MuestraAusente) {
          setPedidoR1({ archivoId, archivoNombre: archivoExp.name, diferencias: [], error: e.message });
        } else {
          setPedidoR1({
            archivoId,
            archivoNombre: archivoExp.name,
            diferencias: [],
            error: e instanceof Error ? e.message : 'Error al repetir el experimento.',
          });
        }
      } finally {
        setRepitiendo(false);
      }
    },
    [activeCampaign, colaRegistro, updateActiveCampaign, notify]
  );

  const handleSaveCriteriaToml = useCallback(
    async (fileId: string, texto: string) => {
      if (!activeCampaign) return;
      // Se escribe en el archivo que se está viendo, nunca en otro (corrección I1).
      const files = await reemplazarArchivoCriterios(activeCampaign.files, fileId, texto);
      const crit = files.find((f) => f.id === fileId);
      updateActiveCampaign((c) => ({ ...c, files }));
      if (crit) {
        notify(
          crit.audit.verdict === 'acepta'
            ? `${crit.name} guardado (v${crit.version}) · SHA-256 ${crit.sha256.slice(0, 12)}…`
            : `${crit.name} guardado con errores de validación: los cálculos quedan bloqueados hasta corregirlo.`
        );
      }
    },
    [activeCampaign, updateActiveCampaign, notify]
  );

  /**
   * Guarda el resultado de una decisión del usuario sobre una propuesta: los
   * archivos y la propuesta van juntos, en una sola actualización. La promesa
   * dice si se guardó, resuelta desde el actualizador (gana la primera
   * invocación; con StrictMode la segunda da lo mismo porque
   * `aplicarDecisionACampana` es pura). Todo aviso de «se guardó» sale de acá.
   */
  const guardarDecision = useCallback(
    (base: WorkspaceFile[], r: { files: WorkspaceFile[]; propuesta: Propuesta }): Promise<{ guardado: boolean; motivo?: string }> =>
      new Promise((resolve) => {
        let resuelta = false;
        const fin = (x: { guardado: boolean; motivo?: string }) => {
          if (resuelta) return;
          resuelta = true;
          resolve(x);
        };
        updateActiveCampaign((c) => {
          const x = aplicarDecisionACampana(c, base, r);
          fin({ guardado: x.guardado, motivo: x.motivo });
          return x.campaign;
        });
        // Si no hay campaña activa, el actualizador no corre.
        window.setTimeout(() => fin({ guardado: false, motivo: 'no hay campaña activa donde guardarla.' }), 5000);
      }),
    [updateActiveCampaign]
  );

  const handleRevisarPropuesta = useCallback(
    async (p: Propuesta) => {
      if (!activeCampaign || p.tipo !== 'ionizacion' || p.estado !== 'pendiente') return;
      const base = activeCampaign.files;
      const r = prepararRevisionIonizacion(p, base, new Date().toISOString());
      if (!r.ok) {
        const g = await guardarDecision(base, { files: base, propuesta: r.propuesta });
        notify(
          g.guardado
            ? `Propuesta inválida, quedó registrada así: ${r.motivo}`
            : `La propuesta no se pudo revisar (${r.motivo}) y no se guardó nada: ${g.motivo}`
        );
        return;
      }
      setPedidoPropuesta(r.pedido);
    },
    [activeCampaign, guardarDecision, notify]
  );

  const handleConfirmarPropuesta = useCallback(
    async (decl: ProtonationDeclaration, nota?: string) => {
      const pedido = pedidoPropuesta;
      setPedidoPropuesta(null);
      if (!activeCampaign || !pedido) return;
      const p = (activeCampaign.propuestas ?? []).find((x) => x.id === pedido.propuestaId);
      if (!p || p.tipo !== 'ionizacion' || p.estado !== 'pendiente') {
        notify('No se guardó nada: la propuesta ya no está pendiente.');
        return;
      }
      const omision = !decl.declared || Boolean(decl.bypassed);
      const base = activeCampaign.files;
      const r = confirmarDesdeVentana(p, base, decl, nota ?? '', new Date().toISOString());
      if (r.motivo) {
        notify(`No se guardó la declaración y la propuesta sigue pendiente: ${r.motivo}`);
        return;
      }
      const g = await guardarDecision(base, r);
      if (!g.guardado) {
        notify(`No se guardó nada: ${g.motivo}`);
        return;
      }
      notify(
        r.propuesta.estado === 'aceptada'
          ? `Declaración guardada en ${p.fileName}; la propuesta quedó aceptada. No corrió ningún cálculo.`
          : r.propuesta.estado === 'rechazada'
          ? `Omitiste la declaración: quedó la constancia en ${p.fileName} y la propuesta quedó rechazada.`
          : omision
          ? `No se guardó la omisión; la propuesta quedó inválida: ${r.propuesta.notaResolucion}`
          : `No se guardó la declaración; la propuesta quedó inválida: ${r.propuesta.notaResolucion}`
      );
    },
    [activeCampaign, pedidoPropuesta, guardarDecision, notify]
  );

  const handleAceptarPropuesta = useCallback(
    async (p: Propuesta, nota: string) => {
      if (!activeCampaign || p.estado !== 'pendiente' || p.tipo === 'ionizacion') return;
      const base = activeCampaign.files;
      try {
        const r = await aceptarDesdePanel(p, base, nota, new Date().toISOString());
        const g = await guardarDecision(base, r);
        if (!g.guardado) {
          notify(`No se guardó nada: ${g.motivo}`);
          return;
        }
        notify(
          r.propuesta.estado !== 'aceptada'
            ? `Propuesta inválida, no se aplicó: ${r.propuesta.notaResolucion}`
            : r.propuesta.tipo === 'criterio'
            ? `Archivo de criterios cambiado: ${r.propuesta.clave} = ${r.propuesta.valorPropuesto} (SHA-256 ${r.propuesta.sha256Despues?.slice(0, 12)}…).`
            : 'Propuesta de regla tomada como pedido de desarrollo; no cambia ningún control.'
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'No se pudo resolver la propuesta.');
      }
    },
    [activeCampaign, guardarDecision, notify]
  );

  const handleRechazarPropuesta = useCallback(
    async (p: Propuesta, nota: string): Promise<string | null> => {
      if (!activeCampaign || p.estado !== 'pendiente') return 'La propuesta ya está resuelta.';
      const r = rechazarDesdePanel(p, nota, new Date().toISOString());
      if (!r.ok) return r.error;
      const g = await guardarDecision(activeCampaign.files, { files: activeCampaign.files, propuesta: r.propuesta });
      notify(g.guardado ? 'Propuesta rechazada; quedó en el registro con tu nota.' : `No se guardó el rechazo: ${g.motivo}`);
      return null;
    },
    [activeCampaign, guardarDecision, notify]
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
          .map((f) => armarArchivoParaModelo(f, buildNumberedPreview(f, 80)));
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
            // Las funciones de propuesta sólo REGISTRAN: la propuesta queda pendiente en la campaña
            // y la respuesta vuelve al modelo. No pasan por executeToolAction ni tocan los archivos.
            const despacho = despacharPropuestaDelModelo(
              { name: call.name, args: call.arguments ?? {} },
              workingFiles,
              new Date().toISOString()
            );
            if (despacho) {
              updateActiveCampaign((c) => ({ ...c, propuestas: [...(c.propuestas ?? []), despacho.propuesta] }));
              toolTraces.push(trazaDePropuesta(call.name, despacho));
              resultSteps.push({
                type: 'function_result',
                call_id: call.id,
                name: call.name,
                result: JSON.stringify({ status: despacho.propuesta.estado, summary: despacho.respuestaAlModelo }),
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

  const handleCreateEmptyCampaign = useCallback(
    async (name: string) => {
      const camp = await crearCampanaVacia(
        name,
        'Campaña vacía lista para subir estructuras o descargar un compuesto de PubChem.'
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
      const importada = await importCampaignFromJson(text);
      const { verifiedCount, mismatchCount, omittedFiles } = importada;
      if (importada.propuestasDescartadas > 0) setPropuestasDescartadas(importada.propuestasDescartadas);
      // Una campaña exportada antes del harness recibe el archivo de criterios (I-019).
      const { campaign } = await asegurarArchivosBase(importada.campaign);
      if (omittedFiles.length > 0) setFilesOmitted(omittedFiles);
      await saveCampaign(campaign);
      setCampaigns((prev) => [campaign, ...prev]);
      setActiveCampaignId(campaign.id);
      const firstFile = campaign.files[0];
      setInspectorTarget(firstFile ? { fileId: firstFile.id, tab: 'visual' } : null);
      setCenterView('chat');
      notify(
        `Campaña restaurada: ${verifiedCount} archivos verificados${
          mismatchCount > 0 ? `, ${mismatchCount} con discrepancia de hash` : ' sin alteraciones'
        }${
          omittedFiles.length > 0
            ? `; ${omittedFiles.length} archivo(s) quedaron apartados (tipo retirado) y se conservan sin mostrarse`
            : ''
        }${
          importada.propuestasDescartadas > 0
            ? `; ${importada.propuestasDescartadas} propuesta(s) de la IA mal formadas se descartaron`
            : ''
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
  // Sólo se muestra la ventana de una propuesta que sigue pendiente en la campaña activa.
  const propuestaEnRevision = (() => {
    const p = pedidoPropuesta ? activeCampaign.propuestas?.find((x) => x.id === pedidoPropuesta.propuestaId) : undefined;
    return p?.tipo === 'ionizacion' && p.estado === 'pendiente' ? p : undefined;
  })();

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

        {/* Zone 3: propuestas de la IA y campañas */}
        <div className="shrink-0 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPropuestasOpen(true)}
            aria-label={`Propuestas de la IA: ${contarPendientes(activeCampaign.propuestas)} pendientes`}
            className="px-3 py-1.5 text-xs font-medium border border-[#684d5e] text-[#684d5e] hover:bg-[#f3f1e8] transition-colors whitespace-nowrap shrink-0"
          >
            Propuestas{' '}
            <span className="ml-1 inline-block min-w-[1.25rem] px-1 bg-[#684d5e] text-white tabular-nums" data-testid="contador-propuestas">
              {contarPendientes(activeCampaign.propuestas)}
            </span>
          </button>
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
                const aBorrar = activeCampaign.files.find((f) => f.id === fileId);
                const permiso = aBorrar ? puedeBorrarse(aBorrar) : { ok: true as const };
                if (!permiso.ok) {
                  notify(permiso.motivo);
                  return;
                }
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
            {centerView === 'solvatacion' ? (
              <SolvatacionPanel
                files={activeCampaign.files}
                estadoCola={estadoSolvatacion}
                ordenando={ordenando}
                mensaje={mensajeSolvatacion}
                onCalcular={encolarSolvatacion}
                onCancelar={() => colaSolvatacionRef.current?.cancelar()}
                onOrdenar={(id, t) => void ordenarSolventes(id, t)}
                onCerrar={() => setCenterView('chat')}
              />
            ) : centerView === 'inspector' && activeFile ? (
              <FileInspector
                file={activeFile}
                allFiles={activeCampaign.files}
                target={inspectorTarget}
                onOpenCitation={(fid, line, tab) => handleOpenCitation(fid, line, tab)}
                onQuickTool={(toolId) => {
                  const t = TOOL_CATALOG.find((x) => x.id === toolId);
                  if (t) setActiveToolModal(t);
                }}
                onBackToChat={() => setCenterView('chat')}
                onSaveCriteriaToml={handleSaveCriteriaToml}
                onRepetir={(id) => void repetirDesdeInspector(id)}
                repitiendo={repitiendo}
                onGuardarMetodo={(id) => void guardarMetodoDesdeInspector(id)}
                onAplicarMetodo={(metodoId, muestraId) => void aplicarDesdeInspector(metodoId, muestraId)}
                aplicando={aplicando}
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
              onRunTool={ejecutarDesdePanel}
              onOpenSmilesModal={(tool) => setActiveToolModal(tool)}
              onOpenSolvatacion={() => setCenterView('solvatacion')}
            />
          </div>
        </div>
      )}

      {/* Modals */}
      <ToolPromptModal
        tool={activeToolModal}
        files={activeCampaign.files}
        onClose={() => setActiveToolModal(null)}
        onRun={ejecutarDesdePanel}
      />

      <DeclaracionIonizacionModal
        pedido={pedidoS1}
        onClose={() => {
          const eraMetodo = Boolean(pedidoS1?.metodo);
          const solvatacion = pedidoS1?.solvatacion;
          setPedidoS1(null);
          if (solvatacion) {
            solvatacion.responder(null);
            notify('S1: no se declaró la ionización; ese solvente queda bloqueado (sin número) y en esta tanda no se vuelve a preguntar.');
            return;
          }
          notify(eraMetodo ? 'S1: no se aplicó el método; no se declaró la ionización.' : 'S1: cálculo cancelado; no se declaró la ionización.');
        }}
        onDeclarar={(decl) => void handleDeclararIonizacion(decl)}
      />

      <RepeticionR1Modal
        pedido={pedidoR1}
        onCancelar={() => {
          if (pedidoR1 && !pedidoR1.error) {
            const { archivoId, diferencias } = pedidoR1;
            updateActiveCampaign((c) => ({
              ...c,
              files: registrarRepeticionCancelada(c.files, archivoId, diferencias, new Date().toISOString()),
            }));
            notify('R1: repetición cancelada; no corrió ningún paso.');
          }
          setPedidoR1(null);
        }}
        onConfirmar={(diferencias) => {
          if (pedidoR1) void repetirDesdeInspector(pedidoR1.archivoId, { diferencias });
        }}
      />

      <PropuestasPanel
        open={propuestasOpen}
        propuestas={activeCampaign.propuestas ?? []}
        files={activeCampaign.files}
        onClose={() => setPropuestasOpen(false)}
        onRevisar={handleRevisarPropuesta}
        onAceptar={handleAceptarPropuesta}
        onRechazar={handleRechazarPropuesta}
      />

      {/* Ventana de S1 abierta desde una propuesta: confirmar sólo guarda la declaración. */}
      <DeclaracionIonizacionModal
        pedido={propuestaEnRevision ? pedidoPropuesta : null}
        propuesta={propuestaEnRevision}
        onClose={() => {
          setPedidoPropuesta(null);
          notify('La propuesta queda pendiente; no se declaró nada.');
        }}
        onDeclarar={(decl, nota) => void handleConfirmarPropuesta(decl, nota)}
      />

      <PublicDbModal
        open={publicDbOpen}
        onClose={() => setPublicDbOpen(false)}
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

      {/* Aviso: archivos de campañas viejas que esta versión no muestra (issue #19) */}
      {(filesOmitted.length > 0 || propuestasDescartadas > 0) && (
        <div className="fixed bottom-4 left-4 z-50 max-w-md bg-[#ffffff] border border-[#a0523a] px-3.5 py-2.5 text-xs text-[#15130f] shadow-md space-y-1">
          <div className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
            <div className="space-y-1">
              {propuestasDescartadas > 0 && (
                <p className="text-[11px] text-[#6a665e] leading-snug">
                  <span className="font-semibold text-[#a0523a]">
                    {propuestasDescartadas} propuesta(s) de la IA se descartaron:
                  </span>{' '}
                  venían mal formadas (campos de otro tipo, estado o tipo desconocido, o repetidas) y no se
                  pueden mostrar. Las demás se conservan tal cual.
                </p>
              )}
              {filesOmitted.length > 0 && (
              <div className="font-semibold text-[#a0523a]">
                {filesOmitted.length} archivo(s) apartados:{' '}
                {Array.from(new Set(filesOmitted.map((o) => o.kind))).join(', ')}
              </div>
              )}
              {filesOmitted.some((o) => o.motivo === 'tipo_retirado') && (
                <p className="text-[11px] text-[#6a665e] leading-snug">
                  Los de tipo {Array.from(new Set(filesOmitted.filter((o) => o.motivo === 'tipo_retirado').map((o) => o.kind))).join(', ')}{' '}
                  son de tipos que esta versión no muestra ni usa. Para abrirlos hace falta la versión
                  anterior del programa (commit 2939505).
                </p>
              )}
              {filesOmitted.some((o) => o.motivo === 'criterios_etapa_anterior') && (
                <p className="text-[11px] text-[#6a665e] leading-snug">
                  Los llamados criterios_campana.toml se apartan por su nombre: es el nombre del archivo
                  de criterios de la etapa anterior, cuyos umbrales no lee ningún control de hoy. Los
                  criterios que gobiernan esta campaña están en criterios.toml.
                </p>
              )}
              {filesOmitted.length > 0 && (
              <p className="text-[11px] text-[#6a665e] leading-snug">
                Siguen guardados en este navegador y en lo que exportes desde acá, pero no aparecen en
                Fuentes, no van al chat y ninguna herramienta los lee.
              </p>
              )}
              {filesOmitted.length > 0 && (
              <ul className="text-[11px] font-mono text-[#6a665e] max-h-24 overflow-y-auto">
                {filesOmitted.map((o, i) => (
                  <li key={`${o.name}_${i}`}>
                    {o.name} ({o.kind})
                  </li>
                ))}
              </ul>
              )}
              <button
                type="button"
                onClick={() => {
                  setFilesOmitted([]);
                  setPropuestasDescartadas(0);
                }}
                className="text-[11px] text-[#684d5e] hover:underline"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Non-intrusive completion toast */}
      {toast && (
        <div data-testid="aviso" className="fixed bottom-4 right-4 z-50 flex items-center gap-2 bg-[#ffffff] border border-[#684d5e] px-3.5 py-2 text-xs text-[#15130f] shadow-md max-w-md">
          <ShieldCheck className="w-4 h-4 text-[#684d5e] shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
