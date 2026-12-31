import type { Campaign, WorkspaceFile } from '../../types/workspace';
import type { PasoRegistrado } from './formato';
import { ConflictoDeRegistro, fusionarRegistro, registrarPaso } from './registro';

// Cola de registro de pasos, sin React. `registrarPaso` es asíncrono (SHA-256) y
// un actualizador de estado no puede esperar: el experimento se calcula antes, a
// partir de la campaña VIGENTE (no de la captura de un cierre, que en el chat
// queda vieja), y las tareas se encolan para que dos pasos seguidos no partan del
// mismo estado y creen dos experimentos o se pisen.
//
// La copia vigente puede quedar vieja un momento (en la app, el efecto que copia el
// estado de React a `campaignsRef` puede volver a poner un estado anterior a la
// última escritura). Por eso la cola no confía sólo en `leer()` para los
// experimentos que ella misma escribió: recuerda, por campaña, la última versión de
// cada uno y las huellas que agregó, y antes de calcular el paso siguiente las
// reconcilia con lo que lee (ver `reconciliar`). Ningún paso se pierde porque la
// referencia esté vieja, y ningún experimento aparece dos veces.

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

/** Lo que la cola escribió en una campaña: la última versión de cada experimento (por id) y sus huellas. */
interface Memoria {
  archivos: Map<string, WorkspaceFile>;
  huellas: Set<string>;
}

type CampanaRegistro = Pick<Campaign, 'files' | 'experimentosEscritos'>;

/**
 * La campaña que se lee, con lo que la cola escribió y la lectura todavía no trae.
 * Un experimento que la cola escribió y falta en `c` vuelve sólo si su huella
 * tampoco está en `c` (la lectura es anterior a esa escritura); si la huella está y
 * el archivo no, el usuario lo borró y no se resucita. Si `c` trae una versión más
 * vieja del mismo archivo, se toma la de la cola. Las huellas son la unión.
 */
export function reconciliar<T extends CampanaRegistro>(c: T, memoria: Memoria | undefined): T {
  if (!memoria) return c;
  const huellas = c.experimentosEscritos ?? [];
  let files = c.files;
  for (const [id, propio] of memoria.archivos) {
    const leido = files.find((f) => f.id === id);
    if (!leido) {
      if (!huellas.includes(propio.sha256)) files = [...files, propio];
    } else if (leido.version < propio.version) {
      files = files.map((f) => (f.id === id ? propio : f));
    }
  }
  const faltan = [...memoria.huellas].filter((h) => !huellas.includes(h));
  if (files === c.files && faltan.length === 0) return c;
  return { ...c, files, experimentosEscritos: [...huellas, ...faltan] };
}

export function crearColaRegistro(
  vigente: CampanaVigente,
  opciones: { registrar?: typeof registrarPaso; ahora?: () => string } = {}
): ColaRegistro {
  const registrar = opciones.registrar ?? registrarPaso;
  const ahora = opciones.ahora ?? (() => new Date().toISOString());
  let cola: Promise<void> = Promise.resolve();
  const memorias = new Map<string, Memoria>();
  return {
    grabar(campaignId, entrada, registro, salida, aplicarAlEstado) {
      const tarea = cola.then(async () => {
        const leida = vigente.leer(campaignId);
        if (!leida) throw new Error('No se encontró la campaña donde registrar el paso.');
        const memoria = memorias.get(campaignId);
        // Experimentos que la cola escribió, cuya huella ya está en la lectura y el archivo no: el usuario los borró; se olvidan.
        if (memoria) {
          for (const [id, f] of memoria.archivos) {
            if (!leida.files.some((g) => g.id === id) && (leida.experimentosEscritos ?? []).includes(f.sha256)) memoria.archivos.delete(id);
          }
        }
        // Copia fija de lo que la cola sabía al empezar: los actualizadores se aplican después, cuando la memoria ya cambió.
        const sabido: Memoria | undefined = memoria && { archivos: new Map(memoria.archivos), huellas: new Set(memoria.huellas) };
        const actual = reconciliar(leida, sabido);
        const antes = { files: actual.files, experimentosEscritos: actual.experimentosEscritos };
        // El paso registra el nombre final de su salida en el árbol (puede haber tomado un sufijo `_v2`); el hash es el mismo.
        let paso = registro;
        if (salida) {
          if (!registro.salida || registro.salida.sha256 !== salida.sha256) {
            throw new Error(
              `No se grabó el paso: el archivo de salida «${salida.name}» no es el que registró el paso («${registro.salida?.nombre ?? 'sin salida'}»; otro SHA-256).`
            );
          }
          paso = { ...registro, salida: { ...registro.salida, nombre: salida.name } };
        }
        const despues = await registrar(antes, entrada, paso, ahora());
        const conSalida = (c: Campaign): Campaign =>
          salida && !c.files.some((f) => f.id === salida.id) ? { ...c, files: [...c.files, salida] } : c;
        const aplicar: Aplicar = (c) => conSalida(fusionarRegistro(reconciliar(c, sabido), antes, despues));
        // En la copia vigente un conflicto rechaza la grabación (el llamador lo muestra como aviso) antes de tocar el estado.
        vigente.escribir(campaignId, aplicar);
        const nueva: Memoria = memoria ?? { archivos: new Map(), huellas: new Set() };
        const previos = new Map(antes.files.map((f) => [f.id, f]));
        for (const f of despues.files) if (f.kind === 'experiment' && previos.get(f.id) !== f) nueva.archivos.set(f.id, f);
        for (const h of despues.experimentosEscritos ?? []) nueva.huellas.add(h);
        memorias.set(campaignId, nueva);
        // En el estado de la interfaz un actualizador no debe tirar: ante un conflicto (que la copia vigente ya habría
        // rechazado) no se pisa nada y sólo se agrega la salida.
        aplicarAlEstado((c) => {
          try {
            return aplicar(c);
          } catch (e) {
            if (e instanceof ConflictoDeRegistro) return conSalida(c);
            throw e;
          }
        });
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
