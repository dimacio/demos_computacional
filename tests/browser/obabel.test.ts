import { afterAll, beforeAll, expect, test } from 'vitest';
import referencia from '../fixtures/obabel-referencia.json';
import ibuprofenoMol from '../fixtures/ibuprofeno-mmff.mol?raw';
import bencenoMol from '../fixtures/benceno-mmff.mol?raw';
import { EngineError } from '../../src/engines/errors';
import { geometryFromMolfile, type Geometry3D } from '../../src/engines/ocl3d';
import { registerOclResources } from '../../src/engines/ocl3d';
import { PDBQT_CHARGE_MODEL, PDBQT_CHARGE_MODEL_DESCRIPCION, ligandToPdbqt } from '../../src/engines/obabel';
import { preparePdbqtFromLigand } from '../../src/lib/chemistry';

// Camino real del usuario: obabel-worker.js (worker clásico propio, con Open
// Babel WebAssembly servido por la app desde public/lib/openbabel/) en Chromium.
//
// Referencia: tests/fixtures/obabel-referencia.json, Open Babel 3.1.0 NATIVO
// (regenerar: python3 tests/fixtures/generar-referencia-obabel.py). Se usa la
// variante `cargasPercibidas` (cargas consultadas antes de escribir), porque el
// Open Babel nativo con la misma secuencia de llamadas pero sin esa consulta
// escribe todas las cargas en 0 (ver `notes` del JSON). Ningún valor esperado
// sale de la salida del WebAssembly.
//
// Tolerancias declaradas ANTES de correr:
// - Carga por átomo: 0,001 e. El PDBQT imprime las cargas con 3 decimales; una
//   unidad del último dígito impreso cubre una diferencia de redondeo entre dos
//   compilaciones del mismo algoritmo (nativo 3.1.0 vs. WebAssembly). Cualquier
//   diferencia mayor es una diferencia de algoritmo y NO se afloja.
// - Tipo de átomo AutoDock, cantidad de átomos y TORSDOF: igualdad exacta
//   (son enteros o etiquetas, no hay redondeo que tolerar).
// - Carga total de ibuprofeno a pH 7,4 en [−1,05; −0,95] y a pH 2,0 en
//   [−0,05; 0,05]: la referencia nativa registra carga formal −1 tras agregar
//   hidrógenos a pH 7,4 y 0 a pH 2,0 (`formalTotalChargeAfterAddHydrogens`);
//   la media amplitud 0,05 absorbe la suma de 15 cargas redondeadas a 3 decimales
//   (el nativo suma −1,001 y 0,001).
// - Suma de la columna de cargas contra `totalCharge` devuelto: ±0,01 (la
//   columna sólo tiene 3 decimales; el redondeo de 15 átomos suma como máximo 0,0075).
const TOL_CARGA_ATOMO = 0.001;
const TOL_CARGA_TOTAL = 0.05;
const TOL_SUMA_COLUMNA = 0.01;
// Open Babel pesa ~4 MB (.js + .wasm), se baja y compila en el primer uso.
const TIMEOUT_MS = 120_000;

type AtomoRef = { serial: number; autodockType: string; charge: number };
type CasoRef = {
  pH: number;
  formalTotalChargeAfterAddHydrogens?: number;
  cargasPercibidas: { nTorsions: number; nAtoms: number; totalCharge: number; atoms: AtomoRef[] };
};
const casos = referencia.casos as unknown as Record<string, CasoRef>;

// Geometry3D desde el molfile del fixture, SIN minimizar ni regenerar: sólo se
// lee. Se verifica que las coordenadas que recibe Open Babel son las del fixture
// (el molfile V2000 trae x, y, z en las columnas 1-30 de cada línea de átomo).
function coordenadasDelMolfile(molfile: string): number[] {
  const l = molfile.split('\n');
  const n = Number(l[3].slice(0, 3));
  const xyz: number[] = [];
  for (const linea of l.slice(4, 4 + n)) {
    xyz.push(Number(linea.slice(0, 10)), Number(linea.slice(10, 20)), Number(linea.slice(20, 30)));
  }
  return xyz;
}

async function geometriaDelFixture(molfile: string): Promise<Geometry3D> {
  await registerOclResources();
  const g = geometryFromMolfile(molfile);
  // Lo que viaja a Open Babel es `g.molfile`: sus coordenadas tienen que ser las
  // del fixture. Tolerancia 1e-4 Å: el molfile guarda 4 decimales.
  const esperado = coordenadasDelMolfile(molfile);
  const enviado = coordenadasDelMolfile(g.molfile);
  expect(enviado).toHaveLength(esperado.length);
  enviado.forEach((v, i) => expect(Math.abs(v - esperado[i])).toBeLessThanOrEqual(1e-4));
  // Mismo orden de elementos que el fixture.
  const elementos = molfile.split('\n').slice(4, 4 + esperado.length / 3).map((l) => l.slice(31, 34).trim());
  const simbolo: Record<number, string> = { 1: 'H', 6: 'C', 7: 'N', 8: 'O' };
  expect(g.atomicNumbers.map((z) => simbolo[z])).toEqual(elementos);
  // `g.xyz` NO se compara con el fixture: OpenChemLib devuelve y y z con el signo
  // cambiado respecto del molfile (rotación de 180° sobre x; medido en el informe).
  return g;
}

