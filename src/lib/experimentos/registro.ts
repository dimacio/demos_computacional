import type { Campaign, WorkspaceFile } from '../../types/workspace';
import { auditFileContent, bytesToText, computeSha256, textToBytes } from '../provenance';
import {
  ErrorDeFormato,
  FORMATO_VIGENTE,
  leerExperimento,
  serializarExperimento,
  type EntradaPaso,
  type Experimento,
  type PasoRegistrado,
} from './formato';

// Cada paso que termina (ok, bloqueado o cancelado) se agrega al experimento de su
// muestra. Un paso `solvation` va al experimento del SOLUTO (su entrada), nunca al
// del solvente. Un paso `solvent_order` va al experimento cuyos pasos ordena: su
// entrada es la muestra de ese experimento y su lista de pasos se conserva.
// Funciones puras sobre los archivos de la campaña: no tocan el estado de la
// interfaz; quien llama aplica el resultado (ver `fusionarRegistro`).

type CampanaRegistro = Pick<Campaign, 'files' | 'experimentosEscritos'>;
type TipoMuestra = 'smiles' | 'mol3d';

const esEstructura = (f: WorkspaceFile): boolean => f.kind === 'smiles' || f.kind === 'mol3d';

/**
 * La muestra de un archivo: sube por `origin.parentFileIds[0]` mientras el padre
 * siga en la campaña y sea una estructura (`smiles` o `mol3d`). Un archivo sin
 * padre, o cuyo padre ya no está o no es una estructura, es su propia muestra.
 */
export function muestraDe(archivo: WorkspaceFile, files: WorkspaceFile[]): WorkspaceFile {
  const cadena = ascendencia(archivo, files);
  return cadena[cadena.length - 1];
}

/** El archivo y sus ancestros, por la misma regla que `muestraDe`: `[archivo, padre, …, raíz]`. */
function ascendencia(archivo: WorkspaceFile, files: WorkspaceFile[]): WorkspaceFile[] {
  const cadena = [archivo];
  const vistos = new Set<string>([archivo.id]);
  for (;;) {
    const idPadre = cadena[cadena.length - 1].origin.parentFileIds[0];
    if (!idPadre || vistos.has(idPadre)) return cadena;
    const padre = files.find((f) => f.id === idPadre);
    if (!padre || !esEstructura(padre)) return cadena;
    vistos.add(padre.id);
    cadena.push(padre);
  }
}

function baseDeNombre(muestra: WorkspaceFile): string {
  return muestra.name.replace(/\.[^.]+$/, '');
}

/** Nombre del experimento suelto de una muestra: `${base}.experimento.toml`. */
export function nombreExperimentoSuelto(muestra: WorkspaceFile): string {
  return `${baseDeNombre(muestra)}.experimento.toml`;
}

function nombreCandidato(muestra: WorkspaceFile, n: number): string {
  return n === 1 ? nombreExperimentoSuelto(muestra) : `${baseDeNombre(muestra)}.experimento-${n}.toml`;
}

/**
 * Verdadero sólo si el archivo es un experimento que esta app generó en esta
 * campaña y cuyo SHA-256 actual está en `experimentosEscritos`. Un archivo
 * subido, editado a mano o traído de otra campaña da falso. No es una firma.
 */
export function escritoPorLaApp(archivo: WorkspaceFile, campana: Pick<Campaign, 'experimentosEscritos'>): boolean {
  return (
    archivo.kind === 'experiment' &&
    archivo.origin.type === 'generated' &&
    (campana.experimentosEscritos ?? []).includes(archivo.sha256)
  );
}

function leerSiSePuede(archivo: WorkspaceFile): Experimento | null {
  try {
    return leerExperimento(bytesToText(archivo.bytes), archivo.name);
  } catch (e) {
    if (e instanceof ErrorDeFormato) return null;
    throw e;
  }
}

/**
 * Busca el experimento suelto de la muestra, o el nombre donde crearlo. Prueba
 * `x.experimento.toml`, `x.experimento-2.toml`, … en orden. Un archivo con ese
 * nombre se sigue sólo si es de esta muestra, es suelto, lo escribió la app y se
 * lee; si es otra cosa (ilegible, editado a mano, subido, de otra muestra) no se
 * toca y se pasa al número siguiente: la app nunca avala ni pisa lo que no escribió.
 */
function ubicarExperimento(
  campana: CampanaRegistro,
  muestra: WorkspaceFile
): { existente: WorkspaceFile; experimento: Experimento } | { nombreNuevo: string } {
  for (let n = 1; ; n++) {
    const nombre = nombreCandidato(muestra, n);
    const ocupante = campana.files.find((f) => f.name === nombre);
    if (!ocupante) return { nombreNuevo: nombre };
    if (!escritoPorLaApp(ocupante, campana)) continue;
    const experimento = leerSiSePuede(ocupante);
    if (
      experimento &&
      experimento.origen.tipo === 'suelto' &&
      experimento.muestra.nombre === muestra.name &&
      experimento.muestra.sha256 === muestra.sha256
    ) {
      return { existente: ocupante, experimento };
    }
  }
}

