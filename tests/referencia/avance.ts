/**
 * Archivo de avance de la corrida del caso de referencia (`.referencia/pares.jsonl`,
 * fuera de `src/` e ignorado por git): una línea JSON por par terminado, escrita
 * por el generador (`generar.browser.test.ts`) apenas termina ese par. Sin Node:
 * lo usan el generador (en Chromium) y, en la Tarea 7B, el armado de
 * `resultado-calculado.json`.
 *
 * Formato `referencia-pares/1` (todas las claves siempre presentes salvo las
 * marcadas «sólo ok» o «sólo si no terminó»; ninguna otra):
 *
 * - `formato`: "referencia-pares/1".
 * - `conjunto`: id de un conjunto de `CONJUNTOS`.
 * - `solvente`: nombre tal como lo trae la tabla del conjunto.
 * - `smiles_solvente`: SMILES tal como lo trae la tabla; `smiles_canonico_solvente`: el de OpenChemLib.
 * - `soluto`: nombre del soluto del conjunto; `smiles_canonico_soluto`.
 * - `temperaturaK`: la del conjunto (la que recibió el paso).
 * - `estado`: "ok" | "bloqueado" | "error".
 * - sólo ok: `rt_ln_gamma` (kJ/mol, residual + combinatorial, tal como lo
 *   escribió la salida de la app), `terminos` (los once de occjs), `anillos`
 *   {soluto, solvente}, `geometria` {soluto, solvente} con `atomos` (número de
 *   átomos con H) y `sha256` (de `JSON.stringify({numeros_atomicos, xyz_angstrom})`
 *   de esa molécula en la salida), `salida` {nombre, sha256} (el archivo de
 *   salida que la app habría agregado a la campaña), `motor_cosmors` (de la
 *   salida), `configuracion` (de la salida), `metodo`, `conformeros`.
 * - sólo si no terminó: `motivo` (texto completo: el veredicto de la regla o el
 *   error del motor), y `regla` (bloqueado: S1/S3…) o `error` {nombre, motor}
 *   (error: la clase del error y, si es `EngineError`, el motor).
 * - siempre: `motores` (los del registro del paso), `parametros` (los del
 *   registro del paso: temperatura, semilla, max_iteraciones), `segundos`
 *   (tiempo de pared del paso), `fecha` (ISO, al terminar), `commit` (HEAD,
 *   obtenido del lado de Node), `navegador` (user agent).
 *
 * Un par bloqueado o con error NO se reemplaza por otro cálculo ni se reintenta:
 * su línea queda y la corrida lo saltea como hecho.
 */
import { CONJUNTOS, smilesCanonico, type ConjuntoExperimental } from '../../src/lib/solvatacion/referencia';

export const FORMATO_AVANCE = 'referencia-pares/1';
export const ARCHIVO_AVANCE = '.referencia/pares.jsonl';

export interface ParPedido {
  conjunto: ConjuntoExperimental['id'];
  soluto: { nombre: string; smiles: string };
  solvente: string;
  smiles_solvente: string;
  temperaturaK: number;
}

export interface LineaAvance {
  formato: typeof FORMATO_AVANCE;
  conjunto: string;
  solvente: string;
  smiles_solvente: string;
  smiles_canonico_solvente: string;
  soluto: string;
  smiles_canonico_soluto: string;
  temperaturaK: number;
  estado: 'ok' | 'bloqueado' | 'error';
  rt_ln_gamma?: number;
  terminos?: Record<string, number>;
  anillos?: { soluto: number; solvente: number };
  geometria?: { soluto: { atomos: number; sha256: string }; solvente: { atomos: number; sha256: string } };
  salida?: { nombre: string; sha256: string };
  motor_cosmors?: { nombre: string; version: string };
  configuracion?: Record<string, string | number>;
  metodo?: string;
  conformeros?: string;
  motivo?: string;
  regla?: string;
  error?: { nombre: string; motor?: string };
  motores: Array<{ nombre: string; version: string }>;
  parametros: Record<string, number>;
  segundos: number;
  fecha: string;
  commit: string;
  navegador: string;
}

/** Identidad de un par: conjunto y SMILES canónico del solvente. */
export const clavePar = (conjunto: string, smilesSolvente: string) => `${conjunto} | ${smilesCanonico(smilesSolvente)}`;

/** Todos los pares, conjunto por conjunto en el orden de `CONJUNTOS` (paracetamol primero) y, dentro, en el orden de la tabla. */
export function todosLosPares(): ParPedido[] {
  return CONJUNTOS.flatMap((c) =>
    c.filas.map((f) => ({ conjunto: c.id, soluto: c.soluto, solvente: f.solvente, smiles_solvente: f.smiles, temperaturaK: c.temperaturaK })),
  );
}

/**
 * Subconjunto pedido con `REFERENCIA_SOLO="conjunto:solvente,conjunto:solvente"`
 * (nombres exactos de la tabla). Vacío o ausente: todos. Un nombre que no está
 * en la tabla es un error que lo nombra (nunca se ignora en silencio).
 */
