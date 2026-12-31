import { beforeAll, describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EngineError } from '../../src/engines/errors';
import { generateConformer, minimizeMmff94, registerOclResources, type Geometry3D } from '../../src/engines/ocl3d';
import { XTB_METHOD, gfn2SinglePoint } from '../../src/engines/xtb';

// Qué se valida acá: que occjs 0.9.7 (GFN2-xTB compilado a WebAssembly) dé lo
// mismo que un binario NATIVO del mismo método sobre la misma geometría.
//
// Referencia (valores esperados): tests/fixtures/xtb-referencia.json, generada
// con tblite 0.8.0 nativo (Python 3.13.18), single point neutro de capa cerrada,
// sobre los .xyz de tests/fixtures/. Se regenera con:
//   python3 tests/fixtures/generar-referencia-xtb.py
// Ningún valor esperado sale de la salida de occjs.
//
// Tolerancias, declaradas ANTES de correr: energía 1e-5 Eh, HOMO y LUMO 0,01 eV.
// Mismo método (GFN2-xTB) y misma geometría sólo pueden diferir por el criterio
// de convergencia del SCF y por el orden de las sumas en coma flotante; ambos
// mueven la energía total mucho menos que 1e-5 Eh y las energías orbitales
// mucho menos que 0,01 eV. Una diferencia mayor indicaría otro método, otros
// parámetros o unidades mal convertidas, no ruido numérico.
const TOL_ENERGIA_EH = 1e-5;
const TOL_ORBITAL_EV = 0.01;
// Momento dipolar, declarado ANTES de correr: 0,01 D. Mismo método y misma
// geometría; las únicas diferencias son la convergencia del SCF y que el
// adaptador reconstruye el dipolo a partir de cargas más dipolos atómicos.
// 0,01 D está dos órdenes por encima del ruido de convergencia esperado y muy
// por debajo de cualquier diferencia químicamente significativa.
// Fuente: tblite 0.8.0 en xtb-referencia.json (`dipoleDebye`, norma del vector
// `dipoleAu`); el factor u.a.→D (2,5417464506) es el de ASE 3.30.0, registrado
// en el mismo JSON (`conversions.debye_per_au_dipole`).
const TOL_DIPOLO_D = 0.01;

const DIR = join(__dirname, '..', 'fixtures');

type SistemaRef = {
  atoms: number;
  charge: number;
  energyHartree: number;
  homoEv: number;
  lumoEv: number;
  dipoleDebye: number;
  file: string;
};
const referencia = JSON.parse(readFileSync(join(DIR, 'xtb-referencia.json'), 'utf8')) as {
  program: string;
  programVersion: string;
  systems: Record<string, SistemaRef>;
};

const NUMERO_ATOMICO: Record<string, number> = { H: 1, C: 6, N: 7, O: 8, F: 9, S: 16, Cl: 17 };

