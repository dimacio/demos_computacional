import { beforeAll, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EngineError } from '../../src/engines/errors';
import type { Geometry3D } from '../../src/engines/ocl3d';
import { CONFIGURACION_COSMORS, COSMORS_METHOD, cosmoRs, type TerminosCosmoRs } from '../../src/engines/cosmors';
import { calcularCosmoRs } from '../../src/engines/cosmors-core';
import { leerCli as leerCliTexto, leerXyz as leerXyzTexto } from '../fixtures/cosmors/leer';

// Qué se valida acá: que el adaptador de openCOSMO-RS (occjs 0.9.7, núcleo en el
// mismo hilo) dé los mismos términos que la línea de comandos de occ para el
// mismo par y la misma temperatura, que rechace entradas inválidas sin llegar a
// occjs, y que un SCF sin convergencia no deje número.
//
// Valores esperados: la salida cruda de `occ cosmo-rs` guardada en
// tests/fixtures/cosmors/cli-*.txt, con el comando exacto en su primera línea.
// Ninguno sale del adaptador.
//
// Única tolerancia, declarada ANTES de correr: |diferencia| ≤ 0,0005 kJ/mol por
// término. La línea de comandos imprime tres decimales; 0,0005 es media unidad
// del último dígito impreso.
const TOL_KJ_MOL = 0.0005;
// Un par chico tarda ~30 s en Node (4 SCF B3LYP/def2-SVP); se da holgura.
const TIMEOUT_PAR_MS = 300_000;

const DIR = join(__dirname, '..', 'fixtures');

// Espía sobre la carga de occjs: cuenta cuántas veces se carga el módulo y
// cuántas se llama a la función de solvatación, sin cambiar lo que hacen. El
// módulo real queda a mano para registrar un callback de log propio del test.
// `inyectar`, si está puesto, reemplaza SÓLO la llamada a occjs (el cálculo
// cuántico), no la lógica del adaptador: sirve para emitir mensajes por el log
// real del módulo o para que el cálculo termine rápido.
const espia = vi.hoisted(() => ({
  cargas: 0,
  llamadas: 0,
  modulo: null as null | Record<string, unknown>,
  inyectar: null as null | ((mod: Record<string, unknown>) => unknown),
}));
vi.mock('@peterspackman/occjs', async (original) => {
  const m = await original<Record<string, unknown>>();
  const loadOCC = m.loadOCC as (o?: object) => Promise<Record<string, unknown>>;
  return {
    ...m,
    loadOCC: async (o?: object) => {
      espia.cargas++;
      const mod = await loadOCC(o);
      if (!espia.modulo) {
        const real = mod.cosmoRsSolvationFreeEnergyInSolventGeometry as (...a: unknown[]) => unknown;
        mod.cosmoRsSolvationFreeEnergyInSolventGeometry = (...a: unknown[]) => {
          espia.llamadas++;
          if (espia.inyectar) return espia.inyectar(mod);
          return real(...a);
        };
        espia.modulo = mod;
      }
      return mod;
    },
  };
});

const leer = (ruta: string) => readFileSync(join(DIR, ruta), 'utf8');
const leerXyz = (ruta: string) => leerXyzTexto(leer(ruta));
const leerCli = (archivo: string) => leerCliTexto(leer(join('cosmors', archivo)));

const etanol = () => leerXyz('cosmors/etanol.xyz');
const agua = () => leerXyz('agua.xyz');

