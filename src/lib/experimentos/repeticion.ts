import type { MotorRegistrado } from '../../engines/versiones';
import type { Campaign, FileKind, ProtonationDeclaration, WorkspaceFile } from '../../types/workspace';
import { declaracionDeArchivo, evaluarS1Previo } from '../calculos';
import { resolveCampaignCriteria } from '../criteria';
import { InterlockError, veredicto } from '../interlocks';
import { auditFileContent, bytesToText, computeSha256, textToBytes } from '../provenance';
import { correrCadena, grabarExperimentoCerrado, idNuevo, motivoSolventeAusente, numeroLibre, resolverSolvente, verificarCadena } from './cadena';
import { clavesUsadas, MOTORES_POR_HERRAMIENTA, tiposAdmitidos } from './ejecutor';
import {
  FORMATO_VIGENTE,
  leerExperimento,
  leerMetodo,
  serializarMetodo,
  type ArchivoRef,
  type DiferenciaR1,
  type Experimento,
  type IdHerramienta,
  type Metodo,
  type PasoRegistrado,
  type SolventeRegistrado,
} from './formato';
import { escritoPorLaApp } from './registro';

// Repetir un experimento y aplicar un método: regla R1 (qué cambió desde la corrida original), la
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

/** El archivo del solvente de un paso `solvation` ya no está en la campaña: no hay nada que repetir ni confirmar. */
export class SolventeAusente extends Error {
  constructor(
    public paso: number,
    public solvente: SolventeRegistrado
  ) {
    super(`No se puede repetir: paso ${paso}: ${motivoSolventeAusente(solvente)}`);
    this.name = 'SolventeAusente';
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
 *
 * Solvente: por cada paso `solvation`, la huella del archivo del solvente vigente
 * (el de la campaña con el mismo SMILES canónico, `resolverSolvente`) contra la
 * registrada. Si ya no hay ninguno, tira `SolventeAusente` (como la muestra).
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

  exp.pasos.forEach((p, i) => {
    if (p.herramienta !== 'solvation' || !p.solvente) return;
    const vigente = resolverSolvente(p.solvente, campana.files);
    if (!vigente) throw new SolventeAusente(i + 1, p.solvente);
    if (vigente.sha256 !== p.solvente.archivo.sha256) {
      difs.push({
        que: 'solvente',
        paso: i + 1,
        registrado: `«${p.solvente.nombre}»: ${textoArchivo(p.solvente.archivo.nombre, p.solvente.archivo.sha256)}`,
        vigente: `«${p.solvente.nombre}»: ${textoArchivo(vigente.name, vigente.sha256)}`,
      });
    }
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

  verificarCadena(
    exp.pasos,
    muestra.kind,
    (paso, motivo) => new ExperimentoInvalido(archivoExp.name, paso, motivo),
    (herramienta, tipo) => new ExperimentoInvalido(archivoExp.name, exp.pasos.findIndex((p) => p.herramienta === herramienta && p.entrada.tipo === 'muestra') + 1, `la herramienta «${herramienta}» no admite una muestra de tipo «${tipo}».`),
    campana.files
  );

  const shaOriginal = await computeSha256(archivoExp.bytes);
  const k = numeroLibre(campana.files, '_rep');
  const sufijo = `_rep${k}`;

  const cadena = await correrCadena({
    pasos: exp.pasos,
    muestra,
    files: campana.files,
    criteriosDelPaso: (i) => ({
      nombre: criterios.fileName ?? exp.pasos[i].criterios.nombre,
      sha256: criterios.sha256 ?? exp.pasos[i].criterios.sha256,
    }),
    sufijo,
    etiqueta: (h) => `Repetición de experimento (${h})`,
    notaDeLinaje: (i, p) => `Repetición ${k} de ${archivoExp.name} (paso ${i + 1}, ${p.herramienta}) el ${opts.ahora}.`,
    alTerminarPaso: (i, registro) => {
      const original = exp.pasos[i];
      if (original.salida) registro.comparacion = compararValores(original.salida.valores, registro.salida!.valores);
    },
    signal: opts.signal,
    ahora: opts.ahora,
  });

  const nuevo: Experimento = {
    formato: exp.formato,
    creado: opts.ahora,
    muestra: { nombre: muestra.name, sha256: muestra.sha256, tipo: muestra.kind as 'smiles' | 'mol3d' },
    origen: { tipo: 'repeticion', de: { nombre: archivoExp.name, sha256: shaOriginal } },
    pasos: cadena.pasos,
  };
  if (confirmada) nuevo.constanciaR1 = { fecha: opts.ahora, diferencias };

  const lineageNotes = [`Repetición de ${archivoExp.name} (SHA-256 ${shaOriginal}) el ${opts.ahora}.`];
  if (confirmada) {
    lineageNotes.push(
      `Constancia R1 (${opts.ahora}): el usuario confirmó ${diferencias.length} diferencia(s) antes de repetir. ${diferencias.map((d, i) => `${i + 1}) ${textoDiferencia(d)}.`).join(' ')}`
    );
  }
  const grabado = await grabarExperimentoCerrado({
    nuevo,
    nombre: `${muestra.name.replace(/\.[^.]+$/, '')}.experimento${sufijo}.toml`,
    campana,
    files: cadena.files,
    toolLabel: 'Repetición de experimento',
    padreId: archivoExp.id,
    lineageNotes,
    mensajeDeFallo: 'No se grabó la repetición en',
    ahora: opts.ahora,
  });
  return { ...grabado, ...(cadena.detenidoEn !== undefined ? { detenidoEn: cadena.detenidoEn } : {}) };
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

// ───────────────────────── métodos ─────────────────────────

/** Nombre base del método: el del experimento sin `.experimento` ni `.toml` (`etanol.experimento_rep1.toml` → `etanol_rep1`). */
function baseDeMetodo(archivoExp: WorkspaceFile, exp?: Experimento): string {
  const m = archivoExp.name.match(/^(.*)\.experimento([-_][^.]*)?\.toml$/);
  if (m) return `${m[1]}${m[2] ?? ''}`;
  return (exp?.muestra.nombre ?? archivoExp.name).replace(/\.[^.]+$/, '');
}

/** El experimento registrado no se puede convertir en método: sus pasos no son consistentes con lo que el ejecutor registra. */
export class ExperimentoInconsistente extends Error {
  constructor(
    public archivo: string,
    motivo: string
  ) {
    super(`No se puede guardar «${archivo}» como método: ${motivo}`);
    this.name = 'ExperimentoInconsistente';
  }
}

/**
 * La receta de un experimento: todos sus pasos (los bloqueados y los no corridos
 * también) con herramienta, entrada y parámetros, y nada más: ni ionización, ni
 * salidas, ni veredictos, ni el hash de la muestra. `tipoMuestra` son los tipos con
 * los que todos los pasos que parten de la muestra se registraron tal como se registrarían sobre ese tipo.
 */
export function metodoDesdeExperimento(exp: Experimento, archivoExp: WorkspaceFile, ahora: string): Metodo {
  const desdeMuestra = exp.pasos.filter((p) => p.entrada.tipo === 'muestra');
  // Un tipo de muestra sobrevive si cada paso que parte de la muestra lo admite y registró exactamente
  // los parámetros que la herramienta usa con ese tipo (la misma regla del ejecutor: `clavesUsadas`).
  const registradas = (p: PasoRegistrado) => Object.entries(p.parametros).filter(([, v]) => v !== undefined).map(([k]) => k).sort().join(',');
  const tipoMuestra = (['smiles', 'mol3d'] as const).filter((t) =>
    desdeMuestra.every((p) => tiposAdmitidos(p.herramienta).includes(t) && registradas(p) === [...clavesUsadas(p.herramienta, t)].sort().join(','))
  );
  if (exp.pasos.length === 0 || desdeMuestra.length === 0 || tipoMuestra.length === 0) {
    throw new ExperimentoInconsistente(
      archivoExp.name,
      exp.pasos.length === 0
        ? 'no tiene pasos.'
        : desdeMuestra.length === 0
          ? 'ningún paso parte de la muestra.'
          : 'ningún tipo de muestra (smiles o mol3d) admite todos los pasos que parten de la muestra con los parámetros que registraron.'
    );
  }
  return {
    formato: FORMATO_VIGENTE,
    creado: ahora,
    derivadoDe: { nombre: archivoExp.name, sha256: archivoExp.sha256 },
    tipoMuestra: [...tipoMuestra],
    pasos: exp.pasos.map((p) => ({
      herramienta: p.herramienta,
      entrada: p.entrada,
      parametros: { ...p.parametros },
      // Del solvente, la receta guarda nombre y SMILES; la huella del archivo es del experimento, no del método.
      ...(p.solvente ? { solvente: { nombre: p.solvente.nombre, smiles: p.solvente.smiles } } : {}),
    })),
  };
}

/**
 * El archivo `${base}.metodo.toml` de un método derivado de un experimento. Si el
 * nombre ya está en la campaña toma el sufijo de versión (`_v2`) como el resto de
 * los archivos. Comprueba que el texto se lee de vuelta igual.
 */
export async function archivoDeMetodo(metodo: Metodo, archivoExp: WorkspaceFile, existentes: WorkspaceFile[], ahora: string): Promise<WorkspaceFile> {
  const base = baseDeMetodo(archivoExp);
  const version = existentes.filter((f) => f.kind === 'method' && f.name.replace(/_v\d+(\.metodo\.toml)$/, '$1') === `${base}.metodo.toml`).length + 1;
  const nombre = version > 1 ? `${base}_v${version}.metodo.toml` : `${base}.metodo.toml`;
  const texto = serializarMetodo(metodo);
  leerMetodo(texto, nombre);
  const bytes = textToBytes(texto);
  return {
    id: idNuevo('f_metodo'),
    name: nombre,
    kind: 'method',
    bytes,
    byteLength: bytes.byteLength,
    sha256: await computeSha256(bytes),
    createdAt: ahora,
    version,
    origin: { type: 'generated', toolLabel: 'Método guardado desde un experimento', parentFileIds: [archivoExp.id] },
    audit: auditFileContent(nombre, 'method', bytes),
    selectedForContext: false,
    lineageNotes: [`Método derivado de ${archivoExp.name} (SHA-256 ${archivoExp.sha256}) el ${ahora}.`],
  };
}

/** El tipo de la muestra no lo admite el método o una herramienta: no corre nada. `motivo` dice cuál de las dos cosas rechazó. */
export class MuestraNoAdmitida extends Error {
  constructor(
    public herramienta: IdHerramienta,
    public tipo: string,
    motivo: string
  ) {
    super(`No se aplica el método: ${motivo} No corrió ningún paso.`);
    this.name = 'MuestraNoAdmitida';
  }
}

/** El método se lee pero no se puede aplicar tal cual (un parámetro que el motor no usa, una entrada que la herramienta no admite): no corre nada. */
export class MetodoInvalido extends Error {
  constructor(
    public archivo: string,
    public paso: number,
    motivo: string
  ) {
    super(`${archivo}: paso ${paso}: ${motivo} No corrió ningún paso.`);
    this.name = 'MetodoInvalido';
  }
}

/** Un experimento escrito a mano (o alterado) no se puede repetir tal cual: un parámetro de más o de menos, o una entrada que la herramienta no admite. No corre nada. */
export class ExperimentoInvalido extends Error {
  constructor(
    public archivo: string,
    public paso: number,
    motivo: string
  ) {
    super(`${archivo}: paso ${paso}: ${motivo} No corrió ningún paso.`);
    this.name = 'ExperimentoInvalido';
  }
}

/** S1 pediría una declaración para esta muestra y la ventana de S1 puede recogerla: el llamador la abre y vuelve a aplicar. */
export class FaltaDeclaracion extends InterlockError {
  constructor(
    public causa: InterlockError,
    public herramienta: IdHerramienta
  ) {
    super(causa.veredicto);
    this.name = 'FaltaDeclaracion';
  }
}

/** Verifica el método contra la muestra antes de correr nada: tipo admitido por el método y, cadena entera, entradas y parámetros exactos. */
function verificarMetodo(metodo: Metodo, nombreMetodo: string, muestra: WorkspaceFile, files: WorkspaceFile[]): void {
  const primero = metodo.pasos.find((p) => p.entrada.tipo === 'muestra') ?? metodo.pasos[0];
  if (!(metodo.tipoMuestra as string[]).includes(muestra.kind)) {
    throw new MuestraNoAdmitida(
      primero.herramienta,
      muestra.kind,
      `el método admite sólo ${metodo.tipoMuestra.join(' o ')}; la muestra es ${muestra.kind}.`
    );
  }
  verificarCadena(
    metodo.pasos,
    muestra.kind,
    (paso, motivo) => new MetodoInvalido(nombreMetodo, paso, motivo),
    (herramienta, tipo) => new MuestraNoAdmitida(herramienta, tipo, `la herramienta «${herramienta}» no admite una muestra de tipo «${tipo}».`),
    files
  );
}

/**
 * Aplica un método a una muestra como UNA operación y devuelve la campaña nueva
 * (no cambia estado: quien llama la aplica por `colaRegistro.aplicar`).
 *
 * Antes de correr nada verifica que el método se lee, que la muestra y las
 * entradas son de un tipo que cada herramienta admite, que cada parámetro lo usa
 * el motor, y que S1 no frenaría el primer paso gobernado por una declaración que
 * el usuario puede dar (`FaltaDeclaracion`: la interfaz abre la ventana de S1 de
 * siempre y vuelve a aplicar). La declaración sale siempre del archivo de la
 * muestra: un método no lleva ni aporta declaración, constancia ni omisión. S1 y
 * S3 siguen corriendo dentro de cada paso: si uno bloquea (también una sal, que
 * ninguna declaración destraba), el experimento lo registra sin números, los
 * pasos siguientes figuran `no_corrido` y `detenidoEn` dice cuál fue.
 */
export async function aplicarMetodo(
  archivoMetodo: WorkspaceFile,
  muestra: WorkspaceFile,
  campana: CampanaRepeticion,
  opts: { signal?: AbortSignal; ahora: string }
): Promise<{ campana: CampanaRepeticion; experimento: WorkspaceFile; detenidoEn?: number }> {
  const metodo = leerMetodo(bytesToText(archivoMetodo.bytes), archivoMetodo.name);
  verificarMetodo(metodo, archivoMetodo.name, muestra, campana.files);
  const criterios = resolveCampaignCriteria(campana.files);
  if (criterios.fileName === null || criterios.sha256 === null) {
    throw new Error('La campaña no tiene archivo de criterios que gobierne los pasos: no se aplica el método y no corrió ningún paso.');
  }
  const refCriterios = { nombre: criterios.fileName, sha256: criterios.sha256 };

  const primerGobernado = metodo.pasos.find((p) => p.herramienta !== 'descriptors' && p.entrada.tipo === 'muestra');
  if (primerGobernado) {
    const previo = evaluarS1Previo(muestra, primerGobernado.herramienta, campana.files, opts.ahora);
    if (previo.ventana) throw new FaltaDeclaracion(new InterlockError(previo.veredicto), primerGobernado.herramienta);
  }

  const shaMetodo = await computeSha256(archivoMetodo.bytes);
  const k = numeroLibre(campana.files, '_m');
  const sufijo = `_m${k}`;

  const cadena = await correrCadena({
    pasos: metodo.pasos,
    muestra,
    files: campana.files,
    criteriosDelPaso: () => refCriterios,
    sufijo,
    etiqueta: (h) => `Método aplicado (${h})`,
    notaDeLinaje: (i, p) => `Método ${archivoMetodo.name} aplicado a ${muestra.name} (paso ${i + 1}, ${p.herramienta}) el ${opts.ahora}.`,
    signal: opts.signal,
    ahora: opts.ahora,
  });

  const nuevo: Experimento = {
    formato: FORMATO_VIGENTE,
    creado: opts.ahora,
    muestra: { nombre: muestra.name, sha256: muestra.sha256, tipo: muestra.kind as 'smiles' | 'mol3d' },
    origen: { tipo: 'metodo', metodo: { nombre: archivoMetodo.name, sha256: shaMetodo } },
    pasos: cadena.pasos,
  };
  const grabado = await grabarExperimentoCerrado({
    nuevo,
    nombre: `${muestra.name.replace(/\.[^.]+$/, '')}.experimento${sufijo}.toml`,
    campana,
    files: cadena.files,
    toolLabel: 'Aplicación de método',
    padreId: archivoMetodo.id,
    lineageNotes: [`Método ${archivoMetodo.name} (SHA-256 ${shaMetodo}) aplicado a ${muestra.name} el ${opts.ahora}.`],
    mensajeDeFallo: 'No se grabó la aplicación del método en',
    ahora: opts.ahora,
  });
  return { ...grabado, ...(cadena.detenidoEn !== undefined ? { detenidoEn: cadena.detenidoEn } : {}) };
}
