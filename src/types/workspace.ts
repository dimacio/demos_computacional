import type { Propuesta } from '../lib/propuestas';

export type Verdict = 'acepta' | 'rechaza' | 'no_verificable';

export type FileKind =
  | 'smiles'
  | 'mol3d'
  | 'descriptors'
  | 'electronic'
  | 'notebook_doc'
  | 'mindmap'
  | 'help_manual'
  | 'criteria'
  | 'experiment'
  | 'method'
  | 'solvation'
  | 'solvent_order'
  | 'raw';

export interface FileOrigin {
  type: 'uploaded' | 'downloaded' | 'generated' | 'preloaded';
  sourceUrl?: string;
  toolId?: string;
  toolLabel?: string;
  parentFileIds: string[];
  promptUsed?: string;
}

export interface AuditReport {
  verdict: Verdict;
  findings: string[];
  discrepancies: string[];
}

export interface ProvenanceNumber {
  value: number;
  formatted: string;
  unit: string;
  expression: string;
  fileId: string;
  fileName: string;
  sha256: string;
  lineNumber: number;
  verdict: Verdict;
}

/**
 * Grupos ionizables que reconoce el interlock S1 (detección por grafo molecular
 * con OpenChemLib, en `lib/interlocks.ts`).
 */
export type IonizableGroupType =
  | 'amina_primaria'
  | 'amina_secundaria'
  | 'amina_terciaria'
  | 'amidina'
  | 'guanidina'
  | 'acido_carboxilico'
  | 'fosfato'
  | 'sulfonamida_acida'
  | 'tetrazol'
  | 'fenol_ewg';

export type ProtonationStateChoice = 'protonado' | 'desprotonado' | 'neutro';

export interface IonizableGroupHit {
  type: IonizableGroupType;
  label: string;
  count: number;
  /** pKa aproximado heredado del catálogo de 2939505 (sin fuente verificada). */
  approxPka: number;
  /** Estado sugerido al pH de trabajo a partir de `approxPka`. */
  suggestedState: ProtonationStateChoice;
  /**
   * El pKa aproximado cae dentro de la ventana [pka_min, pka_max] del archivo de
   * criterios: la sugerencia no alcanza y la ventana de declaración no preselecciona.
   */
  ambiguo: boolean;
  /**
   * Estado DIBUJADO de cada instancia del grupo, leído de la carga formal de sus
   * átomos. S1 lo compara grupo por grupo con el declarado.
   */
  estadosDibujados?: ProtonationStateChoice[];
  note: string;
}

/**
 * Interlock S1: estado de ionización declarado por compuesto y pH. O se declara
 * (`declared`, con una decisión por grupo detectado) o se deja constancia de que
 * se omite (`bypassed`, con motivo); nunca se sigue en silencio.
 */
export interface ProtonationDeclaration {
  ph: number;
  groupsDetected: IonizableGroupHit[];
  decisions: Partial<Record<IonizableGroupType, ProtonationStateChoice>>;
  declared: boolean;
  bypassed?: boolean;
  bypassReason?: string;
  /**
   * Sólo en la constancia de carga (estructura con carga formal y sin grupos
   * ionizables detectados): la carga total que el usuario confirmó.
   */
  cargaConfirmada?: number;
  declaredAt: string;
}

export interface WorkspaceFile {
  id: string;
  name: string;
  kind: FileKind;
  bytes: Uint8Array;
  byteLength: number;
  sha256: string;
  createdAt: string;
  version: number;
  origin: FileOrigin;
  audit: AuditReport;
  selectedForContext: boolean;
  lineageNotes?: string[];
  /** Declaración de ionización (S1) que hizo el usuario sobre este archivo de ligando. */
  declaracionIonizacion?: ProtonationDeclaration;
}

export interface Atom3D {
  serial: number;
  name: string;
  element: string;
  resName: string;
  chain: string;
  resSeq: number;
  x: number;
  y: number;
  z: number;
  charge?: number;
  isHet?: boolean;
}

export interface MindMapData {
  title: string;
  centralTopic: string;
  nodes: Array<{
    id: string;
    label: string;
    group: string;
    detail: string;
    sourceFile?: string;
  }>;
  edges: Array<{
    from: string;
    to: string;
    relation: string;
  }>;
}

export interface ChatToolTrace {
  toolName: string;
  label: string;
  outputFileId?: string;
  outputFileName?: string;
  status: 'ok' | 'error';
  summary: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  contextFileIds: string[];
  contextFileNames: string[];
  toolTraces?: ChatToolTrace[];
}

export interface Campaign {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  files: WorkspaceFile[];
  /**
   * Archivos de tipos que esta versión ya no abre (quedaron de la etapa anterior,
   * issue #19). Se guardan y se exportan tal cual, pero la app no los muestra ni
   * los usa: no entran al chat, al auditor ni a ninguna herramienta.
   */
  archivosRetirados?: WorkspaceFile[];
  /**
   * Propuestas de la IA (ionización, criterio, regla) con su estado final.
   * Es un registro de la campaña: se guarda y se exporta con ella. Una campaña
   * vieja que no lo trae carga con la lista vacía.
   */
  propuestas?: Propuesta[];
  /**
   * SHA-256 de cada versión de archivo de experimento que escribió la app en esta
   * campaña. Un experimento cuyo hash no está acá (editado a mano, subido o traído
   * de otra campaña) es de «origen no verificable». No es una firma: quien edite a
   * mano el archivo exportado de la campaña puede falsificarla. Una campaña vieja
   * que no lo trae carga con la lista vacía.
   */
  experimentosEscritos?: string[];
  messages: ChatMessage[];
}

export interface InspectorTarget {
  fileId: string;
  lineNumber?: number;
  tab?: 'visual' | 'source' | 'audit';
  sceneMode?: 'ligand3d';
}

export type ToolCategory = 'chemistry' | 'notebook';

export interface ToolDefinition {
  id: string;
  name: string;
  shortDesc: string;
  category: ToolCategory;
  executionMode: 'local_browser' | 'ai_agent';
  defaultPrompt: string;
  outputHint: string;
  /** Si está, la herramienta está deshabilitada y este es el motivo (se muestra, no se ejecuta). */
  disabledReason?: string;
}
