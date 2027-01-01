import { COSMORS_METHOD } from '../../engines/cosmors';
import { EngineError } from '../../engines/errors';
import { clavesUsadas, parametrosEfectivos, parametrosUsados, type ParametrosPaso } from '../../engines/parametros';
import { MOTORES, type MotorRegistrado } from '../../engines/versiones';
import type { FileKind, WorkspaceFile } from '../../types/workspace';
import {
  calcularDescriptores,
  calcularElectronica,
  calcularGeometria3D,
  calcularSolvatacion,
  declaracionDeArchivo,
  minimizarGeometria,
  smilesDeArchivo,
} from '../calculos';
import { DEFAULT_CRITERIA_FILENAME, resolveCampaignCriteria } from '../criteria';
import type { RegistroIonizacion, VeredictoInterlock } from '../harnessContenido';
import { InterlockError } from '../interlocks';
import { bytesToText, computeSha256, textToBytes } from '../provenance';
import { DEFINICION_RT_LN_GAMMA, GEOMETRIA_GENERADA_DESDE, NOTA_ANILLOS, serializarSalidaSolvatacion } from '../solvatacion/salida';
import { smilesCanonico } from '../solvatacion/referencia';
import { CRITERIO_ORDENAMIENTO, serializarArchivoOrdenamiento } from '../solvatacion/archivoOrdenamiento';
import { armarOrdenamiento, buscarSalidas } from '../solvatacion/ordenamiento';
import { DEFINICION_CORRELACION, resultadosDeReferencia } from '../solvatacion/referenciaCalculada';
import type { ArchivoRef, EntradaPaso, Experimento, IdHerramienta, PasoRegistrado, SolventeRegistrado } from './formato';

// Corre UN paso (una herramienta sobre un archivo) por las funciones gobernadas
// de `calculos.ts` y devuelve el archivo de salida más el registro del paso.
// No toca la interfaz ni el estado de la campaña: quien llama decide qué hacer
// con el archivo (crearlo en el árbol, comparar, etc.).

/**
 * Las herramientas que corren sobre un solo archivo (las que la interfaz lanza
 * hoy). `solvation` necesita además el archivo del solvente
 * (`ContextoPaso.solvente`) y `solvent_order` el experimento cuyos pasos ordena
 * (`ContextoPaso.experimento`).
 */
export type HerramientaImplementada = Exclude<IdHerramienta, 'solvation' | 'solvent_order'>;

/** Tipos de archivo que admite cada herramienta de un solo archivo, en el orden en que los busca el panel. */
export const TIPOS_ADMITIDOS: Record<HerramientaImplementada, Array<'smiles' | 'mol3d'>> = {
  descriptors: ['smiles', 'mol3d'],
  geometry_3d: ['smiles', 'mol3d'],
  minimize: ['mol3d', 'smiles'],
  electronic: ['smiles', 'mol3d'],
};

const TIPOS_ADMITIDOS_NUEVAS: Record<Exclude<IdHerramienta, HerramientaImplementada>, Array<'smiles' | 'mol3d'>> = {
  // Sólo smiles: el protocolo validado genera su propia geometría del SMILES (ver `motivoTipoNoAdmitido`).
  // El solvente también es siempre un archivo smiles (`ContextoPaso.solvente`).
  solvation: ['smiles'],
  // Su entrada son pasos anteriores, nunca un archivo de estructura.
  solvent_order: [],
};

/** Tipos de archivo de estructura que admite cualquier herramienta del formato, también las que todavía no corren. */
export function tiposAdmitidos(herramienta: IdHerramienta): Array<'smiles' | 'mol3d'> {
  return herramienta === 'solvation' || herramienta === 'solvent_order' ? TIPOS_ADMITIDOS_NUEVAS[herramienta] : TIPOS_ADMITIDOS[herramienta];
}

/**
 * Por qué una herramienta no admite un tipo de archivo. Para `solvation` con un
 * .mol lo dice: la geometría 3D que dio el usuario no se descarta en silencio.
 */
