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

// Valores esperados: NUNCA salen de este módulo. Fuentes externas:
//  - Benceno, r(C–C) = 1,397 Å (experimental, NIST CCCBDB «Experimental
//    geometry», benceno D6h; también CRC Handbook, «Bond lengths in organic
//    compounds»: C–C aromático 1,395–1,399 Å).
//  - Etano, r(C–C) = 1,526 Å (equilibrio, Harmony et al., J. Phys. Chem. Ref.
//    Data 1979; NIST CCCBDB) y ∠HCH = 107,7° (NIST CCCBDB, etano).
// Tolerancias declaradas ANTES de correr:
//  - C–C aromático: 1,397 ± 0,02 Å (MMFF94 reproduce longitudes de enlace
//    con error típico < 0,02 Å: Halgren, J. Comput. Chem. 1996, 17, 490).
//  - C–C alifático: 1,50–1,54 Å (1,526 ± 0,014 Å, misma justificación).
//  - ∠HCH: 105°–112° (107,7° experimental; los ángulos de MMFF94 se
//    desvían típicamente < 2°, y el rango deja margen de 3 a 4°).
const BENCENO_CC = { min: 1.38, max: 1.41 };
const ETANO_CC = { min: 1.5, max: 1.54 };
const ETANO_HCH = { min: 105, max: 112 };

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
function ccBonds(g: Geometry3D): number[] {
  return enlaces(g)
    .filter(([i, j]) => g.atomicNumbers[i] === 6 && g.atomicNumbers[j] === 6)
    .map(([i, j]) => dist(g, i, j));
}

describe('generateConformer', () => {
  test('benceno: 12 átomos y seis C–C aromáticos en 1,38–1,41 Å', () => {
    const g = generateConformer('c1ccccc1', 42);
    expect(g.atomicNumbers.filter((z) => z === 6)).toHaveLength(6);
    expect(g.atomicNumbers.filter((z) => z === 1)).toHaveLength(6);
    expect(g.xyz).toHaveLength(36);
    const cc = ccBonds(g);
    expect(cc).toHaveLength(6);
    for (const d of cc) {
      expect(d).toBeGreaterThanOrEqual(BENCENO_CC.min);
      expect(d).toBeLessThanOrEqual(BENCENO_CC.max);
    }
  });

  test('etano: 8 átomos, C–C 1,50–1,54 Å y ángulos H–C–H 105°–112°', () => {
    const g = generateConformer('CC', 42);
    expect(g.atomicNumbers).toHaveLength(8);
    const cc = ccBonds(g);
    expect(cc).toHaveLength(1);
    expect(cc[0]).toBeGreaterThanOrEqual(ETANO_CC.min);
    expect(cc[0]).toBeLessThanOrEqual(ETANO_CC.max);
    // para cada carbono, los tres H vecinos
    const en = enlaces(g);
    let nAngulos = 0;
    for (const c of [0, 1]) {
      const hs = en
        .filter(([i, j]) => i === c || j === c)
        .map(([i, j]) => (i === c ? j : i))
        .filter((k) => g.atomicNumbers[k] === 1);
      expect(hs).toHaveLength(3);
      for (let a = 0; a < 3; a++)
        for (let b = a + 1; b < 3; b++) {
          const ang = angulo(g, hs[a], c, hs[b]);
          expect(ang).toBeGreaterThanOrEqual(ETANO_HCH.min);
          expect(ang).toBeLessThanOrEqual(ETANO_HCH.max);
          nAngulos++;
        }
    }
    expect(nAngulos).toBe(6);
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
  test('benceno con un carbono corrido 0,3 Å: baja la energía y los C–C vuelven al rango', () => {
    const g = generateConformer('c1ccccc1', 42);
    const m = Molecule.fromMolfile(g.molfile);
    // corre el átomo 0 (un carbono) 0,3 Å en x
    m.setAtomX(0, m.getAtomX(0) + 0.3);
    const roto = m.toMolfile();
    const distorsionado = ccBonds({ ...g, molfile: roto, xyz: coordsDe(roto) });
    // el control de que la distorsión existe: algún C–C sale del rango
    expect(distorsionado.some((d) => d < BENCENO_CC.min || d > BENCENO_CC.max)).toBe(true);

    const r = minimizeMmff94(roto);
    expect(r.finalEnergy).toBeLessThan(r.initialEnergy);
    expect(r.converged).toBe(true);
    expect(r.iterations).toBeGreaterThan(0);
    const cc = ccBonds(r.geometry);
    expect(cc).toHaveLength(6);
    for (const d of cc) {
      expect(d).toBeGreaterThanOrEqual(BENCENO_CC.min);
      expect(d).toBeLessThanOrEqual(BENCENO_CC.max);
    }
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
