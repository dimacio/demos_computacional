/**
 * Archivo de un ordenamiento de solventes (`${muestra}_ordenamiento.json`, tipo
 * `solvent_order`): lo escribe el ejecutor y lo lee, con este lector estricto,
 * el auditor. La clave `ordenamiento` va primero: es la que usa `inferFileKind`
 * para reconocerlo. Los números son los `rt_ln_gamma` de los pasos `solvation`
 * de origen, citados por paso y con la huella de cada salida (`entradas`).
 */
import type { MotorRegistrado } from '../../engines/versiones';
import { Lector, ErrorDeFormato, type ArchivoRef } from '../experimentos/formato';
import type { VeredictoInterlock } from '../harnessContenido';
import { leerResultadoDeReferencia, type ResultadoDeReferencia } from './referenciaCalculada';
import { smilesCanonico } from './referencia';
import { DEFINICION_RT_LN_GAMMA, type ConfiguracionRegistrada } from './salida';

export const CRITERIO_ORDENAMIENTO = 'de menor a mayor rt_ln_gamma: menor valor, antes en el orden (orden relativo entre solventes para este soluto a esta temperatura)';
/** Las reglas que corren al ordenar, en este orden: son las únicas que lleva el bloque del harness del archivo. */
export const REGLAS_DEL_ORDENAMIENTO = ['S4', 'S5', 'S6', 'S7'] as const;
export const MOTIVOS_SIN_RESULTADO = ['cancelado', 'bloqueado', 'no_corrido', 'salida_ausente', 'salida_alterada', 'salida_ilegible'] as const;

export interface FilaOrdenamiento {
  puesto: number;
  solvente: string;
  /** SMILES canónico de OpenChemLib: la identidad del solvente. */
  smiles: string;
  rt_ln_gamma: number;
  /** Paso `solvation` de donde sale el valor. */
  paso: number;
  enTablasDeReferencia: boolean;
}
export interface SinResultado {
  solvente: string;
  smiles: string;
  paso: number;
  motivo: (typeof MOTIVOS_SIN_RESULTADO)[number];
  detalle: string;
}
export interface Repetido {
  solvente: string;
  smiles: string;
  pasoUsado: number;
  pasosDescartados: Array<{ paso: number; rt_ln_gamma: number }>;
}
export interface EntradaOrdenamiento {
  paso: number;
  salida: ArchivoRef;
}

export interface ArchivoOrdenamiento {
  ordenamiento: FilaOrdenamiento[];
  criterio: typeof CRITERIO_ORDENAMIENTO;
  unidad: 'kJ/mol';
  definicion: typeof DEFINICION_RT_LN_GAMMA;
  soluto: ArchivoRef & { smiles: string };
  temperaturaK: number;
  configuracion: ConfiguracionRegistrada;
  metodo: string;
  motores: MotorRegistrado[];
  parametros: { semilla: number; max_iteraciones: number };
  /** S5. */
  conformeros: string;
  /** Los pasos con resultado que se leyeron (los usados y los repetidos), con la huella de su salida. */
  entradas: EntradaOrdenamiento[];
  sinResultado: SinResultado[];
  repetidos: Repetido[];
  /** S6: lo que se validó, tal cual. */
  validacion: ResultadoDeReferencia[];
  /** S7. */
  dominio: { texto: string; fueraDeDominio: string[] };
  harness: { criterios: { archivo: string; sha256: string }; veredictos: VeredictoInterlock[] };
}

/** Texto del archivo, en el orden de claves de `ArchivoOrdenamiento`. */
export function serializarArchivoOrdenamiento(a: ArchivoOrdenamiento): string {
  const ordenado: ArchivoOrdenamiento = {
    ordenamiento: a.ordenamiento,
    criterio: a.criterio,
    unidad: a.unidad,
    definicion: a.definicion,
    soluto: a.soluto,
    temperaturaK: a.temperaturaK,
    configuracion: a.configuracion,
    metodo: a.metodo,
    motores: a.motores,
    parametros: a.parametros,
    conformeros: a.conformeros,
    entradas: a.entradas,
    sinResultado: a.sinResultado,
    repetidos: a.repetidos,
    validacion: a.validacion,
    dominio: a.dominio,
    harness: a.harness,
  };
  return JSON.stringify(ordenado, null, 2) + '\n';
}

