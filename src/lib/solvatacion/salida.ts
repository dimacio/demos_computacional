/**
 * Archivo de salida de un paso `solvation` (`${soluto}_solv_${nombre del solvente}[_pasoN].json`):
 * lo escribe el ejecutor y lo vuelve a leer, con un lector estricto, quien arma
 * el ordenamiento. Lleva la identidad de las dos moléculas (archivo y huella,
 * SMILES tal cual y canónico, anillos, geometría usada), la temperatura, la
 * configuración fija del motor, el motor y su versión, todos los términos y el
 * bloque del harness. `rt_ln_gamma` va primero: es la clave por la que
 * `inferFileKind` reconoce el archivo.
 */
import { CONFIGURACION_COSMORS, type TerminosCosmoRs } from '../../engines/cosmors';
import type { MotorRegistrado } from '../../engines/versiones';
import { ErrorDeFormato, Lector, type ArchivoRef } from '../experimentos/formato';
import type { BloqueHarness } from '../harnessContenido';

export const DEFINICION_RT_LN_GAMMA = 'rt_ln_gamma = residual + combinatorial (kJ/mol)';
/** occjs recibe un solo número de anillos, el del soluto; el del solvente se cuenta y se registra. */
/** De qué SMILES sale la geometría 3D de las dos moléculas. */
export const GEOMETRIA_GENERADA_DESDE =
  'SMILES canónico de OpenChemLib (smiles_canonico) de cada molécula: la misma molécula escrita de otra forma da la misma geometría';
export const NOTA_ANILLOS =
  'anillos: número ciclomático (enlaces − átomos + fragmentos), igual al tamaño del conjunto mínimo de anillos, con los átomos y enlaces de OpenChemLib; occjs recibe los del soluto; los del solvente se cuentan igual y se registran, no entran al cálculo';

export interface GeometriaRegistrada {
  numeros_atomicos: number[];
  /** Ångström, planas [x0, y0, z0, x1, …], con hidrógenos explícitos. */
  xyz_angstrom: number[];
}

export interface MoleculaRegistrada {
  archivo: ArchivoRef;
  /** SMILES leído del archivo .smi, tal como está escrito (no es de donde sale la geometría). */
  smiles: string;
  /** SMILES canónico de OpenChemLib: la identidad de la molécula y de donde sale su geometría. */
  smiles_canonico: string;
  /** Número ciclomático (enlaces − átomos + fragmentos), igual al tamaño del conjunto mínimo de anillos, con los átomos y enlaces de OpenChemLib. */
  anillos: number;
  geometria: GeometriaRegistrada;
}

export interface ConfiguracionRegistrada {
  metodo: string;
  base: string;
  puntos_angulares: number;
  radio_sonda: number;
  volumen_liquido: number;
}

export interface SalidaSolvatacion {
  rt_ln_gamma: number;
  unidad: 'kJ/mol';
  definicion: typeof DEFINICION_RT_LN_GAMMA;
  temperatura_k: number;
  soluto: MoleculaRegistrada;
  solvente: MoleculaRegistrada & { nombre: string };
  /** Verdadero si soluto y solvente son el mismo archivo (autosolvatación, p. ej. etanol en etanol). */
  mismo_archivo: boolean;
  geometria_generada_desde: typeof GEOMETRIA_GENERADA_DESDE;
  anillos_al_motor: typeof NOTA_ANILLOS;
  /** Qué se hizo con los confórmeros, generado de los parámetros. */
  confórmeros: string;
  configuracion: ConfiguracionRegistrada;
  /** Etiqueta del método (`COSMORS_METHOD`). */
  metodo: string;
  /** El motor de openCOSMO-RS y su versión. */
  motor: MotorRegistrado;
  terminos: TerminosCosmoRs;
  harness: BloqueHarness;
}

/** Texto del archivo, en el orden de claves de `SalidaSolvatacion`. */
export function serializarSalidaSolvatacion(s: SalidaSolvatacion): string {
  const ordenada: SalidaSolvatacion = {
    rt_ln_gamma: s.rt_ln_gamma,
    unidad: s.unidad,
    definicion: s.definicion,
    temperatura_k: s.temperatura_k,
    soluto: s.soluto,
    solvente: s.solvente,
    mismo_archivo: s.mismo_archivo,
    geometria_generada_desde: s.geometria_generada_desde,
    anillos_al_motor: s.anillos_al_motor,
    confórmeros: s.confórmeros,
    configuracion: s.configuracion,
    metodo: s.metodo,
    motor: s.motor,
    terminos: s.terminos,
    harness: s.harness,
  };
  return JSON.stringify(ordenada, null, 2) + '\n';
}

