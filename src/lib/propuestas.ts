import type {
  ChatToolTrace,
  IonizableGroupHit,
  IonizableGroupType,
  ProtonationDeclaration,
  ProtonationStateChoice,
  WorkspaceFile,
} from '../types/workspace';
import {
  CATALOGO_GRUPOS,
  TIPOS_BASE,
  detectIonizableGroups,
  discrepanciaDeDeclaracion,
  esSalOMezclaCargada,
  estructuraParaIonizacion,
} from './interlocks';
import {
  findCampaignCriteriaFile,
  parseCriteriaToml,
  resolveCampaignCriteria,
  updateTomlKeyPreservingComments,
} from './criteria';
import { reemplazarArchivoCriterios } from './campanaBase';
import { contextoDeclaracion, smilesDeArchivo } from './calculos';
import { textToBytes } from './provenance';

/**
 * Registro de las propuestas de la IA (issue #23).
 *
 * La IA del chat sólo puede CREAR registros (`crearPropuesta…`): proponer no
 * cambia ningún archivo ni ninguna declaración. APLICAR es otra cosa
 * (`aplicarPropuestaCriterio`, `aceptarPropuesta…`) y sólo la llama la interfaz
 * cuando el usuario confirma. Toda propuesta queda registrada con su estado
 * final (pendiente, aceptada, rechazada o inválida) y, si es inválida, con el
 * motivo.
 */

export type TipoPropuesta = 'ionizacion' | 'criterio' | 'regla';
export type EstadoPropuesta = 'pendiente' | 'aceptada' | 'rechazada' | 'invalida';

interface PropuestaBase {
  id: string;
  tipo: TipoPropuesta;
  origen: 'ia';
  /** El motivo que dio la IA. */
  motivo: string;
  estado: EstadoPropuesta;
  /** ISO. */
  creadaEn: string;
  /** SHA-256 del archivo de criterios vigente al proponer (null si no había). */
  criteriosSha256AlProponer: string | null;
  resueltaEn?: string;
  /** Nota del usuario, o el motivo de invalidez. */
  notaResolucion?: string;
}

export interface PropuestaIonizacion extends PropuestaBase {
  tipo: 'ionizacion';
  fileId: string;
  fileName: string;
  ph: number;
  /** Sólo estados válidos; si la IA mandó algo inválido queda `{}` y el motivo en `notaResolucion`. */
  decisions: Partial<Record<IonizableGroupType, ProtonationStateChoice>>;
  /** Se fija al aceptar. */
  modificadaPorUsuario?: boolean;
}

export interface PropuestaCriterio extends PropuestaBase {
  tipo: 'criterio';
  /** `seccion.clave`, p. ej. `ionizacion.pH`. */
  clave: string;
  valorActual: string;
  valorPropuesto: string;
  /** Se fijan al aceptar. */
  sha256Antes?: string;
  sha256Despues?: string;
}

export interface PropuestaRegla extends PropuestaBase {
  tipo: 'regla';
  titulo: string;
  queControlar: string;
  errorQueEvita: string;
}

export type Propuesta = PropuestaIonizacion | PropuestaCriterio | PropuestaRegla;

type Revalidacion = { vigente: true } | { vigente: false; motivo: string };

const TIPOS_DE_GRUPO = new Set<string>(Object.keys(CATALOGO_GRUPOS));

/** Estados que la ventana de declaración de S1 ofrece para un grupo. */
function estadosOfrecidos(tipo: IonizableGroupType): ProtonationStateChoice[] {
  return TIPOS_BASE.has(tipo) ? ['protonado', 'neutro'] : ['desprotonado', 'neutro'];
}

function nuevoId(): string {
  return `prop-${crypto.randomUUID()}`;
}

