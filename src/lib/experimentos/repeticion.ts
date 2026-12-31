import type { MotorRegistrado } from '../../engines/versiones';
import type { Campaign, ProtonationDeclaration, WorkspaceFile } from '../../types/workspace';
import { declaracionDeArchivo } from '../calculos';
import { resolveCampaignCriteria } from '../criteria';
import { InterlockError, veredicto } from '../interlocks';
import { auditFileContent, bytesToText, computeSha256, textToBytes } from '../provenance';
import { ejecutarPaso, MOTORES_POR_HERRAMIENTA, PasoBloqueado } from './ejecutor';
import {
  ErrorDeFormato,
  leerExperimento,
  serializarExperimento,
  type ArchivoRef,
  type DiferenciaR1,
  type Experimento,
  type PasoRegistrado,
} from './formato';
import { escritoPorLaApp } from './registro';

// Repetir un experimento: regla R1 (qué cambió desde la corrida original), la
// repetición paso por paso por las mismas funciones gobernadas y la comparación
// valor por valor. Funciones puras sobre los archivos de la campaña: devuelven la
// campaña nueva; quien llama la aplica por una vía serializada (`colaRegistro.ts`).

type CampanaRepeticion = Pick<Campaign, 'files' | 'experimentosEscritos'>;

/** La muestra del experimento ya no está en la campaña: no hay nada que repetir ni confirmar. */
export class MuestraAusente extends Error {
  constructor(public muestra: ArchivoRef) {
    super(
      `No se puede repetir: la muestra «${muestra.nombre}» (SHA-256 ${muestra.sha256}) ya no está en la campaña. Volvé a cargarla con ese nombre o no repitas este experimento.`
    );
    this.name = 'MuestraAusente';
  }
}

/** R1 bloqueó la repetición: lleva la lista de diferencias que el usuario tiene que ver y confirmar. */
export class RepeticionBloqueadaR1 extends InterlockError {
  constructor(
    v: InterlockError['veredicto'],
    public diferencias: DiferenciaR1[]
  ) {
    super(v);
    this.name = 'RepeticionBloqueadaR1';
  }
}

const esEstructura = (f: WorkspaceFile): boolean => f.kind === 'smiles' || f.kind === 'mol3d';

/** JSON con las claves de cada objeto en orden alfabético: dos valores iguales dan el mismo texto. */
function canonico(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]]))
      : x
  );
}

/** Lo declarado, sin `declaredAt`: la fecha es metadato, no una decisión (dos fechas solas no dan nada que juzgar). */
function sinFecha(d: ProtonationDeclaration): Omit<ProtonationDeclaration, 'declaredAt'> {
  const { declaredAt: _fecha, ...resto } = d;
  return resto;
}

const textoArchivo = (nombre: string, sha256: string) => `${nombre} (SHA-256 ${sha256})`;
const textoMotores = (m: MotorRegistrado[]) =>
  m.length === 0 ? 'motor sin registrar' : m.map((x) => `${x.nombre}@${x.version}`).sort().join(', ');

/** La muestra vigente: el archivo de estructura con el nombre registrado (el de igual hash si hay varios). */
function muestraVigente(exp: Experimento, files: WorkspaceFile[]): WorkspaceFile {
  const candidatas = files.filter((f) => f.name === exp.muestra.nombre && esEstructura(f));
  const m = candidatas.find((f) => f.sha256 === exp.muestra.sha256) ?? candidatas[0];
  if (!m) throw new MuestraAusente({ nombre: exp.muestra.nombre, sha256: exp.muestra.sha256 });
  return m;
}

/**
 * Qué cambió desde la corrida original, cada diferencia con el valor registrado y
 * el vigente. Vacío: se puede repetir sin preguntar. Tira `MuestraAusente` si la
 * muestra ya no está (no hay confirmación posible).
 *
 * Ionización: se compara la declaración vigente de la muestra con la registrada en
 * el primer paso que registró ionización, entera y por valor (con las claves en
 * orden alfabético), con todos los campos salvo `declaredAt` (la fecha en que se
 * hizo: metadato, no decisión; es el único campo así). «Ninguna» frente a «alguna» es una diferencia. Un
 * experimento sin ningún paso con ionización (sólo descriptores) no la usó y no se
 * compara.
 */
