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

// Cada paso que termina (ok o bloqueado) se agrega al experimento de su muestra.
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
  let actual = archivo;
  const vistos = new Set<string>([archivo.id]);
  for (;;) {
    const idPadre = actual.origin.parentFileIds[0];
    if (!idPadre || vistos.has(idPadre)) return actual;
    const padre = files.find((f) => f.id === idPadre);
    if (!padre || !esEstructura(padre)) return actual;
    vistos.add(padre.id);
    actual = padre;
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

/** De dónde tomó su entrada el paso: la muestra, o el último paso `ok` cuya salida es ese archivo. */
function entradaDelPaso(entrada: WorkspaceFile, muestra: WorkspaceFile, previos: PasoRegistrado[]): EntradaPaso {
  if (entrada.id === muestra.id) return { tipo: 'muestra' };
  for (let i = previos.length - 1; i >= 0; i--) {
    if (previos[i].estado === 'ok' && previos[i].salida?.sha256 === entrada.sha256) return { tipo: 'paso', numero: i + 1 };
  }
  // Ningún paso produjo ese archivo: sale de la muestra, y `entradaArchivo` del registro dice de qué archivo real.
  return { tipo: 'muestra' };
}

/**
 * Agrega un paso terminado (ok o bloqueado) al experimento de su muestra y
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
  const muestra = muestraDe(entrada, campana.files);
  if (muestra.kind !== 'smiles' && muestra.kind !== 'mol3d') {
    throw new Error(`No se puede registrar el paso: la muestra «${muestra.name}» no es una estructura (tipo ${muestra.kind}).`);
  }
  const tipo: TipoMuestra = muestra.kind;
  const ubicado = ubicarExperimento(campana, muestra);
  const previo = 'experimento' in ubicado ? ubicado.experimento : null;
  const pasos = previo?.pasos ?? [];
  const paso: PasoRegistrado = { ...registro, entrada: entradaDelPaso(entrada, muestra, pasos) };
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
 * Aplica sobre la campaña `actual` lo que `registrarPaso` cambió respecto de
 * `antes` (la campaña de la que partió): cada archivo nuevo o distinto se
 * agrega o reemplaza por id, y las huellas nuevas se suman a las que ya tenga.
 * Sirve para aplicar el resultado dentro de un único `updateActiveCampaign`
 * sin pisar lo que otro gesto haya cambiado mientras se calculaba el hash, y sin
 * volver a poner un archivo que el usuario borró en ese lapso.
 */
export function fusionarRegistro(actual: Campaign, antes: CampanaRegistro, despues: CampanaRegistro): Campaign {
  const anteriores = new Map(antes.files.map((f) => [f.id, f]));
  let files = actual.files;
  const vigentes = new Set(actual.files.map((f) => f.id));
  for (const f of despues.files) {
    if (anteriores.get(f.id) === f) continue;
    // Un archivo que estaba en la campaña de partida y ya no está lo borró el usuario mientras se calculaba: no se resucita.
    if (anteriores.has(f.id) && !vigentes.has(f.id)) continue;
    files = files.some((g) => g.id === f.id) ? files.map((g) => (g.id === f.id ? f : g)) : [...files, f];
  }
  const escritos = actual.experimentosEscritos ?? [];
  const nuevos = (despues.experimentosEscritos ?? []).filter((h) => !escritos.includes(h));
  return { ...actual, files, experimentosEscritos: [...escritos, ...nuevos] };
}
