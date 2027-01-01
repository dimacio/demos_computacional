/**
 * Resultado del caso de referencia calculado con el motor de la app
 * (`src/data/referencia-calculada/resultado-calculado.json`): para cada conjunto
 * experimental de `CONJUNTOS`, con qué motor, configuración y parámetros se
 * calculó, y qué Spearman y Kendall dio contra la tabla. Es lo que la regla S6
 * compara con los pasos que se ordenan y lo que todo ordenamiento muestra.
 *
 * Lector estricto: una clave desconocida, faltante o de tipo equivocado es
 * `ErrorDeFormato` con el archivo, la clave y lo esperado. El archivo va vacío
 * (`{ "conjuntos": [] }`) hasta que se genere con el motor de la app; vacío, S6
 * no deja ordenar.
 */
import type { MotorRegistrado } from '../../engines/versiones';
import resultadoCalculado from '../../data/referencia-calculada/resultado-calculado.json';
import { Lector } from '../experimentos/formato';
import { kendallTauB, spearman } from './estadistica';
import { CONJUNTOS, smilesCanonico } from './referencia';
import type { ConfiguracionRegistrada } from './salida';

export const ARCHIVO_RESULTADO_CALCULADO = 'src/data/referencia-calculada/resultado-calculado.json';

/**
 * Qué se correlaciona y en qué sentido. Texto fijo: va junto a Spearman y Kendall
 * en el archivo de referencia, en el de ordenamiento y en los textos de S6 y S7.
 */
export const DEFINICION_CORRELACION =
  'Spearman y Kendall tau-b entre el valor experimental del conjunto (mayor = más soluto disuelto) y −rt_ln_gamma (mayor = antes en el ordenamiento); puesto experimental 1 = mayor valor experimental, puesto calculado 1 = menor rt_ln_gamma; los iguales comparten el puesto';
/**
 * Spearman y Kendall se guardan redondeados a 3 decimales, como se publicaron
 * (issue #18), y el lector los recalcula de los pares y compara con igualdad
 * exacta después de redondear el recalculado a esos mismos decimales.
 */
export const DECIMALES_CORRELACION = 3;
/** Peores casos: los pares con mayor |puesto experimental − puesto calculado| (sin los que coinciden), hasta tres; desempate por puesto experimental y SMILES. */
export const CANTIDAD_PEORES_CASOS = 3;

export interface ParDeReferencia {
  /** Nombre tal como lo trae la tabla del conjunto. */
  solvente: string;
  /** SMILES canónico de OpenChemLib. */
  smiles: string;
  /** El valor de la tabla, en su unidad. */
  experimental: number;
  /** residual + combinatorial (kJ/mol) calculado con el motor de la app. */
  rt_ln_gamma: number;
}

export interface ResultadoDeReferencia {
  /** Id de un conjunto de `CONJUNTOS`. */
  conjunto: string;
  motores: MotorRegistrado[];
  configuracion: ConfiguracionRegistrada;
  parametros: { semilla: number; max_iteraciones: number };
  temperaturaK: number;
  /** Pares (solvente con valor experimental y calculado) que entraron a la correlación. */
  n: number;
  spearman: number;
  kendall: number;
  /** El solvente se identifica por su SMILES además del nombre. */
  peoresCasos: Array<{ solvente: string; smiles: string; puestoExperimental: number; puestoCalculado: number }>;
  /** Los pares de donde salen n, Spearman, Kendall y los peores casos (el lector los recalcula). */
  pares: ParDeReferencia[];
  generado: { fecha: string; commit: string; navegador: string };
}

const redondear = (x: number) => Number(x.toFixed(DECIMALES_CORRELACION));