/** Número del último paso `ok` de `pasos` cuya salida es ese archivo (por SHA-256), o null. */
function pasoQueProdujo(entrada: WorkspaceFile, pasos: PasoRegistrado[]): number | null {
  for (let i = pasos.length - 1; i >= 0; i--) {
    if (pasos[i].estado === 'ok' && pasos[i].salida?.sha256 === entrada.sha256) return i + 1;
  }
  return null;
}

type Ubicado = ReturnType<typeof ubicarExperimento>;

/**
 * El experimento suelto de una muestra (el mismo que `registrarPaso` sigue para un
 * paso sobre ella), o null si todavía no tiene. Lo usa la interfaz para saber qué
 * pasos `solvation` ordena un `solvent_order`: los de este experimento.
 */
export function experimentoSueltoDe(campana: CampanaRegistro, muestra: WorkspaceFile): { archivo: WorkspaceFile; experimento: Experimento } | null {
  const u = ubicarExperimento(campana, muestra);
  return 'existente' in u ? { archivo: u.existente, experimento: u.experimento } : null;
}

/**
 * Dónde se graba un paso y de dónde tomó su entrada. Si la entrada es la salida de
 * un paso `ok` del experimento suelto de uno de sus ancestros (se busca desde la raíz,
 * por SHA-256), el paso sigue en ese experimento y su entrada es ese paso. Si no
 * (la entrada es la raíz, o ningún paso grabado la produjo: la salida de una
 * repetición o de un método, o un archivo anterior a este registro), la entrada
 * misma es la muestra: el paso va a su propio experimento suelto. Así el registro
 * nunca dice «desde la muestra» de un paso que corrió sobre otro archivo.
 */
function ubicarPaso(
  campana: CampanaRegistro,
  entrada: WorkspaceFile
): { muestra: WorkspaceFile; ubicado: Ubicado; desde: EntradaPaso } {
  const ancestros = ascendencia(entrada, campana.files).slice(1).reverse();
  for (const a of ancestros) {
    const ubicado = ubicarExperimento(campana, a);
    if (!('experimento' in ubicado)) continue;
    const numero = pasoQueProdujo(entrada, ubicado.experimento.pasos);
    if (numero !== null) return { muestra: a, ubicado, desde: { tipo: 'paso', numero } };
  }
  return { muestra: entrada, ubicado: ubicarExperimento(campana, entrada), desde: { tipo: 'muestra' } };
}

/**
 * Agrega un paso terminado (ok, bloqueado o cancelado) al experimento de su muestra y
 * devuelve los archivos y la lista de huellas nuevos. Si el experimento existe
 * produce su versión siguiente (mismo id, `version + 1`, hash nuevo); si no,
 * lo crea. `registro.entrada` se recalcula acá. El archivo que se escribe se
 * vuelve a leer con el lector estricto: si no se puede leer, no se graba.
 */