export function motivoTipoNoAdmitido(herramienta: IdHerramienta, tipo: string): string {
  const base = `la herramienta «${herramienta}» no admite una muestra de tipo «${tipo}».`;
  if (herramienta === 'solvation' && tipo !== 'smiles') {
    return `${base} En esta versión el protocolo validado de solvatación genera su propia geometría desde el SMILES (un confórmero MMFF94) y no usa una geometría 3D que se le dé: usá el archivo .smi de la molécula.`;
  }
  return base;
}

export interface ResultadoPaso {
  archivo: { nombre: string; kind: FileKind; bytes: Uint8Array };
  /** El texto que se le muestra al usuario al terminar la herramienta. */
  resumen: string;
  veredictos: VeredictoInterlock[];
  /** Registro del paso, estado `ok`. */
  registro: PasoRegistrado;
}

/** Un control (S1 o S3) frenó el paso: no hay archivo de salida ni números. */
export class PasoBloqueado extends Error {
  constructor(
    public causa: InterlockError,
    public registro: PasoRegistrado
  ) {
    super(causa.message);
    this.name = 'PasoBloqueado';
  }
}

/** El cálculo se canceló a pedido: no hay archivo de salida ni números; el registro queda en estado `cancelado`. */
export class PasoCancelado extends Error {
  constructor(public registro: PasoRegistrado) {
    super(`Se canceló «${registro.herramienta}»: no dejó ningún número.`);
    this.name = 'PasoCancelado';
  }
}

export interface ContextoPaso {
  files: WorkspaceFile[];
  /** Sólo `solvation`: el archivo smiles del solvente (el soluto es la entrada). */
  solvente?: WorkspaceFile;
  /** Sólo `solvation`: el nombre del solvente (el de la receta); si falta, el título del .smi o el nombre del archivo. */
  nombreSolvente?: string;
  /** Sólo `solvent_order`: el experimento (su muestra y sus pasos) cuyos pasos `solvation` se ordenan; la entrada es su muestra. */
  experimento?: Pick<Experimento, 'muestra' | 'pasos'>;
  parametros?: Partial<ParametrosPaso>;
  signal?: AbortSignal;
  ahora?: string;
  /** Va antes de la extensión del nombre de salida (p. ej. para no pisar el archivo de otra corrida). */
  sufijo?: string;
  /** Sólo `solvation`: número del paso en su cadena, para el nombre de salida cuando el nombre sin él ya está tomado (`nombreSalidaSolvatacion`). */
  numeroPaso?: number;
}

/** Nombre base de un archivo de usuario: sin extensión, en minúscula, sólo [a-z0-9_-], hasta 36 caracteres. */
export function sanitizeBaseName(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 36) || 'ligando';
}

/** Librerías que intervienen en cada herramienta (lo que `R1` compara con lo registrado). */
export const MOTORES_POR_HERRAMIENTA: Record<IdHerramienta, MotorRegistrado[]> = {
  descriptors: [MOTORES.openchemlib],
  geometry_3d: [MOTORES.openchemlib],
  minimize: [MOTORES.openchemlib],
  electronic: [MOTORES.openchemlib, MOTORES.occjs],
  solvation: [MOTORES.openchemlib, MOTORES.occjs],
  // Ordena resultados ya calculados: no tiene motor de cálculo propio.
  solvent_order: [],
};

/** Sólo los números finitos de primer nivel del resultado (el bloque `harness` y los textos quedan afuera). */
function valoresDe(resultado: object): Record<string, number> {
  const valores: Record<string, number> = {};
  for (const [k, v] of Object.entries(resultado)) {
    if (typeof v === 'number' && Number.isFinite(v)) valores[k] = v;
  }
  return valores;
}

/** La regla de qué parámetros usa cada herramienta vive en `engines/parametros.ts`; se reexporta para la cadena y la repetición. */
export { clavesUsadas };

/**
 * El SMILES y el nombre del archivo de un solvente: la primera línea que no está
 * vacía ni es comentario; el primer campo es el SMILES y el resto, si hay, el
 * nombre. Tiene que ser un archivo smiles que OpenChemLib lea; si no, error que
 * nombra el archivo.
 */
