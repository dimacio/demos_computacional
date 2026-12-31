import type { Campaign, WorkspaceFile } from '../../types/workspace';
import { auditFileContent, computeSha256, textToBytes } from '../provenance';
import { ejecutarPaso, MOTORES_POR_HERRAMIENTA, PasoBloqueado } from './ejecutor';
import {
  ErrorDeFormato,
  leerExperimento,
  serializarExperimento,
  type ArchivoRef,
  type Experimento,
  type PasoMetodo,
  type PasoRegistrado,
} from './formato';

// Lo que comparten repetir un experimento y aplicar un método: correr una cadena
// de pasos (resolver la entrada de cada uno, correrlo por `ejecutarPaso`, detenerse
// en un bloqueo y marcar el resto `no_corrido`) y grabar el experimento cerrado que
// resulta. Interno: sólo lo importan `repeticion.ts` y, por él, la interfaz.

export type CampanaCadena = Pick<Campaign, 'files' | 'experimentosEscritos'>;

/** Número `k` más chico tal que ningún archivo tiene ya `${marca}${k}.` en el nombre. */
export function numeroLibre(files: WorkspaceFile[], marca: string): number {
  for (let k = 1; ; k++) if (!files.some((f) => f.name.includes(`${marca}${k}.`))) return k;
}

export function idNuevo(prefijo: string): string {
  return `${prefijo}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export interface OpcionesCadena {
  pasos: PasoMetodo[];
  muestra: WorkspaceFile;
  files: WorkspaceFile[];
  /** Referencia de criterios que lleva el paso `i` (0-based) si queda `no_corrido`. */
  criteriosDelPaso: (i: number) => ArchivoRef;
  sufijo: string;
  /** Para `toolLabel` y la nota de linaje de cada salida. */
  etiqueta: (herramienta: PasoMetodo['herramienta']) => string;
  notaDeLinaje: (i: number, paso: PasoMetodo) => string;
  /** Se llama con el registro `ok` de cada paso, antes de guardarlo (la repetición compara acá con el original). */
  alTerminarPaso?: (i: number, registro: PasoRegistrado) => void;
  signal?: AbortSignal;
  ahora: string;
}

export async function correrCadena(o: OpcionesCadena): Promise<{ files: WorkspaceFile[]; pasos: PasoRegistrado[]; detenidoEn?: number }> {
  let files = o.files;
  const salidas: Array<WorkspaceFile | undefined> = [];
  const pasos: PasoRegistrado[] = [];
  let detenidoEn: number | undefined;

  for (const [i, original] of o.pasos.entries()) {
    o.signal?.throwIfAborted();
    const noCorrido = (): PasoRegistrado => ({
      herramienta: original.herramienta,
      entrada: original.entrada,
      parametros: original.parametros,
      estado: 'no_corrido',
      fecha: o.ahora,
      motores: MOTORES_POR_HERRAMIENTA[original.herramienta],
      criterios: o.criteriosDelPaso(i),
      veredictos: [],
    });
    if (detenidoEn !== undefined) {
      pasos.push(noCorrido());
      salidas.push(undefined);
      continue;
    }
    // La entrada es la muestra o la salida NUEVA del paso N de esta cadena; si ese paso no dejó salida, éste no corre.
    const entrada = original.entrada.tipo === 'muestra' ? o.muestra : salidas[original.entrada.numero - 1];
    if (!entrada) {
      pasos.push(noCorrido());
      salidas.push(undefined);
      continue;
    }
    try {
      const r = await ejecutarPaso(original.herramienta, entrada, original.entrada, {
        files,
        parametros: original.parametros,
        signal: o.signal,
        ahora: o.ahora,
        sufijo: o.sufijo,
      });
      const bytes = r.archivo.bytes;
      const salida: WorkspaceFile = {
        id: idNuevo('f'),
        name: r.archivo.nombre,
        kind: r.archivo.kind,
        bytes,
        byteLength: bytes.byteLength,
        sha256: r.registro.salida!.sha256,
        createdAt: o.ahora,
        version: 1,
        origin: { type: 'generated', toolId: original.herramienta, toolLabel: o.etiqueta(original.herramienta), parentFileIds: [entrada.id] },
        audit: auditFileContent(r.archivo.nombre, r.archivo.kind, bytes),
        selectedForContext: true,
        lineageNotes: [o.notaDeLinaje(i, original)],
      };
      o.alTerminarPaso?.(i, r.registro);
      pasos.push(r.registro);
      salidas.push(salida);
      files = [...files, salida];
    } catch (e) {
      if (!(e instanceof PasoBloqueado)) throw e;
      pasos.push(e.registro);
      salidas.push(undefined);
      detenidoEn = i + 1;
    }
  }
  return { files, pasos, ...(detenidoEn !== undefined ? { detenidoEn } : {}) };
}

/**
 * Serializa el experimento nuevo, comprueba que se puede leer de vuelta y lo agrega
 * al árbol con su huella en `experimentosEscritos`. Devuelve la campaña nueva.
 */
export async function grabarExperimentoCerrado(o: {
  nuevo: Experimento;
  nombre: string;
  campana: CampanaCadena;
  files: WorkspaceFile[];
  toolLabel: string;
  padreId: string;
  lineageNotes: string[];
  mensajeDeFallo: string;
  ahora: string;
}): Promise<{ campana: CampanaCadena; experimento: WorkspaceFile }> {
  const texto = serializarExperimento(o.nuevo);
  try {
    leerExperimento(texto, o.nombre);
  } catch (e) {
    if (e instanceof ErrorDeFormato) throw new Error(`${o.mensajeDeFallo} ${o.nombre}: el experimento resultante no se puede leer (${e.message})`);
    throw e;
  }
  const bytes = textToBytes(texto);
  const sha256 = await computeSha256(bytes);
  const archivo: WorkspaceFile = {
    id: idNuevo('f_experimento'),
    name: o.nombre,
    kind: 'experiment',
    bytes,
    byteLength: bytes.byteLength,
    sha256,
    createdAt: o.ahora,
    version: 1,
    origin: { type: 'generated', toolLabel: o.toolLabel, parentFileIds: [o.padreId] },
    audit: auditFileContent(o.nombre, 'experiment', bytes),
    selectedForContext: false,
    lineageNotes: o.lineageNotes,
  };
  const escritos = o.campana.experimentosEscritos ?? [];
  return {
    campana: { files: [...o.files, archivo], experimentosEscritos: escritos.includes(sha256) ? escritos : [...escritos, sha256] },
    experimento: archivo,
  };
}
