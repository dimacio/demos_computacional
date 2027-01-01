import React, { useEffect, useMemo, useRef, useState } from 'react';
import { InspectorTarget, MindMapData, Verdict, WorkspaceFile } from '../types/workspace';
import { bytesToText, findLineNumber } from '../lib/provenance';
import {
  ComputedDescriptors,
  ElectronicProperties,
  extractSmilesFromText,
  parseV2000Mol,
} from '../lib/chemistry';
import { leerExperimento, leerMetodo, type Experimento, type Metodo } from '../lib/experimentos/formato';
import { leerSalidaSolvatacion, type SalidaSolvatacion } from '../lib/solvatacion/salida';
import { leerArchivoOrdenamiento, type ArchivoOrdenamiento } from '../lib/solvatacion/archivoOrdenamiento';
import { Molecular3DViewer } from './Molecular3DViewer';
import { SmilesBuilder2D } from './SmilesBuilder2D';
import { RichCitedText } from './RichCitedText';
import { MindMapViewer } from './MindMapViewer';
import { ChmHelpViewer } from './ChmHelpViewer';
import {
  DEFAULT_CRITERIA_FILENAME,
  DEFAULT_CRITERIA_TOML,
  esArchivoCriteriosGobernante,
  parseCriteriaToml,
  updateTomlKeyPreservingComments,
} from '../lib/criteria';
import {
  CheckCircle2,
  XCircle,
  HelpCircle,
  Copy,
  Check,
  Download,
  FileSearch,
  ShieldAlert,
  ArrowLeft,
  SlidersHorizontal,
  RotateCcw,
  Save,
  AlertTriangle,
} from 'lucide-react';

interface FileInspectorProps {
  file: WorkspaceFile | null;
  allFiles: WorkspaceFile[];
  target: InspectorTarget | null;
  onOpenCitation: (fileId: string, lineNumber: number, tab?: 'visual' | 'source' | 'audit') => void;
  onQuickTool: (toolId: string) => void;
  onBackToChat?: () => void;
  /** Guarda una edición del archivo de criterios que se está viendo (versión + 1, hash nuevo). */
  onSaveCriteriaToml?: (fileId: string, newTomlText: string) => Promise<void>;
  /** Repite el experimento que se está viendo (regla R1 antes de correr). Sin esta función no se ofrece «Repetir». */
  onRepetir?: (fileId: string) => void;
  /** Hay una repetición en curso: «Repetir» queda deshabilitado. */
  repitiendo?: boolean;
  /** Guarda el experimento que se está viendo como un método (sólo herramientas, entradas y parámetros). Sin esta función no se ofrece. */
  onGuardarMetodo?: (fileId: string) => void;
  /** Aplica el método que se está viendo a una muestra de la campaña (S1 y S3 corren dentro de cada paso). Sin esta función no se ofrece. */
  onAplicarMetodo?: (metodoId: string, muestraId: string) => void;
  /** Hay una aplicación en curso: «Aplicar a…» queda deshabilitado. */
  aplicando?: boolean;
}

