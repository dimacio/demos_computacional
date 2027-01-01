/**
 * openCOSMO-RS con occjs: energía libre de solvatación de un soluto en un
 * solvente dado por su geometría (la versión instalada sale de `MOTORES` en
 * `versiones.ts`, no se escribe acá).
 *
 * Adaptador de un solo motor: no conoce la interfaz gráfica. En el navegador
 * cada cálculo corre en un worker NUEVO (`cosmors.worker.ts`), que se termina al
 * responder o al cancelar; en Node (tests) corre directo. Todo fallo sale como
 * `EngineError('cosmors', ...)`; un cálculo cancelado rechaza con
 * `cancelado: true` y no deja ningún número.
 */
import { EngineError } from './errors';
import { calcularCosmoRs, CONFIGURACION_COSMORS, type EntradaCosmoRs, type TerminosCosmoRs } from './cosmors-core';
import { MOTORES } from './versiones';

export { calcularCosmoRs, CONFIGURACION_COSMORS, type EntradaCosmoRs, type TerminosCosmoRs };

/** Única definición de la etiqueta: el resto del código la importa de acá. */
export const COSMORS_METHOD = `openCOSMO-RS 24a (occjs ${MOTORES.occjs.version}; ${CONFIGURACION_COSMORS.metodo}/${CONFIGURACION_COSMORS.base})`;

export type CosmoRsOptions = {
  /** Cancela el cálculo (en el navegador termina el worker). */
  signal?: AbortSignal;
};

type Respuesta = { ok: true; result: TerminosCosmoRs } | { ok: false; cause: string; noConvergio: boolean };

const CANCELADO = 'cálculo cancelado';
const cancelado = () => new EngineError('cosmors', CANCELADO, { cancelado: true });

function enNavegador(): boolean {
  return typeof window !== 'undefined' && typeof Worker !== 'undefined';
}

function enWorkerNuevo(e: EntradaCosmoRs, signal?: AbortSignal): Promise<TerminosCosmoRs> {
  return new Promise((resolve, reject) => {
    let w: Worker;
    try {
      w = new Worker(new URL('./cosmors.worker.ts', import.meta.url), { type: 'module' });
    } catch (x) {
      reject(new EngineError('cosmors', `No se pudo crear el worker de openCOSMO-RS: ${x instanceof Error ? x.message : String(x)}`));
      return;
    }
    let terminado = false;
    const terminar = () => {
      if (terminado) return false;
      terminado = true;
      signal?.removeEventListener('abort', alAbortar);
      w.terminate();
      return true;
    };
    function alAbortar() {
      if (terminar()) reject(cancelado());
    }
    signal?.addEventListener('abort', alAbortar, { once: true });
    w.onmessage = (ev: MessageEvent<Respuesta>) => {
      if (!terminar()) return;
      if (ev.data.ok) resolve(ev.data.result);
      else reject(new EngineError('cosmors', ev.data.cause, { noConvergio: ev.data.noConvergio }));
    };
    w.onerror = (ev) => {
      if (terminar()) reject(new EngineError('cosmors', `El worker de openCOSMO-RS falló: ${ev.message || 'error al cargarlo'}`));
    };
    w.postMessage(e);
  });
}

/** Energía libre de solvatación openCOSMO-RS con la configuración fija `CONFIGURACION_COSMORS`. */
export async function cosmoRs(e: EntradaCosmoRs, opts: CosmoRsOptions = {}): Promise<TerminosCosmoRs> {
  const signal = opts.signal;
  if (signal?.aborted) throw cancelado();
  if (enNavegador()) return enWorkerNuevo(e, signal);
  // Fuera del navegador el núcleo corre en este hilo y no se puede interrumpir:
  // si la señal se abortó mientras corría, el resultado (o el error) se descarta.
  let terminos: TerminosCosmoRs;
  try {
    terminos = await calcularCosmoRs(e);
  } catch (x) {
    if (signal?.aborted) throw cancelado();
    throw x;
  }
  if (signal?.aborted) throw cancelado();
  return terminos;
}