const CLAVES_TERMINOS: Array<keyof TerminosCosmoRs> = [
  'dielectric', 'residual', 'combinatorial', 'vdw', 'ring', 'referenceState', 'eta', 'total', 'cavityArea', 'cavityVolume', 'numRings',
];
const CLAVES_CONFIGURACION = Object.keys(CONFIGURACION_COSMORS) as Array<keyof ConfiguracionRegistrada>;
const HEX64 = /^[0-9a-f]{64}$/;
type Obj = Record<string, unknown>;

/** JSON no tiene «ausente» para null en estos campos: null es lo mismo que no escribir la clave. */
function sinNulos(v: unknown, claves: string[]): unknown {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return v;
  const o = { ...(v as Obj) };
  for (const k of claves) if (o[k] === null) delete o[k];
  return o;
}

/**
 * Lee un archivo de salida de `solvation`. Estricto: una clave desconocida, una
 * que falta o una de tipo equivocado es `ErrorDeFormato` con el archivo, la clave
 * y lo esperado. También se rechaza un `rt_ln_gamma` que no es
 * `residual + combinatorial` de sus términos y una temperatura distinta de la del
 * harness.
 */
export function leerSalidaSolvatacion(texto: string, nombre: string): SalidaSolvatacion {
  let crudo: unknown;
  try {
    crudo = JSON.parse(texto);
  } catch (e) {
    throw new ErrorDeFormato(nombre, 'sintaxis', `JSON válido (${e instanceof Error ? e.message : String(e)})`);
  }
  const L = new Lector(nombre);
  const o = L.tabla(crudo, '', [
    'rt_ln_gamma', 'unidad', 'definicion', 'temperatura_k', 'soluto', 'solvente', 'mismo_archivo', 'geometria_generada_desde', 'anillos_al_motor', 'confórmeros',
    'configuracion', 'metodo', 'motor', 'terminos', 'harness',
  ]);
  const fijo = <T extends string>(k: string, valor: T): T => {
    if (o[k] !== valor) L.falla(k, `el texto «${valor}»`);
    return valor;
  };
  const noNegativo = (t: Obj, k: string, ruta: string) => {
    const n = L.entero(t, k, ruta);
    if (n < 0) L.falla(`${ruta}.${k}`, 'un entero mayor o igual a cero');
    return n;
  };
  const archivo = (v: unknown, ruta: string): ArchivoRef => {
    const t = L.tabla(v, ruta, ['nombre', 'sha256']);
    const sha256 = L.cadena(t, 'sha256', ruta);
    if (!HEX64.test(sha256)) L.falla(`${ruta}.sha256`, 'un SHA-256 de 64 caracteres hexadecimales en minúscula');
    return { nombre: L.cadena(t, 'nombre', ruta), sha256 };
  };
  const listaDeNumeros = (v: unknown, ruta: string, enteros: boolean): number[] =>
    L.lista(v, ruta).map((x, i): number => {
      if (typeof x !== 'number' || !Number.isFinite(x) || (enteros && (!Number.isInteger(x) || x < 1))) {
        L.falla(`${ruta}[${i + 1}]`, enteros ? 'un número atómico (entero mayor que cero)' : 'un número finito');
      }
      return x as number;
    });
  const molecula = (v: unknown, ruta: string, conNombre: boolean): MoleculaRegistrada & { nombre?: string } => {
    const t = L.tabla(v, ruta, ['archivo', 'smiles', 'smiles_canonico', 'anillos', 'geometria', ...(conNombre ? ['nombre'] : [])]);
    const g = L.tabla(t.geometria, `${ruta}.geometria`, ['numeros_atomicos', 'xyz_angstrom']);
    const z = listaDeNumeros(g.numeros_atomicos, `${ruta}.geometria.numeros_atomicos`, true);
    const xyz = listaDeNumeros(g.xyz_angstrom, `${ruta}.geometria.xyz_angstrom`, false);
    if (z.length === 0) L.falla(`${ruta}.geometria.numeros_atomicos`, 'al menos un átomo');
    if (xyz.length !== 3 * z.length) L.falla(`${ruta}.geometria.xyz_angstrom`, `tres coordenadas por átomo (${3 * z.length} números; hay ${xyz.length})`);
    const res: MoleculaRegistrada & { nombre?: string } = {
      archivo: archivo(t.archivo, `${ruta}.archivo`),
      smiles: L.cadena(t, 'smiles', ruta),
      smiles_canonico: L.cadena(t, 'smiles_canonico', ruta),
      anillos: noNegativo(t, 'anillos', ruta),
      geometria: { numeros_atomicos: z, xyz_angstrom: xyz },
    };
    if (conNombre) res.nombre = L.cadena(t, 'nombre', ruta);
    return res;
  };

  const rt = L.numero(o, 'rt_ln_gamma', '');
  const unidad = fijo('unidad', 'kJ/mol');
  const definicion = fijo('definicion', DEFINICION_RT_LN_GAMMA);
  const temperatura = L.numero(o, 'temperatura_k', '');
  if (temperatura <= 0) L.falla('temperatura_k', 'un número mayor que cero (kelvin)');
  const soluto = molecula(o.soluto, 'soluto', false);
  const solvente = molecula(o.solvente, 'solvente', true) as MoleculaRegistrada & { nombre: string };
  const mismoArchivo = L.booleano(o, 'mismo_archivo', '');
  const geometriaDesde = fijo('geometria_generada_desde', GEOMETRIA_GENERADA_DESDE);
  const anillosAlMotor = fijo('anillos_al_motor', NOTA_ANILLOS);
  const conformeros = L.cadena(o, 'confórmeros', '');

  const c = L.tabla(o.configuracion, 'configuracion', CLAVES_CONFIGURACION);
  const configuracion: ConfiguracionRegistrada = {
    metodo: L.cadena(c, 'metodo', 'configuracion'),
    base: L.cadena(c, 'base', 'configuracion'),
    puntos_angulares: L.entero(c, 'puntos_angulares', 'configuracion'),
    radio_sonda: L.numero(c, 'radio_sonda', 'configuracion'),
    volumen_liquido: L.numero(c, 'volumen_liquido', 'configuracion'),
  };
  const metodo = L.cadena(o, 'metodo', '');
  const m = L.tabla(o.motor, 'motor', ['nombre', 'version']);
  const motor = { nombre: L.cadena(m, 'nombre', 'motor'), version: L.cadena(m, 'version', 'motor') };

  const t = L.tabla(o.terminos, 'terminos', CLAVES_TERMINOS);
  const terminos = Object.fromEntries(CLAVES_TERMINOS.map((k) => [k, L.numero(t, k, 'terminos')])) as unknown as TerminosCosmoRs;
  if (!Number.isInteger(terminos.numRings)) L.falla('terminos.numRings', 'un número entero');
  if (terminos.numRings !== soluto.anillos) L.falla('terminos.numRings', `los anillos del soluto (${soluto.anillos})`);
  if (rt !== terminos.residual + terminos.combinatorial) {
    L.falla('rt_ln_gamma', `residual + combinatorial de los términos (${terminos.residual + terminos.combinatorial})`);
  }

  const h = L.tabla(o.harness, 'harness', ['criterios', 'ionizacion', 'veredictos', 'motores', 'parametros']);
  const cr = L.tabla(h.criterios, 'harness.criterios', ['archivo', 'sha256']);
  const criteriosSha = L.cadena(cr, 'sha256', 'harness.criterios');
  if (!HEX64.test(criteriosSha)) L.falla('harness.criterios.sha256', 'un SHA-256 de 64 caracteres hexadecimales en minúscula');
  const p = L.tabla(h.parametros, 'harness.parametros', ['temperatura', 'semilla', 'max_iteraciones']);
  const harness: BloqueHarness = {
    criterios: { archivo: L.cadena(cr, 'archivo', 'harness.criterios'), sha256: criteriosSha },
    ionizacion: L.ionizacion(sinNulos(h.ionizacion, ['cargaDeclarada']), 'harness.ionizacion'),
    veredictos: L.lista(h.veredictos, 'harness.veredictos').map((v, i) =>
      L.veredicto(sinNulos(v, ['criteriosArchivo', 'criteriosSha256']), `harness.veredictos[${i + 1}]`)
    ),
    motores: L.lista(h.motores, 'harness.motores').map((x, i) => {
      const r = `harness.motores[${i + 1}]`;
      const mt = L.tabla(x, r, ['nombre', 'version']);
      return { nombre: L.cadena(mt, 'nombre', r), version: L.cadena(mt, 'version', r) };
    }),
    parametros: {
      temperatura: L.numero(p, 'temperatura', 'harness.parametros'),
      semilla: L.entero(p, 'semilla', 'harness.parametros'),
      max_iteraciones: L.entero(p, 'max_iteraciones', 'harness.parametros'),
    },
  };
  if (temperatura !== harness.parametros!.temperatura) L.falla('temperatura_k', `la temperatura del harness (${harness.parametros!.temperatura} K)`);

  return {
    rt_ln_gamma: rt,
    unidad,
    definicion,
    temperatura_k: temperatura,
    soluto,
    solvente,
    mismo_archivo: mismoArchivo,
    geometria_generada_desde: geometriaDesde,
    anillos_al_motor: anillosAlMotor,
    confórmeros: conformeros,
    configuracion,
    metodo,
    motor,
    terminos,
    harness,
  };
}
