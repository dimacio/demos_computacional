/**
 * Arma el resultado del caso de referencia (Tarea 7) a partir de la corrida:
 *
 *   npx tsx scripts/referencia-resumen.mts [--entrada <archivo .jsonl>]
 *
 * Entrada: el archivo de avance de la corrida (formato `referencia-pares/1`,
 * `tests/referencia/avance.ts`), leído con su lector estricto. Por omisión, la
 * copia guardada en el repositorio (`ARCHIVO_PARES_GUARDADO`), byte por byte igual
 * a `.referencia/pares.jsonl` de la corrida; con `--entrada .referencia/pares.jsonl`
 * lee el archivo de la corrida.
 *
 * Se niega (error que nombra los pares) si falta alguno de los pares de
 * `CONJUNTOS`, si alguno no terminó `ok`, si las líneas son de más de un commit
 * o de más de un navegador, o si un par no es coherente (un término que no es un
 * número finito, rt_ln_gamma distinto de residual + combinatorial, otro soluto,
 * otros motores, configuración o parámetros que el resto del conjunto).
 *
 * Salida:
 * - `src/data/referencia-calculada/resultado-calculado.json`: un resultado por
 *   conjunto, con la estadística de `estadisticaDePares` (el mismo código con que
 *   el lector la vuelve a calcular), y leído otra vez con el lector estricto antes
 *   de escribirlo.
 * - en `docs/validacion/caso-de-referencia.md`, el bloque entre las marcas
 *   `MARCA_INICIO` y `MARCA_FIN`: las tablas por conjunto, la comparación con la
 *   línea de comandos del 31-dic (`docs/validacion/datos/linea-de-comandos-31dic.json`)
 *   y los tiempos. El resto del documento se escribe a mano.
 *
 * Las funciones `armarResultado`, `serializarResultado` y `bloqueDelDocumento` son
 * puras: los tests las corren sobre los archivos guardados y exigen que el JSON y
 * el bloque del documento sean exactamente lo que dan.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { leerAvance, todosLosPares, type LineaAvance } from '../tests/referencia/avance.ts';
import { kendallTauB, spearman } from '../src/lib/solvatacion/estadistica.ts';
import {
  CONJUNTOS,
  FORMULA_FRACCION_MOLAR,
  MAGNITUD_DE_VALIDACION,
  MOTOR_DE_MASAS_MOLARES,
  smilesCanonico,
  valorDeValidacion,
  type ConjuntoExperimental,
} from '../src/lib/solvatacion/referencia.ts';
import {
  ARCHIVO_RESULTADO_CALCULADO,
  DEFINICION_CORRELACION,
  estadisticaDePares,
  leerResultadosCalculados,
  type ParDeReferencia,
  type ResultadoDeReferencia,
} from '../src/lib/solvatacion/referenciaCalculada.ts';

export const ARCHIVO_PARES_GUARDADO = 'docs/validacion/datos/caso-de-referencia-pares-c4db3e0.jsonl';
export const ARCHIVO_LINEA_DE_COMANDOS = 'docs/validacion/datos/linea-de-comandos-31dic.json';
export const ARCHIVO_DOCUMENTO = 'docs/validacion/caso-de-referencia.md';
export const MARCA_INICIO = '<!-- Desde acá hasta la marca de fin lo escribe scripts/referencia-resumen.mts: no editar a mano. -->';
export const MARCA_FIN = '<!-- Fin del bloque generado. -->';

const TERMINOS = ['dielectric', 'residual', 'combinatorial', 'vdw', 'ring', 'referenceState', 'eta', 'total', 'cavityArea', 'cavityVolume', 'numRings'];
const CLAVES_CONFIGURACION = ['metodo', 'base', 'puntos_angulares', 'radio_sonda', 'volumen_liquido'];

function lineasPorConjunto(texto: string): Map<string, LineaAvance[]> {
  const lineas = leerAvance(texto);
  const commits = [...new Set(lineas.map((l) => l.commit))];
  if (commits.length > 1) throw new Error(`Caso de referencia: las líneas son de más de un commit (${commits.join(', ')}); no se mezcla código.`);
  const navegadores = [...new Set(lineas.map((l) => l.navegador))];
  if (navegadores.length > 1) throw new Error(`Caso de referencia: las líneas son de más de un navegador (${navegadores.join(' | ')}).`);
  const faltan: string[] = [];
  const noOk: string[] = [];
  const por = new Map<string, LineaAvance[]>();
  for (const p of todosLosPares()) {
    const l = lineas.find((x) => x.conjunto === p.conjunto && x.solvente === p.solvente);
    if (!l) faltan.push(`${p.conjunto}:${p.solvente}`);
    else if (l.estado !== 'ok') noOk.push(`${p.conjunto}:${p.solvente} (${l.estado}: ${l.motivo})`);
    else por.set(p.conjunto, [...(por.get(p.conjunto) ?? []), l]);
  }
  if (faltan.length > 0) throw new Error(`Caso de referencia: faltan ${faltan.length} pares: ${faltan.join(', ')}.`);
  if (noOk.length > 0) throw new Error(`Caso de referencia: ${noOk.length} pares no terminaron ok: ${noOk.join('; ')}.`);
  return por;
}

const mismo = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function resultadoDelConjunto(c: ConjuntoExperimental, lineas: LineaAvance[]): ResultadoDeReferencia {
  const [l0] = lineas;
  const falla = (l: LineaAvance, que: string): never => {
    throw new Error(`Caso de referencia, ${c.id}:${l.solvente}: ${que}.`);
  };
  const pares: ParDeReferencia[] = c.filas.map((fila) => {
    const l = lineas.find((x) => x.solvente === fila.solvente)!;
    const t = l.terminos!;
    if (!mismo(Object.keys(t).sort(), [...TERMINOS].sort())) falla(l, `los términos no son los once de occjs (${Object.keys(t).join(', ')})`);
    for (const k of TERMINOS) if (typeof t[k] !== 'number' || !Number.isFinite(t[k])) falla(l, `el término ${k} no es un número finito (${String(t[k])})`);
    if (l.rt_ln_gamma !== t.residual + t.combinatorial) falla(l, `rt_ln_gamma (${l.rt_ln_gamma}) no es residual + combinatorial (${t.residual + t.combinatorial})`);
    if (l.smiles_canonico_solvente !== smilesCanonico(fila.smiles)) falla(l, 'el SMILES canónico del solvente no es el de la tabla');
    if (l.smiles_canonico_soluto !== smilesCanonico(c.soluto.smiles) || l.soluto !== c.soluto.nombre) falla(l, 'el soluto no es el del conjunto');
    if (l.temperaturaK !== c.temperaturaK || l.parametros.temperatura !== c.temperaturaK) falla(l, `la temperatura no es la del conjunto (${c.temperaturaK} K)`);
    if (!mismo(l.motores, l0.motores)) falla(l, 'otros motores que el primer par del conjunto');
    if (!mismo(l.configuracion, l0.configuracion)) falla(l, 'otra configuración que el primer par del conjunto');
    if (!mismo(l.parametros, l0.parametros)) falla(l, 'otros parámetros que el primer par del conjunto');
    const v = valorDeValidacion(c, fila);
    return {
      solvente: fila.solvente,
      smiles: smilesCanonico(fila.smiles),
      publicado: fila.valor,
      valorDeValidacion: v.valor,
      ...(v.masasMolares ? { masasMolares: v.masasMolares } : {}),
      rt_ln_gamma: l.rt_ln_gamma!,
    };
  });
  const cfg = l0.configuracion!;
  if (!mismo(Object.keys(cfg), CLAVES_CONFIGURACION)) falla(l0, `la configuración no tiene las claves ${CLAVES_CONFIGURACION.join(', ')}`);
  const e = estadisticaDePares(pares);
  const convierte = c.magnitud !== MAGNITUD_DE_VALIDACION;
  return {
    conjunto: c.id,
    motores: l0.motores.map((m) => ({ nombre: m.nombre, version: m.version })),
    configuracion: {
      metodo: String(cfg.metodo),
      base: String(cfg.base),
      puntos_angulares: Number(cfg.puntos_angulares),
      radio_sonda: Number(cfg.radio_sonda),
      volumen_liquido: Number(cfg.volumen_liquido),
    },
    parametros: { semilla: l0.parametros.semilla, max_iteraciones: l0.parametros.max_iteraciones },
    temperaturaK: c.temperaturaK,
    valorPublicado: { magnitud: c.magnitud, unidad: c.unidad },
    magnitudDeValidacion: MAGNITUD_DE_VALIDACION,
    ...(convierte ? { conversion: { formula: FORMULA_FRACCION_MOLAR, masasMolaresCon: { ...MOTOR_DE_MASAS_MOLARES } } } : {}),
    n: e.n,
    spearman: e.spearman,
    kendall: e.kendall,
    peoresCasos: e.peoresCasos,
    pares,
    generado: { fecha: lineas.map((l) => l.fecha).sort().at(-1)!, commit: l0.commit, navegador: l0.navegador },
  };
}

/** El contenido de `resultado-calculado.json` que da una corrida (texto del archivo de avance). */
export function armarResultado(textoPares: string): { conjuntos: ResultadoDeReferencia[] } {
  const por = lineasPorConjunto(textoPares);
  const r = { conjuntos: CONJUNTOS.map((c) => resultadoDelConjunto(c, por.get(c.id)!)) };
  // El mismo lector que usa la app: si algo no cierra, no se escribe.
  leerResultadosCalculados(JSON.parse(JSON.stringify(r)), ARCHIVO_RESULTADO_CALCULADO);
  return r;
}