/** n, Spearman, Kendall tau-b (redondeados) y peores casos de unos pares, con `DEFINICION_CORRELACION`. */
export function estadisticaDePares(pares: readonly ParDeReferencia[]): Pick<ResultadoDeReferencia, 'n' | 'spearman' | 'kendall' | 'peoresCasos'> {
  const x = pares.map((p) => p.experimental);
  const y = pares.map((p) => -p.rt_ln_gamma);
  const puestos = pares.map((p) => ({
    solvente: p.solvente,
    smiles: p.smiles,
    puestoExperimental: 1 + pares.filter((q) => q.experimental > p.experimental).length,
    puestoCalculado: 1 + pares.filter((q) => q.rt_ln_gamma < p.rt_ln_gamma).length,
  }));
  const dif = (p: (typeof puestos)[number]) => Math.abs(p.puestoExperimental - p.puestoCalculado);
  const peoresCasos = puestos
    .filter((p) => dif(p) > 0)
    .sort((a, b) => dif(b) - dif(a) || a.puestoExperimental - b.puestoExperimental || (a.smiles < b.smiles ? -1 : a.smiles > b.smiles ? 1 : 0))
    .slice(0, CANTIDAD_PEORES_CASOS);
  return { n: pares.length, spearman: redondear(spearman(x, y)), kendall: redondear(kendallTauB(x, y)), peoresCasos };
}

type Obj = Record<string, unknown>;

/** Lee un resultado (estructura y rangos; no lo cruza con `CONJUNTOS`). Lo usa también el lector del archivo de ordenamiento. */
export function leerResultadoDeReferencia(L: Lector, v: unknown, ruta: string): ResultadoDeReferencia {
  const o = L.tabla(v, ruta, ['conjunto', 'motores', 'configuracion', 'parametros', 'temperaturaK', 'n', 'spearman', 'kendall', 'peoresCasos', 'pares', 'generado']);
  const texto = (t: Obj, k: string, r: string) => {
    const s = L.cadena(t, k, r);
    if (s.trim() === '') L.falla(`${r}.${k}`, 'un texto que no esté vacío');
    return s;
  };
  const positivo = (t: Obj, k: string, r: string) => {
    const n = L.entero(t, k, r);
    if (n < 1) L.falla(`${r}.${k}`, 'un entero mayor que cero');
    return n;
  };
  const motores = L.lista(o.motores, `${ruta}.motores`).map((m, i) => {
    const r = `${ruta}.motores[${i + 1}]`;
    const t = L.tabla(m, r, ['nombre', 'version']);
    return { nombre: texto(t, 'nombre', r), version: texto(t, 'version', r) };
  });
  if (motores.length === 0) L.falla(`${ruta}.motores`, 'al menos un motor con su versión');
  const rc = `${ruta}.configuracion`;
  const c = L.tabla(o.configuracion, rc, ['metodo', 'base', 'puntos_angulares', 'radio_sonda', 'volumen_liquido']);
  const rp = `${ruta}.parametros`;
  const p = L.tabla(o.parametros, rp, ['semilla', 'max_iteraciones']);
  const temperaturaK = L.numero(o, 'temperaturaK', ruta);
  if (temperaturaK <= 0) L.falla(`${ruta}.temperaturaK`, 'un número mayor que cero (kelvin)');
  const n = L.entero(o, 'n', ruta);
  if (n < 2) L.falla(`${ruta}.n`, 'un entero de al menos 2 (una correlación compara dos pares o más)');
  const correlacion = (k: string) => {
    const x = L.numero(o, k, ruta);
    if (x < -1 || x > 1) L.falla(`${ruta}.${k}`, `un número entre −1 y 1 (llegó ${x})`);
    return x;
  };
  const peoresCasos = L.lista(o.peoresCasos, `${ruta}.peoresCasos`).map((x, i) => {
    const r = `${ruta}.peoresCasos[${i + 1}]`;
    const t = L.tabla(x, r, ['solvente', 'smiles', 'puestoExperimental', 'puestoCalculado']);
    const puesto = (k: string) => {
      const q = positivo(t, k, r);
      if (q > n) L.falla(`${r}.${k}`, `un puesto entre 1 y n (${n})`);
      return q;
    };
    return { solvente: texto(t, 'solvente', r), smiles: texto(t, 'smiles', r), puestoExperimental: puesto('puestoExperimental'), puestoCalculado: puesto('puestoCalculado') };
  });
  const pares = L.lista(o.pares, `${ruta}.pares`).map((x, i): ParDeReferencia => {
    const r = `${ruta}.pares[${i + 1}]`;
    const t = L.tabla(x, r, ['solvente', 'smiles', 'experimental', 'rt_ln_gamma']);
    const experimental = L.numero(t, 'experimental', r);
    if (experimental <= 0) L.falla(`${r}.experimental`, 'un número mayor que cero (el valor de la tabla)');
    return { solvente: texto(t, 'solvente', r), smiles: texto(t, 'smiles', r), experimental, rt_ln_gamma: L.numero(t, 'rt_ln_gamma', r) };
  });
  if (pares.length < 2) L.falla(`${ruta}.pares`, 'al menos dos pares (solvente, valor experimental, rt_ln_gamma)');
  const rg = `${ruta}.generado`;
  const g = L.tabla(o.generado, rg, ['fecha', 'commit', 'navegador']);
  return {
    conjunto: texto(o, 'conjunto', ruta),
    motores,
    configuracion: {
      metodo: texto(c, 'metodo', rc),
      base: texto(c, 'base', rc),
      puntos_angulares: positivo(c, 'puntos_angulares', rc),
      radio_sonda: L.numero(c, 'radio_sonda', rc),
      volumen_liquido: L.numero(c, 'volumen_liquido', rc),
    },
    parametros: { semilla: positivo(p, 'semilla', rp), max_iteraciones: positivo(p, 'max_iteraciones', rp) },
    temperaturaK,
    n,
    spearman: correlacion('spearman'),
    kendall: correlacion('kendall'),
    peoresCasos,
    pares,
    generado: { fecha: texto(g, 'fecha', rg), commit: texto(g, 'commit', rg), navegador: texto(g, 'navegador', rg) },
  };
}

