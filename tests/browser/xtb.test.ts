import { afterAll, beforeAll, expect, test } from 'vitest';
import aguaXyz from '../fixtures/agua.xyz?raw';
import referencia from '../fixtures/xtb-referencia.json';
import { EngineError } from '../../src/engines/errors';
import { generateConformer, minimizeMmff94, registerOclResources, type Geometry3D } from '../../src/engines/ocl3d';
import { XTB_METHOD, gfn2SinglePoint } from '../../src/engines/xtb';

// Camino real del usuario: xtb.worker.ts en Chromium, occjs cargado de forma
// diferida y sus .wasm/.data servidos por la propia app.
//
// Referencia: tests/fixtures/xtb-referencia.json, tblite 0.8.0 nativo
// (regenerar: python3 tests/fixtures/generar-referencia-xtb.py). Ningún valor
// esperado sale de occjs.
// Tolerancias declaradas ANTES de correr, las mismas que en tests/engines/xtb.test.ts:
// 1e-5 Eh y 0,01 eV. Mismo método y misma geometría sólo pueden diferir por el
// criterio de convergencia del SCF y el orden de las sumas en coma flotante.
const TOL_ENERGIA_EH = 1e-5;
const TOL_ORBITAL_EV = 0.01;
// occjs pesa ~34 MB (.wasm + .data) y se baja y compila en el primer uso; el
// tiempo se da holgado para un servidor local lento.
const TIMEOUT_CARGA_MS = 180_000;

const NUMERO_ATOMICO: Record<string, number> = { H: 1, C: 6, N: 7, O: 8 };

function leerXyz(texto: string, carga: number): Geometry3D {
  const lineas = texto.split('\n');
  const n = Number(lineas[0].trim());
  const atomicNumbers: number[] = [];
  const xyz: number[] = [];
  for (const l of lineas.slice(2, 2 + n)) {
    const [el, x, y, z] = l.trim().split(/\s+/);
    atomicNumbers.push(NUMERO_ATOMICO[el]);
    xyz.push(Number(x), Number(y), Number(z));
  }
  return { atomicNumbers, xyz, molfile: '', smiles: '', formalCharge: carga };
}

// Observable de que el cálculo pasa por un Worker, sin código de producción
// extra: se envuelve el constructor global `Worker` y se cuentan las
// instancias y los mensajes que se le mandan.
const creados: Worker[] = [];
let mensajes = 0;
const WorkerOriginal = globalThis.Worker;
beforeAll(() => {
  globalThis.Worker = class extends WorkerOriginal {
    constructor(...args: ConstructorParameters<typeof Worker>) {
      super(...args);
      creados.push(this);
    }
    postMessage(message: unknown, ...resto: unknown[]) {
      mensajes++;
      (super.postMessage as (m: unknown, ...r: unknown[]) => void)(message, ...resto);
    }
  } as typeof Worker;
});
afterAll(() => {
  globalThis.Worker = WorkerOriginal;
});

const ref = referencia.systems.agua;

async function aguaDentroDeTolerancia() {
  const r = await gfn2SinglePoint(leerXyz(aguaXyz, ref.charge));
  expect(r.converged).toBe(true);
  expect(r.method).toBe(XTB_METHOD);
  expect(Math.abs(r.energyHartree - ref.energyHartree)).toBeLessThanOrEqual(TOL_ENERGIA_EH);
  expect(Math.abs(r.homoEv - ref.homoEv)).toBeLessThanOrEqual(TOL_ORBITAL_EV);
  expect(Math.abs(r.lumoEv - ref.lumoEv)).toBeLessThanOrEqual(TOL_ORBITAL_EV);
  return r;
}

test('agua en Chromium, por el worker real: energía, HOMO y LUMO contra tblite', async () => {
  const antes = mensajes;
  const r = await aguaDentroDeTolerancia();
  console.info(
    `agua (navegador): E=${r.energyHartree} HOMO=${r.homoEv} LUMO=${r.lumoEv} ` +
      `dE=${r.energyHartree - ref.energyHartree} dHOMO=${r.homoEv - ref.homoEv} dLUMO=${r.lumoEv - ref.lumoEv}`,
  );
  // Pasó por un Worker: se creó uno y se le mandó el cálculo.
  expect(creados.length).toBe(1);
  expect(mensajes - antes).toBe(1);
}, TIMEOUT_CARGA_MS);

test('cancelar termina el worker: la promesa rechaza con EngineError xtb y luego el motor sigue andando', async () => {
  // Salvedad: si el aborto cae en pleno SCF o durante la carga de occjs depende
  // de que el worker ya esté «caliente» por el test anterior de este archivo, y
  // este test NO puede distinguir los dos casos: sólo prueba que abortar rechaza
  // con EngineError de xtb y que el motor se recupera con un worker nuevo. Los
  // contadores de Worker (`creados`, `mensajes`) dependen del orden de los tests.
  await registerOclResources();
  const alcano = minimizeMmff94(generateConformer('CCCCCCCCCCCCCCCCCCCC', 1).molfile).geometry;
  expect(alcano.atomicNumbers.length).toBeGreaterThanOrEqual(60);

  const control = new AbortController();
  const pendiente = gfn2SinglePoint(alcano, { signal: control.signal });
  const resultado = pendiente.then(
    () => null,
    (e: unknown) => e,
  );
  setTimeout(() => control.abort(), 50);
  const error = await resultado;
  expect(error).toBeInstanceOf(EngineError);
  expect((error as EngineError).engine).toBe('xtb');
  expect((error as EngineError).cause).toMatch(/cancelado/i);

  // El worker cancelado se reemplaza: se crea uno nuevo y el cálculo vuelve a dar bien.
  const antes = creados.length;
  await aguaDentroDeTolerancia();
  expect(creados.length).toBe(antes + 1);
}, TIMEOUT_CARGA_MS);