describe('openCOSMO-RS: entradas inválidas no llegan a occjs', () => {
  const base = () => ({ soluto: etanol(), solvente: etanol(), temperaturaK: 303.15, anillosSoluto: 0 });
  const casos: Array<[string, () => Parameters<typeof calcularCosmoRs>[0]]> = [
    ['temperatura ausente', () => ({ ...base(), temperaturaK: undefined as unknown as number })],
    ['temperatura 0', () => ({ ...base(), temperaturaK: 0 })],
    ['temperatura negativa', () => ({ ...base(), temperaturaK: -10 })],
    ['temperatura NaN', () => ({ ...base(), temperaturaK: NaN })],
    ['temperatura infinita', () => ({ ...base(), temperaturaK: Infinity })],
    ['anillos −1', () => ({ ...base(), anillosSoluto: -1 })],
    ['anillos no entero', () => ({ ...base(), anillosSoluto: 1.5 })],
    ['soluto con carga +1', () => ({ ...base(), soluto: { ...etanol(), formalCharge: 1 } })],
    ['solvente con carga −1', () => ({ ...base(), solvente: { ...etanol(), formalCharge: -1 } })],
    ['soluto sin átomos', () => ({ ...base(), soluto: { ...etanol(), atomicNumbers: [], xyz: [] } })],
    ['coordenadas incoherentes', () => ({ ...base(), solvente: { ...etanol(), xyz: etanol().xyz.slice(0, -1) } })],
    ['coordenada no finita', () => ({ ...base(), soluto: { ...etanol(), xyz: [NaN, ...etanol().xyz.slice(1)] } })],
  ];
  for (const [nombre, entrada] of casos) {
    test(`${nombre} → EngineError('cosmors') sin cargar ni llamar a occjs`, async () => {
      const antes = { cargas: espia.cargas, llamadas: espia.llamadas };
      const error = await calcularCosmoRs(entrada()).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(EngineError);
      expect((error as EngineError).engine).toBe('cosmors');
      expect(espia.cargas).toBe(antes.cargas);
      expect(espia.llamadas).toBe(antes.llamadas);
    });
  }
  test('la fachada en Node rechaza igual (mismo núcleo)', async () => {
    const antes = espia.llamadas;
    await expect(cosmoRs({ ...base(), temperaturaK: 0 })).rejects.toBeInstanceOf(EngineError);
    expect(espia.llamadas).toBe(antes);
  });
});

/** Carga el módulo por la misma vía que el adaptador (es único por proceso) para observarlo. */
async function moduloReal(): Promise<Record<string, unknown>> {
  const { loadOCC } = (await import('@peterspackman/occjs')) as unknown as { loadOCC: (o: object) => Promise<Record<string, unknown>> };
  await loadOCC({ env: { print: () => {}, printErr: () => {} } });
  if (!espia.modulo) throw new Error('el espía no capturó el módulo de occjs');
  return espia.modulo;
}
const registrar = (mod: Record<string, unknown>, cb: (n: number, m: string) => void) =>
  (mod.registerLogCallback as (f: (n: number, m: string) => void) => void)(cb);
const nivel = (mod: Record<string, unknown>, nombre: string) =>
  ((mod.LogLevel as Record<string, { value: number }>)[nombre]).value;

describe('openCOSMO-RS contra la línea de comandos de occ', () => {
  let mod: Record<string, unknown>;
  beforeAll(async () => {
    mod = await moduloReal();
  });
  test('la etiqueta y la configuración son las de esta versión', () => {
    const version = (JSON.parse(readFileSync(join(__dirname, '..', '..', 'node_modules', '@peterspackman', 'occjs', 'package.json'), 'utf8')) as { version: string }).version;
    expect(COSMORS_METHOD).toBe(`openCOSMO-RS 24a (occjs ${version}; b3lyp/def2-svp)`);
    expect(CONFIGURACION_COSMORS).toEqual({ metodo: 'b3lyp', base: 'def2-svp', puntos_angulares: 590, radio_sonda: 0, volumen_liquido: 0 });
  });

  const pares: Array<[string, () => Geometry3D, () => Geometry3D, string]> = [
    ['etanol en etanol', etanol, etanol, 'cli-etanol-en-etanol-303.15K.txt'],
    ['metanol en agua', () => leerXyz('cosmors/metanol.xyz'), agua, 'cli-metanol-en-agua-298.15K.txt'],
  ];
  for (const [nombre, soluto, solvente, fixture] of pares) {
    test(
      `${nombre}: los ocho términos a ≤ ${TOL_KJ_MOL} kJ/mol de la línea de comandos, sin mensajes de error de occjs`,
      async () => {
        const cli = leerCli(fixture);
        // Control positivo del canal de log: un callback propio del test, en la
        // misma instancia del módulo, no ve ningún mensaje de nivel ERROR (4) o más.
        const errores: string[] = [];
        const todos: string[] = [];
        registrar(mod, (n, m) => {
          todos.push(m);
          if (n >= nivel(mod, 'ERROR')) errores.push(m);
        });
        const r = await calcularCosmoRs({ soluto: soluto(), solvente: solvente(), temperaturaK: cli.temperaturaK, anillosSoluto: cli.anillos });
        expect(errores).toEqual([]);
        // El observador es real: el mismo callback ve un mensaje emitido a mano en nivel WARN
        // (el adaptador deja el registro en WARN, nunca en OFF).
        registrar(mod, (_n, m) => todos.push(m));
        (mod.logWarn as (m: string) => void)('control del observador del test');
        (mod.clearLogCallbacks as () => void)();
        expect(todos.some((m) => m.includes('control del observador del test'))).toBe(true);
        expect(r.numRings).toBe(cli.anillos);
        expect(Object.keys(cli.terminos)).toHaveLength(8);
        for (const [k, esperado] of Object.entries(cli.terminos) as Array<[keyof TerminosCosmoRs, number]>) {
          const obtenido = r[k];
          expect(Math.abs(obtenido - esperado), k).toBeLessThanOrEqual(TOL_KJ_MOL);
        }
        expect(Number.isFinite(r.cavityArea) && r.cavityArea > 0).toBe(true);
        expect(Number.isFinite(r.cavityVolume) && r.cavityVolume > 0).toBe(true);
      },
      TIMEOUT_PAR_MS,
    );
  }
});

