import { afterAll, beforeAll, expect, test } from 'vitest';
import etanolXyz from '../fixtures/cosmors/etanol.xyz?raw';
import metanolXyz from '../fixtures/cosmors/metanol.xyz?raw';
import aguaXyz from '../fixtures/agua.xyz?raw';
import cliEtanol from '../fixtures/cosmors/cli-etanol-en-etanol-303.15K.txt?raw';
import cliMetanol from '../fixtures/cosmors/cli-metanol-en-agua-298.15K.txt?raw';
import { leerCli, leerXyz } from '../fixtures/cosmors/leer';
import { EngineError } from '../../src/engines/errors';
import { cosmoRs, type TerminosCosmoRs } from '../../src/engines/cosmors';

// Camino real del usuario: cosmors.worker.ts en Chromium, un worker nuevo por
// cálculo, occjs cargado dentro del worker y servido por la propia app.
//
// Valores esperados: salida cruda de `occ cosmo-rs` en tests/fixtures/cosmors/
// (comando exacto en la primera línea de cada archivo). Única tolerancia,
// declarada antes de correr: |diferencia| ≤ 0,0005 kJ/mol (media unidad del
// último decimal que imprime la línea de comandos).
const TOL_KJ_MOL = 0.0005;
// Un par chico tarda ~30 s más la carga de occjs (~34 MB) en cada worker nuevo.
const TIMEOUT_MS = 300_000;

// Observable sin código de producción extra: se envuelve el constructor global
// `Worker` y se cuentan instancias y terminaciones.
const creados: Worker[] = [];
const terminados = new Set<Worker>();
const WorkerOriginal = globalThis.Worker;
beforeAll(() => {
  globalThis.Worker = class extends WorkerOriginal {
    constructor(...args: ConstructorParameters<typeof Worker>) {
      super(...args);
      creados.push(this);
    }
    terminate() {
      terminados.add(this);
      super.terminate();
    }
  } as typeof Worker;
});
afterAll(() => {
  globalThis.Worker = WorkerOriginal;
});

function dentroDeTolerancia(r: TerminosCosmoRs, textoCli: string, nombre: string) {
  const cli = leerCli(textoCli);
  expect(r.numRings).toBe(cli.anillos);
  for (const [k, esperado] of Object.entries(cli.terminos) as Array<[keyof TerminosCosmoRs, number]>) {
    console.info(`${nombre} (navegador) ${k}: app ${r[k]} CLI ${esperado} Δ ${r[k] - esperado}`);
    expect(Math.abs(r[k] - esperado), k).toBeLessThanOrEqual(TOL_KJ_MOL);
  }
}

test('etanol en etanol por el worker real: términos de la línea de comandos, y el worker se termina al responder', async () => {
  const cli = leerCli(cliEtanol);
  const inicio = performance.now();
  const r = await cosmoRs({ soluto: leerXyz(etanolXyz), solvente: leerXyz(etanolXyz), temperaturaK: cli.temperaturaK, anillosSoluto: cli.anillos });
  console.info(`etanol en etanol (navegador): ${((performance.now() - inicio) / 1000).toFixed(1)} s`);
  dentroDeTolerancia(r, cliEtanol, 'etanol en etanol');
  expect(creados).toHaveLength(1);
  expect(terminados.has(creados[0])).toBe(true);
}, TIMEOUT_MS);

test('abortar a los 2 s termina el worker y rechaza con cancelado: true; el cálculo siguiente corre en un worker nuevo', async () => {
  const antes = creados.length;
  const control = new AbortController();
  const resultado = cosmoRs(
    { soluto: leerXyz(etanolXyz), solvente: leerXyz(etanolXyz), temperaturaK: 303.15, anillosSoluto: 0 },
    { signal: control.signal },
  ).then(
    (r) => ({ r }),
    (e: unknown) => ({ e }),
  );
  setTimeout(() => control.abort(), 2000);
  const fin = await resultado;
  expect('r' in fin, 'un cálculo cancelado no deja resultado').toBe(false);
  const error = (fin as { e: unknown }).e;
  expect(error).toBeInstanceOf(EngineError);
  expect((error as EngineError).engine).toBe('cosmors');
  expect((error as EngineError).cancelado).toBe(true);
  expect((error as EngineError).cause).toBe('cálculo cancelado');
  expect(creados).toHaveLength(antes + 1);
  expect(terminados.has(creados[antes])).toBe(true);

  // Ya abortada, la señal rechaza sin crear worker.
  await expect(
    cosmoRs({ soluto: leerXyz(etanolXyz), solvente: leerXyz(etanolXyz), temperaturaK: 303.15, anillosSoluto: 0 }, { signal: control.signal }),
  ).rejects.toMatchObject({ engine: 'cosmors', cancelado: true });
  expect(creados).toHaveLength(antes + 1);

  const cli = leerCli(cliMetanol);
  const inicio = performance.now();
  const r = await cosmoRs({ soluto: leerXyz(metanolXyz), solvente: leerXyz(aguaXyz), temperaturaK: cli.temperaturaK, anillosSoluto: cli.anillos });
  console.info(`metanol en agua (navegador): ${((performance.now() - inicio) / 1000).toFixed(1)} s`);
  dentroDeTolerancia(r, cliMetanol, 'metanol en agua');
  expect(creados).toHaveLength(antes + 2);
  expect(terminados.has(creados[antes + 1])).toBe(true);
}, TIMEOUT_MS);

test('un error del núcleo llega por el worker como EngineError de cosmors, sin número', async () => {
  const error = await cosmoRs({ soluto: leerXyz(etanolXyz), solvente: { ...leerXyz(etanolXyz), formalCharge: 1 }, temperaturaK: 303.15, anillosSoluto: 0 }).then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(EngineError);
  expect((error as EngineError).engine).toBe('cosmors');
  expect((error as EngineError).cancelado).toBe(false);
}, TIMEOUT_MS);