/** Lee un .xyz (ångström) de tests/fixtures y lo arma como Geometry3D. */
function leerXyz(archivo: string, carga: number): Geometry3D {
  const lineas = readFileSync(join(DIR, archivo), 'utf8').split('\n');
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

beforeAll(async () => {
  await registerOclResources();
});

describe('GFN2-xTB (occjs) contra tblite nativo', () => {
  test('la referencia es de un binario nativo y trae los tres sistemas', () => {
    expect(referencia.program).toBe('tblite');
    expect(Object.keys(referencia.systems).sort()).toEqual(['agua', 'efavirenz', 'paracetamol']);
  });

  for (const [nombre, ref] of Object.entries(referencia.systems)) {
    test(`${nombre}: energía, HOMO y LUMO dentro de tolerancia y SCF convergido`, async () => {
      const g = leerXyz(ref.file, ref.charge);
      expect(g.atomicNumbers).toHaveLength(ref.atoms);
      const r = await gfn2SinglePoint(g);
      expect(r.converged).toBe(true);
      expect(r.charge).toBe(ref.charge);
      expect(Math.abs(r.energyHartree - ref.energyHartree)).toBeLessThanOrEqual(TOL_ENERGIA_EH);
      expect(Math.abs(r.homoEv - ref.homoEv)).toBeLessThanOrEqual(TOL_ORBITAL_EV);
      expect(Math.abs(r.lumoEv - ref.lumoEv)).toBeLessThanOrEqual(TOL_ORBITAL_EV);
      expect(Math.abs(r.dipoleDebye - ref.dipoleDebye)).toBeLessThanOrEqual(TOL_DIPOLO_D);
      expect(r.gapEv).toBeCloseTo(r.lumoEv - r.homoEv, 10);
      expect(r.iterations).toBeGreaterThan(0);
      expect(r.method).toBe('GFN2-xTB (occjs 0.9.7)');
    }, 120_000);
  }
});

describe('GFN2-xTB: carga, casos límite y tamaño', () => {
  test('acetato: la carga formal de la geometría llega a xTB (charge === -1)', async () => {
    const g = minimizeMmff94(generateConformer('CC(=O)[O-]', 1).molfile).geometry;
    expect(g.formalCharge).toBe(-1);
    const r = await gfn2SinglePoint(g);
    expect(r.charge).toBe(-1);
    expect(r.converged).toBe(true);
  }, 120_000);

  test('acetato con la carga forzada a 0 queda con número impar de electrones y se rechaza', async () => {
    const g = minimizeMmff94(generateConformer('CC(=O)[O-]', 1).molfile).geometry;
    // Acetato CH3COO-, fórmula C2H3O2: electrones neutros = 6·2 + 1·3 + 8·2 = 31.
    // Con carga -1 son 32 (par: se calcula); con carga 0 forzada son 31 (impar):
    // una capa cerrada no los admite y falla con causa clara.
    expect(g.atomicNumbers.reduce((s, z) => s + z, 0)).toBe(31);
    const conCarga = await gfn2SinglePoint(g);
    expect(conCarga.charge).toBe(-1);
    await expect(gfn2SinglePoint({ ...g, formalCharge: 0 })).rejects.toBeInstanceOf(EngineError);
  }, 120_000);

  test('dos átomos a 0,3 Å: rechaza con EngineError o converged:false, nunca HOMO/LUMO convergidos', async () => {
    const g: Geometry3D = {
      atomicNumbers: [6, 6],
      xyz: [0, 0, 0, 0.3, 0, 0],
      molfile: '',
      smiles: '',
      formalCharge: 0,
    };
    let resultado: Awaited<ReturnType<typeof gfn2SinglePoint>> | null = null;
    let error: unknown = null;
    try {
      resultado = await gfn2SinglePoint(g);
    } catch (e) {
      error = e;
    }
    if (error) {
      expect(error).toBeInstanceOf(EngineError);
      expect((error as EngineError).engine).toBe('xtb');
    } else {
      expect(resultado!.converged).toBe(false);
      expect(Number.isNaN(resultado!.homoEv)).toBe(true);
      expect(Number.isNaN(resultado!.lumoEv)).toBe(true);
    }
  }, 120_000);

  test('elemento que GFN2 no parametriza: EngineError que nombra al motor', async () => {
    const g: Geometry3D = {
      atomicNumbers: [118, 1],
      xyz: [0, 0, 0, 1, 0, 0],
      molfile: '',
      smiles: '',
      formalCharge: 0,
    };
    await expect(gfn2SinglePoint(g)).rejects.toMatchObject({ name: 'EngineError', engine: 'xtb' });
  }, 120_000);

  test('molécula de 60 átomos o más: resuelve y converge (ya no hay corte en 42)', async () => {
    const g = minimizeMmff94(generateConformer('CCCCCCCCCCCCCCCCCCCC', 1).molfile).geometry;
    expect(g.atomicNumbers.length).toBeGreaterThanOrEqual(60);
    const r = await gfn2SinglePoint(g);
    expect(r.converged).toBe(true);
    expect(Number.isFinite(r.homoEv)).toBe(true);
    expect(Number.isFinite(r.lumoEv)).toBe(true);
  }, 120_000);

  test('la etiqueta del método es la del motor que corre', () => {
    expect(XTB_METHOD).toBe('GFN2-xTB (occjs 0.9.7)');
  });
});