const HEX64 = /^[0-9a-f]{64}$/;
type Obj = Record<string, unknown>;

/**
 * Lee un archivo de ordenamiento. Estricto: una clave desconocida, faltante o de
 * tipo equivocado es `ErrorDeFormato` con el archivo, la clave y lo esperado.
 * Además: al menos dos filas, cada una con un SMILES canónico no repetido, un
 * valor y un puesto coherente con el orden creciente, y un paso que figura en
 * `entradas` (con su huella); al menos un resultado de validación; y el bloque del
 * harness con exactamente los veredictos de S4, S5, S6 y S7 en estado «pasa».
 */
export function leerArchivoOrdenamiento(texto: string, nombre: string): ArchivoOrdenamiento {
  let crudo: unknown;
  try {
    crudo = JSON.parse(texto);
  } catch (e) {
    throw new ErrorDeFormato(nombre, 'sintaxis', `JSON válido (${e instanceof Error ? e.message : String(e)})`);
  }
  const L: Lector = new Lector(nombre);
  const o = L.tabla(crudo, '', [
    'ordenamiento', 'criterio', 'unidad', 'definicion', 'soluto', 'temperaturaK', 'configuracion', 'metodo', 'motores', 'parametros', 'conformeros',
    'entradas', 'sinResultado', 'repetidos', 'validacion', 'dominio', 'harness',
  ]);
  const fijo = <T extends string>(k: string, valor: T): T => {
    if (o[k] !== valor) L.falla(k, `el texto «${valor}»`);
    return valor;
  };
  const texto_ = (t: Obj, k: string, r: string) => {
    const s = L.cadena(t, k, r);
    if (s.trim() === '') L.falla(r ? `${r}.${k}` : k, 'un texto que no esté vacío');
    return s;
  };
  const paso = (t: Obj, k: string, r: string) => {
    const n = L.entero(t, k, r);
    if (n < 1) L.falla(`${r}.${k}`, 'un número de paso (entero mayor que cero)');
    return n;
  };
  const canonico = (t: Obj, r: string) => {
    const s = texto_(t, 'smiles', r);
    let c: string;
    try {
      c = smilesCanonico(s);
    } catch {
      L.falla(`${r}.smiles`, `un SMILES que OpenChemLib pueda leer (llegó «${s}»)`);
    }
    if (c !== s) L.falla(`${r}.smiles`, `el SMILES canónico de OpenChemLib («${c}»; llegó «${s}»)`);
    return s;
  };

  const criterio = fijo('criterio', CRITERIO_ORDENAMIENTO);
  const unidad = fijo('unidad', 'kJ/mol');
  const definicion = fijo('definicion', DEFINICION_RT_LN_GAMMA);

  const so = L.tabla(o.soluto, 'soluto', ['nombre', 'sha256', 'smiles']);
  const solutoSha = L.cadena(so, 'sha256', 'soluto');
  if (!HEX64.test(solutoSha)) L.falla('soluto.sha256', 'un SHA-256 de 64 caracteres hexadecimales en minúscula');
  const soluto = { nombre: texto_(so, 'nombre', 'soluto'), sha256: solutoSha, smiles: canonico(so, 'soluto') };

  const temperaturaK = L.numero(o, 'temperaturaK', '');
  if (temperaturaK <= 0) L.falla('temperaturaK', 'un número mayor que cero (kelvin)');
  const c = L.tabla(o.configuracion, 'configuracion', ['metodo', 'base', 'puntos_angulares', 'radio_sonda', 'volumen_liquido']);
  const configuracion: ConfiguracionRegistrada = {
    metodo: texto_(c, 'metodo', 'configuracion'),
    base: texto_(c, 'base', 'configuracion'),
    puntos_angulares: L.entero(c, 'puntos_angulares', 'configuracion'),
    radio_sonda: L.numero(c, 'radio_sonda', 'configuracion'),
    volumen_liquido: L.numero(c, 'volumen_liquido', 'configuracion'),
  };
  const metodo = texto_(o, 'metodo', '');
  const motores = L.lista(o.motores, 'motores').map((m, i) => {
    const r = `motores[${i + 1}]`;
    const t = L.tabla(m, r, ['nombre', 'version']);
    return { nombre: texto_(t, 'nombre', r), version: texto_(t, 'version', r) };
  });
  if (motores.length === 0) L.falla('motores', 'al menos un motor con su versión');
  const p = L.tabla(o.parametros, 'parametros', ['semilla', 'max_iteraciones']);
  const parametros = { semilla: paso(p, 'semilla', 'parametros'), max_iteraciones: paso(p, 'max_iteraciones', 'parametros') };
  const conformeros = texto_(o, 'conformeros', '');

  const entradas = L.lista(o.entradas, 'entradas').map((e, i): EntradaOrdenamiento => {
    const r = `entradas[${i + 1}]`;
    const t = L.tabla(e, r, ['paso', 'salida']);
    return { paso: paso(t, 'paso', r), salida: L.archivoRef(t.salida, `${r}.salida`) };
  });
  const pasosConResultado = new Set<number>();
  entradas.forEach((e, i) => {
    if (pasosConResultado.has(e.paso)) L.falla(`entradas[${i + 1}].paso`, `un paso que no se repita (el paso ${e.paso} ya está)`);
    pasosConResultado.add(e.paso);
  });
  const enEntradas = (n: number, r: string) => {
    if (!pasosConResultado.has(n)) L.falla(r, `un paso que figure en entradas (con la huella de su salida); el paso ${n} no está`);
  };

  const filas = L.lista(o.ordenamiento, 'ordenamiento').map((f, i): FilaOrdenamiento => {
    const r = `ordenamiento[${i + 1}]`;
    const t = L.tabla(f, r, ['puesto', 'solvente', 'smiles', 'rt_ln_gamma', 'paso', 'enTablasDeReferencia']);
    const fila = {
      puesto: paso(t, 'puesto', r),
      solvente: texto_(t, 'solvente', r),
      smiles: canonico(t, r),
      rt_ln_gamma: L.numero(t, 'rt_ln_gamma', r),
      paso: paso(t, 'paso', r),
      enTablasDeReferencia: L.booleano(t, 'enTablasDeReferencia', r),
    };
    enEntradas(fila.paso, `${r}.paso`);
    return fila;
  });
  if (filas.length < 2) L.falla('ordenamiento', `al menos dos filas (un ordenamiento compara dos solventes o más; hay ${filas.length})`);
  filas.forEach((f, i) => {
    const r = `ordenamiento[${i + 1}]`;
    if (i > 0 && f.rt_ln_gamma < filas[i - 1].rt_ln_gamma) L.falla(`${r}.rt_ln_gamma`, 'un valor mayor o igual al de la fila anterior (las filas van en orden de rt_ln_gamma creciente)');
    if (filas.findIndex((g) => g.smiles === f.smiles) !== i) L.falla(`${r}.smiles`, `un solvente que no se repita (${f.smiles} ya está)`);
    const puesto = 1 + filas.filter((g) => g.rt_ln_gamma < f.rt_ln_gamma).length;
    if (f.puesto !== puesto) L.falla(`${r}.puesto`, `el puesto que le toca por su valor en el orden (${puesto})`);
  });

  const sinResultado = L.lista(o.sinResultado, 'sinResultado').map((s, i): SinResultado => {
    const r = `sinResultado[${i + 1}]`;
    const t = L.tabla(s, r, ['solvente', 'smiles', 'paso', 'motivo', 'detalle']);
    return { solvente: texto_(t, 'solvente', r), smiles: canonico(t, r), paso: paso(t, 'paso', r), motivo: L.uno(t, 'motivo', r, MOTIVOS_SIN_RESULTADO), detalle: texto_(t, 'detalle', r) };
  });
  const repetidos = L.lista(o.repetidos, 'repetidos').map((x, i): Repetido => {
    const r = `repetidos[${i + 1}]`;
    const t = L.tabla(x, r, ['solvente', 'smiles', 'pasoUsado', 'pasosDescartados']);
    const rep: Repetido = {
      solvente: texto_(t, 'solvente', r),
      smiles: canonico(t, r),
      pasoUsado: paso(t, 'pasoUsado', r),
      pasosDescartados: L.lista(t.pasosDescartados, `${r}.pasosDescartados`).map((d, j) => {
        const rd = `${r}.pasosDescartados[${j + 1}]`;
        const td = L.tabla(d, rd, ['paso', 'rt_ln_gamma']);
        const n = paso(td, 'paso', rd);
        enEntradas(n, `${rd}.paso`);
        return { paso: n, rt_ln_gamma: L.numero(td, 'rt_ln_gamma', rd) };
      }),
    };
    enEntradas(rep.pasoUsado, `${r}.pasoUsado`);
    if (rep.pasosDescartados.length === 0) L.falla(`${r}.pasosDescartados`, 'al menos un paso descartado');
    return rep;
  });

  const validacion = L.lista(o.validacion, 'validacion').map((v, i) => leerResultadoDeReferencia(L, v, `validacion[${i + 1}]`));
  if (validacion.length === 0) L.falla('validacion', 'al menos un resultado del caso de referencia (S6: sin lo validado no hay ordenamiento)');

  const d = L.tabla(o.dominio, 'dominio', ['texto', 'fueraDeDominio']);
  const dominio = {
    texto: texto_(d, 'texto', 'dominio'),
    fueraDeDominio: L.lista(d.fueraDeDominio, 'dominio.fueraDeDominio').map((x, i) => {
      if (typeof x !== 'string' || x.trim() === '' || x.includes('\n')) L.falla(`dominio.fueraDeDominio[${i + 1}]`, 'una línea de texto no vacía');
      return x;
    }),
  };

  const h = L.tabla(o.harness, 'harness', ['criterios', 'veredictos']);
  const cr = L.tabla(h.criterios, 'harness.criterios', ['archivo', 'sha256']);
  const criteriosSha = L.cadena(cr, 'sha256', 'harness.criterios');
  if (!HEX64.test(criteriosSha)) L.falla('harness.criterios.sha256', 'un SHA-256 de 64 caracteres hexadecimales en minúscula');
  const veredictos = L.lista(h.veredictos, 'harness.veredictos').map((v, i) => L.veredicto(v, `harness.veredictos[${i + 1}]`));
  const reglas = veredictos.map((v) => `${v.regla} ${v.estado}`).join(', ');
  if (reglas !== REGLAS_DEL_ORDENAMIENTO.map((r) => `${r} pasa`).join(', ')) {
    L.falla('harness.veredictos', `los veredictos de las reglas que corren al ordenar: ${REGLAS_DEL_ORDENAMIENTO.join(', ')}, en ese orden y en estado pasa (llegó: ${reglas || 'ninguno'})`);
  }

  return {
    ordenamiento: filas,
    criterio,
    unidad,
    definicion,
    soluto,
    temperaturaK,
    configuracion,
    metodo,
    motores,
    parametros,
    conformeros,
    entradas,
    sinResultado,
    repetidos,
    validacion,
    dominio,
    harness: { criterios: { archivo: texto_(cr, 'archivo', 'harness.criterios'), sha256: criteriosSha }, veredictos },
  };
}