describe('openCOSMO-RS: fallos de occjs salen como EngineError, sin número', () => {
  test('excepción de C++ (H3, número impar de electrones) → EngineError con el mensaje de occ', async () => {
    const h3: Geometry3D = { atomicNumbers: [1, 1, 1], xyz: [0, 0, 0, 0, 0, 0.9, 0, 0, 1.8], molfile: '', smiles: '', formalCharge: 0 };
    const error = await calcularCosmoRs({ soluto: h3, solvente: agua(), temperaturaK: 298.15, anillosSoluto: 0 }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).engine).toBe('cosmors');
    // Texto de occ v0.9.7 (restricted SCF con electrones impares), no del adaptador.
    expect((error as EngineError).cause).toContain('Invalid num electrons (3) for restricted SCF: not even');
    expect((error as EngineError).noConvergio).toBe(false);
  }, TIMEOUT_PAR_MS);

  // LENTO (~2 min en Node): Fe2 a 2,0 Å en agua es el caso medido en que el SCF
  // de occjs 0.9.7 no converge en sus 100 iteraciones fijas y, aun así, la
  // función devuelve un total finito (−16939,8 kJ/mol; ver la salida cruda de la
  // línea de comandos en tests/fixtures/cosmors/cli-fe2-en-agua-298.15K.txt,
  // que termina con código 0). occjs sólo lo avisa con un mensaje de log de
  // nivel ERROR «... SCF did not converge after 100 iterations ...». Este test
  // fija ese comportamiento del registro de occjs 0.9.7: si una actualización
  // cambia el mensaje o su nivel, tiene que fallar.
  test(
    'Fe2 en agua: el SCF no converge → EngineError noConvergio, ningún resultado',
    async () => {
      let resultado: TerminosCosmoRs | null = null;
      let error: unknown = null;
      try {
        // Registro apagado (OFF = 6 en occjs 0.9.7) justo antes: el adaptador tiene
        // que volver a encenderlo él mismo, o no vería el mensaje de no convergencia.
        const mod = await moduloReal();
        (mod.setLogLevel as (n: number) => void)(nivel(mod, 'OFF'));
        expect(nivel(mod, 'OFF')).toBe(6);
        resultado = await calcularCosmoRs({ soluto: leerXyz('cosmors/fe2.xyz'), solvente: agua(), temperaturaK: 298.15, anillosSoluto: 0 });
      } catch (e) {
        error = e;
      }
      expect(resultado).toBeNull();
      expect(error).toBeInstanceOf(EngineError);
      expect((error as EngineError).engine).toBe('cosmors');
      expect((error as EngineError).noConvergio).toBe(true);
      expect((error as EngineError).cause).toContain('SCF did not converge after 100 iterations');
    },
    600_000,
  );
});

