import type { Campaign, WorkspaceFile } from '../../types/workspace';
import type { PasoRegistrado } from './formato';
import { fusionarRegistro, registrarPaso } from './registro';

// Cola de registro de pasos, sin React. `registrarPaso` es asíncrono (SHA-256) y
// un actualizador de estado no puede esperar: el experimento se calcula antes, a
// partir de la campaña VIGENTE (no de la captura de un cierre, que en el chat
// queda vieja), y las tareas se encolan para que dos pasos seguidos no partan del
// mismo estado y creen dos experimentos o se pisen.

export type Aplicar = (c: Campaign) => Campaign;

export interface CampanaVigente {
  /** La campaña tal como está ahora (incluye lo ya escrito por tareas anteriores de la cola). */
  leer(campaignId: string): Campaign | undefined;
  /** Refleja `aplicar` en la copia vigente, de forma síncrona, antes de que la interfaz aplique el estado. */
  escribir(campaignId: string, aplicar: Aplicar): void;
}

export interface ColaRegistro {
  /**
   * Graba el paso y llama a `aplicarAlEstado` (una sola vez, síncrono con la
   * escritura de la copia vigente) con lo que hay que aplicar a la campaña. La
   * promesa devuelta rechaza si grabar falla; la cola sigue con la tarea siguiente.
   */
  grabar(
    campaignId: string,
    entrada: WorkspaceFile,
    registro: PasoRegistrado,
    salida: WorkspaceFile | undefined,
    aplicarAlEstado: (aplicar: Aplicar) => void
  ): Promise<void>;
  /**
   * Aplica el resultado de una operación que ya se calculó fuera de la cola (una
   * repetición: salidas, experimento nuevo y su huella) en UN solo cambio de estado,
   * por la misma vía serializada que `grabar`. `antes` es la campaña de la que partió
   * el cálculo; sólo se aplica lo que cambió respecto de ella, sobre la campaña vigente.
   */
  aplicar(
    campaignId: string,
    antes: Pick<Campaign, 'files' | 'experimentosEscritos'>,
    despues: Pick<Campaign, 'files' | 'experimentosEscritos'>,
    aplicarAlEstado: (aplicar: Aplicar) => void
  ): Promise<void>;
}

export function crearColaRegistro(
  vigente: CampanaVigente,
  opciones: { registrar?: typeof registrarPaso; ahora?: () => string } = {}
): ColaRegistro {
  const registrar = opciones.registrar ?? registrarPaso;
  const ahora = opciones.ahora ?? (() => new Date().toISOString());
  let cola: Promise<void> = Promise.resolve();
  return {
    grabar(campaignId, entrada, registro, salida, aplicarAlEstado) {
      const tarea = cola.then(async () => {
        const actual = vigente.leer(campaignId);
        if (!actual) throw new Error('No se encontró la campaña donde registrar el paso.');
        const antes = { files: actual.files, experimentosEscritos: actual.experimentosEscritos };
        const despues = await registrar(antes, entrada, registro, ahora());
        const aplicar: Aplicar = (c) => {
          const fusionada = fusionarRegistro(c, antes, despues);
          return salida && !fusionada.files.some((f) => f.id === salida.id)
            ? { ...fusionada, files: [...fusionada.files, salida] }
            : fusionada;
        };
        vigente.escribir(campaignId, aplicar);
        aplicarAlEstado(aplicar);
      });
      cola = tarea.catch(() => undefined);
      return tarea;
    },
    aplicar(campaignId, antes, despues, aplicarAlEstado) {
      const tarea = cola.then(() => {
        if (!vigente.leer(campaignId)) throw new Error('No se encontró la campaña donde aplicar el resultado.');
        const aplicar: Aplicar = (c) => fusionarRegistro(c, antes, despues);
        vigente.escribir(campaignId, aplicar);
        aplicarAlEstado(aplicar);
      });
      cola = tarea.catch(() => undefined);
      return tarea;
    },
  };
}

/** Aviso que queda en el linaje y se le muestra al usuario cuando un paso bloqueado no se pudo grabar. */
export function avisoDeBloqueoNoGrabado(e: unknown): string {
  const motivo = e instanceof Error ? e.message : String(e);
  return `AVISO: el intento bloqueado NO quedó grabado en el experimento de su muestra: ${motivo}`;
}

/**
 * Graba un paso bloqueado. Devuelve `{ grabado: true }` si `aplicarAlEstado` ya
 * se llamó, o `{ grabado: false, aviso }` si grabar falló: el llamador debe dejar
 * el aviso en el linaje y mostrárselo al usuario, nunca sólo en la consola.
 */
export async function grabarBloqueo(
  cola: ColaRegistro,
  campaignId: string,
  entrada: WorkspaceFile,
  registro: PasoRegistrado,
  aplicarAlEstado: (aplicar: Aplicar) => void
): Promise<{ grabado: true } | { grabado: false; aviso: string }> {
  try {
    await cola.grabar(campaignId, entrada, registro, undefined, aplicarAlEstado);
    return { grabado: true };
  } catch (e) {
    return { grabado: false, aviso: avisoDeBloqueoNoGrabado(e) };
  }
}