function atomosPdbqt(pdbqt: string): { tipo: string; q: number }[] {
  return pdbqt
    .split('\n')
    .filter((l) => /^(ATOM|HETATM)/.test(l))
    .map((l) => {
      const t = l.trim().split(/\s+/);
      return { tipo: t[t.length - 1], q: Number(t[t.length - 2]) };
    });
}

function torsdof(pdbqt: string): number {
  const m = pdbqt.match(/^TORSDOF\s+(\d+)/m);
  return m ? Number(m[1]) : NaN;
}

// Observable de que el cálculo pasa por un Worker, sin código de producción
// extra: se envuelve el constructor global `Worker` y se cuentan instancias y mensajes.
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

function compararConReferencia(nombre: string, pdbqt: string, totalCharge: number, nTorsions: number) {
  const ref = casos[nombre].cargasPercibidas;
  const obt = atomosPdbqt(pdbqt);
  const filas: string[] = [`${nombre}  (referencia nativa | WebAssembly | diferencia | tipo)`];
  expect(obt.length).toBe(ref.nAtoms);
  let maxDif = 0;
  ref.atoms.forEach((a, i) => {
    const dif = obt[i].q - a.charge;
    maxDif = Math.max(maxDif, Math.abs(dif));
    filas.push(
      `  ${String(a.serial).padStart(2)}  ${a.charge.toFixed(3).padStart(7)} | ${obt[i].q.toFixed(3).padStart(7)} | ` +
        `${dif.toFixed(3).padStart(7)} | ${a.autodockType} ${obt[i].tipo}`,
    );
  });
  filas.push(`  TORSDOF ref ${ref.nTorsions} obtenido ${torsdof(pdbqt)} (nTorsions ${nTorsions}); carga total ref ${ref.totalCharge} obtenida ${totalCharge}`);
  console.info(filas.join('\n'));
  ref.atoms.forEach((a, i) => {
    expect(obt[i].tipo, `${nombre} átomo ${a.serial}: tipo AutoDock`).toBe(a.autodockType);
    expect(Math.abs(obt[i].q - a.charge), `${nombre} átomo ${a.serial}: carga`).toBeLessThanOrEqual(TOL_CARGA_ATOMO);
  });
  expect(torsdof(pdbqt)).toBe(ref.nTorsions);
  expect(nTorsions).toBe(ref.nTorsions);
  const suma = obt.reduce((s, a) => s + a.q, 0);
  expect(Math.abs(suma - totalCharge)).toBeLessThanOrEqual(TOL_SUMA_COLUMNA);
  expect(maxDif).toBeLessThanOrEqual(TOL_CARGA_ATOMO);
}

test('ibuprofeno pH 7,4 por el worker real: átomo por átomo contra Open Babel nativo', async () => {
  const antes = mensajes;
  const g = await geometriaDelFixture(ibuprofenoMol);
  const r = await ligandToPdbqt(g, 7.4);
  for (const palabra of ['ROOT', 'ENDROOT', 'TORSDOF']) expect(r.pdbqt).toContain(palabra);
  compararConReferencia('ibuprofeno-pH7.4.nativo.pdbqt', r.pdbqt, r.totalCharge, r.nTorsions);
  expect(r.totalCharge).toBeGreaterThanOrEqual(-1 - TOL_CARGA_TOTAL);
  expect(r.totalCharge).toBeLessThanOrEqual(-1 + TOL_CARGA_TOTAL);
  // Pasó por un Worker: se creó uno y se le mandó el cálculo.
  expect(creados.length).toBeGreaterThanOrEqual(1);
  expect(mensajes).toBeGreaterThan(antes);
}, TIMEOUT_MS);

test('ibuprofeno pH 2,0: átomo por átomo contra Open Babel nativo', async () => {
  const g = await geometriaDelFixture(ibuprofenoMol);
  const r = await ligandToPdbqt(g, 2.0);
  compararConReferencia('ibuprofeno-pH2.0.nativo.pdbqt', r.pdbqt, r.totalCharge, r.nTorsions);
  expect(r.totalCharge).toBeGreaterThanOrEqual(-TOL_CARGA_TOTAL);
  expect(r.totalCharge).toBeLessThanOrEqual(TOL_CARGA_TOTAL);
}, TIMEOUT_MS);