/** Lo que identifica con qué se calculó un resultado (S6 compara esto con los pasos). */
export function huellaDeCalculo(r: Pick<ResultadoDeReferencia, 'motores' | 'configuracion' | 'parametros'>): string {
  const motores = r.motores.map((m) => `${m.nombre}@${m.version}`).sort().join(', ');
  const c = r.configuracion;
  return `${motores}; ${c.metodo}/${c.base}, ${c.puntos_angulares} puntos angulares, radio de sonda ${c.radio_sonda}, volumen de líquido ${c.volumen_liquido}; semilla ${r.parametros.semilla}, tope ${r.parametros.max_iteraciones} iteraciones`;
}

/**
 * Cruza un resultado con su conjunto experimental: el id existe; la temperatura
 * es la del conjunto; cada par es una fila de la tabla (SMILES canónico, mismo
 * nombre y mismo valor experimental), sin repetir; y n, Spearman, Kendall y los
 * peores casos son los que dan los pares (recalculados con `estadistica.ts`,
 * redondeados a `DECIMALES_CORRELACION`). Lo usan este lector y el del archivo de
 * ordenamiento.
 */
export function verificarContraConjunto(L: Lector, r: ResultadoDeReferencia, ruta: string): void {
  const c = CONJUNTOS.find((x) => x.id === r.conjunto);
  if (!c) L.falla(`${ruta}.conjunto`, `el id de un conjunto experimental (${CONJUNTOS.map((x) => x.id).join(', ')})`);
  if (r.temperaturaK !== c.temperaturaK) L.falla(`${ruta}.temperaturaK`, `la temperatura del conjunto ${c.id} (${c.temperaturaK} K)`);
  const filas = new Map(c.filas.map((f) => [smilesCanonico(f.smiles), f]));
  const vistos = new Set<string>();
  r.pares.forEach((p, i) => {
    const rp = `${ruta}.pares[${i + 1}]`;
    let canonico: string;
    try {
      canonico = smilesCanonico(p.smiles);
    } catch {
      L.falla(`${rp}.smiles`, `un SMILES que OpenChemLib pueda leer (llegó «${p.smiles}»)`);
    }
    if (canonico !== p.smiles) L.falla(`${rp}.smiles`, `el SMILES canónico de OpenChemLib («${canonico}»; llegó «${p.smiles}»)`);
    const fila = filas.get(canonico);
    if (!fila) L.falla(`${rp}.smiles`, `un solvente de la tabla del conjunto ${c.id} (por SMILES canónico; ${p.smiles} no está)`);
    if (vistos.has(canonico)) L.falla(`${rp}.smiles`, `un solvente que no se repita (${p.smiles} ya está)`);
    vistos.add(canonico);
    if (p.solvente !== fila.solvente) L.falla(`${rp}.solvente`, `el nombre de la tabla («${fila.solvente}»)`);
    if (p.experimental !== fila.valor) L.falla(`${rp}.experimental`, `el valor de la tabla del conjunto ${c.id} para ${fila.solvente} (${fila.valor} ${c.unidad})`);
  });
  const e = estadisticaDePares(r.pares);
  if (r.n !== e.n) L.falla(`${ruta}.n`, `el número de pares (${e.n})`);
  if (r.n > c.filas.length) L.falla(`${ruta}.n`, `a lo sumo las ${c.filas.length} filas del conjunto ${c.id}`);
  if (r.spearman !== e.spearman) L.falla(`${ruta}.spearman`, `el Spearman de los pares a ${DECIMALES_CORRELACION} decimales (${e.spearman}; ${DEFINICION_CORRELACION})`);
  if (r.kendall !== e.kendall) L.falla(`${ruta}.kendall`, `el Kendall tau-b de los pares a ${DECIMALES_CORRELACION} decimales (${e.kendall}; ${DEFINICION_CORRELACION})`);
  if (JSON.stringify(r.peoresCasos) !== JSON.stringify(e.peoresCasos)) {
    L.falla(`${ruta}.peoresCasos`, `los peores casos de los pares (hasta ${CANTIDAD_PEORES_CASOS}, mayor diferencia de puesto primero): ${JSON.stringify(e.peoresCasos)}`);
  }
}

