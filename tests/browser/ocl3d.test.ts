import { expect, test } from 'vitest';
import { Molecule } from 'openchemlib';
import { generateConformer, minimizeMmff94, registerOclResources } from '../../src/engines/ocl3d';

// Ruta de registro del navegador: pide public/lib/ocl/resources.json a la propia app.
// Valor esperado externo: C–C del benceno 1,397 Å (NIST CCCBDB, geometría
// experimental); tolerancia ±0,02 Å (error típico de MMFF94, Halgren 1996).
test('en el navegador: registra recursos y minimiza benceno con MMFF94', async () => {
  await registerOclResources();
  const g = generateConformer('c1ccccc1', 42);
  expect(g.atomicNumbers).toHaveLength(12);
  const r = minimizeMmff94(g.molfile);
  expect(r.finalEnergy).toBeLessThanOrEqual(r.initialEnergy);
  const m = Molecule.fromMolfile(r.geometry.molfile);
  let n = 0;
  for (let b = 0; b < m.getAllBonds(); b++) {
    const i = m.getBondAtom(0, b);
    const j = m.getBondAtom(1, b);
    if (m.getAtomicNo(i) !== 6 || m.getAtomicNo(j) !== 6) continue;
    const d = Math.hypot(
      r.geometry.xyz[3 * i] - r.geometry.xyz[3 * j],
      r.geometry.xyz[3 * i + 1] - r.geometry.xyz[3 * j + 1],
      r.geometry.xyz[3 * i + 2] - r.geometry.xyz[3 * j + 2],
    );
    expect(d).toBeGreaterThanOrEqual(1.377);
    expect(d).toBeLessThanOrEqual(1.417);
    n++;
  }
  expect(n).toBe(6);
});
