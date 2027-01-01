/**
 * Correlaciones de rangos para comparar un orden calculado con uno
 * experimental: Spearman (rangos promedio en los empates) y Kendall tau-b
 * (corrige por empates en cada variable). Sin dependencias. Una entrada
 * inválida (largos distintos, menos de dos puntos, un valor no finito, o una
 * variable con todos sus valores iguales, donde la correlación no está
 * definida) es un error con nombre: nunca se devuelve NaN ni un número
 * inventado.
 */

function validar(x: number[], y: number[]): void {
  if (x.length !== y.length) throw new Error(`Correlación: las dos listas tienen distinto largo (${x.length} y ${y.length}).`);
  if (x.length < 2) throw new Error(`Correlación: hacen falta al menos dos pares (hay ${x.length}).`);
  for (const [nombre, v] of [['x', x], ['y', y]] as const) {
    const i = v.findIndex((n) => typeof n !== 'number' || !Number.isFinite(n));
    if (i >= 0) throw new Error(`Correlación: el valor ${i + 1} de ${nombre} no es un número finito (${String(v[i])}).`);
  }
}

function sinVariacion(nombre: string): Error {
  return new Error(`Correlación no definida: los valores de ${nombre} son todos iguales.`);
}

/** Rangos 1..n; los empatados reciben el promedio de los rangos que ocupan. */
function rangos(v: number[]): number[] {
  const orden = v.map((valor, i) => ({ valor, i })).sort((a, b) => a.valor - b.valor);
  const r = new Array<number>(v.length);
  for (let j = 0; j < orden.length; ) {
    let k = j;
    while (k + 1 < orden.length && orden[k + 1].valor === orden[j].valor) k++;
    const promedio = (j + 1 + k + 1) / 2;
    for (let m = j; m <= k; m++) r[orden[m].i] = promedio;
    j = k + 1;
  }
  return r;
}

/** Coeficiente de Spearman: el de Pearson sobre los rangos (promedio en los empates). */
export function spearman(x: number[], y: number[]): number {
  validar(x, y);
  const rx = rangos(x);
  const ry = rangos(y);
  const n = x.length;
  const mx = rx.reduce((s, v) => s + v, 0) / n;
  const my = ry.reduce((s, v) => s + v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = rx[i] - mx;
    const dy = ry[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx === 0) throw sinVariacion('x');
  if (syy === 0) throw sinVariacion('y');
  return sxy / Math.sqrt(sxx * syy);
}

/** Kendall tau-b: (concordantes − discordantes) / √((n0 − n1)(n0 − n2)), con n1 y n2 los pares empatados en x y en y. */
export function kendallTauB(x: number[], y: number[]): number {
  validar(x, y);
  const n = x.length;
  let concordantes = 0;
  let discordantes = 0;
  let empatesX = 0;
  let empatesY = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const sx = Math.sign(x[j] - x[i]);
      const sy = Math.sign(y[j] - y[i]);
      if (sx === 0) empatesX++;
      if (sy === 0) empatesY++;
      if (sx !== 0 && sy !== 0) {
        if (sx === sy) concordantes++;
        else discordantes++;
      }
    }
  }
  const n0 = (n * (n - 1)) / 2;
  if (n0 - empatesX === 0) throw sinVariacion('x');
  if (n0 - empatesY === 0) throw sinVariacion('y');
  return (concordantes - discordantes) / Math.sqrt((n0 - empatesX) * (n0 - empatesY));
}