test('benceno: sin torsiones, átomo por átomo contra Open Babel nativo', async () => {
  const g = await geometriaDelFixture(bencenoMol);
  const r = await ligandToPdbqt(g, 7.4);
  expect(r.nTorsions).toBe(0);
  compararConReferencia('benceno-pH7.4.nativo.pdbqt', r.pdbqt, r.totalCharge, r.nTorsions);
}, TIMEOUT_MS);

test('de SMILES a PDBQT con ibuprofeno: REMARK del harness y lo independiente de la geometría contra la referencia', async () => {
  await registerOclResources();
  const smiles = 'CC(C)Cc1ccc(C(C)C(=O)O)cc1';
  const r = await preparePdbqtFromLigand(smiles, 'ibuprofeno', {
    ph: 7.4,
    groupsDetected: [],
    decisions: {},
    declared: true,
    declaredAt: '2026-12-31T00:00:00.000Z',
  });
  expect(r.pdbqtText).toMatch(/^REMARK {2}SMILES = \S+/m);
  expect(r.pdbqtText).toContain(`REMARK  CHARGE_MODEL: ${PDBQT_CHARGE_MODEL}`);
  expect(PDBQT_CHARGE_MODEL).toBe('Gasteiger');
  // La etiqueta no viaja sin su advertencia: lo medido contra el nativo (iones, 0,31 e).
  expect(PDBQT_CHARGE_MODEL_DESCRIPCION).toMatch(/iones/);
  expect(PDBQT_CHARGE_MODEL_DESCRIPCION).toMatch(/0,31/);
  expect(PDBQT_CHARGE_MODEL_DESCRIPCION).toMatch(/3\.1\.0/);
  expect(PDBQT_CHARGE_MODEL_DESCRIPCION).toMatch(/Open Babel/);
  expect(r.pdbqtText).toMatch(/^REMARK {2}PH_TRABAJO: 7\.4$/m);
  for (const palabra of ['ROOT', 'ENDROOT', 'TORSDOF']) expect(r.pdbqtText).toContain(palabra);

  // Esta geometría (confórmero propio de OpenChemLib) no es la del fixture, así
  // que no hay referencia átomo por átomo. Se comparan sólo magnitudes que no
  // dependen de las coordenadas: las torsiones y los tipos AutoDock salen del
  // grafo molecular, y la carga total del número de grupos ionizados a ese pH.
  // Mismo SMILES que `smiles.ibuprofeno-mmff.mol` del JSON (ChEMBL CHEMBL521).
  const ref = casos['ibuprofeno-pH7.4.nativo.pdbqt'].cargasPercibidas;
  expect(torsdof(r.pdbqtText)).toBe(ref.nTorsions);
  expect(r.nTorsions).toBe(ref.nTorsions);
  const tipos = atomosPdbqt(r.pdbqtText).map((a) => a.tipo).sort();
  expect(tipos).toEqual(ref.atoms.map((a) => a.autodockType).sort());
  // ±0,01: suma de 15 cargas impresas con 3 decimales (redondeo máximo 0,0075).
  expect(Math.abs(r.totalCharge - ref.totalCharge)).toBeLessThanOrEqual(0.01);
  console.info(
    `ibuprofeno de SMILES: TORSDOF ${torsdof(r.pdbqtText)} (ref ${ref.nTorsions}); carga total ${r.totalCharge} (ref ${ref.totalCharge}); ` +
      `tipos ${tipos.join(',')}`,
  );
}, TIMEOUT_MS);

test('molfile vacío o basura: EngineError de obabel, sin PDBQT de reemplazo', async () => {
  const base: Geometry3D = { atomicNumbers: [], xyz: [], molfile: '', smiles: '', formalCharge: 0 };
  for (const molfile of ['', 'esto no es un molfile\n\n\n']) {
    const err = await ligandToPdbqt({ ...base, molfile }, 7.4).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(EngineError);
    expect((err as EngineError).engine).toBe('obabel');
    expect((err as EngineError).cause.length).toBeGreaterThan(0);
  }
}, TIMEOUT_MS);

test('cancelar rechaza con EngineError de obabel y el motor se recupera con un worker nuevo', async () => {
  const g = await geometriaDelFixture(ibuprofenoMol);
  const control = new AbortController();
  const promesa = ligandToPdbqt(g, 7.4, { signal: control.signal });
  control.abort();
  const err = await promesa.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(EngineError);
  expect((err as EngineError).engine).toBe('obabel');
  expect((err as EngineError).cause).toMatch(/cancelad/i);
  // Después de cancelar, una preparación nueva funciona.
  const r = await ligandToPdbqt(g, 7.4);
  expect(r.nTorsions).toBe(casos['ibuprofeno-pH7.4.nativo.pdbqt'].cargasPercibidas.nTorsions);
}, TIMEOUT_MS);
