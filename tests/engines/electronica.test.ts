import { beforeAll, describe, expect, test } from 'vitest';
import { computeElectronicProperties, electronicPropertiesFromXtb } from '../../src/lib/chemistry';
import { registerOclResources } from '../../src/engines/ocl3d';
import { XTB_METHOD, type Gfn2Result } from '../../src/engines/xtb';

// Contrato del archivo `*_electronica.json` que escribe la app. Los valores
// numéricos de GFN2-xTB se validan contra tblite en xtb.test.ts; acá se prueba
// la forma de lo que se escribe (claves presentes/ausentes, veredicto, carga).

beforeAll(async () => {
  await registerOclResources();
});

const CLAVES_ORBITALES = ['homoEv', 'lumoEv', 'gapEv', 'dipoleDebye', 'hardnessEv', 'chemicalPotentialEv'];

describe('computeElectronicProperties', () => {
  test('acetato: carga -1, convergido, con todas las claves y la etiqueta del motor', async () => {
    const el = await computeElectronicProperties('CC(=O)[O-]');
    expect(el.charge).toBe(-1);
    expect(el.converged).toBe(true);
    expect(el.method).toBe(XTB_METHOD);
    expect(el.verdict).toBeUndefined();
    for (const k of CLAVES_ORBITALES) expect(typeof (el as unknown as Record<string, unknown>)[k]).toBe('number');
    // C2H3O2 neutro tiene 31 electrones; con carga -1, 32.
    expect(el.nElectrons).toBe(32);
    expect(el.gapEv).toBeGreaterThan(0);
  }, 120_000);

  test('SMILES vacío: falla con EngineError, no devuelve una molécula por defecto', async () => {
    await expect(computeElectronicProperties('')).rejects.toMatchObject({ name: 'EngineError' });
  });

  test('una señal ya abortada cancela antes de calcular', async () => {
    const c = new AbortController();
    c.abort();
    await expect(computeElectronicProperties('CC(=O)[O-]', { signal: c.signal })).rejects.toMatchObject({
      name: 'EngineError',
      engine: 'xtb',
    });
  }, 120_000);
});

describe('electronicPropertiesFromXtb', () => {
  const geom = { smiles: 'O', atomicNumbers: [8, 1, 1] };
  const base: Gfn2Result = {
    energyHartree: -5.070369217817,
    homoEv: -12.17734567,
    lumoEv: 2.47609,
    gapEv: 14.65343567,
    dipoleDebye: 2.2699,
    converged: true,
    iterations: 8,
    charge: 0,
    method: XTB_METHOD,
  };

  test('SCF no convergido: no_verificable, con causa y SIN claves de HOMO/LUMO/gap/dipolo', () => {
    const el = electronicPropertiesFromXtb(
      { ...base, converged: false, iterations: 250, homoEv: NaN, lumoEv: NaN, gapEv: NaN, dipoleDebye: NaN },
      geom,
    );
    expect(el.converged).toBe(false);
    expect(el.verdict).toBe('no_verificable');
    expect(el.cause).toMatch(/no convergió/);
    for (const k of CLAVES_ORBITALES) expect(Object.keys(el)).not.toContain(k);
    expect(JSON.stringify(el)).not.toMatch(/homoEv|lumoEv|gapEv|dipoleDebye|null|NaN/);
    expect(el.iterations).toBe(250);
  });

  test('SCF convergido: redondea, deriva dureza y potencial químico y cuenta electrones', () => {
    const el = electronicPropertiesFromXtb(base, geom);
    expect(el.verdict).toBeUndefined();
    expect(el.cause).toBeUndefined();
    expect(el.homoEv).toBe(-12.1773);
    expect(el.lumoEv).toBe(2.4761);
    expect(el.gapEv).toBe(14.6534);
    expect(el.dipoleDebye).toBe(2.27);
    expect(el.hardnessEv).toBe(7.3267);
    expect(el.chemicalPotentialEv).toBe(-4.8506);
    expect(el.nElectrons).toBe(10);
    expect(el.energyHartree).toBe(-5.07036922);
  });

  test('la carga se descuenta del número de electrones', () => {
    expect(electronicPropertiesFromXtb({ ...base, charge: -1 }, { smiles: 'x', atomicNumbers: [6, 6, 8, 8, 1, 1, 1] }).nElectrons).toBe(32);
  });
});

describe('computeElectronicProperties en una molécula tipo fármaco (#11)', () => {
  // Sólo prueba que la herramienta corre de punta a punta; el motor xTB ya está
  // validado contra tblite en geometrías de referencia.
  test('paracetamol resuelve con converged: true', async () => {
    const el = await computeElectronicProperties('CC(=O)Nc1ccc(O)cc1');
    expect(el.converged).toBe(true);
  }, 120000);
});