describe('openCOSMO-RS: canal de log y cancelación (occjs reemplazado sólo en la llamada de cálculo)', () => {
  const resultadoValido = () => ({
    energy: { dielectric: -1, residual: 1, combinatorial: 0, vdw: -1, ring: 0, referenceState: 0, eta: 1, total: 0 },
    cavityArea: 1,
    cavityVolume: 1,
    numRings: 0,
    total: 0,
  });
  const entrada = () => ({ soluto: etanol(), solvente: etanol(), temperaturaK: 303.15, anillosSoluto: 0 });

  test('los niveles de log que usa el adaptador coinciden con el enum de index.d.ts (WARN 3, ERROR 4, CRITICAL 5, OFF 6)', async () => {
    const mod = await moduloReal();
    const dts = readFileSync(join(__dirname, '..', '..', 'node_modules', '@peterspackman', 'occjs', 'dist', 'index.d.ts'), 'utf8');
    for (const n of ['WARN', 'ERROR', 'CRITICAL', 'OFF']) {
      const m = new RegExp(`\\b${n} = (\\d+)`).exec(dts);
      expect(m, n).not.toBeNull();
      expect(nivel(mod, n), n).toBe(Number(m![1]));
    }
  });

  for (const [tipo, emitir] of [
    ['ERROR', 'logError'],
    ['CRITICAL', 'logCritical'],
  ] as const) {
    test(`un mensaje ${tipo} que no es el del SCF descarta el resultado: EngineError sin noConvergio`, async () => {
      espia.inyectar = (m) => {
        (m[emitir] as (t: string) => void)(`falla ajena al SCF (${tipo})`);
        return resultadoValido();
      };
      try {
        const error = await calcularCosmoRs(entrada()).then(
          () => null,
          (e: unknown) => e,
        );
        expect(error).toBeInstanceOf(EngineError);
        expect((error as EngineError).engine).toBe('cosmors');
        expect((error as EngineError).noConvergio).toBe(false);
        expect((error as EngineError).cause).toContain(`falla ajena al SCF (${tipo})`);
      } finally {
        espia.inyectar = null;
      }
    });
  }

  test('sin mensajes de error el mismo reemplazo devuelve los términos (control del test anterior)', async () => {
    espia.inyectar = () => resultadoValido();
    try {
      const r = await calcularCosmoRs(entrada());
      expect(r.total).toBe(0);
    } finally {
      espia.inyectar = null;
    }
  });

  for (const [nombre, lanzado, esperado] of [
    ['un string', 'texto lanzado como string', 'texto lanzado como string'],
    ['un Error de JS', new Error('error de JS lanzado'), 'error de JS lanzado'],
  ] as const) {
    test(`lo lanzado como ${nombre} (no un puntero de C++) sale como EngineError con su texto`, async () => {
      espia.inyectar = () => {
        throw lanzado;
      };
      try {
        const error = await calcularCosmoRs(entrada()).then(
          () => null,
          (e: unknown) => e,
        );
        expect(error).toBeInstanceOf(EngineError);
        expect((error as EngineError).cause).toContain(esperado);
      } finally {
        espia.inyectar = null;
      }
    });
  }

  test('Node: abortar después de empezar rechaza con cancelado: true y no deja los términos', async () => {
    const antes = espia.llamadas;
    const control = new AbortController();
    espia.inyectar = () => resultadoValido();
    try {
      const pendiente = cosmoRs(entrada(), { signal: control.signal }).then(
        (r) => ({ r }),
        (e: unknown) => ({ e }),
      );
      control.abort(); // pasó el control de entrada; el núcleo ya está corriendo
      const fin = await pendiente;
      expect(espia.llamadas).toBe(antes + 1); // el cálculo llegó a occjs: el aborto fue después de empezar
      expect('r' in fin, 'un cálculo cancelado no deja resultado').toBe(false);
      const error = (fin as { e: unknown }).e;
      expect(error).toBeInstanceOf(EngineError);
      expect((error as EngineError).cancelado).toBe(true);
      expect((error as EngineError).cause).toBe('cálculo cancelado');
    } finally {
      espia.inyectar = null;
    }
  });

  test('Node: abortar después de empezar un cálculo que falla también rechaza como cancelado', async () => {
    const control = new AbortController();
    espia.inyectar = (m) => {
      (m.logError as (t: string) => void)('falla cualquiera');
      return resultadoValido();
    };
    try {
      const pendiente = cosmoRs(entrada(), { signal: control.signal });
      control.abort();
      await expect(pendiente).rejects.toMatchObject({ engine: 'cosmors', cancelado: true });
    } finally {
      espia.inyectar = null;
    }
  });
});