export function diferenciasR1(exp: Experimento, archivoExp: WorkspaceFile, campana: CampanaRepeticion): DiferenciaR1[] {
  const muestra = muestraVigente(exp, campana.files);
  const difs: DiferenciaR1[] = [];

  const crit = resolveCampaignCriteria(campana.files);
  const vistos = new Set<string>();
  for (const p of exp.pasos) {
    if (vistos.has(p.criterios.sha256)) continue;
    vistos.add(p.criterios.sha256);
    if (p.criterios.sha256 !== crit.sha256) {
      difs.push({
        que: 'criterios',
        registrado: textoArchivo(p.criterios.nombre, p.criterios.sha256),
        vigente: crit.fileName === null || crit.sha256 === null ? 'sin archivo de criterios' : textoArchivo(crit.fileName, crit.sha256),
      });
    }
  }

  exp.pasos.forEach((p, i) => {
    const registrado = textoMotores(p.motores);
    const vigente = textoMotores(MOTORES_POR_HERRAMIENTA[p.herramienta]);
    if (registrado !== vigente) difs.push({ que: 'motor', paso: i + 1, registrado, vigente });
  });

  if (muestra.sha256 !== exp.muestra.sha256) {
    difs.push({
      que: 'muestra',
      registrado: textoArchivo(exp.muestra.nombre, exp.muestra.sha256),
      vigente: textoArchivo(muestra.name, muestra.sha256),
    });
  }

  const conIonizacion = exp.pasos.find((p) => p.ionizacion);
  if (conIonizacion) {
    const reg: ProtonationDeclaration | undefined = conIonizacion.ionizacion?.declaracion;
    const vig = declaracionDeArchivo(muestra);
    const registrado = reg ? canonico(sinFecha(reg)) : 'sin declaración';
    const vigente = vig ? canonico(sinFecha(vig)) : 'sin declaración';
    if (registrado !== vigente) difs.push({ que: 'ionizacion', registrado, vigente });
  }

  if (!escritoPorLaApp(archivoExp, campana)) {
    difs.push({ que: 'origen', registrado: 'escrito por esta app', vigente: 'origen no verificable' });
  }
  return difs;
}

const textoDiferencia = (d: DiferenciaR1) =>
  `${d.que}${d.paso !== undefined ? ` (paso ${d.paso})` : ''}: registrado «${d.registrado}»; vigente «${d.vigente}»`;

/**
 * Compara dos valores numéricos clave por clave (todas las del original y las que
 * sólo tiene la repetición). Sin tolerancia: idéntico es igualdad estricta. Una clave
 * que falta de un lado se registra con el valor que hay e `identico: false`: un valor
 * que desaparece o aparece es una diferencia, no se omite.
 */
export function compararValores(
  original: Record<string, number>,
  nuevo: Record<string, number>
): NonNullable<PasoRegistrado['comparacion']> {
  const comparacion: NonNullable<PasoRegistrado['comparacion']> = [];
  for (const clave of Object.keys(original)) {
    comparacion.push(
      clave in nuevo
        ? { clave, original: original[clave], nuevo: nuevo[clave], identico: original[clave] === nuevo[clave] }
        : { clave, original: original[clave], identico: false }
    );
  }
  for (const clave of Object.keys(nuevo)) if (!(clave in original)) comparacion.push({ clave, nuevo: nuevo[clave], identico: false });
  return comparacion;
}

/** Cuántos valores difieren (incluidos los que están de un solo lado) en todo el experimento. */
export function contarQueDifieren(exp: Experimento): number {
  return exp.pasos.reduce((n, p) => n + (p.comparacion ?? []).filter((c) => !c.identico).length, 0);
}

function numeroLibre(files: WorkspaceFile[]): number {
  for (let k = 1; ; k++) if (!files.some((f) => f.name.includes(`_rep${k}.`))) return k;
}

