/**
 * GFN2-xTB con occjs: punto simple sobre una geometría (la versión instalada
 * sale de `MOTORES` en `versiones.ts`, no se escribe acá).
 *
 * Adaptador de un solo motor: no conoce la interfaz gráfica. En el navegador
 * corre en `xtb.worker.ts` (fuera del hilo principal, cancelable); en Node
 * (tests) corre directo. Todo fallo sale como `EngineError('xtb', ...)`.
 */
import { EngineError } from './errors';
import type { Geometry3D } from './ocl3d';
import { calcularGfn2 } from './xtb-core';
import { MOTORES } from './versiones';

/** Única definición de la etiqueta: el resto del código la importa de acá. */
export const XTB_METHOD = `GFN2-xTB (occjs ${MOTORES.occjs.version})`;

export type Gfn2Result = {
  /** Energía total, Eh. */
  energyHartree: number;
  /** eV. NaN si el SCF no convergió. */
  homoEv: number;
  /** eV. NaN si el SCF no convergió. */
  lumoEv: number;
  /** eV. NaN si el SCF no convergió. */
  gapEv: number;
  /** Debye. NaN si el SCF no convergió. */
  dipoleDebye: number;
  converged: boolean;
  iterations: number;
  /** Carga total que se le pasó a xTB (`Geometry3D.formalCharge`). */
  charge: number;
  method: typeof XTB_METHOD;
};

export type Gfn2Options = {
  /** Cancela el cálculo (en el navegador termina el worker). */
  signal?: AbortSignal;
};

type Respuesta =
  | { id: number; ok: true; result: Omit<Gfn2Result, 'method'> }
  | { id: number; ok: false; cause: string };

let worker: Worker | null = null;
let siguienteId = 0;
const pendientes = new Map<number, { ok: (r: Omit<Gfn2Result, 'method'>) => void; fail: (e: EngineError) => void }>();

function matarWorker(causa: string) {
  worker?.terminate();
  worker = null;
  const error = new EngineError('xtb', causa);
  for (const p of pendientes.values()) p.fail(error);
  pendientes.clear();
}

function obtenerWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./xtb.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (ev: MessageEvent<Respuesta>) => {
    const p = pendientes.get(ev.data.id);
    if (!p) return;
    pendientes.delete(ev.data.id);
    if (ev.data.ok) p.ok(ev.data.result);
    else p.fail(new EngineError('xtb', ev.data.cause));
  };
  w.onerror = (ev) => matarWorker(`El worker de GFN2-xTB falló: ${ev.message || 'error al cargarlo'}`);
  worker = w;
  return w;
}

function enNavegador(): boolean {
  return typeof window !== 'undefined' && typeof Worker !== 'undefined';
}

function enWorker(g: Geometry3D, signal?: AbortSignal): Promise<Omit<Gfn2Result, 'method'>> {
  return new Promise((resolve, reject) => {
    let w: Worker;
    try {
      w = obtenerWorker();
    } catch (e) {
      reject(new EngineError('xtb', `No se pudo crear el worker de GFN2-xTB: ${e instanceof Error ? e.message : String(e)}`));
      return;
    }
    const id = siguienteId++;
    const alAbortar = () => matarWorker('Cálculo GFN2-xTB cancelado.');
    signal?.addEventListener('abort', alAbortar, { once: true });
    pendientes.set(id, {
      ok: (r) => {
        signal?.removeEventListener('abort', alAbortar);
        resolve(r);
      },
      fail: (e) => {
        signal?.removeEventListener('abort', alAbortar);
        reject(e);
      },
    });
    w.postMessage({ id, geometry: g });
  });
}

/** Punto simple GFN2-xTB. La carga sale de `g.formalCharge`. */
export async function gfn2SinglePoint(g: Geometry3D, opts: Gfn2Options = {}): Promise<Gfn2Result> {
  if (opts.signal?.aborted) throw new EngineError('xtb', 'Cálculo GFN2-xTB cancelado.');
  const r = enNavegador() ? await enWorker(g, opts.signal) : await calcularGfn2(g);
  return { ...r, method: XTB_METHOD };
}
