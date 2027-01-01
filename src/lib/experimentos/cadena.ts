import { parametrosEfectivos } from '../../engines/parametros';
import type { Campaign, FileKind, WorkspaceFile } from '../../types/workspace';
import { auditFileContent, computeSha256, textToBytes } from '../provenance';
import { smilesCanonico } from '../solvatacion/referencia';
import {
  clavesUsadas,
  ejecutarPaso,
  leerSolvente,
  MOTORES_POR_HERRAMIENTA,
  nombreSalidaSolvatacion,
  motivoTipoNoAdmitido,
  PasoBloqueado,
  PasoCancelado,
  tiposAdmitidos,
} from './ejecutor';
import {
  ErrorDeFormato,
  leerExperimento,
  serializarExperimento,
  type ArchivoRef,
  type Experimento,
  type IdHerramienta,
  type PasoMetodo,
  type PasoRegistrado,
  type SolventeReceta,
  type SolventeRegistrado,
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
 * El archivo del solvente de un paso `solvation` en la campaña. Candidatos: los
 * archivos smiles con el mismo SMILES canónico que el solvente (la identidad es el
 * SMILES, nunca el nombre), SIN contar la muestra. Uno solo: ése. Dos o más: error
 * que los nombra a todos. Ninguno: si la muestra misma tiene ese SMILES, el
 * solvente es la muestra (autosolvatación, p. ej. etanol en etanol; la salida lo
 * dice con `mismo_archivo`); si no, null.
 */
export function resolverSolvente(
  solvente: SolventeReceta | SolventeRegistrado,
  files: WorkspaceFile[],
  muestra?: WorkspaceFile
): WorkspaceFile | null {
  const buscado = smilesCanonico(solvente.smiles);
  const esDelSolvente = (f: WorkspaceFile) => {
    if (f.kind !== 'smiles') return false;
    try {
      return leerSolvente(f).canonico === buscado;
    } catch {
      return false;
    }
  };
  const candidatos = files.filter((f) => f.id !== muestra?.id && esDelSolvente(f));
  if (candidatos.length === 1) return candidatos[0];
  if (candidatos.length > 1) {
    throw new Error(
      `Hay ${candidatos.length} archivos smiles con el SMILES del solvente «${solvente.nombre}» (${buscado}): ${candidatos.map((f) => f.name).join(', ')}; dejá uno solo: la app no elige uno por su cuenta.`
    );
  }
  return muestra && esDelSolvente(muestra) ? muestra : null;
}

/** Mensaje de un solvente que no está en la campaña. */
export function motivoSolventeAusente(solvente: SolventeReceta | SolventeRegistrado): string {
  return `no hay en la campaña un archivo smiles con el SMILES canónico del solvente «${solvente.nombre}» (${solvente.smiles})${
    'archivo' in solvente ? `; se registró ${solvente.archivo.nombre} (SHA-256 ${solvente.archivo.sha256})` : ''
  }. Cargalo antes de correr.`;
}

/**
 * Verifica TODA la cadena antes de correr nada: la entrada de cada paso es de un
 * tipo que su herramienta admite y los parámetros escritos son exactamente los que
 * el motor usa con esa entrada (ni uno de más ni uno de menos: un valor por defecto
 * silencioso sería una afirmación falsa sobre lo que se corrió). El tipo de la
 * entrada es el de la muestra o el de la salida del paso anterior que la provee.
 * El solvente de cada paso `solvation` tiene que estar en `files` o ser la
 * muestra (por SMILES canónico, `resolverSolvente`). Un `solvent_order` toma una
 * lista de al menos dos pasos `solvation` anteriores, sin repetir, y ningún parámetro.
 * `falla` arma el error del que llama (método o experimento) con número de paso.
 */
export function verificarCadena(
  pasos: PasoMetodo[],
  tipoMuestra: FileKind,
  falla: (paso: number, motivo: string) => Error,
  muestraNoAdmitida: (herramienta: IdHerramienta, tipo: string) => Error,
  files?: WorkspaceFile[],
  muestra?: WorkspaceFile
): void {
  pasos.forEach((p, i) => {
    // `pasos` (la lista de un ordenamiento) sólo existe en `solvent_order`, y `solvent_order` sólo la admite a ella.
    if (p.entrada.tipo === 'pasos') {
      if (p.herramienta !== 'solvent_order') throw falla(i + 1, `«${p.herramienta}» no admite una lista de pasos como entrada.`);
      verificarOrdenamiento(p, pasos.slice(0, i), (motivo) => falla(i + 1, motivo));
      return;
    }
    if (p.herramienta === 'solvent_order') {
      throw falla(i + 1, '«solvent_order» toma como entrada una lista de pasos solvation anteriores, no la muestra ni un solo paso.');
    }
    const kind = p.entrada.tipo === 'muestra' ? tipoMuestra : KIND_DE_SALIDA[pasos[p.entrada.numero - 1].herramienta];
    if (!(tiposAdmitidos(p.herramienta) as string[]).includes(kind)) {
      if (p.entrada.tipo === 'muestra') throw muestraNoAdmitida(p.herramienta, kind);
      throw falla(
        i + 1,
        `«${p.herramienta}» parte de la salida del paso ${p.entrada.numero} (${kind}) y sólo admite ${tiposAdmitidos(p.herramienta).join(', ')}.${
          p.herramienta === 'solvation' ? ` ${motivoTipoNoAdmitido(p.herramienta, kind)}` : ''
        }`
      );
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
    if (p.herramienta === 'solvation') {
      if (!p.solvente) throw falla(i + 1, '«solvation» no dice cuál es el solvente.');
      if (!files) throw falla(i + 1, `no se pasaron los archivos de la campaña: no se puede buscar el solvente «${p.solvente.nombre}».`);
      let archivo: WorkspaceFile | null;
      try {
        archivo = resolverSolvente(p.solvente, files, muestra);
      } catch (e) {
        throw falla(i + 1, e instanceof Error ? e.message : String(e));
      }
      if (!archivo) throw falla(i + 1, motivoSolventeAusente(p.solvente));
    }
  });
}

/** Un `solvent_order` de una cadena: al menos dos pasos anteriores, todos `solvation`, sin repetir, y ningún parámetro. */
function verificarOrdenamiento(p: PasoMetodo, previos: PasoMetodo[], falla: (motivo: string) => Error): void {
  if (p.entrada.tipo !== 'pasos') return;
  const numeros = p.entrada.numeros;
  if (numeros.length < 2) throw falla(`«solvent_order» ordena al menos dos pasos solvation (la lista tiene ${numeros.length}).`);
  numeros.forEach((n, j) => {
    if (!Number.isInteger(n) || n < 1 || n > previos.length) throw falla(`«solvent_order» sólo ordena pasos anteriores (llegó ${String(n)}; hay ${previos.length}).`);
    if (numeros.indexOf(n) !== j) throw falla(`«solvent_order»: el paso ${n} está dos veces en la lista.`);
    if (previos[n - 1].herramienta !== 'solvation') throw falla(`«solvent_order» sólo ordena pasos solvation (el paso ${n} es ${previos[n - 1].herramienta}).`);
  });
  const escritas = Object.entries(p.parametros).filter(([, v]) => v !== undefined).map(([k]) => k);
  if (escritas.length > 0) throw falla(`«solvent_order» no usa parámetros (llegaron: ${escritas.join(', ')}); sacalos.`);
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
    // Detenida la cadena (bloqueo o cancelación), el resto se registra `no_corrido` aunque la señal esté abortada.
    if (detenidoEn === undefined) o.signal?.throwIfAborted();
    // El solvente de un `solvation` se busca en la campaña de partida (verificarCadena ya comprobó que está).
    let solvente: { archivo: WorkspaceFile; registrado: SolventeRegistrado } | undefined;
    if (original.herramienta === 'solvation') {
      const archivo = original.solvente ? resolverSolvente(original.solvente, o.files, o.muestra) : null;
      if (!original.solvente || !archivo) {
        throw new Error(`Paso ${i + 1}: ${original.solvente ? motivoSolventeAusente(original.solvente) : '«solvation» no dice cuál es el solvente.'}`);
      }
      solvente = {
        archivo,
        registrado: { nombre: original.solvente.nombre, smiles: leerSolvente(archivo).canonico, archivo: { nombre: archivo.name, sha256: archivo.sha256 } },
      };
    }
    const noCorrido = (): PasoRegistrado => ({
      herramienta: original.herramienta,
      entrada: original.entrada,
      parametros: original.parametros,
      ...(solvente ? { solvente: solvente.registrado } : {}),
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
    // Un ordenamiento corre sobre la muestra y ordena los pasos de ESTA cadena (sus salidas nuevas).
    const ordena = original.entrada.tipo === 'pasos' ? original.entrada.numeros : null;
    if (ordena && original.herramienta !== 'solvent_order') throw new Error(`Paso ${i + 1}: «${original.herramienta}» no admite una lista de pasos como entrada.`);
    const entrada = original.entrada.tipo === 'paso' ? salidas[original.entrada.numero - 1] : o.muestra;
    if (!entrada) {
      pasos.push(noCorrido());
      salidas.push(undefined);
      continue;
    }
    // El mismo solvente dos veces en una cadena daría dos salidas con el mismo nombre: la segunda lleva su número de paso.
    const numeroPaso =
      solvente && files.some((f) => f.name === nombreSalidaSolvatacion(entrada.name, solvente.registrado.nombre, o.sufijo)) ? i + 1 : undefined;
    try {
      const r = await ejecutarPaso(original.herramienta, entrada, original.entrada, {
        files,
        parametros: original.parametros,
        signal: o.signal,
        ahora: o.ahora,
        sufijo: o.sufijo,
        ...(numeroPaso !== undefined ? { numeroPaso } : {}),
        ...(solvente ? { solvente: solvente.archivo, nombreSolvente: solvente.registrado.nombre } : {}),
        ...(ordena ? { experimento: { muestra: { nombre: o.muestra.name, sha256: o.muestra.sha256, tipo: o.muestra.kind as 'smiles' | 'mol3d' }, pasos } } : {}),
      });
      const padres = ordena
        ? ordena.map((n) => salidas[n - 1]?.id).filter((id): id is string => id !== undefined)
        : [entrada.id, ...(solvente ? [solvente.archivo.id] : [])];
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
        origin: { type: 'generated', toolId: original.herramienta, toolLabel: o.etiqueta(original.herramienta), parentFileIds: padres },
        audit: auditFileContent(r.archivo.nombre, r.archivo.kind, bytes),
        selectedForContext: true,
        lineageNotes: [o.notaDeLinaje(i, original)],
      };
      o.alTerminarPaso?.(i, r.registro);
      pasos.push(r.registro);
      salidas.push(salida);
      files = [...files, salida];
    } catch (e) {
      // Un paso cancelado detiene la cadena igual que uno bloqueado: queda registrado, sin salida.
      if (!(e instanceof PasoBloqueado) && !(e instanceof PasoCancelado)) throw e;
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
