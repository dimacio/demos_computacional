export type Verdict = 'acepta' | 'rechaza' | 'no_verificable';

export type FileKind =
  | 'smiles'
  | 'mol3d'
  | 'pdb'
  | 'pdbqt'
  | 'box'
  | 'dlg'
  | 'descriptors'
  | 'electronic'
  | 'clusters'
  | 'interactions'
  | 'contact_map'
  | 'null_comparison'
  | 'analog_proposal'
  | 'ranking'
  | 'notebook_doc'
  | 'mindmap'
  | 'external_job'
  | 'help_manual'
  | 'criteria'
  | 'raw';

export interface FileOrigin {
  type: 'uploaded' | 'downloaded' | 'generated' | 'preloaded';
  sourceUrl?: string;
  toolId?: string;
  toolLabel?: string;
  parentFileIds: string[];
  promptUsed?: string;
}

export type DlgFormat = 'autodock_gpu' | 'vina' | 'unknown';

export interface AuditReport {
  verdict: Verdict;
  detectedChargeModel?: string;
  detectedBoxCenter?: [number, number, number];
  detectedBoxSize?: [number, number, number];
  detectedBoxRole?: 'sitio_activo' | 'control_nulo' | 'indeterminado';
  detectedDlgFormat?: DlgFormat;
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
  approxPka: number;
  suggestedStateAt74: ProtonationStateChoice;
  note: string;
}

export interface ProtonationDeclaration {
  ph: number;
  groupsDetected: IonizableGroupHit[];
  decisions: Record<string, ProtonationStateChoice>;
  declared: boolean;
  appliedToSeries?: boolean;
  bypassed?: boolean;
  bypassReason?: string;
  declaredAt: string;
}

export interface CatalyticResidueDeclaration {
  resName?: string;
  resSeq: number;
  chain?: string;
  atomName?: string;
  declaredAt: string;
}

export interface BindingSiteInterlockCheck {
  catalyticResidueLabel: string;
  coCrystalHetName?: string;
  coCrystalChain?: string;
  coCrystalResSeq?: number;
  distanceAngstrom?: number;
  exceeds15A: boolean;
  warning?: string;
  acknowledgedByUser?: boolean;
}

export interface PositiveControlEvaluation {
  isPositiveControl: boolean;
  activityType: 'IC50' | 'Ki' | 'Kd';
  activityValue: number;
  activityUnit: 'nM' | 'uM' | 'mM' | 'M';
  rmsdCrystalAngstrom: number;
  temperatureK: number;
  expectedDeltaG: number;
  observedDeltaG: number;
  absErrorKcal: number;
  estimatedKiMolar?: number;
  estimatedKiFormatted?: string;
  foldFactor?: number;
  valid: boolean;
  reason: string;
  evaluatedAt: string;
}

export interface PositiveControlConfig {
  dlgFileId?: string;
  activityType: 'IC50' | 'Ki' | 'Kd';
  activityValue: number;
  activityUnit: 'nM' | 'uM' | 'mM' | 'M';
  rmsdCrystalAngstrom?: number;
  declaredAt: string;
}

export interface StericClashItem {
  ligandAtom: string;
  ligandSerial: number;
  receptorResidue: string;
  receptorAtom: string;
  distance: number;
}

export interface StericClashCheck {
  minDistanceAngstrom: number | null;
  hasClash: boolean;
  clashCount: number;
  clashes: StericClashItem[];
  verdictLabel?: string;
}

export type ExternalStatisticType = 'promedio' | 'mediana' | 'peor_caso' | 'unica_replica';

export interface ExternalReplicateDeclaration {
  nReplicates: number;
  statistic: ExternalStatisticType;
  lengthNs: number;
  role?: 'sitio_activo' | 'control_nulo' | 'otro';
  complete: boolean;
  singleReplicateWarning: boolean;
  declaredAt: string;
}

export interface FileInterlockMetadata {
  protonation?: ProtonationDeclaration;
  bindingSiteCheck?: BindingSiteInterlockCheck;
  positiveControl?: PositiveControlEvaluation;
  stericClash?: StericClashCheck;
  externalReplicates?: ExternalReplicateDeclaration;
  externalSourceJobId?: string;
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
  interlockMetadata?: FileInterlockMetadata;
}

export interface DockingBox {
  name: string;
  role: 'sitio_activo' | 'control_nulo';
  center: [number, number, number];
  size: [number, number, number];
  description: string;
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

export interface DockingPose {
  rank: number;
  run?: number;
  clusterRank?: number;
  subRank?: number;
  energy: number;
  rmsdLower: number;
  rmsdUpper: number;
  lineNumber: number;
  atoms: Atom3D[];
}

export interface DockingCluster {
  rank: number;
  clusterId: number;
  size: number;
  populationPct: number;
  bestEnergy: number;
  meanEnergy: number;
  representativePoseRank: number;
  representativeRun?: number;
  poseRanks: number[];
  lineNumber: number;
}

export type InteractionType =
  | 'hbond'
  | 'hydrophobic'
  | 'pi_stacking'
  | 'halogen'
  | 'salt_bridge';

export interface MolecularInteraction {
  id: string;
  type: InteractionType;
  ligandAtom: string;
  ligandAtomSerial: number;
  residueName: string;
  residueSeq: number;
  chain: string;
  receptorAtom: string;
  distance: number;
  ligandCoords: [number, number, number];
  receptorCoords: [number, number, number];
  inArm162_167: boolean;
  lineNumber: number;
}

export interface ContactCell {
  ligandAtom: string;
  residueLabel: string;
  residueSeq: number;
  distance: number;
  interactionType: InteractionType | 'none';
  inArm162_167: boolean;
}

export interface ContactMatrixData {
  ligandAtoms: string[];
  residues: Array<{ label: string; resSeq: number; inArm162_167: boolean }>;
  cells: ContactCell[];
  arm162_167MinDistance: number;
  closestArmResidue: string;
}

export interface AnalogProposalItem {
  name: string;
  smiles: string;
  validSmiles: boolean;
  svg?: string;
  mw?: number;
  clogP?: number;
  tpsa?: number;
  modificationVector: string;
  targetResidues: string[];
  gainedInteraction: string;
  riskOfLoss: string;
  structuralRationale: string;
}

export interface AnalogProposalData {
  baseLigandName: string;
  baseSmiles: string;
  summary: string;
  targetRegionDiagnosis: string;
  proposals: AnalogProposalItem[];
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

export interface SeriesProtonationPolicy {
  ph: number;
  decisions: Record<string, ProtonationStateChoice>;
  updatedAt: string;
}

export interface Campaign {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  files: WorkspaceFile[];
  messages: ChatMessage[];
  catalyticResidue?: CatalyticResidueDeclaration;
  positiveControlConfig?: PositiveControlConfig;
  mdDeltaThreshold?: number;
  seriesProtonationPolicy?: SeriesProtonationPolicy;
}

export interface InspectorTarget {
  fileId: string;
  lineNumber?: number;
  tab?: 'visual' | 'source' | 'audit';
  sceneMode?: 'site' | 'boxes' | 'ligand3d';
}

export type ToolCategory = 'chemistry' | 'notebook';

export interface ToolDefinition {
  id: string;
  name: string;
  shortDesc: string;
  category: ToolCategory;
  executionMode: 'local_browser' | 'ai_agent' | 'hybrid_design' | 'external_orchestration';
  defaultPrompt: string;
  outputHint: string;
  /** Si está, la herramienta está deshabilitada y este es el motivo (se muestra, no se ejecuta). */
  disabledReason?: string;
}
