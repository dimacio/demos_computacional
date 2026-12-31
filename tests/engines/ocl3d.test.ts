import { beforeAll, describe, expect, test } from 'vitest';
import { Molecule } from 'openchemlib';
import { EngineError } from '../../src/engines/errors';
import {
  OCL_METHOD,
  generateConformer,
  minimizeMmff94,
  registerOclResources,
  type Geometry3D,
} from '../../src/engines/ocl3d';

// Qué se valida acá: la IMPLEMENTACIÓN de MMFF94 de OpenChemLib, no el campo de
// fuerzas contra el experimento. Por eso la referencia de la geometría
// minimizada es otra implementación independiente del mismo método:
//   RDKit 2026.09.3, AllChem.MMFFOptimizeMolecule(m, mmffVariant='MMFF94',
//   maxIters=2000) tras EmbedMolecule(randomSeed=42) sobre la molécula con H,
//   convergido en ambos casos (valores provistos por la revisión de la Tarea 1):
//     benceno  C–C (las seis iguales) = 1,3948 Å
//     etano    C–C = 1,5121 Å ; H–C–H = 108,35°
// Tolerancias declaradas antes de correr: ±0,005 Å y ±0,5°. Dos optimizadores
// distintos que llegan al mismo mínimo del mismo campo de fuerzas sólo difieren
// por el criterio de convergencia del gradiente, que mueve las longitudes en
// el orden de 1e-3 Å.
const REF_RDKIT = { bencenoCC: 1.3948, etanoCC: 1.5121, etanoHCH: 108.35 };
const TOL_LONGITUD = 0.005;
const TOL_ANGULO = 0.5;

// Un confórmero SIN minimizar no es una geometría MMFF94, así que no se le
// exigen esos valores. Sólo plausibilidad química (el rango ancho de la
// literatura para el tipo de enlace: C–C aromático 1,36–1,43 Å, C–C sp3
// 1,48–1,56 Å, H–C–H cercano al tetraédrico 105°–112°). Esto no prueba que el
// confórmero esté bien relajado: eso lo prueba minimizeMmff94 más abajo.
const CRUDO_BENCENO_CC = { min: 1.36, max: 1.43 };
const CRUDO_ETANO_CC = { min: 1.48, max: 1.56 };
const CRUDO_ETANO_HCH = { min: 105, max: 112 };

beforeAll(async () => {
  await registerOclResources();
});

function pos(g: Geometry3D, i: number): [number, number, number] {
  return [g.xyz[3 * i], g.xyz[3 * i + 1], g.xyz[3 * i + 2]];
}
function dist(g: Geometry3D, i: number, j: number): number {
  const a = pos(g, i);
  const b = pos(g, j);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
function angulo(g: Geometry3D, i: number, c: number, j: number): number {
  const a = pos(g, i);
  const o = pos(g, c);
  const b = pos(g, j);
  const u = [a[0] - o[0], a[1] - o[1], a[2] - o[2]];
  const v = [b[0] - o[0], b[1] - o[1], b[2] - o[2]];
  const cos =
    (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v));
  return (Math.acos(cos) * 180) / Math.PI;
}
/** Topología leída del molfile: pares [i,j] de enlaces. */
function enlaces(g: Geometry3D): Array<[number, number]> {
  const m = Molecule.fromMolfile(g.molfile);
  const out: Array<[number, number]> = [];
  for (let b = 0; b < m.getAllBonds(); b++) out.push([m.getBondAtom(0, b), m.getBondAtom(1, b)]);
  return out;
}
/** Los seis ángulos H–C–H del etano (tres por carbono). */
function angulosHCH(g: Geometry3D): number[] {
  const en = enlaces(g);
  const out: number[] = [];
  for (const c of [0, 1]) {
    const hs = en
      .filter(([i, j]) => i === c || j === c)
      .map(([i, j]) => (i === c ? j : i))
      .filter((k) => g.atomicNumbers[k] === 1);
    expect(hs).toHaveLength(3);
    for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) out.push(angulo(g, hs[a], c, hs[b]));
  }
  return out;
}
function ccBonds(g: Geometry3D): number[] {
  return enlaces(g)
    .filter(([i, j]) => g.atomicNumbers[i] === 6 && g.atomicNumbers[j] === 6)
    .map(([i, j]) => dist(g, i, j));
}

