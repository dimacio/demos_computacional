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
import { CONJUNTOS, smilesCanonico } from './referencia';
import type { ConfiguracionRegistrada } from './salida';

export const ARCHIVO_RESULTADO_CALCULADO = 'src/data/referencia-calculada/resultado-calculado.json';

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
  generado: { fecha: string; commit: string; navegador: string };
}

type Obj = Record<string, unknown>;

/** Lee un resultado (estructura y rangos; no lo cruza con `CONJUNTOS`). Lo usa también el lector del archivo de ordenamiento. */
export function leerResultadoDeReferencia(L: Lector, v: unknown, ruta: string): ResultadoDeReferencia {
  const o = L.tabla(v, ruta, ['conjunto', 'motores', 'configuracion', 'parametros', 'temperaturaK', 'n', 'spearman', 'kendall', 'peoresCasos', 'generado']);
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
 * Lee el archivo empaquetado (`{ "conjuntos": [ … ] }`) y cruza cada resultado
 * con su conjunto experimental: el id existe, la temperatura es la del conjunto,
 * `n` no pasa de sus filas y cada peor caso es un solvente de la tabla (por
 * SMILES canónico). Dos resultados del mismo conjunto calculados con lo mismo
 * son un error.
 */
export function leerResultadosCalculados(dato: unknown, nombre: string): ResultadoDeReferencia[] {
  const L: Lector = new Lector(nombre);
  const raiz = L.tabla(dato, '', ['conjuntos']);
  const vistos = new Set<string>();
  return L.lista(raiz.conjuntos, 'conjuntos').map((v, i) => {
    const ruta = `conjuntos[${i + 1}]`;
    const r = leerResultadoDeReferencia(L, v, ruta);
    const c = CONJUNTOS.find((x) => x.id === r.conjunto);
    if (!c) L.falla(`${ruta}.conjunto`, `el id de un conjunto experimental (${CONJUNTOS.map((x) => x.id).join(', ')})`);
    if (r.temperaturaK !== c.temperaturaK) L.falla(`${ruta}.temperaturaK`, `la temperatura del conjunto ${c.id} (${c.temperaturaK} K)`);
    if (r.n > c.filas.length) L.falla(`${ruta}.n`, `a lo sumo las ${c.filas.length} filas del conjunto ${c.id}`);
    const tabla = new Set(c.filas.map((f) => smilesCanonico(f.smiles)));
    r.peoresCasos.forEach((p, j) => {
      if (!tabla.has(smilesCanonico(p.smiles))) L.falla(`${ruta}.peoresCasos[${j + 1}].smiles`, `un solvente de la tabla del conjunto ${c.id} (por SMILES canónico)`);
    });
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