/** Selector de muestra y botón «Aplicar a…» de un método: sólo los archivos cuyo tipo admite el método. */
const AplicarMetodo: React.FC<{
  metodo: Metodo;
  metodoId: string;
  allFiles: WorkspaceFile[];
  aplicando: boolean;
  onAplicar: (metodoId: string, muestraId: string) => void;
}> = ({ metodo, metodoId, allFiles, aplicando, onAplicar }) => {
  const candidatas = allFiles.filter((f) => (metodo.tipoMuestra as string[]).includes(f.kind));
  const [elegida, setElegida] = useState('');
  if (candidatas.length === 0) {
    return (
      <p className="text-[11px] text-[#6a665e]">
        No hay archivos de tipo {metodo.tipoMuestra.join(' o ')} en la campaña a los que aplicar este método.
      </p>
    );
  }
  const muestraId = candidatas.some((f) => f.id === elegida) ? elegida : candidatas[0].id;
  return (
    <div className="pt-1 flex flex-wrap items-center gap-3">
      <select
        value={muestraId}
        onChange={(e) => setElegida(e.target.value)}
        aria-label="Muestra a la que aplicar el método"
        className="bg-[#f3f1e8] border border-[#e2dfd5] px-2 py-1.5 text-xs font-mono focus:outline-none focus:border-[#684d5e]"
      >
        {candidatas.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={aplicando}
        onClick={() => onAplicar(metodoId, muestraId)}
        className="px-3 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40"
      >
        Aplicar a…
      </button>
      <span className="text-[11px] text-[#6a665e]">
        Corre todos los pasos sobre esa muestra. La declaración de ionización sale del archivo de la muestra; si falta, se pide como siempre.
      </span>
    </div>
  );
};

/**
 * Qué control lee cada clave del archivo de criterios. Sólo claves con consumidor
 * real (tests/harness.test.ts lo verifica contra el código).
 */
const CONSUMIDOR_DE_CLAVE: Record<string, string> = {
  'ionizacion.pH': 'S1: pH de la declaración de ionización y del estado sugerido',
  'ionizacion.pka_min': 'S1: límite inferior de la ventana de pKa (grupo sin sugerencia preseleccionada)',
  'ionizacion.pka_max': 'S1: límite superior de la ventana de pKa',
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

function Ilegible({ que, motivo, testId }: { que: string; motivo: string; testId: string }) {
  return (
    <div className="border border-[#a0523a] bg-[#ffffff] p-3 flex items-start gap-2 text-xs" data-testid={testId}>
      <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
      <p className="text-[#15130f] leading-relaxed">
        No se puede leer {que}, así que no se muestra ningún número: {motivo}
      </p>
    </div>
  );
}

const cfgTexto = (c: SalidaSolvatacion['configuracion']) =>
  `${c.metodo}/${c.base}, ${c.puntos_angulares} puntos angulares, radio de sonda ${c.radio_sonda}, volumen de líquido ${c.volumen_liquido}`;

/** Salida de un paso `solvation`: RT ln γ (nunca rotulado como otra cosa), términos, condiciones, S5 y motor. */
function VistaSolvatacion({ texto, nombre }: { texto: string; nombre: string }) {
  let s: SalidaSolvatacion;
  try {
    s = leerSalidaSolvatacion(texto, nombre);
  } catch (e) {
    return <Ilegible que="esta salida de solvatación" motivo={e instanceof Error ? e.message : String(e)} testId="solvatacion-ilegible" />;
  }
  return (
    <div className="space-y-3 text-xs" data-testid="solvatacion-visual">
      <div className="bg-[#ffffff] border border-[#e2dfd5] p-3 space-y-1">
        <div className="text-[#6a665e]">RT ln γ (residual + combinatorial)</div>
        <div className="text-lg font-mono tabular-nums text-[#15130f]">{s.rt_ln_gamma} kJ/mol</div>
        <div className="text-[#15130f]">
          <span className="font-mono">{s.soluto.archivo.nombre}</span> ({s.soluto.smiles_canonico}) en {s.solvente.nombre} (<span className="font-mono">{s.solvente.smiles_canonico}</span>,{' '}
          <span className="font-mono">{s.solvente.archivo.nombre}</span>) a {s.temperatura_k} K
          {s.mismo_archivo ? ' · soluto y solvente son el mismo archivo (autosolvatación)' : ''}
        </div>
        <div className="text-[11px] text-[#6a665e]">Sirve para ordenar solventes entre sí para el mismo soluto y la misma temperatura (menor valor, antes); no es un valor absoluto.</div>
      </div>
      <div className="border border-[#e2dfd5] bg-[#ffffff] overflow-x-auto">
        <table className="w-full text-left">
          <thead className="bg-[#f3f1e8] text-[#6a665e] border-b border-[#e2dfd5]">
            <tr>
              <th className="px-3 py-2 font-medium">Término de openCOSMO-RS</th>
              <th className="px-3 py-2 font-medium">Valor</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#e2dfd5] font-mono tabular-nums">
            {Object.entries(s.terminos).map(([k, v]) => (
              <tr key={k}>
                <td className="px-3 py-1.5">{k}</td>
                <td className="px-3 py-1.5">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="bg-[#ffffff] border border-[#e2dfd5] p-3 space-y-1 text-[#15130f]">
        <div>Configuración: {cfgTexto(s.configuracion)}</div>
        <div>Confórmeros (S5): {s.confórmeros}</div>
        <div>
          Motor: {s.motor.nombre} {s.motor.version} · {s.metodo}
        </div>
        <div className="text-[#6a665e]">Anillos del soluto: {s.soluto.anillos} · {s.anillos_al_motor}</div>
        <div className="text-[#6a665e]">Geometría: {s.geometria_generada_desde}</div>
      </div>
    </div>
  );
}

/** Ordenamiento de solventes: la tabla, los sin resultado, los repetidos, la validación (S6) y el dominio (S7). */
function VistaOrdenamiento({ texto, nombre }: { texto: string; nombre: string }) {
  let o: ArchivoOrdenamiento;
  try {
    o = leerArchivoOrdenamiento(texto, nombre);
  } catch (e) {
    return <Ilegible que="este ordenamiento" motivo={e instanceof Error ? e.message : String(e)} testId="ordenamiento-ilegible" />;
  }
  return (
    <div className="space-y-3 text-xs" data-testid="ordenamiento-visual">
      <div className="bg-[#ffffff] border border-[#e2dfd5] p-3 space-y-1 text-[#15130f]">
        <div>
          Soluto: <span className="font-mono">{o.soluto.nombre}</span> ({o.soluto.smiles}) · {o.temperaturaK} K
        </div>
        <div className="text-[#6a665e]">Criterio: {o.criterio}</div>
      </div>
      <div className="border border-[#e2dfd5] bg-[#ffffff] overflow-x-auto">
        <table className="w-full text-left">
          <thead className="bg-[#f3f1e8] text-[#6a665e] border-b border-[#e2dfd5]">
            <tr>
              <th className="px-3 py-2 font-medium">Puesto</th>
              <th className="px-3 py-2 font-medium">Solvente</th>
              <th className="px-3 py-2 font-medium">SMILES</th>
              <th className="px-3 py-2 font-medium">RT ln γ (kJ/mol)</th>
              <th className="px-3 py-2 font-medium">Paso</th>
              <th className="px-3 py-2 font-medium">En las tablas de referencia</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#e2dfd5]">
            {o.ordenamiento.map((f) => (
              <tr key={f.paso}>
                <td className="px-3 py-1.5 font-mono tabular-nums">{f.puesto}</td>
                <td className="px-3 py-1.5">{f.solvente}</td>
                <td className="px-3 py-1.5 font-mono">{f.smiles}</td>
                <td className="px-3 py-1.5 font-mono tabular-nums">{f.rt_ln_gamma}</td>
                <td className="px-3 py-1.5 font-mono tabular-nums">{f.paso}</td>
                <td className="px-3 py-1.5">{f.enTablasDeReferencia ? 'sí' : 'no'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {o.sinResultado.length > 0 && (
        <div className="bg-[#ffffff] border border-[#e2dfd5] p-3 space-y-1">
          <div className="text-[#6a665e]">Sin resultado (no entran al orden, sin número)</div>
          <ul className="space-y-0.5 text-[#15130f]">
            {o.sinResultado.map((x) => (
              <li key={x.paso}>
                {x.solvente} (<span className="font-mono">{x.smiles}</span>) · paso {x.paso} · {x.motivo}: {x.detalle}
              </li>
            ))}
          </ul>
        </div>
      )}
      {o.repetidos.length > 0 && (
        <div className="bg-[#ffffff] border border-[#e2dfd5] p-3 space-y-1">
          <div className="text-[#6a665e]">Repetidos (entra el paso más reciente)</div>
          <ul className="space-y-0.5 text-[#15130f]">
            {o.repetidos.map((x) => (
              <li key={x.smiles}>
                {x.solvente} (<span className="font-mono">{x.smiles}</span>): usado el paso {x.pasoUsado}; descartados{' '}
                {x.pasosDescartados.map((d) => `paso ${d.paso} (${d.rt_ln_gamma} kJ/mol)`).join(', ')}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="bg-[#ffffff] border border-[#e2dfd5] p-3 space-y-1 text-[#15130f]">
        <div className="text-[#6a665e]">Validación del método (S6): caso de referencia calculado con este motor y esta configuración</div>
        <ul className="space-y-1">
          {o.validacion.map((r) => (
            <li key={r.conjunto}>
              <span className="font-mono">{r.conjunto}</span> ({r.temperaturaK} K): Spearman {r.spearman} · Kendall {r.kendall} · n = {r.n}
              {' · '}
              {r.conversion
                ? `contra la fracción molar derivada de los valores publicados (${r.valorPublicado.unidad}): ${r.conversion.formula}; masas molares de ${r.conversion.masasMolaresCon.nombre} ${r.conversion.masasMolaresCon.version}`
                : 'contra la fracción molar publicada, sin conversión'}
              {r.peoresCasos.length > 0 && (
                <> · peores casos: {r.peoresCasos.map((p) => `${p.solvente} (${p.smiles}) experimental ${p.puestoExperimental} → calculado ${p.puestoCalculado}`).join('; ')}</>
              )}
            </li>
          ))}
        </ul>
        <div className="text-[11px] text-[#6a665e]">{o.correlacion}</div>
      </div>
      <div className="bg-[#ffffff] border border-[#e2dfd5] p-3 space-y-1 text-[#15130f]">
        <div className="text-[#6a665e]">Dominio validado (S7)</div>
        <p className="leading-relaxed">{o.dominio.texto}</p>
        {o.dominio.fueraDeDominio.length > 0 && (
          <ul className="space-y-0.5 text-[#a0523a]">
            {o.dominio.fueraDeDominio.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="bg-[#ffffff] border border-[#e2dfd5] p-3 space-y-1 text-[#15130f]">
        <div>Configuración: {cfgTexto(o.configuracion)}</div>
        <div>Confórmeros (S5): {o.conformeros}</div>
        <div>Motores: {o.motores.map((m) => `${m.nombre} ${m.version}`).join(', ')} · {o.metodo}</div>
        <div className="text-[#6a665e]">Pasos leídos: {o.entradas.map((e) => `${e.paso} (${e.salida.nombre})`).join(', ')}</div>
      </div>
    </div>
  );
}

export const FileInspector: React.FC<FileInspectorProps> = ({
  file,
  allFiles,
  target,
  onOpenCitation,
  onQuickTool,
  onBackToChat,
  onSaveCriteriaToml,
  onRepetir,
  repitiendo = false,
  onGuardarMetodo,
  onAplicarMetodo,
  aplicando = false,
}) => {
  const [tab, setTab] = useState<'visual' | 'source' | 'audit'>('visual');
  const [criteriaDraft, setCriteriaDraft] = useState('');
  const [savingCriteria, setSavingCriteria] = useState(false);
  const [copiedHash, setCopiedHash] = useState(false);
  const lineRefs = useRef<Record<number, HTMLDivElement | null>>({});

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

  useEffect(() => {
    if (file?.kind === 'criteria') setCriteriaDraft(bytesToText(file.bytes));
  }, [file?.id, file?.sha256, file?.kind]);
  const lines = useMemo(() => rawText.split(/\r?\n/), [rawText]);

  if (!file) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-[#f3f1e8] text-[#6a665e]">
        <p className="text-sm text-[#15130f]">Seleccioná un archivo del árbol izquierdo para inspeccionarlo</p>
        <p className="text-xs mt-1 max-w-md">
          Podés ver estructuras 2D, el visor molecular 3D de la molécula, descriptores, propiedades electrónicas, auditoría de contenido y el texto exacto línea por línea.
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
          </div>
        </div>
      );
    }

    // 2. 3D MOL (confórmero o geometría minimizada)
    if (file.kind === 'mol3d') {
      const parsed = parseV2000Mol(rawText);
      return (
        <div className="space-y-4">
          {file.audit.discrepancies.length > 0 && (
            <VerdictBanner verdict="rechaza" detail={file.audit.discrepancies.join(' ')} />
          )}

          <div className="h-[420px] border border-[#e2dfd5]">
            <Molecular3DViewer
              ligand={{ label: file.name, atoms: parsed.atoms, rawText, format: 'sdf' }}
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onQuickTool('minimize')}
              className="px-3 py-1.5 text-xs bg-[#ffffff] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] hover:text-[#684d5e] transition-colors"
            >
              Minimizar geometría
            </button>
            <button
              type="button"
              onClick={() => onQuickTool('electronic')}
              className="px-3 py-1.5 text-xs bg-[#ffffff] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] hover:text-[#684d5e] transition-colors"
            >
              Energías electrónicas
            </button>
          </div>
        </div>
      );
    }


    // 3. DESCRIPTORES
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

    // 4. ELECTRONIC ENERGIES (HOMO / LUMO / GAP / DIPOLE)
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

    // 5. MINDMAP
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

    // 5b. ARCHIVO DE CRITERIOS (harness): grilla de umbrales + editor que conserva comentarios
    if (file.kind === 'criteria') {
      const liveParsed = parseCriteriaToml(criteriaDraft);
      const isDirty = criteriaDraft !== rawText;
      const c = liveParsed.criteria.ionizacion;
      const gobierna = esArchivoCriteriosGobernante(file);
      const filas: Array<[string, string]> = [
        ['ionizacion.pH', String(c.pH)],
        ['ionizacion.pka_min', String(c.pka_min)],
        ['ionizacion.pka_max', String(c.pka_max)],
      ];
      return (
        <div className="space-y-4">
          <div className="bg-[#ffffff] border border-[#e2dfd5] px-4 py-3 flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#15130f]">
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#684d5e]" />
                <span>Criterios de la campaña (TOML con comentarios; cada veredicto registra su SHA-256)</span>
              </div>
              <p className="text-[11px] text-[#6a665e] leading-relaxed max-w-2xl">
                Gobiernan el interlock S1 (ionización declarada antes de calcular geometría 3D, minimización y
                propiedades electrónicas). Si el archivo no es válido, esos cálculos quedan bloqueados.
              </p>
              <div className="text-[11px] font-mono text-[#6a665e]">
                v{file.version} · hash activo: <span className="text-[#15130f]">{file.sha256}</span>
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
                title="Cargar en el editor el archivo de criterios predeterminado (no se guarda hasta que lo guardes)"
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
                      await onSaveCriteriaToml(file.id, criteriaDraft);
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

          {!gobierna && (
            <div className="border-2 border-[#a0523a] bg-[#ffffff] p-3 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
              <div className="text-[#15130f]">
                Este archivo no gobierna los veredictos: sólo gobierna {DEFAULT_CRITERIA_FILENAME}. Editarlo o
                guardarlo no cambia ningún interlock.
              </div>
            </div>
          )}

          {!liveParsed.valid && (
            <div className="border-2 border-[#a0523a] bg-[#ffffff] p-3 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold text-[#a0523a]">
                  Criterios inválidos: geometría 3D, minimización y electrónica quedan bloqueadas hasta corregirlos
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

          <div className="border border-[#e2dfd5] bg-[#ffffff] overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#f3f1e8] text-[#6a665e] border-b border-[#e2dfd5]">
                <tr>
                  <th className="px-3 py-2 font-medium">Clave</th>
                  <th className="px-3 py-2 font-medium">Valor</th>
                  <th className="px-3 py-2 font-medium">Qué control la lee</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e2dfd5]">
                {filas.map(([clave, valor]) => (
                  <tr key={clave}>
                    <td className="px-3 py-2 font-mono text-[#15130f]">{clave}</td>
                    <td className="px-3 py-2 font-mono tabular-nums text-[#15130f]">
                      {liveParsed.parsedKeys.includes(clave) ? (
                        <input
                          type="number"
                          step="0.1"
                          defaultValue={valor}
                          key={`${clave}_${valor}`}
                          aria-label={`Valor de ${clave}`}
                          onBlur={(e) => {
                            const n = Number(e.target.value);
                            if (!Number.isFinite(n) || String(n) === valor) return;
                            const [sec, k] = clave.split('.');
                            // Edita el borrador conservando los comentarios; se guarda con el botón.
                            setCriteriaDraft((d) => updateTomlKeyPreservingComments(d, sec, k, n));
                          }}
                          className="w-24 bg-[#f3f1e8] border border-[#e2dfd5] px-1.5 py-0.5 text-xs font-mono focus:outline-none focus:border-[#684d5e]"
                        />
                      ) : (
                        'falta'
                      )}
                    </td>
                    <td className="px-3 py-2 text-[#6a665e]">{CONSUMIDOR_DE_CLAVE[clave]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-[#ffffff] border border-[#e2dfd5]">
            <div className="px-3.5 py-2 border-b border-[#e2dfd5] bg-[#f3f1e8] flex items-center justify-between text-[11px] font-mono text-[#6a665e]">
              <span>
                {file.name}{' '}
                {isDirty
                  ? '· (modificado sin guardar)'
                  : gobierna
                    ? '· (es el que gobierna los veredictos)'
                    : '· (no gobierna los veredictos)'}
              </span>
              <span>{liveParsed.valid ? 'TOML válido' : `${liveParsed.errors.length} error(es)`}</span>
            </div>
            <textarea
              value={criteriaDraft}
              onChange={(e) => setCriteriaDraft(e.target.value)}
              spellCheck={false}
              rows={16}
              className="w-full p-4 bg-[#ffffff] text-[#15130f] font-mono text-xs leading-relaxed focus:outline-none resize-y"
              aria-label={`Editor de ${file.name}`}
            />
          </div>
        </div>
      );
    }

    // 5c. EXPERIMENTO (TOML): pasos, comparación contra el original y «Repetir»
    if (file.kind === 'experiment') {
      let exp: Experimento | null = null;
      let errorLectura: string | null = null;
      try {
        exp = leerExperimento(rawText, file.name);
      } catch (e) {
        errorLectura = e instanceof Error ? e.message : String(e);
      }
      if (!exp) {
        return (
          <div className="space-y-3" data-testid="experimento-ilegible">
            <div className="border border-[#a0523a] bg-[#ffffff] p-3 flex items-start gap-2 text-xs">
              <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
              <p className="text-[#15130f] leading-relaxed">
                No se puede leer este experimento, así que no se ofrece repetirlo: {errorLectura}
              </p>
            </div>
          </div>
        );
      }
      return (
        <div className="space-y-3" data-testid="experimento-visual">
          <div className="bg-[#ffffff] border border-[#e2dfd5] p-3 text-xs space-y-1">
            <div className="text-[#15130f]">
              Muestra: <span className="font-mono">{exp.muestra.nombre}</span> · origen:{' '}
              {exp.origen.tipo === 'suelto'
                ? 'pasos sueltos'
                : exp.origen.tipo === 'repeticion'
                  ? `repetición de ${exp.origen.de.nombre} (SHA-256 ${exp.origen.de.sha256.slice(0, 12)}…)`
                  : `método ${exp.origen.metodo.nombre}`}
            </div>
            {exp.constanciaR1 && (
              <div className="text-[#a0523a]">
                Se repitió con {exp.constanciaR1.diferencias.length} diferencia(s) confirmada(s) por el usuario el {exp.constanciaR1.fecha}.
              </div>
            )}
            {onRepetir && (
              <div className="pt-1 flex items-center gap-3">
                <button
                  type="button"
                  disabled={repitiendo}
                  onClick={() => onRepetir(file.id)}
                  className="px-3 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40"
                >
                  {repitiendo ? 'Repitiendo…' : 'Repetir'}
                </button>
                <span className="text-[11px] text-[#6a665e]">
                  Vuelve a correr todos los pasos en orden. Si cambió algo desde la corrida original, R1 lo lista y pide confirmación antes de correr.
                </span>
              </div>
            )}
            {onGuardarMetodo && (
              <div className="pt-1 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => onGuardarMetodo(file.id)}
                  className="px-3 py-1.5 text-xs font-medium bg-[#f3f1e8] border border-[#684d5e] text-[#684d5e] hover:bg-[#e2dfd5]"
                >
                  Guardar como método
                </button>
                <span className="text-[11px] text-[#6a665e]">
                  Guarda la receta (herramientas, entradas y parámetros), sin ionización ni resultados, para aplicarla a otra muestra.
                </span>
              </div>
            )}
          </div>
          <div className="border border-[#e2dfd5] bg-[#ffffff] overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#f3f1e8] text-[#6a665e] border-b border-[#e2dfd5]">
                <tr>
                  <th className="px-3 py-2 font-medium">Paso</th>
                  <th className="px-3 py-2 font-medium">Herramienta</th>
                  <th className="px-3 py-2 font-medium">Estado</th>
                  <th className="px-3 py-2 font-medium">Contra el original</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e2dfd5]">
                {exp.pasos.map((p, i) => {
                  const difieren = (p.comparacion ?? []).filter((c) => !c.identico);
                  return (
                    <tr key={i}>
                      <td className="px-3 py-2 font-mono tabular-nums text-[#15130f]">{i + 1}</td>
                      <td className="px-3 py-2 font-mono text-[#15130f]">{p.herramienta}</td>
                      <td className="px-3 py-2 text-[#15130f]">
                        {p.estado === 'ok' ? 'ok' : p.estado === 'bloqueado' ? 'bloqueado (sin números)' : p.estado === 'cancelado' ? 'cancelado (sin números)' : 'no corrido'}
                      </td>
                      <td className="px-3 py-2 text-[#15130f]">
                        {!p.comparacion ? (
                          <span className="text-[#6a665e]">—</span>
                        ) : difieren.length === 0 ? (
                          <span>idéntico ({p.comparacion.length} valores)</span>
                        ) : (
                          <ul className="font-mono tabular-nums space-y-0.5">
                            {p.comparacion.map((c) => (
                              <li key={c.clave} className={c.identico ? 'text-[#6a665e]' : 'text-[#a0523a]'}>
                                {c.clave}: {c.identico ? 'idéntico' : 'difiere'} · original {c.original ?? 'ausente'} · nuevo {c.nuevo ?? 'ausente'}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    // 5e. SALIDA DE SOLVATACIÓN y ORDENAMIENTO DE SOLVENTES: se leen con su lector estricto; si no pasa, no se muestra ningún número.
    if (file.kind === 'solvation') return <VistaSolvatacion texto={rawText} nombre={file.name} />;
    if (file.kind === 'solvent_order') return <VistaOrdenamiento texto={rawText} nombre={file.name} />;

    // 5d. MÉTODO (TOML): pasos y «Aplicar a…» sobre una muestra de la campaña
    if (file.kind === 'method') {
      let metodo: Metodo | null = null;
      let errorLectura: string | null = null;
      try {
        metodo = leerMetodo(rawText, file.name);
      } catch (e) {
        errorLectura = e instanceof Error ? e.message : String(e);
      }
      if (!metodo) {
        return (
          <div className="space-y-3" data-testid="metodo-ilegible">
            <div className="border border-[#a0523a] bg-[#ffffff] p-3 flex items-start gap-2 text-xs">
              <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
              <p className="text-[#15130f] leading-relaxed">
                No se puede leer este método, así que no se ofrece aplicarlo: {errorLectura}
              </p>
            </div>
          </div>
        );
      }
      return (
        <div className="space-y-3" data-testid="metodo-visual">
          <div className="bg-[#ffffff] border border-[#e2dfd5] p-3 text-xs space-y-1">
            <div className="text-[#15130f]">
              Para muestras de tipo <span className="font-mono">{metodo.tipoMuestra.join(' o ')}</span>
              {metodo.derivadoDe ? ` · derivado de ${metodo.derivadoDe.nombre} (SHA-256 ${metodo.derivadoDe.sha256.slice(0, 12)}…)` : ''}
            </div>
            {onAplicarMetodo && (
              <AplicarMetodo metodo={metodo} metodoId={file.id} allFiles={allFiles} aplicando={aplicando} onAplicar={onAplicarMetodo} />
            )}
          </div>
          <div className="border border-[#e2dfd5] bg-[#ffffff] overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#f3f1e8] text-[#6a665e] border-b border-[#e2dfd5]">
                <tr>
                  <th className="px-3 py-2 font-medium">Paso</th>
                  <th className="px-3 py-2 font-medium">Herramienta</th>
                  <th className="px-3 py-2 font-medium">Entrada</th>
                  <th className="px-3 py-2 font-medium">Parámetros</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e2dfd5]">
                {metodo.pasos.map((p, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2 font-mono tabular-nums text-[#15130f]">{i + 1}</td>
                    <td className="px-3 py-2 font-mono text-[#15130f]">{p.herramienta}</td>
                    <td className="px-3 py-2 text-[#15130f]">{p.entrada.tipo === 'muestra' ? 'la muestra' : p.entrada.tipo === 'paso' ? `salida del paso ${p.entrada.numero}` : `salidas de los pasos ${p.entrada.numeros.join(', ')}`}</td>
                    <td className="px-3 py-2 font-mono tabular-nums text-[#15130f]">
                      {Object.keys(p.parametros).length === 0
                        ? '—'
                        : Object.entries(p.parametros).map(([k, v]) => `${k} = ${String(v)}`).join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    // 6. CHM HELP MANUAL (integrated viewer + standalone HTML download)
    if (file.kind === 'help_manual') {
      return <ChmHelpViewer onDownloadHtml={handleDownloadExactBytes} />;
    }

    // 7. NOTEBOOK DOC / MARKDOWN / RAW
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
                      ? 'Archivo precargado del entorno'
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

            {file.lineageNotes && file.lineageNotes.length > 0 && (
              <div className="bg-[#ffffff] border border-[#e2dfd5] p-4 space-y-2 text-xs">
                <div className="font-semibold text-[#15130f]">Notas de linaje</div>
                <ul className="space-y-1 text-[#15130f]">
                  {file.lineageNotes.map((note, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="text-[#684d5e]">•</span>
                      <span>{note}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