export function leerSolvente(f: WorkspaceFile): { smiles: string; canonico: string; titulo: string } {
  if (f.kind !== 'smiles') throw new Error(`El solvente «${f.name}» no es un archivo smiles (es de tipo «${f.kind}»): el solvente se da por su SMILES.`);
  const linea = bytesToText(f.bytes)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('#'));
  const [smiles = '', ...resto] = (linea ?? '').split(/\s+/);
  let canonico: string;
  try {
    if (!smiles) throw new Error('no tiene ningún SMILES');
    canonico = smilesCanonico(smiles);
  } catch (e) {
    throw new Error(`No se pudo leer el solvente «${f.name}»: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { smiles, canonico, titulo: resto.join(' ') };
}

function conSufijo(base: string, sufijo: string | undefined, extension: string): string {
  return `${base}${sufijo ?? ''}${extension}`;
}

/** Un nombre (de solvente) como parte de un nombre de archivo: en minúscula, sólo [a-z0-9_-], hasta 36 caracteres. */
function nombreEnArchivo(nombre: string): string {
  return nombre.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_|_$/g, '').slice(0, 36) || 'solvente';
}

/**
 * Nombre de la salida de un paso `solvation`: `${soluto}_solv_${solvente}[_pasoN]${sufijo}.json`, con el
 * NOMBRE del solvente (no el de su archivo), así dos solventes del mismo soluto no comparten nombre.
 * `numeroPaso` lo agrega quien corre una cadena cuando el nombre sin él ya está tomado (el mismo solvente dos veces).
 */
export function nombreSalidaSolvatacion(soluto: string, nombreSolvente: string, sufijo?: string, numeroPaso?: number): string {
  return conSufijo(`${sanitizeBaseName(soluto)}_solv_${nombreEnArchivo(nombreSolvente)}${numeroPaso !== undefined ? `_paso${numeroPaso}` : ''}`, sufijo, '.json');
}

export async function ejecutarPaso(
  herramienta: IdHerramienta,
  entrada: WorkspaceFile,
  entradaPaso: EntradaPaso,
  ctx: ContextoPaso
): Promise<ResultadoPaso> {
  if (herramienta === 'solvent_order') return ejecutarOrdenamiento(entrada, entradaPaso, ctx);
  if (herramienta === 'solvation' && entrada.kind !== 'smiles') throw new Error(`${entrada.name}: ${motivoTipoNoAdmitido(herramienta, entrada.kind)}`);
  if (!(tiposAdmitidos(herramienta) as FileKind[]).includes(entrada.kind)) {
    throw new Error(
      `La herramienta «${herramienta}» no admite archivos de tipo «${entrada.kind}» (${entrada.name}); admite: ${tiposAdmitidos(herramienta).join(', ')}.`
    );
  }
  const fecha = ctx.ahora ?? new Date().toISOString();
  const base = sanitizeBaseName(entrada.name);
  const criterios = resolveCampaignCriteria(ctx.files);
  // Sin archivo de criterios no hay con qué gobernar el paso ni qué registrar: no se calcula ni se registra un nombre vacío.
  if (criterios.fileName === null || criterios.sha256 === null) {
    throw new Error(
      `La herramienta «${herramienta}» no puede correr: la campaña no tiene archivo de criterios (${DEFAULT_CRITERIA_FILENAME}) que gobierne el paso.`
    );
  }
  const refCriterios: ArchivoRef = { nombre: criterios.fileName, sha256: criterios.sha256 };
  const entradaArchivo: ArchivoRef = { nombre: entrada.name, sha256: entrada.sha256 };
  // Valida los pedidos antes de calcular: una clave desconocida o inválida es un error, no un valor por defecto.
  const parametros = parametrosUsados(herramienta, entrada.kind, parametrosEfectivos(ctx.parametros, herramienta));
  // El solvente se valida antes de calcular: sin él, o ilegible, no hay paso.
  let solvente: { smiles: string; registrado: SolventeRegistrado } | undefined;
  if (herramienta === 'solvation') {
    if (!ctx.solvente) throw new Error(`La herramienta «solvation» necesita el archivo del solvente y no se lo pasaron (${entrada.name}): no corre.`);
    const leido = leerSolvente(ctx.solvente);
    solvente = {
      smiles: leido.smiles,
      registrado: {
        nombre: ctx.nombreSolvente ?? (leido.titulo || sanitizeBaseName(ctx.solvente.name)),
        smiles: leido.canonico,
        archivo: { nombre: ctx.solvente.name, sha256: ctx.solvente.sha256 },
      },
    };
  }
  const calculo = {
    files: ctx.files,
    declaracion: declaracionDeArchivo(entrada),
    ahora: ctx.ahora,
    parametros: ctx.parametros,
  };

  let nombre: string;
  let kind: FileKind;
  let texto: string;
  let resumen: string;
  let veredictos: VeredictoInterlock[] = [];
  let ionizacion: RegistroIonizacion | undefined;
  let motores: MotorRegistrado[] = MOTORES_POR_HERRAMIENTA[herramienta];
  let valores: Record<string, number>;

  try {
    if (herramienta === 'descriptors') {
      const { motores: usados, ...desc } = calcularDescriptores(smilesDeArchivo(entrada), calculo);
      motores = usados;
      nombre = conSufijo(`${base}_descriptores`, ctx.sufijo, '.json');
      kind = 'descriptors';
      // Como toda salida nueva, el archivo dice qué motor lo calculó (los números de `valores` no lo incluyen).
      texto = JSON.stringify({ ...desc, motores: usados }, null, 2) + '\n';
      resumen = `MW ${desc.molecularWeight} Da, cLogP ${desc.clogP}, TPSA ${desc.tpsa} Å², MR ${desc.molarRefractivity}`;
      valores = valoresDe(desc);
    } else if (herramienta === 'geometry_3d') {
      const conf = calcularGeometria3D(smilesDeArchivo(entrada), base, calculo);
      nombre = conSufijo(`${base}_conf3d`, ctx.sufijo, '.mol');
      kind = 'mol3d';
      texto = conf.molBlock;
      resumen = `Confórmero 3D MMFF94 generado (${conf.atoms.length} átomos, con hidrógenos; carga ${conf.cargaUsada})`;
      veredictos = conf.veredictos;
      ionizacion = conf.ionizacion;
      motores = conf.motores;
      valores = valoresDe(conf);
    } else if (herramienta === 'minimize') {
      const min = minimizarGeometria(bytesToText(entrada.bytes), entrada.kind, `${base}_min`, entrada.name, calculo);
      nombre = conSufijo(`${base}_minimizado`, ctx.sufijo, '.mol');
      kind = 'mol3d';
      texto = min.molBlock;
      resumen = `Energía ${min.initialEnergy} → ${min.finalEnergy} kcal/mol (ΔE ${min.deltaEnergy}, RMSD ${min.rmsdShift} Å)`;
      veredictos = min.veredictos;
      ionizacion = min.ionizacion;
      motores = min.motores;
      valores = valoresDe(min);
    } else if (herramienta === 'solvation') {
      const sv = solvente!;
      const smilesSoluto = smilesDeArchivo(entrada);
      const r = await calcularSolvatacion({ smiles: smilesSoluto }, { smiles: sv.smiles, nombre: sv.registrado.nombre }, { ...calculo, signal: ctx.signal });
      nombre = nombreSalidaSolvatacion(entrada.name, sv.registrado.nombre, ctx.sufijo, ctx.numeroPaso);
      kind = 'solvation';
      const geometria = (g: typeof r.soluto.geometria) => ({ numeros_atomicos: [...g.atomicNumbers], xyz_angstrom: [...g.xyz] });
      texto = serializarSalidaSolvatacion({
        rt_ln_gamma: r.rt_ln_gamma,
        unidad: 'kJ/mol',
        definicion: DEFINICION_RT_LN_GAMMA,
        temperatura_k: r.temperaturaK,
        soluto: {
          archivo: entradaArchivo,
          smiles: smilesSoluto,
          smiles_canonico: r.soluto.canonico,
          anillos: r.soluto.anillos,
          geometria: geometria(r.soluto.geometria),
        },
        solvente: {
          nombre: sv.registrado.nombre,
          archivo: sv.registrado.archivo,
          smiles: sv.smiles,
          smiles_canonico: r.solvente.canonico,
          anillos: r.solvente.anillos,
          geometria: geometria(r.solvente.geometria),
        },
        mismo_archivo: ctx.solvente!.id === entrada.id,
        geometria_generada_desde: GEOMETRIA_GENERADA_DESDE,
        anillos_al_motor: NOTA_ANILLOS,
        confórmeros: r.confórmeros,
        configuracion: { ...r.configuracion },
        metodo: COSMORS_METHOD,
        motor: MOTORES.occjs,
        terminos: r.terminos,
        harness: r.harness,
      });
      resumen = `RT ln γ (residual + combinatorial) ${r.rt_ln_gamma} kJ/mol: ${entrada.name} en ${sv.registrado.nombre} a ${r.temperaturaK} K (${COSMORS_METHOD}; ${r.confórmeros})`;
      veredictos = r.harness.veredictos;
      ionizacion = r.harness.ionizacion;
      motores = r.harness.motores ?? motores;
      valores = { ...valoresDe(r.terminos), rt_ln_gamma: r.rt_ln_gamma };
    } else {
      const el = await calcularElectronica(smilesDeArchivo(entrada), { ...calculo, signal: ctx.signal });
      nombre = conSufijo(`${base}_electronica`, ctx.sufijo, '.json');
      kind = 'electronic';
      texto = JSON.stringify(el, null, 2) + '\n';
      // calcularElectronica ya falló si el SCF no convergió: acá siempre hay convergencia.
      resumen = `HOMO ${el.homoEv} eV, LUMO ${el.lumoEv} eV, Gap ${el.gapEv} eV, Dipolo ${el.dipoleDebye} D (${el.method}; carga ${el.charge})`;
      veredictos = el.harness.veredictos;
      ionizacion = el.harness.ionizacion;
      motores = el.harness.motores ?? motores;
      valores = valoresDe(el);
    }
  } catch (e) {
    const sinSalida = (estado: 'bloqueado' | 'cancelado', veredictosDelPaso: VeredictoInterlock[]): PasoRegistrado => ({
      herramienta,
      entrada: entradaPaso,
      parametros,
      ...(solvente ? { solvente: solvente.registrado } : {}),
      estado,
      fecha,
      entradaArchivo,
      motores,
      criterios: refCriterios,
      veredictos: veredictosDelPaso,
    });
    if (e instanceof InterlockError) throw new PasoBloqueado(e, sinSalida('bloqueado', [e.veredicto]));
    // Sólo `solvation` registra la cancelación (las demás herramientas no la registran todavía).
    if (herramienta === 'solvation' && e instanceof EngineError && e.cancelado) throw new PasoCancelado(sinSalida('cancelado', []));
    throw e;
  }

  const bytes = textToBytes(texto);
  const registro: PasoRegistrado = {
    herramienta,
    entrada: entradaPaso,
    parametros,
    ...(solvente ? { solvente: solvente.registrado } : {}),
    estado: 'ok',
    fecha,
    entradaArchivo,
    motores,
    criterios: refCriterios,
    veredictos,
    salida: { nombre, sha256: await computeSha256(bytes), valores },
  };
  if (ionizacion) registro.ionizacion = ionizacion;
  return { archivo: { nombre, kind, bytes }, resumen, veredictos, registro };
}

/**
 * `solvent_order`: ordena pasos `solvation` del experimento por `rt_ln_gamma`
 * (reglas S4–S7 en `solvatacion/ordenamiento.ts`). La entrada es la muestra del
 * experimento y `entradaPaso` la lista de pasos; las salidas se buscan en
 * `ctx.files` y se vuelven a leer con su lector estricto. No tiene motor ni
 * parámetros; su salida no trae números propios (`valores` vacío): cita los de
 * los pasos de origen. S4 o S6 → `PasoBloqueado` sin archivo.
 */
async function ejecutarOrdenamiento(entrada: WorkspaceFile, entradaPaso: EntradaPaso, ctx: ContextoPaso): Promise<ResultadoPaso> {
  const herramienta = 'solvent_order';
  if (entradaPaso.tipo !== 'pasos') {
    throw new Error(`La herramienta «${herramienta}» toma como entrada una lista de pasos solvation del experimento (llegó una entrada de tipo ${entradaPaso.tipo}): no corre.`);
  }
  const exp = ctx.experimento;
  if (!exp) throw new Error(`La herramienta «${herramienta}» necesita el experimento cuyos pasos ordena y no se lo pasaron: no corre.`);
  if (entrada.name !== exp.muestra.nombre || entrada.sha256 !== exp.muestra.sha256) {
    throw new Error(
      `La herramienta «${herramienta}» corre sobre la muestra del experimento («${exp.muestra.nombre}», SHA-256 ${exp.muestra.sha256}) y llegó «${entrada.name}» (SHA-256 ${entrada.sha256}): no corre.`
    );
  }
  const pedidos = Object.entries(ctx.parametros ?? {}).filter(([, v]) => v !== undefined).map(([k]) => k);
  if (pedidos.length > 0) throw new Error(`La herramienta «${herramienta}» no usa parámetros y llegaron: ${pedidos.map((k) => `«${k}»`).join(', ')}. Sacalos.`);
  const criterios = resolveCampaignCriteria(ctx.files);
  if (criterios.fileName === null || criterios.sha256 === null) {
    throw new Error(`La herramienta «${herramienta}» no puede correr: la campaña no tiene archivo de criterios (${DEFAULT_CRITERIA_FILENAME}) que gobierne el paso.`);
  }
  const fecha = ctx.ahora ?? new Date().toISOString();
  const refCriterios: ArchivoRef = { nombre: criterios.fileName, sha256: criterios.sha256 };
  const numeros = [...entradaPaso.numeros];
  const comun = {
    herramienta,
    parametros: {},
    fecha,
    entradaArchivo: { nombre: entrada.name, sha256: entrada.sha256 },
    motores: MOTORES_POR_HERRAMIENTA[herramienta],
    criterios: refCriterios,
  } as const;

  const salidas = await buscarSalidas(exp.pasos, numeros, ctx.files);
  let o: ReturnType<typeof armarOrdenamiento>;
  try {
    o = armarOrdenamiento({
      experimento: exp,
      pasos: numeros,
      salidas,
      referencia: resultadosDeReferencia(),
      motoresVigentes: MOTORES_POR_HERRAMIENTA.solvation,
      criterios,
      ahora: fecha,
    });
  } catch (e) {
    if (e instanceof InterlockError) throw new PasoBloqueado(e, { ...comun, entrada: { tipo: 'pasos', numeros: [...numeros] }, motores: [...comun.motores], estado: 'bloqueado', veredictos: [e.veredicto] });
    throw e;
  }
  const nombre = conSufijo(`${sanitizeBaseName(entrada.name)}_ordenamiento`, ctx.sufijo, '.json');
  const bytes = textToBytes(
    serializarArchivoOrdenamiento({
      ordenamiento: o.filas,
      criterio: CRITERIO_ORDENAMIENTO,
      unidad: 'kJ/mol',
      definicion: DEFINICION_RT_LN_GAMMA,
      correlacion: DEFINICION_CORRELACION,
      soluto: o.soluto,
      temperaturaK: o.temperaturaK,
      configuracion: o.configuracion,
      metodo: o.metodo,
      motores: o.motores,
      parametros: o.parametros,
      conformeros: o.conformeros,
      entradas: o.entradas,
      sinResultado: o.sinResultado,
      repetidos: o.repetidos,
      validacion: o.validacion,
      dominio: o.dominio,
      harness: { criterios: { archivo: refCriterios.nombre, sha256: refCriterios.sha256 }, veredictos: o.veredictos },
    })
  );
  const lista = o.filas.map((f) => `${f.puesto}. ${f.solvente} (${f.rt_ln_gamma})`).join(', ');
  const resumen =
    `Ordenamiento de ${o.filas.length} solventes para ${entrada.name} a ${o.temperaturaK} K, de menor a mayor rt_ln_gamma (kJ/mol): ${lista}` +
    `${o.sinResultado.length ? `; sin resultado: ${o.sinResultado.map((s) => s.solvente).join(', ')}` : ''}` +
    `${o.dominio.fueraDeDominio.length ? `; ${o.dominio.fueraDeDominio.length} aviso(s) de fuera del dominio validado` : ''}. Orden relativo entre solventes.`;
  const registro: PasoRegistrado = {
    ...comun,
    entrada: { tipo: 'pasos', numeros: [...numeros] },
    motores: [...comun.motores],
    estado: 'ok',
    veredictos: o.veredictos,
    salida: { nombre, sha256: await computeSha256(bytes), valores: {} },
  };
  return { archivo: { nombre, kind: 'solvent_order', bytes }, resumen, veredictos: o.veredictos, registro };
}