function texto(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function textoDe(f: WorkspaceFile): string {
  return new TextDecoder().decode(f.bytes);
}

function base(tipo: TipoPropuesta, motivo: unknown, ahora: string, files: WorkspaceFile[]): PropuestaBase {
  return {
    id: nuevoId(),
    tipo,
    origen: 'ia',
    motivo: texto(motivo),
    estado: 'pendiente',
    creadaEn: ahora,
    criteriosSha256AlProponer: findCampaignCriteriaFile(Array.isArray(files) ? files : [])?.sha256 ?? null,
  };
}

function aInvalida<T extends Propuesta>(p: T, motivo: string, ahora: string): T {
  return { ...p, estado: 'invalida', resueltaEn: ahora, notaResolucion: motivo };
}

function exigirPendiente(p: Propuesta): void {
  if (p.estado !== 'pendiente') {
    throw new Error(`La propuesta ${p.id} ya está resuelta (${p.estado}); no se puede volver a resolver.`);
  }
}

// ---------------------------------------------------------------------------
// Ionización

type EvaluacionIonizacion =
  | { ok: true; ph: number; fileName: string; decisions: PropuestaIonizacion['decisions'] }
  | { ok: false; motivo: string; fileName: string };

/**
 * Compara una declaración con lo dibujado en cada lectura de la estructura,
 * con el criterio de S1 (`discrepanciaDeDeclaracion`). Devuelve la primera
 * lectura que no coincide y el motivo, o null. La usan la evaluación de una
 * propuesta (al proponer y al revalidar) y la ventana de S1 al confirmar: hay
 * una sola implementación.
 */
export function discrepanciaEnLecturas(
  lecturas: Array<{ nombre: string; ctx: { grupos: IonizableGroupHit[]; cargaEstructura: number } }>,
  decl: ProtonationDeclaration
): { nombre: string; motivo: string } | null {
  for (const { nombre, ctx } of lecturas) {
    const motivo = discrepanciaDeDeclaracion({ grupos: ctx.grupos, cargaEstructura: ctx.cargaEstructura, declaracion: decl });
    if (motivo !== null) return { nombre, motivo };
  }
  return null;
}

function evaluarIonizacion(files: WorkspaceFile[], fileId: unknown, decisions: unknown): EvaluacionIonizacion {
  const lista = Array.isArray(files) ? files : [];
  const file = lista.find((f) => f.id === fileId);
  if (!file) return { ok: false, fileName: '', motivo: 'el archivo del compuesto ya no existe en la campaña (o el id no corresponde a ninguno).' };
  const fail = (motivo: string): EvaluacionIonizacion => ({ ok: false, fileName: file.name, motivo });

  if (file.kind !== 'smiles' && file.kind !== 'mol3d') {
    return fail(`«${file.name}» no es un archivo de ligando: la ionización se declara sobre un SMILES o una estructura 3D.`);
  }
  const criterios = resolveCampaignCriteria(lista);
  if (!criterios.valid) return fail(`el archivo de criterios no es válido: ${criterios.errors.join(' ')}`);
  const ion = criterios.criteria.ionizacion;

  let estructura: ReturnType<typeof estructuraParaIonizacion>;
  try {
    estructura = estructuraParaIonizacion({ smiles: smilesDeArchivo(file) });
  } catch (e) {
    return fail(`no se pudo leer la estructura de «${file.name}»: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (esSalOMezclaCargada(estructura)) {
    return fail(
      'el compuesto es una sal o mezcla con especies cargadas: S1 la bloquea y la declaración no puede destrabarla, así que no se puede proponer.'
    );
  }
  const grupos = detectIonizableGroups(estructura.smiles, ion.pH, { pkaMin: ion.pka_min, pkaMax: ion.pka_max });
  if (grupos.length === 0) return fail('sin grupos ionizables detectados: no hay nada que declarar.');

  if (decisions === null || typeof decisions !== 'object' || Array.isArray(decisions)) {
    return fail('las decisiones tienen que ser un estado por cada grupo detectado.');
  }
  const crudas = decisions as Record<string, unknown>;
  const detectados = new Set<string>(grupos.map((g) => g.type));
  const problemas: string[] = [];

  for (const clave of Object.keys(crudas)) {
    if (!TIPOS_DE_GRUPO.has(clave)) problemas.push(`«${clave}» no es un tipo de grupo ionizable`);
    else if (!detectados.has(clave)) problemas.push(`el compuesto no tiene el grupo ${clave}`);
  }
  const faltan = grupos.filter((g) => crudas[g.type] === undefined);
  if (faltan.length > 0) {
    problemas.push(`falta decidir el estado de: ${faltan.map((g) => `${g.label} (${g.type})`).join(', ')}`);
  }
  for (const g of grupos) {
    const v = crudas[g.type];
    if (v === undefined) continue;
    const ofrecidos = estadosOfrecidos(g.type);
    if (typeof v !== 'string' || !ofrecidos.includes(v as ProtonationStateChoice)) {
      problemas.push(
        `${g.type}: el estado ${typeof v === 'string' ? `«${v}»` : 'recibido'} no es uno de los que la ventana ofrece (${ofrecidos.join(' o ')})`
      );
    }
  }
  if (problemas.length > 0) return fail(`${problemas.join('; ')}.`);

  const validas: PropuestaIonizacion['decisions'] = {};
  for (const g of grupos) validas[g.type] = crudas[g.type] as ProtonationStateChoice;

  // El estado propuesto tiene que ser el de la especie dibujada: si S1 lo
  // bloquearía, la propuesta es inválida desde ahora. geometry_3d lee el SMILES;
  // la minimización de un .mol lee el molfile: se comparan las dos lecturas.
  const lecturas: Array<{ toolId: string; nombre: string }> = [{ toolId: 'geometry_3d', nombre: 'geometría 3D y energías electrónicas' }];
  if (file.kind === 'mol3d') lecturas.push({ toolId: 'minimize', nombre: 'minimización (lee el molfile)' });
  const leidas: Array<{ nombre: string; ctx: ReturnType<typeof contextoDeclaracion> }> = [];
  for (const l of lecturas) {
    try {
      leidas.push({ nombre: l.nombre, ctx: contextoDeclaracion(file, l.toolId, lista) });
    } catch (e) {
      return fail(`no se pudo leer la estructura de «${file.name}» para ${l.nombre}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const propuesta: ProtonationDeclaration = {
    ph: ion.pH,
    groupsDetected: grupos,
    decisions: validas,
    declared: true,
    declaredAt: '',
  };
  for (const { nombre, ctx } of leidas) {
    const d = discrepanciaEnLecturas([{ nombre, ctx }], { ...propuesta, groupsDetected: ctx.grupos });
    if (d) return fail(`la ionización propuesta no coincide con la estructura dibujada (lectura de ${d.nombre}): ${d.motivo}`);
  }
  return { ok: true, ph: ion.pH, fileName: file.name, decisions: validas };
}

export function crearPropuestaIonizacion(p: {
  files: WorkspaceFile[];
  fileId: string;
  decisions: Record<string, string>;
  motivo: string;
  ahora: string;
}): PropuestaIonizacion {
  const r = evaluarIonizacion(p.files, p.fileId, p.decisions);
  const criterios = resolveCampaignCriteria(Array.isArray(p.files) ? p.files : []);
  const registro: PropuestaIonizacion = {
    ...base('ionizacion', p.motivo, p.ahora, p.files),
    tipo: 'ionizacion',
    fileId: texto(p.fileId),
    fileName: r.fileName,
    ph: r.ok ? r.ph : criterios.criteria.ionizacion.pH,
    decisions: r.ok ? r.decisions : {},
  };
  return r.ok ? registro : aInvalida(registro, r.motivo, p.ahora);
}

// ---------------------------------------------------------------------------
// Criterio

const NUMERO = /^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** Valor tal como está escrito en el archivo (sin comentario), o null si la clave no está. */
function valorEscrito(tomlText: string, seccion: string, clave: string): string | null {
  let actual = '';
  for (const linea of tomlText.split(/\r?\n/)) {
    const sinComentario = linea.replace(/#.*$/, '').trim();
    const sec = sinComentario.match(/^\[([A-Za-z0-9_.-]+)\]$/);
    if (sec) {
      actual = sec[1].trim();
      continue;
    }
    if (actual !== seccion) continue;
    const eq = sinComentario.indexOf('=');
    if (eq > 0 && sinComentario.slice(0, eq).trim() === clave) return sinComentario.slice(eq + 1).trim();
  }
  return null;
}

/** Valor que tiene hoy `seccion.clave` en el archivo de criterios que gobierna, o null. */
export function valorEnCriterios(files: WorkspaceFile[], clave: string): string | null {
  const criterios = resolveCampaignCriteria(Array.isArray(files) ? files : []);
  if (!criterios.file) return null;
  const corte = clave.lastIndexOf('.');
  if (corte <= 0) return null;
  return valorEscrito(criterios.rawText, clave.slice(0, corte), clave.slice(corte + 1));
}

type EvaluacionCriterio =
  | { ok: true; valorActual: string; textoNuevo: string }
  | { ok: false; motivo: string; valorActual: string };

function evaluarCriterio(files: WorkspaceFile[], clave: unknown, valorPropuesto: unknown): EvaluacionCriterio {
  const criterios = resolveCampaignCriteria(Array.isArray(files) ? files : []);
  if (!criterios.file) return { ok: false, valorActual: '', motivo: 'la campaña no tiene archivo de criterios.' };
  if (typeof clave !== 'string' || !criterios.parsedKeys.includes(clave)) {
    return {
      ok: false,
      valorActual: '',
      motivo: `la clave «${texto(clave)}» no existe en ${criterios.fileName}: la IA no puede proponer claves nuevas (existen: ${criterios.parsedKeys.join(', ')}).`,
    };
  }
  const corte = clave.lastIndexOf('.');
  const seccion = clave.slice(0, corte);
  const nombre = clave.slice(corte + 1);
  const valorActual = valorEscrito(criterios.rawText, seccion, nombre) ?? '';
  const fail = (motivo: string): EvaluacionCriterio => ({ ok: false, valorActual, motivo });

  const propuesto = typeof valorPropuesto === 'string' ? valorPropuesto.trim() : '';
  if (!NUMERO.test(propuesto)) return fail(`el valor propuesto («${texto(valorPropuesto)}») no es un número.`);
  if (Number(propuesto) === Number(valorActual)) {
    return fail(`el valor propuesto (${propuesto}) es igual al valor actual de ${clave} (${valorActual}).`);
  }
  const textoNuevo = updateTomlKeyPreservingComments(criterios.rawText, seccion, nombre, Number(propuesto));
  const nuevo = parseCriteriaToml(textoNuevo);
  if (!nuevo.valid) return fail(`con ${clave} = ${propuesto} el archivo de criterios queda inválido: ${nuevo.errors.join(' ')}`);
  return { ok: true, valorActual, textoNuevo };
}

export function crearPropuestaCriterio(p: {
  files: WorkspaceFile[];
  clave: string;
  valorPropuesto: string;
  motivo: string;
  ahora: string;
}): PropuestaCriterio {
  const r = evaluarCriterio(p.files, p.clave, p.valorPropuesto);
  const registro: PropuestaCriterio = {
    ...base('criterio', p.motivo, p.ahora, p.files),
    tipo: 'criterio',
    clave: texto(p.clave),
    valorActual: r.valorActual,
    valorPropuesto: texto(p.valorPropuesto).trim(),
  };
  return r.ok ? registro : aInvalida(registro, r.motivo, p.ahora);
}

// ---------------------------------------------------------------------------
// Regla

export function crearPropuestaRegla(p: {
  files: WorkspaceFile[];
  titulo: string;
  queControlar: string;
  errorQueEvita: string;
  motivo: string;
  ahora: string;
}): PropuestaRegla {
  const registro: PropuestaRegla = {
    ...base('regla', p.motivo, p.ahora, p.files),
    tipo: 'regla',
    titulo: texto(p.titulo).trim(),
    queControlar: texto(p.queControlar).trim(),
    errorQueEvita: texto(p.errorQueEvita).trim(),
  };
  const vacios = (['titulo', 'queControlar', 'errorQueEvita'] as const).filter((k) => !registro[k]);
  return vacios.length > 0
    ? aInvalida(registro, `la propuesta de regla tiene que traer texto en: ${vacios.join(', ')}.`, p.ahora)
    : registro;
}

// ---------------------------------------------------------------------------
// Vigencia y resolución

/**
 * ¿La propuesta sigue valiendo contra el estado actual de la campaña? Se evalúa
 * al aceptar: lo que la IA vio al proponer puede haber cambiado.
 * - Criterio: el archivo de criterios tiene que tener el mismo SHA-256 que al
 *   proponer y el cambio tiene que seguir siendo válido.
 * - Ionización: el archivo del compuesto existe, el pH de criterios es el mismo
 *   y las reglas de validez se cumplen contra la estructura de hoy.
 * - Regla: no depende de ningún archivo.
 */
export function revalidar(p: Propuesta, files: WorkspaceFile[]): Revalidacion {
  if (p.tipo === 'regla') return { vigente: true };

  if (p.tipo === 'criterio') {
    const actual = findCampaignCriteriaFile(files);
    if (!actual) return { vigente: false, motivo: 'la campaña ya no tiene archivo de criterios.' };
    if (actual.sha256 !== p.criteriosSha256AlProponer) {
      return { vigente: false, motivo: 'el archivo de criterios cambió desde que se propuso.' };
    }
    const r = evaluarCriterio(files, p.clave, p.valorPropuesto);
    return r.ok ? { vigente: true } : { vigente: false, motivo: r.motivo };
  }

  const criterios = resolveCampaignCriteria(files);
  const r = evaluarIonizacion(files, p.fileId, p.decisions);
  if (!r.ok) return { vigente: false, motivo: r.motivo };
  if (criterios.criteria.ionizacion.pH !== p.ph) {
    return {
      vigente: false,
      motivo: `el pH del archivo de criterios cambió desde que se propuso (era ${p.ph}, ahora ${criterios.criteria.ionizacion.pH}).`,
    };
  }
  return { vigente: true };
}

export function rechazar<T extends Propuesta>(p: T, nota: string, ahora: string): T {
  exigirPendiente(p);
  return { ...p, estado: 'rechazada', resueltaEn: ahora, notaResolucion: nota };
}

export function invalidar<T extends Propuesta>(p: T, motivo: string, ahora: string): T {
  exigirPendiente(p);
  return aInvalida(p, motivo, ahora);
}

/**
 * Aplica una propuesta de criterio al archivo que gobierna. SÓLO la llama la
 * interfaz cuando el usuario confirma. Si ya no está vigente devuelve la
 * propuesta inválida y los `files` sin tocar (el mismo arreglo).
 */
export async function aplicarPropuestaCriterio(
  p: PropuestaCriterio,
  files: WorkspaceFile[],
  nota: string,
  ahora: string
): Promise<{ files: WorkspaceFile[]; propuesta: PropuestaCriterio }> {
  exigirPendiente(p);
  const vigencia = revalidar(p, files);
  if (!vigencia.vigente) return { files, propuesta: aInvalida(p, vigencia.motivo, ahora) };

  const archivo = findCampaignCriteriaFile(files)!;
  const r = evaluarCriterio(files, p.clave, p.valorPropuesto);
  if (!r.ok) return { files, propuesta: aInvalida(p, r.motivo, ahora) };

  const reemplazado = await reemplazarArchivoCriterios(files, archivo.id, r.textoNuevo, ahora);
  const nuevo = reemplazado.find((f) => f.id === archivo.id)!;
  const aceptada: PropuestaCriterio = {
    ...p,
    estado: 'aceptada',
    resueltaEn: ahora,
    notaResolucion: nota,
    sha256Antes: archivo.sha256,
    sha256Despues: nuevo.sha256,
  };
  const conLinaje = reemplazado.map((f) =>
    f.id === archivo.id ? { ...f, lineageNotes: [...(f.lineageNotes ?? []), notaDeLinaje(aceptada)] } : f
  );
  return { files: conLinaje, propuesta: aceptada };
}

/**
 * Registra que el usuario confirmó la propuesta de ionización con
 * `declaracionConfirmada` (la que salió de la ventana de S1). No guarda la
 * declaración en el archivo: eso lo hace el camino existente de la interfaz.
 * Revalida primero con `files`; si ya no vale, devuelve la propuesta inválida.
 */
export function aceptarPropuestaIonizacion(
  p: PropuestaIonizacion,
  files: WorkspaceFile[],
  declaracionConfirmada: ProtonationDeclaration,
  nota: string,
  ahora: string
): PropuestaIonizacion {
  exigirPendiente(p);
  if (!declaracionConfirmada.declared || declaracionConfirmada.bypassed) {
    throw new Error('Una omisión de la declaración no acepta la propuesta: la propuesta se rechaza o queda pendiente.');
  }
  const vigencia = revalidar(p, files);
  if (!vigencia.vigente) return aInvalida(p, vigencia.motivo, ahora);
  if (declaracionConfirmada.ph !== p.ph) {
    return aInvalida(
      p,
      `la declaración confirmada es a pH ${declaracionConfirmada.ph} y la propuesta era a pH ${p.ph}: no corresponde a lo que se propuso.`,
      ahora
    );
  }
  const tipos = new Set<string>([...Object.keys(p.decisions), ...Object.keys(declaracionConfirmada.decisions)]);
  const modificada = [...tipos].some(
    (t) =>
      p.decisions[t as IonizableGroupType] !== declaracionConfirmada.decisions[t as IonizableGroupType]
  );
  return { ...p, estado: 'aceptada', resueltaEn: ahora, notaResolucion: nota, modificadaPorUsuario: modificada };
}

export function aceptarPropuestaRegla(p: PropuestaRegla, nota: string, ahora: string): PropuestaRegla {
  exigirPendiente(p);
  return { ...p, estado: 'aceptada', resueltaEn: ahora, notaResolucion: nota };
}

function queProponia(p: Propuesta): string {
  if (p.tipo === 'criterio') return `cambiar ${p.clave} de ${p.valorActual} a ${p.valorPropuesto}`;
  if (p.tipo === 'ionizacion') {
    const d = Object.entries(p.decisions).map(([g, e]) => `${g} ${e}`).join(', ');
    return `declarar la ionización de ${p.fileName} a pH ${p.ph}${d ? ` (${d})` : ''}`;
  }
  return `regla «${p.titulo}»: controlar ${p.queControlar}`;
}

/** Línea de linaje: quién propuso, qué, por qué y qué hizo el usuario con eso. */
export function notaDeLinaje(p: Propuesta): string {
  const inicio = `Propuesta por la IA (id ${p.id}): ${queProponia(p)}; motivo de la IA: ${p.motivo || 'sin motivo'}`;
  const nota = p.notaResolucion ? ` Nota: ${p.notaResolucion}` : '';
  switch (p.estado) {
    case 'aceptada': {
      const mod = p.tipo === 'ionizacion' && p.modificadaPorUsuario ? ' (modificada por el usuario)' : '';
      return `${inicio}; confirmada por el usuario el ${p.resueltaEn}${mod}.${nota}`;
    }
    case 'rechazada':
      return `${inicio}; rechazada por el usuario el ${p.resueltaEn}.${nota}`;
    case 'invalida':
      return `${inicio}; inválida desde el ${p.resueltaEn}: ${p.notaResolucion}`;
    default:
      return `${inicio}; pendiente de confirmación del usuario.`;
  }
}

// ---------------------------------------------------------------------------
// Carga e importación

const TIPOS = new Set<string>(['ionizacion', 'criterio', 'regla']);
const ESTADOS = new Set<string>(['pendiente', 'aceptada', 'rechazada', 'invalida']);
const ESTADOS_DE_GRUPO = new Set<string>(['protonado', 'desprotonado', 'neutro']);

const esTexto = (v: unknown): v is string => typeof v === 'string';
const esTextoOAusente = (v: unknown): boolean => v === undefined || typeof v === 'string';
const esObjeto = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function estaBienFormada(c: unknown): c is Propuesta {
  if (!esObjeto(c)) return false;
  if (!esTexto(c.id) || c.id === '') return false;
  if (!esTexto(c.tipo) || !TIPOS.has(c.tipo)) return false;
  if (!esTexto(c.estado) || !ESTADOS.has(c.estado)) return false;
  if (c.origen !== 'ia' || !esTexto(c.motivo) || !esTexto(c.creadaEn)) return false;
  if (c.criteriosSha256AlProponer !== null && !esTexto(c.criteriosSha256AlProponer)) return false;
  if (!esTextoOAusente(c.resueltaEn) || !esTextoOAusente(c.notaResolucion)) return false;
  // Una propuesta resuelta tiene que decir cuándo; las pendientes no.
  if (c.estado !== 'pendiente' && !esTexto(c.resueltaEn)) return false;
  if (c.tipo === 'regla') return esTexto(c.titulo) && esTexto(c.queControlar) && esTexto(c.errorQueEvita);
  if (c.tipo === 'criterio') {
    return (
      esTexto(c.clave) &&
      esTexto(c.valorActual) &&
      esTexto(c.valorPropuesto) &&
      esTextoOAusente(c.sha256Antes) &&
      esTextoOAusente(c.sha256Despues)
    );
  }
  if (!esTexto(c.fileId) || !esTexto(c.fileName) || typeof c.ph !== 'number' || !Number.isFinite(c.ph)) return false;
  if (c.modificadaPorUsuario !== undefined && typeof c.modificadaPorUsuario !== 'boolean') return false;
  if (!esObjeto(c.decisions)) return false;
  return Object.entries(c.decisions).every(([g, e]) => TIPOS_DE_GRUPO.has(g) && esTexto(e) && ESTADOS_DE_GRUPO.has(e));
}

/**
 * Deja la lista de propuestas de una campaña cargada o importada con sólo lo bien
 * formado. Lo demás se descarta y se cuenta, para que la interfaz lo informe: un
 * registro con campos de otro tipo rompería la lectura del historial. Las
 * propuestas bien formadas se conservan tal cual, también las aceptadas o
 * rechazadas (son historial: el registro no gobierna ningún cálculo).
 */
export function normalizarPropuestas(crudo: unknown): { propuestas: Propuesta[]; descartadas: number } {
  if (crudo === undefined || crudo === null) return { propuestas: [], descartadas: 0 };
  if (!Array.isArray(crudo)) return { propuestas: [], descartadas: 1 };
  const vistos = new Set<string>();
  const propuestas: Propuesta[] = [];
  let descartadas = 0;
  for (const c of crudo) {
    if (!estaBienFormada(c) || vistos.has(c.id)) {
      descartadas++;
      continue;
    }
    vistos.add(c.id);
    propuestas.push(c);
  }
  return { propuestas, descartadas };
}

// ---------------------------------------------------------------------------
// Despacho de las llamadas del modelo

const FUNCIONES_QUE_PROPONEN = new Set(['proponer_ionizacion', 'proponer_criterio', 'proponer_regla']);

/** Máximo de caracteres por campo de texto libre que manda el modelo. */
export const TOPE_TEXTO_LIBRE = 4000;
const CAMPOS_DE_TEXTO_LIBRE = ['motivo', 'titulo', 'queControlar', 'errorQueEvita', 'valor', 'clave', 'fileId'] as const;

/**
 * Convierte la lista `[{grupo, estado}]` que manda el modelo al `Record` que
 * espera `crearPropuestaIonizacion`. Devuelve `null` y los problemas si la lista
 * está mal formada o repite un grupo (se tratan como propuesta inválida).
 */
function decisionesDeLista(lista: unknown): { decisiones: Record<string, string> | null; problemas: string[] } {
  if (!Array.isArray(lista)) {
    return { decisiones: null, problemas: ['«decisiones» tiene que ser una lista de {grupo, estado}.'] };
  }
  const decisiones: Record<string, string> = {};
  const problemas: string[] = [];
  const repetidos = new Set<string>();
  lista.forEach((item, i) => {
    if (!esObjeto(item) || typeof item.grupo !== 'string' || typeof item.estado !== 'string') {
      problemas.push(`el elemento ${i + 1} de «decisiones» no tiene la forma {grupo, estado}.`);
      return;
    }
    if (Object.prototype.hasOwnProperty.call(decisiones, item.grupo)) repetidos.add(item.grupo);
    else decisiones[item.grupo] = item.estado;
  });
  if (repetidos.size > 0) {
    problemas.push(`grupo repetido en «decisiones»: ${[...repetidos].join(', ')}.`);
  }
  return { decisiones: problemas.length > 0 ? null : decisiones, problemas };
}

/**
 * Atiende una llamada del modelo a `proponer_ionizacion`, `proponer_criterio` o
 * `proponer_regla`. SÓLO crea el registro: no recibe ni devuelve archivos, así
 * que no puede cambiar nada de la campaña. Con cualquier otra función devuelve
 * `null`. Nunca lanza: los argumentos mal formados dan una propuesta inválida
 * registrada, con el motivo.
 */
export function despacharPropuestaDelModelo(
  llamada: { name: string; args: Record<string, unknown> },
  files: WorkspaceFile[],
  ahora: string
): { propuesta: Propuesta; respuestaAlModelo: string } | null {
  if (!FUNCIONES_QUE_PROPONEN.has(llamada.name)) return null;
  const crudos = esObjeto(llamada.args) ? llamada.args : {};
  const problemas: string[] = [];

  // Omitir es saltear el control y lo decide sólo el usuario: un campo con
  // cualquier nombre que lo sugiera invalida la propuesta, aunque lo demás valga.
  // «omis» cubre «omision»/«motivoOmision», que no contienen «omit».
  const esDeOmitir = (k: string) => /omit|omis|bypass/i.test(k);
  for (const k of Object.keys(crudos)) {
    if (esDeOmitir(k)) problemas.push(`la IA no puede proponer omitir (campo recibido: ${k}).`);
  }
  // También dentro de cada elemento de «decisiones».
  if (Array.isArray(crudos.decisiones)) {
    for (const item of crudos.decisiones) {
      if (!esObjeto(item)) continue;
      for (const k of Object.keys(item)) {
        if (esDeOmitir(k)) problemas.push(`la IA no puede proponer omitir (campo recibido: ${k}).`);
      }
    }
  }

  // Tope por campo de texto libre: se informa cuántos caracteres llegaron y se guarda recortado.
  const args: Record<string, unknown> = { ...crudos };
  for (const campo of CAMPOS_DE_TEXTO_LIBRE) {
    const v = args[campo];
    if (typeof v === 'string' && v.length > TOPE_TEXTO_LIBRE) {
      problemas.push(
        `el campo «${campo}» trae ${v.length} caracteres y el máximo es ${TOPE_TEXTO_LIBRE}; se guardó recortado.`
      );
      args[campo] = v.slice(0, TOPE_TEXTO_LIBRE);
    }
  }
  if (Array.isArray(args.decisiones)) {
    args.decisiones = args.decisiones.map((item) => {
      if (!esObjeto(item) || typeof item.grupo !== 'string' || item.grupo.length <= TOPE_TEXTO_LIBRE) return item;
      problemas.push(
        `el campo «grupo» trae ${item.grupo.length} caracteres y el máximo es ${TOPE_TEXTO_LIBRE}; se guardó recortado.`
      );
      return { ...item, grupo: item.grupo.slice(0, TOPE_TEXTO_LIBRE) };
    });
  }

  const motivo = typeof args.motivo === 'string' ? args.motivo.trim() : '';
  if (!motivo) problemas.push('falta el motivo de la propuesta.');

  let propuesta: Propuesta;
  if (llamada.name === 'proponer_ionizacion') {
    const lista = decisionesDeLista(args.decisiones);
    problemas.push(...lista.problemas);
    propuesta = crearPropuestaIonizacion({
      files,
      fileId: texto(args.fileId),
      // `null` hace que el creador registre la propuesta como inválida.
      decisions: lista.decisiones as Record<string, string>,
      motivo,
      ahora,
    });
  } else if (llamada.name === 'proponer_criterio') {
    const v = args.valor;
    propuesta = crearPropuestaCriterio({
      files,
      clave: texto(args.clave),
      valorPropuesto: typeof v === 'number' && Number.isFinite(v) ? String(v) : texto(v),
      motivo,
      ahora,
    });
  } else {
    propuesta = crearPropuestaRegla({
      files,
      titulo: texto(args.titulo),
      queControlar: texto(args.queControlar),
      errorQueEvita: texto(args.errorQueEvita),
      motivo,
      ahora,
    });
  }

  if (problemas.length > 0) {
    propuesta =
      propuesta.estado === 'pendiente'
        ? invalidar(propuesta, problemas.join(' '), ahora)
        : { ...propuesta, notaResolucion: [...problemas, propuesta.notaResolucion ?? ''].join(' ').trim() };
  }

  const respuestaAlModelo =
    propuesta.estado === 'pendiente'
      ? `Propuesta registrada (id ${propuesta.id}). Queda pendiente de que el usuario la confirme; no se aplicó nada.`
      : `Propuesta inválida, registrada (id ${propuesta.id}): ${propuesta.notaResolucion}`;
  return { propuesta, respuestaAlModelo };
}

/**
 * Traza que el chat muestra de una llamada de propuesta. Una propuesta inválida
 * figura como error: no se registró nada que el usuario pueda confirmar.
 */
export function trazaDePropuesta(
  toolName: string,
  despacho: { propuesta: Propuesta; respuestaAlModelo: string }
): ChatToolTrace {
  return {
    toolName,
    label: `Propuesta (${despacho.propuesta.tipo})`,
    status: despacho.propuesta.estado === 'invalida' ? 'error' : 'ok',
    summary: despacho.respuestaAlModelo,
  };
}
