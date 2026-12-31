/**
 * Conversión de un ligando 3D a PDBQT con Open Babel (WebAssembly).
 *
 * Open Babel es GPL-2.0: corre en su propio worker clásico
 * (`public/lib/openbabel/obabel-worker.js`), que se sirve tal cual desde la app
 * y nunca pasa por el empaquetador. Este módulo NO importa símbolos de Open
 * Babel: sólo cruza texto (molfile y pH hacia adentro, PDBQT y mensajes de error
 * hacia afuera). Ver LICENCIAS.md.
 *
 * Todo fallo sale como `EngineError('obabel', ...)`; no hay método sustituto.
 */
import { EngineError } from './errors';
import type { Geometry3D } from './ocl3d';

/**
 * Etiqueta de cargas de los PDBQT: una sola palabra porque `provenance.ts` la lee
 * con `[A-Za-z0-9_-]+`. Etiqueta elegida por la persona responsable del proyecto el
 * 31-dic-2026; el token anterior era `OpenBabel-percibidas`. La etiqueta NO viaja sin
 * `PDBQT_CHARGE_MODEL_DESCRIPCION` (ver `gasteigerEquality` en
 * tests/fixtures/obabel-referencia.json).
 */
export const PDBQT_CHARGE_MODEL = 'Gasteiger' as const;

/** Advertencia que acompaña a la etiqueta, en lo que se midió y nada más. */
export const PDBQT_CHARGE_MODEL_DESCRIPCION =
  'Son las cargas parciales que Open Babel (compilación WebAssembly que viaja con la app) percibe al escribir el PDBQT. ' +
  'En moléculas neutras son idénticas al modelo Gasteiger de Open Babel; en iones incorporan la carga formal y difieren de la ' +
  'salida de ese modelo (hasta 0,31 e medidos en el anión del ibuprofeno). Se contrastaron átomo por átomo contra Open Babel 3.1.0 nativo.';

export type PdbqtResult = {
  /** Texto PDBQT tal como lo devuelve Open Babel (sin los REMARK del harness). */
  pdbqt: string;
  /** Suma de la columna de cargas parciales. */
  totalCharge: number;
  /** Valor de la línea TORSDOF. */
  nTorsions: number;
};

export type PdbqtOptions = {
  /** Cancela el cálculo (termina el worker). */
  signal?: AbortSignal;
};

type Respuesta = { id: number; ok: true; pdbqt: string } | { id: number; ok: false; cause: string };

let worker: Worker | null = null;
let siguienteId = 0;
const pendientes = new Map<number, { ok: (t: string) => void; fail: (e: EngineError) => void }>();

function matarWorker(causa: string) {
  worker?.terminate();
  worker = null;
  const error = new EngineError('obabel', causa);
  for (const p of pendientes.values()) p.fail(error);
  pendientes.clear();
}

function obtenerWorker(): Worker {
  if (worker) return worker;
  // Script clásico servido por la app, fuera del empaquetador (ver cabecera).
  const w = new Worker(`${import.meta.env.BASE_URL}lib/openbabel/obabel-worker.js`);
  w.onmessage = (ev: MessageEvent<Respuesta>) => {
    const p = pendientes.get(ev.data.id);
    if (!p) return;
    pendientes.delete(ev.data.id);
    if (ev.data.ok) p.ok(ev.data.pdbqt);
    else p.fail(new EngineError('obabel', ev.data.cause));
  };
  w.onerror = (ev) => matarWorker(`El worker de Open Babel falló: ${ev.message || 'no se pudo cargar'}`);
  worker = w;
  return w;
}

function enWorker(molfile: string, ph: number, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    let w: Worker;
    try {
      w = obtenerWorker();
    } catch (e) {
      reject(new EngineError('obabel', `No se pudo crear el worker de Open Babel: ${e instanceof Error ? e.message : String(e)}`));
      return;
    }
    const id = siguienteId++;
    const alAbortar = () => matarWorker('Preparación de PDBQT cancelada.');
    signal?.addEventListener('abort', alAbortar, { once: true });
    pendientes.set(id, {
      ok: (t) => {
        signal?.removeEventListener('abort', alAbortar);
        resolve(t);
      },
      fail: (e) => {
        signal?.removeEventListener('abort', alAbortar);
        reject(e);
      },
    });
    w.postMessage({ id, molfile, ph });
  });
}

/** Lee las cargas y el TORSDOF de un PDBQT; null si le falta ROOT, ENDROOT, TORSDOF o átomos. */
export function leerPdbqt(texto: string): { totalCharge: number; nTorsions: number; nAtoms: number } | null {
  let totalCharge = 0;
  let nAtoms = 0;
  for (const linea of texto.split(/\r?\n/)) {
    if (!/^(ATOM|HETATM)/.test(linea)) continue;
    const t = linea.trim().split(/\s+/);
    const q = Number(t[t.length - 2]);
    if (!Number.isFinite(q)) return null;
    totalCharge += q;
    nAtoms++;
  }
  const tors = texto.match(/^TORSDOF\s+(\d+)/m);
  if (nAtoms === 0 || !tors || !/^ROOT\s*$/m.test(texto) || !/^ENDROOT\s*$/m.test(texto)) return null;
  return { totalCharge, nTorsions: Number(tors[1]), nAtoms };
}

/**
 * PDBQT con árbol de torsiones y cargas de Open Babel, protonando a `ph`
 * (`AddHydrogens(polaronly=false, correctForPH=true, ph)`). Entra el molfile
 * 3D de `g`; los hidrógenos del molfile se rehacen según el pH.
 */
export async function ligandToPdbqt(g: Geometry3D, ph: number, opts: PdbqtOptions = {}): Promise<PdbqtResult> {
  if (opts.signal?.aborted) throw new EngineError('obabel', 'Preparación de PDBQT cancelada.');
  if (!Number.isFinite(ph)) throw new EngineError('obabel', `El pH «${ph}» no es un número.`);
  if (!g.molfile.trim()) throw new EngineError('obabel', 'No se pudo leer una estructura: el molfile está vacío.');
  if (typeof Worker === 'undefined') {
    throw new EngineError('obabel', 'Este entorno no tiene Web Workers: Open Babel sólo corre en el navegador.');
  }
  const pdbqt = await enWorker(g.molfile, ph, opts.signal);
  const leido = pdbqt ? leerPdbqt(pdbqt) : null;
  if (!leido) {
    throw new EngineError(
      'obabel',
      'Open Babel no devolvió un PDBQT válido (sin átomos, ROOT, ENDROOT o TORSDOF): el molfile no se pudo interpretar.',
    );
  }
  return { pdbqt, totalCharge: Number(leido.totalCharge.toFixed(3)), nTorsions: leido.nTorsions };
}