export async function registrarPaso(
  campana: CampanaRegistro,
  entrada: WorkspaceFile,
  registro: PasoRegistrado,
  ahora: string
): Promise<CampanaRegistro> {
  if (!esEstructura(entrada)) {
    throw new Error(`No se puede registrar el paso: la entrada «${entrada.name}» no es una estructura (tipo ${entrada.kind}).`);
  }
  // El solvente no es la muestra de un paso solvation: la entrada tiene que ser el archivo sobre el que corrió, el soluto.
  if (registro.herramienta === 'solvation' && registro.entradaArchivo && registro.entradaArchivo.sha256 !== entrada.sha256) {
    throw new Error(
      `No se puede registrar el paso solvation en el experimento de «${entrada.name}»: corrió sobre el soluto «${registro.entradaArchivo.nombre}» y se graba en el experimento del soluto.`
    );
  }
  // Un ordenamiento corre sobre la muestra del experimento cuyos pasos ordena y se graba en ESE experimento, con su lista de pasos.
  const ordena = registro.herramienta === 'solvent_order';
  if (ordena && (registro.entrada.tipo !== 'pasos' || !registro.entradaArchivo || registro.entradaArchivo.sha256 !== entrada.sha256)) {
    throw new Error(
      `No se puede registrar el paso solvent_order en el experimento de «${entrada.name}»: un ordenamiento lleva la lista de pasos que ordena y corre sobre la muestra de su experimento${
        registro.entradaArchivo ? ` (corrió sobre «${registro.entradaArchivo.nombre}»)` : ''
      }.`
    );
  }
  const { muestra, ubicado, desde } = ordena ? { muestra: entrada, ubicado: ubicarExperimento(campana, entrada), desde: registro.entrada } : ubicarPaso(campana, entrada);
  if (ordena && !('experimento' in ubicado)) {
    throw new Error(`No se puede registrar el paso solvent_order: «${entrada.name}» no tiene un experimento con los pasos solvation que ordena.`);
  }
  const tipo = muestra.kind as TipoMuestra;
  const previo = 'experimento' in ubicado ? ubicado.experimento : null;
  const pasos = previo?.pasos ?? [];
  const paso: PasoRegistrado = { ...registro, entrada: desde };
  const experimento: Experimento = previo
    ? { ...previo, pasos: [...pasos, paso] }
    : {
        formato: FORMATO_VIGENTE,
        creado: ahora,
        muestra: { nombre: muestra.name, sha256: muestra.sha256, tipo },
        origen: { tipo: 'suelto' },
        pasos: [paso],
      };

  const nombre = 'existente' in ubicado ? ubicado.existente.name : ubicado.nombreNuevo;
  const texto = serializarExperimento(experimento);
  try {
    leerExperimento(texto, nombre);
  } catch (e) {
    if (e instanceof ErrorDeFormato) throw new Error(`No se grabó el paso en ${nombre}: el experimento resultante no se puede leer (${e.message})`);
    throw e;
  }
  const bytes = textToBytes(texto);
  const sha256 = await computeSha256(bytes);
  const audit = auditFileContent(nombre, 'experiment', bytes);

  let archivo: WorkspaceFile;
  if ('existente' in ubicado) {
    const e = ubicado.existente;
    archivo = {
      ...e,
      bytes,
      byteLength: bytes.byteLength,
      sha256,
      version: e.version + 1,
      createdAt: ahora,
      audit,
      lineageNotes: [
        ...(e.lineageNotes ?? []),
        `v${e.version} → v${e.version + 1} (${ahora}): paso ${pasos.length + 1} (${paso.herramienta}, ${paso.estado}); SHA-256 ${e.sha256.slice(0, 12)} → ${sha256.slice(0, 12)}.`,
      ],
    };
  } else {
    archivo = {
      id: `f_experimento_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: nombre,
      kind: 'experiment',
      bytes,
      byteLength: bytes.byteLength,
      sha256,
      createdAt: ahora,
      version: 1,
      origin: { type: 'generated', toolLabel: 'Registro de experimento', parentFileIds: [muestra.id] },
      audit,
      selectedForContext: false,
    };
  }

  const files =
    'existente' in ubicado
      ? campana.files.map((f) => (f.id === archivo.id ? archivo : f))
      : [...campana.files, archivo];
  const escritos = campana.experimentosEscritos ?? [];
  return { files, experimentosEscritos: escritos.includes(sha256) ? escritos : [...escritos, sha256] };
}

/**
 * El archivo que la fusión iba a reemplazar ya no es el de la campaña de partida
 * (otro paso escribió otra versión entre tanto): no se pisa, para no perder lo que
 * esa versión agregó. Quien llama lo muestra como aviso.
 */
export class ConflictoDeRegistro extends Error {
  constructor(public archivo: string) {
    super(
      `No se grabó el paso: «${archivo}» cambió en la campaña desde que se empezó a grabar (otra versión, con otro SHA-256) y no se pisa. El cálculo no se perdió: su salida queda en el árbol.`
    );
    this.name = 'ConflictoDeRegistro';
  }
}

/**
 * Aplica sobre la campaña `actual` lo que `registrarPaso` cambió respecto de
 * `antes` (la campaña de la que partió): cada archivo nuevo o distinto se
 * agrega o reemplaza por id, y las huellas nuevas se suman a las que ya tenga.
 * Sirve para aplicar el resultado dentro de un único `updateActiveCampaign`
 * sin pisar lo que otro gesto haya cambiado mientras se calculaba el hash, y sin
 * volver a poner un archivo que el usuario borró en ese lapso. Si el archivo a
 * reemplazar está en `actual` con otro contenido que en `antes`, tira
 * `ConflictoDeRegistro` en vez de pisarlo.
 */
export function fusionarRegistro(actual: Campaign, antes: CampanaRegistro, despues: CampanaRegistro): Campaign {
  const anteriores = new Map(antes.files.map((f) => [f.id, f]));
  let files = actual.files;
  const vigentes = new Map(actual.files.map((f) => [f.id, f]));
  for (const f of despues.files) {
    if (anteriores.get(f.id) === f) continue;
    const deAntes = anteriores.get(f.id);
    const vigente = vigentes.get(f.id);
    // Un archivo que estaba en la campaña de partida y ya no está lo borró el usuario mientras se calculaba: no se resucita.
    if (deAntes && !vigente) continue;
    if (deAntes && vigente && vigente.sha256 !== deAntes.sha256) throw new ConflictoDeRegistro(vigente.name);
    files = vigente ? files.map((g) => (g.id === f.id ? f : g)) : [...files, f];
  }
  const escritos = actual.experimentosEscritos ?? [];
  const nuevos = (despues.experimentosEscritos ?? []).filter((h) => !escritos.includes(h));
  return { ...actual, files, experimentosEscritos: [...escritos, ...nuevos] };
}