export function paresPedidos(solo: string | undefined): ParPedido[] {
  const todos = todosLosPares();
  if (solo === undefined || solo.trim() === '') return todos;
  const pedidos = solo.split(',').map((s) => s.trim()).filter(Boolean);
  const elegidos = new Set<ParPedido>();
  for (const p of pedidos) {
    const i = p.indexOf(':');
    if (i < 1) throw new Error(`REFERENCIA_SOLO: «${p}» no tiene la forma conjunto:solvente.`);
    const conjunto = p.slice(0, i);
    const solvente = p.slice(i + 1);
    const par = todos.find((x) => x.conjunto === conjunto && x.solvente === solvente);
    if (!par) throw new Error(`REFERENCIA_SOLO: «${p}» no es un par de CONJUNTOS (conjuntos: ${CONJUNTOS.map((c) => c.id).join(', ')}; el solvente va con el nombre exacto de su tabla).`);
    elegidos.add(par);
  }
  // Siempre en el orden de la corrida completa, no en el del pedido.
  return todos.filter((x) => elegidos.has(x));
}

const CLAVES_SIEMPRE = [
  'formato', 'conjunto', 'solvente', 'smiles_solvente', 'smiles_canonico_solvente', 'soluto', 'smiles_canonico_soluto', 'temperaturaK', 'estado',
  'motores', 'parametros', 'segundos', 'fecha', 'commit', 'navegador',
];
const CLAVES_OK = ['rt_ln_gamma', 'terminos', 'anillos', 'geometria', 'salida', 'motor_cosmors', 'configuracion', 'metodo', 'conformeros'];

/**
 * Lee el archivo de avance, estricto: cada línea termina en salto de línea y es
 * un objeto JSON con las claves de su estado y ninguna otra; un par no aparece
 * dos veces; el par es uno de `CONJUNTOS` con su nombre y temperatura. Cualquier
 * otra cosa es un error con el número de línea (una línea cortada a mitad de
 * escritura no se descarta en silencio: hay que mirarla).
 */
export function leerAvance(texto: string | null): LineaAvance[] {
  if (texto === null || texto === '') return [];
  if (!texto.endsWith('\n')) throw new Error(`${ARCHIVO_AVANCE}: la última línea no termina en salto de línea (¿escritura cortada?); revisala a mano antes de retomar.`);
  const todos = todosLosPares();
  const vistos = new Set<string>();
  return texto.slice(0, -1).split('\n').map((l, i) => {
    const n = i + 1;
    let o: Record<string, unknown>;
    try {
      o = JSON.parse(l) as Record<string, unknown>;
    } catch (e) {
      throw new Error(`${ARCHIVO_AVANCE}, línea ${n}: no es JSON (${e instanceof Error ? e.message : String(e)}).`);
    }
    if (typeof o !== 'object' || o === null || Array.isArray(o)) throw new Error(`${ARCHIVO_AVANCE}, línea ${n}: no es un objeto.`);
    if (o.formato !== FORMATO_AVANCE) throw new Error(`${ARCHIVO_AVANCE}, línea ${n}: formato «${String(o.formato)}», se esperaba «${FORMATO_AVANCE}».`);
    const estado = o.estado;
    if (estado !== 'ok' && estado !== 'bloqueado' && estado !== 'error') throw new Error(`${ARCHIVO_AVANCE}, línea ${n}: estado «${String(estado)}» (se espera ok, bloqueado o error).`);
    const esperadas = new Set([
      ...CLAVES_SIEMPRE,
      ...(estado === 'ok' ? CLAVES_OK : ['motivo', estado === 'bloqueado' ? 'regla' : 'error']),
    ]);
    for (const k of Object.keys(o)) if (!esperadas.has(k)) throw new Error(`${ARCHIVO_AVANCE}, línea ${n}: clave desconocida «${k}» para estado ${estado}.`);
    for (const k of esperadas) if (!(k in o)) throw new Error(`${ARCHIVO_AVANCE}, línea ${n}: falta la clave «${k}» (estado ${estado}).`);
    const par = todos.find((p) => p.conjunto === o.conjunto && p.solvente === o.solvente);
    if (!par) throw new Error(`${ARCHIVO_AVANCE}, línea ${n}: «${String(o.conjunto)}:${String(o.solvente)}» no es un par de CONJUNTOS.`);
    if (o.temperaturaK !== par.temperaturaK) throw new Error(`${ARCHIVO_AVANCE}, línea ${n}: temperatura ${String(o.temperaturaK)} K, la del conjunto es ${par.temperaturaK} K.`);
    if (o.smiles_canonico_solvente !== smilesCanonico(par.smiles_solvente)) throw new Error(`${ARCHIVO_AVANCE}, línea ${n}: SMILES canónico del solvente distinto del de la tabla.`);
    const clave = clavePar(par.conjunto, par.smiles_solvente);
    if (vistos.has(clave)) throw new Error(`${ARCHIVO_AVANCE}, línea ${n}: el par ${par.conjunto}:${par.solvente} ya está en una línea anterior.`);
    vistos.add(clave);
    if (estado === 'ok' && (typeof o.rt_ln_gamma !== 'number' || !Number.isFinite(o.rt_ln_gamma))) throw new Error(`${ARCHIVO_AVANCE}, línea ${n}: rt_ln_gamma no es un número finito.`);
    if (estado !== 'ok' && (typeof o.motivo !== 'string' || o.motivo.trim() === '')) throw new Error(`${ARCHIVO_AVANCE}, línea ${n}: un par que no terminó tiene que traer su motivo.`);
    if (typeof o.commit !== 'string' || !/^[0-9a-f]{40}$/.test(o.commit)) throw new Error(`${ARCHIVO_AVANCE}, línea ${n}: commit «${String(o.commit)}» no es un hash de git.`);
    return o as unknown as LineaAvance;
  });
}