export function serializarResultado(r: { conjuntos: ResultadoDeReferencia[] }): string {
  return JSON.stringify(r, null, 2) + '\n';
}

// ─────────────── bloque del documento ───────────────

interface FilaLineaDeComandos {
  solvente: string;
  residual: number;
  combinatorial: number;
  g_kg?: number;
  x?: number;
}
interface LineaDeComandos {
  conjuntos: Array<{ conjunto: string; filas: FilaLineaDeComandos[]; fuera_del_conjunto: FilaLineaDeComandos[] }>;
}

const f3 = (x: number) => x.toFixed(3);
const f4 = (x: number) => x.toFixed(4);
const sig = (x: number, n = 6) => x.toPrecision(n);
const puestos = (valores: number[], mayorPrimero: boolean) => valores.map((v) => 1 + valores.filter((w) => (mayorPrimero ? w > v : w < v)).length);
const horas = (s: number) => (s / 3600).toFixed(2);

function estadistica(x: number[], rt: number[]): { rho: number; tau: number } {
  const y = rt.map((v) => -v);
  return { rho: spearman(x, y), tau: kendallTauB(x, y) };
}

/** El bloque generado de `docs/validacion/caso-de-referencia.md` (sin las marcas). */
export function bloqueDelDocumento(textoPares: string, textoLineaDeComandos: string): string {
  const resultado = armarResultado(textoPares);
  const lineas = leerAvance(textoPares);
  const cli = JSON.parse(textoLineaDeComandos) as LineaDeComandos;
  const out: string[] = [];
  const l0 = lineas[0];
  out.push(`Corrida: ${lineas.length} pares, todos \`ok\`; commit \`${l0.commit}\`; navegador \`${l0.navegador}\`.`);
  out.push('');
  out.push(`Qué se correlaciona (texto fijo de la app, \`DEFINICION_CORRELACION\`): ${DEFINICION_CORRELACION}.`);
  out.push('');

  const resumen: string[][] = [];
  for (const r of resultado.conjuntos) {
    const c = CONJUNTOS.find((x) => x.id === r.conjunto)!;
    const ls = lineas.filter((l) => l.conjunto === c.id);
    const cc = cli.conjuntos.find((x) => x.conjunto === c.id);
    if (!cc) throw new Error(`Línea de comandos del 31-dic: falta el conjunto ${c.id}.`);
    const cliDe = (solvente: string) => {
      const f = cc.filas.find((x) => x.solvente === solvente);
      if (!f) throw new Error(`Línea de comandos del 31-dic: falta ${c.id}:${solvente}.`);
      return f.residual + f.combinatorial;
    };
    const x = r.pares.map((p) => p.valorDeValidacion);
    const pub = r.pares.map((p) => p.publicado);
    const app = r.pares.map((p) => p.rt_ln_gamma);
    const viejo = r.pares.map((p) => cliDe(p.solvente));
    const pe = puestos(x, true);
    const pc = puestos(app, false);
    const pv = puestos(viejo, false);
    const segundos = r.pares.map((p) => ls.find((l) => l.solvente === p.solvente)!.segundos);
    const convierte = !!r.conversion;

    out.push(`### ${c.soluto.nombre} (\`${c.id}\`), ${c.temperaturaK} K, n = ${r.n}`);
    out.push('');
    out.push(`Fuente: ${c.fuente.cita} DOI ${c.fuente.doi}. Valor publicado: ${c.unidad}.`);
    out.push(
      convierte
        ? `Valor de validación: fracción molar derivada del publicado, ${FORMULA_FRACCION_MOLAR}. M₁ (${c.soluto.nombre}) = ${Number(r.pares[0].masasMolares!.soluto.toFixed(5))} g/mol; M₂ de cada solvente en la tabla (redondeadas a 5 decimales para mostrarlas; el archivo guarda el número completo); masas de ${r.conversion!.masasMolaresCon.nombre} ${r.conversion!.masasMolaresCon.version}.`
        : 'Valor de validación: la fracción molar publicada, sin conversión (es el mismo número).',
    );
    if (c.excluidos?.length) out.push(`Excluidos del conjunto: ${c.excluidos.map((e) => `${e.solvente} (${e.motivo})`).join('; ')}.`);
    out.push('');
    out.push(
      `| Solvente | SMILES | Publicado | ${convierte ? 'M₂ (g/mol) | ' : ''}x₁ de validación | rt_ln_gamma app (kJ/mol) | Puesto exp. | Puesto calc. app | Dif. de puesto | rt_ln_gamma 31-dic (kJ/mol) | App − 31-dic (kJ/mol) | Puesto calc. 31-dic | Segundos |`,
    );
    out.push(`|---|---|---|${convierte ? '---|' : ''}---|---|---|---|---|---|---|---|---|`);
    r.pares.forEach((p, i) => {
      out.push(
        `| ${p.solvente} | \`${p.smiles}\` | ${p.publicado} | ${convierte ? `${Number(p.masasMolares!.solvente.toFixed(5))} | ` : ''}${sig(p.valorDeValidacion)} | ${f3(p.rt_ln_gamma)} | ${pe[i]} | ${pc[i]} | ${pc[i] - pe[i]} | ${f3(viejo[i])} | ${f3(p.rt_ln_gamma - viejo[i])} | ${pv[i]} | ${segundos[i]} |`,
      );
    });
    out.push('');
    out.push(`Dif. de puesto = puesto calculado − puesto experimental. rt_ln_gamma 31-dic = residual + combinatorial impresos por \`occ cosmo-rs\` (tres decimales).`);
    out.push('');
    out.push(
      `Peores casos (los que guarda el archivo, hasta ${r.peoresCasos.length}): ${r.peoresCasos.map((w) => `${w.solvente} (\`${w.smiles}\`) puesto experimental ${w.puestoExperimental}, calculado ${w.puestoCalculado}`).join('; ') || 'ninguno'}.`,
    );
    out.push('');
    const total = segundos.reduce((a, b) => a + b, 0);
    out.push(
      `Tiempo por par (pared, en Chromium): mínimo ${Math.min(...segundos)} s, máximo ${Math.max(...segundos)} s, media ${(total / segundos.length).toFixed(1)} s; total ${total.toFixed(1)} s (${horas(total)} h). Primer par terminado: ${ls.map((l) => l.fecha).sort()[0]}; último: ${r.generado.fecha}.`,
    );
    out.push('');

    const a = estadistica(x, app);
    const v = estadistica(x, viejo);
    const mag = convierte ? 'fracción molar derivada' : 'fracción molar publicada';
    resumen.push([c.soluto.nombre, 'app (esta corrida)', mag, String(r.n), f4(a.rho), f4(a.tau), `${r.spearman} / ${r.kendall}`]);
    resumen.push([c.soluto.nombre, 'línea de comandos 31-dic', mag, String(r.n), f4(v.rho), f4(v.tau), '—']);
    if (convierte) {
      const ag = estadistica(pub, app);
      const vg = estadistica(pub, viejo);
      resumen.push([c.soluto.nombre, 'app (esta corrida)', `publicado (${c.unidad})`, String(r.n), f4(ag.rho), f4(ag.tau), '—']);
      resumen.push([c.soluto.nombre, 'línea de comandos 31-dic', `publicado (${c.unidad})`, String(r.n), f4(vg.rho), f4(vg.tau), '—']);
    }
    for (const fuera of cc.fuera_del_conjunto) {
      if (fuera.x === undefined) throw new Error(`Línea de comandos del 31-dic: ${fuera.solvente} no trae x.`);
      const x23 = [...x, fuera.x];
      const v23 = estadistica(x23, [...viejo, fuera.residual + fuera.combinatorial]);
      resumen.push([c.soluto.nombre, `línea de comandos 31-dic, con ${fuera.solvente} (fuera del conjunto)`, mag, String(x23.length), f4(v23.rho), f4(v23.tau), '—']);
    }
  }

  out.push('### Estadística: esta corrida y la línea de comandos del 31-dic, mismos solventes');
  out.push('');
  out.push('Calculada con `estadistica.ts` de la app (Spearman con rangos promedio; Kendall tau-b), frente a −rt_ln_gamma. Para la línea de comandos se usa el mismo eje experimental (el publicado o la fracción molar derivada aquí). La última columna es lo que guarda `resultado-calculado.json` (3 decimales).');
  out.push('');
  out.push('| Soluto | Cálculo | Magnitud experimental | n | Spearman ρ | Kendall τb | Guardado (ρ / τb) |');
  out.push('|---|---|---|---|---|---|---|');
  for (const f of resumen) out.push(`| ${f.join(' | ')} |`);
  out.push('');

  // Lanzamientos: huecos entre el fin de un par y el comienzo del siguiente, en el orden de la corrida.
  const huecos: string[] = [];
  let total = 0;
  lineas.forEach((l, i) => {
    total += l.segundos;
    if (i === 0) return;
    const hueco = (Date.parse(l.fecha) - l.segundos * 1000 - Date.parse(lineas[i - 1].fecha)) / 1000;
    if (hueco > 60) huecos.push(`entre la línea ${i} (${lineas[i - 1].conjunto}:${lineas[i - 1].solvente}, terminó ${lineas[i - 1].fecha}) y la ${i + 1} (${l.conjunto}:${l.solvente}) pasaron ${hueco.toFixed(1)} s sin cálculo`);
  });
  out.push('### Tiempos y lanzamientos');
  out.push('');
  out.push(`Suma de los tiempos por par: ${total.toFixed(1)} s (${horas(total)} h). Primer par terminado: ${lineas[0].fecha}; último: ${lineas.at(-1)!.fecha}.`);
  out.push(`Huecos de más de 60 s entre pares consecutivos (el generador corre los pares seguidos, así que cada hueco es una corrida cortada y relanzada): ${huecos.length === 0 ? 'ninguno' : huecos.join('; ')}.`);
  return out.join('\n');
}

/** Reemplaza el bloque entre las marcas; falla si el documento no las tiene una vez cada una. */
export function documentoConBloque(documento: string, bloque: string): string {
  const i = documento.indexOf(MARCA_INICIO);
  const j = documento.indexOf(MARCA_FIN);
  if (i < 0 || j < i || documento.indexOf(MARCA_INICIO, i + 1) >= 0 || documento.indexOf(MARCA_FIN, j + 1) >= 0) {
    throw new Error(`${ARCHIVO_DOCUMENTO}: tiene que tener una vez la marca de inicio y, después, una vez la de fin.`);
  }
  return `${documento.slice(0, i + MARCA_INICIO.length)}\n\n${bloque}\n\n${documento.slice(j)}`;
}

/** El bloque tal como está hoy en el documento (entre las marcas). */
export function bloqueEnDocumento(documento: string): string {
  const i = documento.indexOf(MARCA_INICIO);
  const j = documento.indexOf(MARCA_FIN);
  if (i < 0 || j < i) throw new Error(`${ARCHIVO_DOCUMENTO}: no tiene las marcas del bloque generado.`);
  return documento.slice(i + MARCA_INICIO.length, j).replace(/^\n\n/, '').replace(/\n\n$/, '');
}

function main(): void {
  const raiz = join(import.meta.dirname, '..');
  const k = process.argv.indexOf('--entrada');
  const entrada = k >= 0 ? process.argv[k + 1] : ARCHIVO_PARES_GUARDADO;
  if (!entrada) throw new Error('--entrada sin archivo.');
  const pares = readFileSync(join(raiz, entrada), 'utf8');
  writeFileSync(join(raiz, ARCHIVO_RESULTADO_CALCULADO), serializarResultado(armarResultado(pares)));
  const doc = join(raiz, ARCHIVO_DOCUMENTO);
  const bloque = bloqueDelDocumento(pares, readFileSync(join(raiz, ARCHIVO_LINEA_DE_COMANDOS), 'utf8'));
  writeFileSync(doc, documentoConBloque(readFileSync(doc, 'utf8'), bloque));
  console.log(`Escritos ${ARCHIVO_RESULTADO_CALCULADO} y el bloque de ${ARCHIVO_DOCUMENTO} desde ${entrada}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
