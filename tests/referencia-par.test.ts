/**
 * El generador del caso de referencia registra TODO par que falla, falle donde
 * falle (armado de la campaña, del solvente, de los archivos, el cálculo o la
 * lectura de la salida), con una línea que su propio lector de retomar acepta.
 * Sin cálculos reales: `calcular` es una función escrita acá que falla de cada
 * manera posible. Lo esperado (estado, que la línea se pueda leer, que el motivo
 * nombre el error) está escrito a mano en cada caso.
 */
import { describe, expect, test } from 'vitest';
import { InterlockError } from '../src/lib/interlocks';
import { PasoBloqueado, PasoCancelado } from '../src/lib/experimentos/ejecutor';
import { correrPar, leerAvance, todosLosPares, type ParteOk } from './referencia/avance';

const CTX = { commit: 'a'.repeat(40), navegador: 'test' };
const AGUA = todosLosPares().find((p) => p.conjunto === 'paracetamol-granberg1999' && p.solvente === 'water')!;
const legible = (l: unknown) => leerAvance(JSON.stringify(l) + '\n')[0];

const OK: ParteOk = {
  rt_ln_gamma: 2.75,
  terminos: { dielectric: -20.5, residual: 3.25, combinatorial: -0.5, vdw: -8, ring: 0, referenceState: 0, eta: 18.5, total: -7.25, cavityArea: 90.5, cavityVolume: 70.25, numRings: 1 },
  anillos: { soluto: 1, solvente: 0 },
  geometria: { soluto: { atomos: 20, sha256: 'b'.repeat(64) }, solvente: { atomos: 3, sha256: 'c'.repeat(64) } },
  salida: { nombre: 'paracetamol_solv_water.json', sha256: 'd'.repeat(64) },
  motor_cosmors: { nombre: '@peterspackman/occjs', version: '0.9.7' },
  configuracion: { metodo: 'b3lyp', base: 'def2-svp', puntos_angulares: 590, radio_sonda: 0, volumen_liquido: 0 },
  metodo: 'openCOSMO-RS 24a',
  conformeros: 'un confórmero',
  motores: [{ nombre: 'openchemlib', version: '9.26.0' }],
  parametros: { temperatura: 303.15, semilla: 42, max_iteraciones: 4000 },
};

describe('correrPar: todo par termina en una línea que se puede retomar', () => {
  test('ok: la línea lleva los números y se lee', async () => {
    const l = legible(await correrPar(AGUA, CTX, async () => OK, 60));
    expect(l.estado).toBe('ok');
    expect(l.rt_ln_gamma).toBe(2.75);
    expect(l.commit).toBe(CTX.commit);
  });

  test.each([
    ['un throw síncrono antes de calcular (armado de campaña o solvente)', () => { throw new Error('destinoDelSolvente explotó'); }, 'destinoDelSolvente explotó'],
    ['un rechazo con mensaje', async () => { throw new TypeError('fallo al armar el archivo'); }, 'fallo al armar el archivo'],
    ['un Error con mensaje vacío', async () => { throw new Error(''); }, 'Error: sin mensaje'],
    ['un RangeError con mensaje de espacios', async () => { throw new RangeError('   '); }, 'RangeError: sin mensaje'],
    ['un valor que no es Error (undefined)', async () => { throw undefined; }, 'undefined: sin mensaje'],
    ['una cadena vacía', async () => { throw ''; }, 'string: sin mensaje'],
  ])('%s → error, con motivo no vacío, legible', async (_caso, calcular, motivo) => {
    const l = legible(await correrPar(AGUA, CTX, calcular as () => Promise<ParteOk>, 60));
    expect(l.estado).toBe('error');
    expect(l.motivo).toContain(motivo);
    expect(l.motores.length).toBeGreaterThan(0);
    expect(l.parametros).toEqual({ temperatura: 303.15, semilla: 42, max_iteraciones: 4000 });
  });

  test('PasoBloqueado → bloqueado con su regla y el motivo del veredicto', async () => {
    const v = { regla: 'S3' as const, estado: 'bloquea' as const, motivo: 'S3: el SCF no convergió.', criteriosArchivo: null, criteriosSha256: null, evaluadoEn: '2027-01-01T00:00:00.000Z' };
    const reg = { herramienta: 'solvation', motores: [{ nombre: 'openchemlib', version: '9.26.0' }], parametros: { temperatura: 303.15, semilla: 42, max_iteraciones: 4000 } };
    const e = new PasoBloqueado(new InterlockError(v), reg as unknown as ConstructorParameters<typeof PasoBloqueado>[1]);
    const l = legible(await correrPar(AGUA, CTX, async () => { throw e; }, 60));
    expect(l).toMatchObject({ estado: 'bloqueado', regla: 'S3', motivo: 'S3: el SCF no convergió.' });
  });

  test('PasoCancelado (el tope de tiempo) → error que nombra el tope', async () => {
    const reg = { herramienta: 'solvation', motores: [{ nombre: 'openchemlib', version: '9.26.0' }], parametros: { temperatura: 303.15, semilla: 42, max_iteraciones: 4000 } };
    const e = new PasoCancelado(reg as unknown as ConstructorParameters<typeof PasoCancelado>[0]);
    const l = legible(await correrPar(AGUA, CTX, async () => { throw e; }, 60));
    expect(l.estado).toBe('error');
    expect(l.motivo).toContain('tope de tiempo');
  });

  test('el tope de tiempo aborta la señal que recibe el cálculo', async () => {
    const l = legible(await correrPar(AGUA, CTX, (signal) => new Promise((_r, rechazar) => signal.addEventListener('abort', () => rechazar(new Error('abortado por la señal')))), 0.05));
    expect(l.estado).toBe('error');
    expect(l.motivo).toContain('abortado por la señal');
  });

  test('una parte ok que el lector no aceptaría (rt_ln_gamma NaN) → error, no una línea ilegible', async () => {
    const l = legible(await correrPar(AGUA, CTX, async () => ({ ...OK, rt_ln_gamma: Number.NaN }), 60));
    expect(l.estado).toBe('error');
    expect(l.motivo).toContain('rt_ln_gamma');
  });
});
