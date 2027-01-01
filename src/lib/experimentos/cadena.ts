import { parametrosEfectivos } from '../../engines/parametros';
import type { Campaign, FileKind, WorkspaceFile } from '../../types/workspace';
import { auditFileContent, computeSha256, textToBytes } from '../provenance';
import { clavesUsadas, ejecutarPaso, esImplementada, MOTORES_POR_HERRAMIENTA, motivoNoImplementada, PasoBloqueado, tiposAdmitidos } from './ejecutor';
import {
  ErrorDeFormato,
  leerExperimento,
  serializarExperimento,
  type ArchivoRef,
  type Experimento,
  type IdHerramienta,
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

const KIND_DE_SALIDA: Record<IdHerramienta, FileKind> = {
  descriptors: 'descriptors',
  geometry_3d: 'mol3d',
  minimize: 'mol3d',
  electronic: 'electronic',
  solvation: 'solvation',
  solvent_order: 'solvent_order',
};

/**
 * Verifica TODA la cadena antes de correr nada: la entrada de cada paso es de un
 * tipo que su herramienta admite y los parámetros escritos son exactamente los que
 * el motor usa con esa entrada (ni uno de más ni uno de menos: un valor por defecto
 * silencioso sería una afirmación falsa sobre lo que se corrió). El tipo de la
 * entrada es el de la muestra o el de la salida del paso anterior que la provee.
 * `falla` arma el error del que llama (método o experimento) con número de paso.
 */
export function verificarCadena(
  pasos: PasoMetodo[],
  tipoMuestra: FileKind,
  falla: (paso: number, motivo: string) => Error,
  muestraNoAdmitida: (herramienta: IdHerramienta, tipo: string) => Error
): void {
  pasos.forEach((p, i) => {
    // Una herramienta que el formato conoce pero que todavía no corre rechaza la cadena entera antes de correr nada.
    if (!esImplementada(p.herramienta)) throw falla(i + 1, motivoNoImplementada(p.herramienta));
    // `pasos` (la lista de un ordenamiento) sólo existe en `solvent_order`, que no llega hasta acá.
    if (p.entrada.tipo === 'pasos') throw falla(i + 1, `«${p.herramienta}» no admite una lista de pasos como entrada.`);
    const kind = p.entrada.tipo === 'muestra' ? tipoMuestra : KIND_DE_SALIDA[pasos[p.entrada.numero - 1].herramienta];
    if (!(tiposAdmitidos(p.herramienta) as string[]).includes(kind)) {
      if (p.entrada.tipo === 'muestra') throw muestraNoAdmitida(p.herramienta, kind);
      throw falla(i + 1, `«${p.herramienta}» parte de la salida del paso ${p.entrada.numero} (${kind}) y sólo admite ${tiposAdmitidos(p.herramienta).join(', ')}.`);
    }
    const usadas: string[] = clavesUsadas(p.herramienta, kind);
    const escritas = Object.entries(p.parametros).filter(([, v]) => v !== undefined).map(([k]) => k);
    for (const clave of escritas) {
      if (!usadas.includes(clave)) {
        throw falla(
          i + 1,
          `el parámetro «${clave}» no lo usa «${p.herramienta}» con una entrada ${kind}${usadas.length ? ` (usa: ${usadas.join(', ')})` : ' (no usa ninguno)'}; sacalo.`
        );
      }
    }
    for (const clave of usadas) {
      if (!escritas.includes(clave)) {
        throw falla(i + 1, `falta el parámetro «${clave}» que «${p.herramienta}» usa con una entrada ${kind}; no hay valores por defecto: escribilo.`);
      }
    }
    try {
      parametrosEfectivos(p.parametros, p.herramienta);
    } catch (e) {
      throw falla(i + 1, e instanceof Error ? e.message : String(e));
    }
  });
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
    // Defensa en profundidad: `verificarCadena` ya rechaza estas herramientas antes de correr; acá ni un paso se omite en silencio.
    if (!esImplementada(original.herramienta)) throw new Error(`Paso ${i + 1}: ${motivoNoImplementada(original.herramienta)}`);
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
    if (original.entrada.tipo === 'pasos') throw new Error(`Paso ${i + 1}: «${original.herramienta}» no admite una lista de pasos como entrada.`);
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