function idNuevo(prefijo: string): string {
  return `${prefijo}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Repite todos los pasos del experimento, en orden, por `ejecutarPaso`.
 *
 * R1 se evalúa antes de correr nada: si hay diferencias y la confirmación falta o
 * no es exactamente la lista calculada ahora, tira `RepeticionBloqueadaR1` (un
 * `InterlockError` con regla `R1`) y no corre ni escribe nada. S1 y S3 siguen
 * valiendo dentro de cada paso: si un paso se bloquea, la repetición se detiene, el
 * experimento nuevo lo registra sin números y los siguientes figuran `no_corrido`.
 * Las salidas son archivos nuevos (`_rep<k>`); el experimento original y sus
 * salidas no se tocan. El resultado es la campaña nueva, no un cambio de estado.
 */
export async function repetirExperimento(
  archivoExp: WorkspaceFile,
  campana: CampanaRepeticion,
  opts: { confirmacion?: { diferencias: DiferenciaR1[] }; signal?: AbortSignal; ahora: string }
): Promise<{ campana: CampanaRepeticion; experimento: WorkspaceFile; detenidoEn?: number }> {
  const exp = leerExperimento(bytesToText(archivoExp.bytes), archivoExp.name);
  const diferencias = diferenciasR1(exp, archivoExp, campana);
  const muestra = muestraVigente(exp, campana.files);
  const criterios = resolveCampaignCriteria(campana.files);

  let confirmada = false;
  if (diferencias.length > 0) {
    if (!opts.confirmacion || canonico(opts.confirmacion.diferencias) !== canonico(diferencias)) {
      const motivo =
        `R1: no se repite «${archivoExp.name}»: desde la corrida original ${diferencias.length === 1 ? 'cambió 1 cosa' : `cambiaron ${diferencias.length} cosas`} ` +
        `y no corrió ningún paso. ${diferencias.map((d, i) => `${i + 1}) ${textoDiferencia(d)}.`).join(' ')} ` +
        'Se repite sólo si el usuario confirma esta lista.';
      throw new RepeticionBloqueadaR1(veredicto('R1', 'bloquea', motivo, criterios, opts.ahora), diferencias);
    }
    confirmada = true;
  }

  const shaOriginal = await computeSha256(archivoExp.bytes);
  const k = numeroLibre(campana.files);
  const sufijo = `_rep${k}`;
  let files = campana.files;
  const salidas: Array<WorkspaceFile | undefined> = [];
  const pasos: PasoRegistrado[] = [];
  let detenidoEn: number | undefined;

  for (const [i, original] of exp.pasos.entries()) {
    opts.signal?.throwIfAborted();
    const noCorrido = (): PasoRegistrado => ({
      herramienta: original.herramienta,
      entrada: original.entrada,
      parametros: original.parametros,
      estado: 'no_corrido',
      fecha: opts.ahora,
      motores: MOTORES_POR_HERRAMIENTA[original.herramienta],
      criterios: { nombre: criterios.fileName ?? original.criterios.nombre, sha256: criterios.sha256 ?? original.criterios.sha256 },
      veredictos: [],
    });
    if (detenidoEn !== undefined) {
      pasos.push(noCorrido());
      salidas.push(undefined);
      continue;
    }
    // La entrada es la muestra o la salida NUEVA del paso N de esta repetición; si ese paso no dejó salida, éste no corre.
    const entrada = original.entrada.tipo === 'muestra' ? muestra : salidas[original.entrada.numero - 1];
    if (!entrada) {
      pasos.push(noCorrido());
      salidas.push(undefined);
      continue;
    }
    try {
      const r = await ejecutarPaso(original.herramienta, entrada, original.entrada, {
        files,
        parametros: original.parametros,
        signal: opts.signal,
        ahora: opts.ahora,
        sufijo,
      });
      const bytes = r.archivo.bytes;
      const salida: WorkspaceFile = {
        id: idNuevo('f'),
        name: r.archivo.nombre,
        kind: r.archivo.kind,
        bytes,
        byteLength: bytes.byteLength,
        sha256: r.registro.salida!.sha256,
        createdAt: opts.ahora,
        version: 1,
        origin: { type: 'generated', toolId: original.herramienta, toolLabel: `Repetición de experimento (${original.herramienta})`, parentFileIds: [entrada.id] },
        audit: auditFileContent(r.archivo.nombre, r.archivo.kind, bytes),
        selectedForContext: true,
        lineageNotes: [`Repetición ${k} de ${archivoExp.name} (paso ${i + 1}, ${original.herramienta}) el ${opts.ahora}.`],
      };
      const registro = r.registro;
      if (original.salida) {
        registro.comparacion = compararValores(original.salida.valores, registro.salida!.valores);
      }
      pasos.push(registro);
      salidas.push(salida);
      files = [...files, salida];
    } catch (e) {
      if (!(e instanceof PasoBloqueado)) throw e;
      pasos.push(e.registro);
      salidas.push(undefined);
      detenidoEn = i + 1;
    }
  }

  const nuevo: Experimento = {
    formato: exp.formato,
    creado: opts.ahora,
    muestra: { nombre: muestra.name, sha256: muestra.sha256, tipo: muestra.kind as 'smiles' | 'mol3d' },
    origen: { tipo: 'repeticion', de: { nombre: archivoExp.name, sha256: shaOriginal } },
    pasos,
  };
  if (confirmada) nuevo.constanciaR1 = { fecha: opts.ahora, diferencias };

  const nombre = `${muestra.name.replace(/\.[^.]+$/, '')}.experimento${sufijo}.toml`;
  const texto = serializarExperimento(nuevo);
  try {
    leerExperimento(texto, nombre);
  } catch (e) {
    if (e instanceof ErrorDeFormato) throw new Error(`No se grabó la repetición en ${nombre}: el experimento resultante no se puede leer (${e.message})`);
    throw e;
  }
  const bytes = textToBytes(texto);
  const sha256 = await computeSha256(bytes);
  const lineageNotes = [`Repetición de ${archivoExp.name} (SHA-256 ${shaOriginal}) el ${opts.ahora}.`];
  if (confirmada) {
    lineageNotes.push(
      `Constancia R1 (${opts.ahora}): el usuario confirmó ${diferencias.length} diferencia(s) antes de repetir. ${diferencias.map((d, i) => `${i + 1}) ${textoDiferencia(d)}.`).join(' ')}`
    );
  }
  const archivo: WorkspaceFile = {
    id: idNuevo('f_experimento'),
    name: nombre,
    kind: 'experiment',
    bytes,
    byteLength: bytes.byteLength,
    sha256,
    createdAt: opts.ahora,
    version: 1,
    origin: { type: 'generated', toolLabel: 'Repetición de experimento', parentFileIds: [archivoExp.id] },
    audit: auditFileContent(nombre, 'experiment', bytes),
    selectedForContext: false,
    lineageNotes,
  };
  const escritos = campana.experimentosEscritos ?? [];
  return {
    campana: { files: [...files, archivo], experimentosEscritos: escritos.includes(sha256) ? escritos : [...escritos, sha256] },
    experimento: archivo,
    ...(detenidoEn !== undefined ? { detenidoEn } : {}),
  };
}

/**
 * El usuario vio la lista de R1 y canceló: no corrió nada. Deja rastro del intento
 * en las notas de linaje del experimento original (fuera de sus bytes: su hash no
 * cambia), sin números.
 */
export function registrarRepeticionCancelada(
  files: WorkspaceFile[],
  archivoExpId: string,
  diferencias: DiferenciaR1[],
  ahora: string
): WorkspaceFile[] {
  const nota =
    `Repetición cancelada (${ahora}): R1 listó ${diferencias.length} diferencia(s) y el usuario no confirmó; no corrió ningún paso. ` +
    diferencias.map((d, i) => `${i + 1}) ${textoDiferencia(d)}.`).join(' ');
  return files.map((f) => (f.id === archivoExpId ? { ...f, lineageNotes: [...(f.lineageNotes ?? []), nota] } : f));
}
