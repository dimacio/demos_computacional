import { beforeAll, describe, expect, test, vi } from 'vitest';
import { Molecule } from 'openchemlib';
import { generate3DConformerMol, minimizeGeometry3D } from '../../src/lib/chemistry';
import { EngineError } from '../../src/engines/errors';
import * as ocl from '../../src/engines/ocl3d';
import { registerOclResources } from '../../src/engines/ocl3d';

// Estas pruebas cubren el pegamento de chemistry.ts: etiqueta de método,
// archivos sin estructura, carga formal en el MOL de salida. Los valores
// geométricos tienen sus propias pruebas en ocl3d.test.ts.
beforeAll(async () => {
  await registerOclResources();
});

describe('generate3DConformerMol', () => {
  test('etiqueta el método que corre y no nombra el programa viejo', () => {
    const r = generate3DConformerMol('CCO', 'etanol');
    expect(r.molBlock).toContain('METHOD');
    expect(r.molBlock).toContain('MMFF94_ENERGY_KCAL_MOL');
    expect(r.molBlock).not.toContain('STRAIN_ENERGY');
    expect(r.molBlock).toContain('MMFF94 (OpenChemLib ForceFieldMMFF94)');
    expect(r.molBlock).not.toContain('LigandoLab3D');
    expect(r.atoms).toHaveLength(9); // C2H6O
  });

  test('SMILES vacío falla; no devuelve una molécula por defecto', () => {
    expect(() => generate3DConformerMol('')).toThrowError(EngineError);
  });

  test('la carga formal sobrevive al MOL de salida (M  CHG)', () => {
    const r = generate3DConformerMol('CC(=O)[O-]', 'acetato');
    expect(r.molBlock).toMatch(/M {2}CHG {2}1 {3}4 {2}-1/);
    expect(Molecule.fromMolfile(r.molBlock).getAtomCharge(3)).toBe(-1);
  });
});

describe('minimizeGeometry3D', () => {
  test('desde un MOL 3D: baja la energía y deja el método verdadero', () => {
    const conf = generate3DConformerMol('CCO', 'etanol');
    const m = Molecule.fromMolfile(conf.molBlock);
    m.setAtomX(0, m.getAtomX(0) + 0.4);
    const r = minimizeGeometry3D(m.toMolfile(), 'mol3d', 'etanol_min', 'etanol.mol');
    expect(r.finalEnergy).toBeLessThan(r.initialEnergy);
    expect(r.deltaEnergy).toBeLessThan(0);
    expect(r.rmsdShift).toBeGreaterThan(0);
    expect(r.molBlock).toContain('MMFF94 (OpenChemLib ForceFieldMMFF94)');
    expect(r.molBlock).not.toContain('MMFF94_steepest_descent_140_steps');
    expect(r.molBlock).not.toContain('LigandoLab3D');
  });

  test('desde un SMILES: genera el confórmero y lo minimiza', () => {
    const r = minimizeGeometry3D('CCO\n', 'smiles', 'etanol_min', 'etanol.smi');
    expect(r.molBlock).toContain('METHOD');
    expect(Molecule.fromMolfile(r.molBlock).getAllAtoms()).toBe(9);
  });

  test.each([
    ['archivo vacío', '', 'smiles'],
    ['sólo comentarios', '# nada\nREMARK x\n', 'smiles'],
    ['mol3d sin bloque V2000', 'cualquier cosa', 'mol3d'],
  ])('%s: falla con «No se pudo leer una estructura de <archivo>»', (_n, texto, kind) => {
    expect(() => minimizeGeometry3D(texto, kind, 'x_min', 'ligando.dat')).toThrowError(
      'No se pudo leer una estructura de ligando.dat',
    );
  });

  test('SMILES inválido falla con EngineError y no genera molécula alguna', () => {
    expect(() => minimizeGeometry3D('no-es-smiles', 'smiles', 'x_min', 'x.smi')).toThrowError(EngineError);
  });

  test('un MOL sin hidrógenos explícitos se rechaza en vez de minimizarse a medias', () => {
    const sinH = [
      'x', '  prueba', '',
      '  2  1  0  0  0  0  0  0  0  0999 V2000',
      '    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
      '    1.5000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
      '  1  2  1  0  0  0  0',
      'M  END', '',
    ].join('\n');
    expect(() => minimizeGeometry3D(sinH, 'mol3d', 'x_min', 'viejo.mol')).toThrowError(/hidrógenos explícitos/);
  });
});

describe('no convergencia', () => {
  // Se fuerza converged:false sobre el motor real (el resto del resultado es el verdadero).
  const noConverge = () => {
    const real = ocl.minimizeMmff94;
    return vi.spyOn(ocl, 'minimizeMmff94').mockImplementation((mf, o) => ({ ...real(mf, o), converged: false }));
  };

  test('generate3DConformerMol falla y no devuelve geometría', () => {
    const spy = noConverge();
    try {
      expect(() => generate3DConformerMol('CCO')).toThrowError(/MMFF94 no convergió/);
    } finally {
      spy.mockRestore();
    }
  });

  test('minimizeGeometry3D falla y no devuelve archivo', () => {
    const mol = generate3DConformerMol('CCO').molBlock;
    const spy = noConverge();
    try {
      expect(() => minimizeGeometry3D(mol, 'mol3d', 'x_min', 'x.mol')).toThrowError(EngineError);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('generate3DConformerMol en moléculas tipo fármaco (#11)', () => {
  test.each([
    ['ibuprofeno (CHEMBL521)', 'CC(C)Cc1ccc(C(C)C(=O)O)cc1'],
    ['paracetamol', 'CC(=O)Nc1ccc(O)cc1'],
  ])('%s: genera el MOL 3D sin lanzar', (nombre, smiles) => {
    const r = generate3DConformerMol(smiles, nombre);
    expect(r.molBlock).toContain('MMFF94_ENERGY_KCAL_MOL');
    expect(r.atoms.length).toBeGreaterThan(0);
  });
});
