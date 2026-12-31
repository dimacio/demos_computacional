export type Verdict = 'acepta' | 'rechaza' | 'no_verificable';

export type FileKind =
  | 'smiles'
  | 'mol3d'
  | 'descriptors'
  | 'electronic'
  | 'notebook_doc'
  | 'mindmap'
  | 'help_manual'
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