/**
 * Lee el archivo empaquetado (`{ "conjuntos": [ … ] }`): cada resultado con su
 * estructura, cruzado con su conjunto (`verificarContraConjunto`). Dos resultados
 * del mismo conjunto calculados con lo mismo son un error.
 */
export function leerResultadosCalculados(dato: unknown, nombre: string): ResultadoDeReferencia[] {
  const L: Lector = new Lector(nombre);
  const raiz = L.tabla(dato, '', ['conjuntos']);
  const vistos = new Set<string>();
  return L.lista(raiz.conjuntos, 'conjuntos').map((v, i) => {
    const ruta = `conjuntos[${i + 1}]`;
    const r = leerResultadoDeReferencia(L, v, ruta);
    verificarContraConjunto(L, r, ruta);
    const clave = `${r.conjunto} | ${huellaDeCalculo(r)}`;
    if (vistos.has(clave)) L.falla(ruta, `un resultado no repetido (ya hay uno de ${r.conjunto} calculado con ${huellaDeCalculo(r)})`);
    vistos.add(clave);
    return r;
  });
}

const RESULTADOS = leerResultadosCalculados(resultadoCalculado, ARCHIVO_RESULTADO_CALCULADO);

/** Los resultados de referencia que trae la app (vacío hasta que se generen). */
export function resultadosDeReferencia(): readonly ResultadoDeReferencia[] {
  return RESULTADOS;
}