describe('generateConformer', () => {
  test('benceno (sin minimizar): 12 átomos y seis C–C plausibles para un aromático', () => {
    const g = generateConformer('c1ccccc1', 42);
    expect(g.atomicNumbers.filter((z) => z === 6)).toHaveLength(6);
    expect(g.atomicNumbers.filter((z) => z === 1)).toHaveLength(6);
    expect(g.xyz).toHaveLength(36);
    const cc = ccBonds(g);
    expect(cc).toHaveLength(6);
    for (const d of cc) {
      expect(d).toBeGreaterThanOrEqual(CRUDO_BENCENO_CC.min);
      expect(d).toBeLessThanOrEqual(CRUDO_BENCENO_CC.max);
    }
  });

  test('etano (sin minimizar): 8 átomos, C–C y H–C–H plausibles', () => {
    const g = generateConformer('CC', 42);
    expect(g.atomicNumbers).toHaveLength(8);
    const cc = ccBonds(g);
    expect(cc).toHaveLength(1);
    expect(cc[0]).toBeGreaterThanOrEqual(CRUDO_ETANO_CC.min);
    expect(cc[0]).toBeLessThanOrEqual(CRUDO_ETANO_CC.max);
    const angs = angulosHCH(g);
    expect(angs).toHaveLength(6);
    for (const ang of angs) {
      expect(ang).toBeGreaterThanOrEqual(CRUDO_ETANO_HCH.min);
      expect(ang).toBeLessThanOrEqual(CRUDO_ETANO_HCH.max);
    }
  });

  test('SMILES vacío o inválido tiran EngineError de ocl', () => {
    for (const s of ['', '   ', 'no-es-smiles']) {
      let err: unknown;
      try {
        generateConformer(s, 42);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(EngineError);
      expect((err as EngineError).engine).toBe('ocl');
      expect((err as EngineError).cause.length).toBeGreaterThan(0);
    }
  });

  test('carga formal: acetato = -1, amonio = +1, neutro = 0', () => {
    expect(generateConformer('CC(=O)[O-]', 42).formalCharge).toBe(-1);
    expect(generateConformer('C[NH3+]', 42).formalCharge).toBe(1);
    expect(generateConformer('CC', 42).formalCharge).toBe(0);
  });

  test('los átomos pesados van primero y en el orden del SMILES (los consumidores indexan cargas por ese orden)', () => {
    const smi = 'CC(=O)Nc1ccc(O)cc1';
    const ref = Molecule.fromSmiles(smi);
    const g = generateConformer(smi, 42);
    const pesados = ref.getAllAtoms();
    expect(g.atomicNumbers.slice(0, pesados)).toEqual(
      Array.from({ length: pesados }, (_, i) => ref.getAtomicNo(i)),
    );
    expect(g.atomicNumbers.slice(pesados).every((z) => z === 1)).toBe(true);
    expect(g.atomicNumbers).toHaveLength(20); // C8H9NO2: 11 pesados + 9 H (fórmula del paracetamol)
  });

  test('misma semilla, mismas coordenadas', () => {
    const a = generateConformer('CCCCO', 7);
    const b = generateConformer('CCCCO', 7);
    expect(b.xyz).toEqual(a.xyz);
  });
});

describe('minimizeMmff94', () => {
  test('benceno con un carbono corrido 0,3 Å: baja la energía y los C–C coinciden con RDKit MMFF94', () => {
    const g = generateConformer('c1ccccc1', 42);
    const m = Molecule.fromMolfile(g.molfile);
    m.setAtomX(0, m.getAtomX(0) + 0.3); // corre un carbono
    const roto = m.toMolfile();
    // control: la distorsión existe (algún C–C se aparta de la referencia más que la tolerancia)
    const antes = ccBonds({ ...g, molfile: roto, xyz: coordsDe(roto) });
    expect(antes.some((d) => Math.abs(d - REF_RDKIT.bencenoCC) > 0.05)).toBe(true);

    const r = minimizeMmff94(roto);
    expect(r.finalEnergy).toBeLessThan(r.initialEnergy);
    expect(r.converged).toBe(true);
    expect(r.iterationsUpperBound).toBeGreaterThan(0);
    const cc = ccBonds(r.geometry);
    expect(cc).toHaveLength(6);
    for (const d of cc) expect(Math.abs(d - REF_RDKIT.bencenoCC)).toBeLessThanOrEqual(TOL_LONGITUD);
  });

  test('etano minimizado: C–C y H–C–H coinciden con RDKit MMFF94', () => {
    const r = minimizeMmff94(generateConformer('CC', 42).molfile);
    expect(r.converged).toBe(true);
    const cc = ccBonds(r.geometry);
    expect(Math.abs(cc[0] - REF_RDKIT.etanoCC)).toBeLessThanOrEqual(TOL_LONGITUD);
    for (const ang of angulosHCH(r.geometry)) {
      expect(Math.abs(ang - REF_RDKIT.etanoHCH)).toBeLessThanOrEqual(TOL_ANGULO);
    }
  });

  test('con un tope de iteraciones que no alcanza, converged es false', () => {
    const g = generateConformer('CCCCCCCCCCCC', 42);
    const m = Molecule.fromMolfile(g.molfile);
    for (let i = 0; i < m.getAllAtoms(); i++) m.setAtomX(i, m.getAtomX(i) * 1.3); // estira todo
    const r = minimizeMmff94(m.toMolfile(), { maxIterations: 1 });
    expect(r.converged).toBe(false);
  });

  test('devuelve la geometría con hidrógenos, carga y SMILES', () => {
    const g = generateConformer('CC(=O)[O-]', 42);
    const r = minimizeMmff94(g.molfile);
    expect(r.geometry.atomicNumbers).toEqual(g.atomicNumbers);
    expect(r.geometry.formalCharge).toBe(-1);
    expect(r.geometry.smiles).toContain('O');
    expect(OCL_METHOD).toBe('MMFF94 (OpenChemLib ForceFieldMMFF94)');
  });

  test('[Fe]: MMFF94 no lo parametriza y el error nombra el elemento', () => {
    const g = generateConformer('[Fe]', 42);
    let err: unknown;
    try {
      minimizeMmff94(g.molfile);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(EngineError);
    expect((err as EngineError).engine).toBe('ocl');
    expect((err as EngineError).cause).toContain('Fe');
  });

  test('molfile ilegible tira EngineError de ocl', () => {
    expect(() => minimizeMmff94('esto no es un molfile')).toThrowError(EngineError);
  });
});

function coordsDe(molfile: string): number[] {
  const m = Molecule.fromMolfile(molfile);
  const out: number[] = [];
  for (let i = 0; i < m.getAllAtoms(); i++) out.push(m.getAtomX(i), m.getAtomY(i), m.getAtomZ(i));
  return out;
}

// Moléculas tipo fármaco: antes de #11 la minimización por tramos de 50 no
// acumulaba y todas se informaban como no convergidas.
//   ibuprofeno  CHEMBL521
//   paracetamol SMILES del plan de la Tarea 3
//   efavirenz   CHEMBL223228
// Tolerancia del viaje de ida y vuelta: 1e-3 kcal/mol. El molfile guarda las
// coordenadas con 4 decimales, así que releer la geometría minimizada perturba
// la energía un poco; si la segunda minimización partiera de la geometría de
// entrada y no de la minimizada, la diferencia sería de varios kcal/mol.
const FARMACOS: Array<[string, string]> = [
  ['ibuprofeno', 'CC(C)Cc1ccc(C(C)C(=O)O)cc1'],
  ['paracetamol', 'CC(=O)Nc1ccc(O)cc1'],
  ['efavirenz', 'O=C1Nc2ccc(Cl)cc2[C@@](C#CC2CC2)(C(F)(F)F)O1'],
];
const TOL_IDA_Y_VUELTA = 1e-3;

describe('minimizeMmff94 en moléculas tipo fármaco (#11)', () => {
  for (const [nombre, smiles] of FARMACOS) {
    for (const seed of [42, 1, 7]) {
      test(`${nombre}, semilla ${seed}: converge, baja la energía y devuelve la geometría minimizada`, () => {
        const r1 = minimizeMmff94(generateConformer(smiles, seed).molfile);
        expect(r1.converged).toBe(true);
        expect(r1.finalEnergy).toBeLessThan(r1.initialEnergy);
        const r2 = minimizeMmff94(r1.geometry.molfile);
        expect(r2.converged).toBe(true);
        expect(Math.abs(r2.initialEnergy - r1.finalEnergy)).toBeLessThanOrEqual(TOL_IDA_Y_VUELTA);
      });
    }
  }
});
