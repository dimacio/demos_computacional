import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import * as xtb from '../src/engines/xtb';
import { registerOclResources } from '../src/engines/ocl3d';
import type { WorkspaceFile } from '../src/types/workspace';
import { textToBytes } from '../src/lib/provenance';
import { DEFAULT_CRITERIA_TOML, createCriteriaTomlFile } from '../src/lib/criteria';
import {
  construirConstanciaCarga,
  construirOmision,
  detectIonizableGroups,
  estructuraParaIonizacion,
  InterlockError,
} from '../src/lib/interlocks';
import { calcularElectronica, calcularGeometria3D, contextoDeclaracion } from '../src/lib/calculos';
import { leerHarnessDeMol } from '../src/lib/harnessContenido';
import { buildHelpPlainTextForRag } from '../src/data/helpManual';
import { INTERLOCKS_ACTIVOS } from '../src/lib/reglasActivas';

// Issue #21: carga permanente sin grupo ionizable detectado (S1).
// Valores esperados estructurales, contados a mano sobre el SMILES:
// - C[N+](C)(C)C: un N con +1, ningún otro átomo con carga: carga total +1.
// - c1cc[nH+]cc1: un N aromático con +1: carga total +1.
// - C[N+](C)(C)[O-]: un N con +1 y un O con −1: carga total 0 pero DOS átomos con carga.
//   El catálogo actual no detecta ningún grupo en ninguno de los tres (verificado abajo).
// - benceno: ningún átomo con carga. Ácido acético: un carboxilo, sin cargas.

const RAIZ = join(import.meta.dirname, '..');
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

function smi(name: string, smiles: string): WorkspaceFile {
  const bytes = textToBytes(`${smiles}\t${name}\n`);
  return {
    id: `f_${name}`,
    name: `${name}.smi`,
    kind: 'smiles',
    bytes,
    byteLength: bytes.byteLength,
    sha256: sha256(bytes),
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: true,
  };
}

async function criterios(): Promise<WorkspaceFile[]> {
  return [await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z')];
}

const CASOS: Array<{ nombre: string; smiles: string; cargaTotal: number }> = [
  { nombre: 'tetrametilamonio', smiles: 'C[N+](C)(C)C', cargaTotal: 1 },
  { nombre: 'piridinio', smiles: 'c1cc[nH+]cc1', cargaTotal: 1 },
  { nombre: 'N-óxido de trimetilamina (zwitterión)', smiles: 'C[N+](C)(C)[O-]', cargaTotal: 0 },
];

beforeAll(async () => {
  await registerOclResources();
});

describe('S1 pide constancia de carga cuando hay carga formal y ningún grupo detectado', () => {
  test.each(CASOS)('el catálogo no detecta grupos en $nombre y la carga total es la contada a mano', ({ smiles, cargaTotal }) => {
    const e = estructuraParaIonizacion({ smiles });
    expect(detectIonizableGroups(e.smiles, 7.4)).toEqual([]);
    expect(e.cargaFormal).toBe(cargaTotal);
  });

  test.each(CASOS)('$nombre sin constancia: la geometría 3D no corre y el motivo nombra S1 y la carga total', async ({ smiles, cargaTotal }) => {
    const files = await criterios();
    let err: unknown;
    try {
      calcularGeometria3D(smiles, 'x', { files });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(InterlockError);
    const motivo = (err as InterlockError).message;
    expect((err as InterlockError).regla).toBe('S1');
    expect(motivo).toMatch(/^S1:/);
    expect(motivo).toContain('carga formal');
    expect(motivo).toContain(`carga total ${cargaTotal > 0 ? '+' : ''}${cargaTotal}`);
  });

  test.each(CASOS)('$nombre sin constancia: la electrónica no llama a xTB', async ({ smiles }) => {
    const files = await criterios();
    const espia = vi.spyOn(xtb, 'gfn2SinglePoint');
    try {
      await expect(calcularElectronica(smiles, { files })).rejects.toThrowError(/S1/);
      expect(espia).not.toHaveBeenCalled();
    } finally {
      espia.mockRestore();
    }
  });

  test.each(CASOS)('$nombre con constancia: corre y el registro lo dice en el bloque del .mol', async ({ smiles, cargaTotal }) => {
    const files = await criterios();
    const declaracion = construirConstanciaCarga({ ph: 7.4, carga: cargaTotal, ahora: '2026-12-31T12:00:00.000Z' });
    const res = calcularGeometria3D(smiles, 'x', { files, declaracion });
    expect(res.cargaUsada).toBe(cargaTotal);
    expect(res.ionizacion.estado).toBe('carga_confirmada');
    expect(res.ionizacion.cargaEstructura).toBe(cargaTotal);
    const s1 = res.veredictos.find((v) => v.regla === 'S1');
    expect(s1?.estado).toBe('pasa');
    expect(s1?.motivo).toContain('sin grupos detectados; carga confirmada por el usuario');
    expect(s1?.motivo).toContain(`carga ${cargaTotal > 0 ? '+' : ''}${cargaTotal}`);
    // La constancia viaja en el archivo de salida, como una declaración.
    const harness = leerHarnessDeMol(res.molBlock);
    expect(harness?.ionizacion?.estado).toBe('carga_confirmada');
    expect(harness?.ionizacion?.declaracion?.declaredAt).toBe('2026-12-31T12:00:00.000Z');
  });

  test('tetrametilamonio con constancia: xTB recibe carga +1', async () => {
    const files = await criterios();
    const declaracion = construirConstanciaCarga({ ph: 7.4, carga: 1 });
    const el = await calcularElectronica('C[N+](C)(C)C', { files, declaracion });
    expect(el.charge).toBe(1);
    expect(el.harness.ionizacion.estado).toBe('carga_confirmada');
  }, 120_000);

  test('una constancia de otra carga no vale para esta estructura', async () => {
    const files = await criterios();
    const declaracion = construirConstanciaCarga({ ph: 7.4, carga: 0 });
    expect(() => calcularGeometria3D('C[N+](C)(C)C', 'x', { files, declaracion })).toThrowError(/S1.*carga/);
  });

  test('una constancia de carga con otro pH no vale', async () => {
    const files = await criterios();
    const declaracion = construirConstanciaCarga({ ph: 2, carga: 1 });
    expect(() => calcularGeometria3D('C[N+](C)(C)C', 'x', { files, declaracion })).toThrowError(/pH/);
  });

  test('omitir con motivo también destraba y queda como omitida', async () => {
    const files = await criterios();
    const declaracion = construirOmision({ ph: 7.4, grupos: [], motivo: 'sólo geometría de referencia' });
    const res = calcularGeometria3D('c1cc[nH+]cc1', 'x', { files, declaracion });
    expect(res.ionizacion.estado).toBe('omitida');
    expect(res.veredictos.find((v) => v.regla === 'S1')?.estado).toBe('omitida');
  });

  test('construirConstanciaCarga rechaza una carga que no es entera', () => {
    expect(() => construirConstanciaCarga({ ph: 7.4, carga: 0.5 })).toThrowError(/entero/);
  });

  test('contextoDeclaracion marca que la ventana pide constancia de carga', async () => {
    const files = await criterios();
    const ctx = contextoDeclaracion(smi('piridinio', 'c1cc[nH+]cc1'), 'geometry_3d', files);
    expect(ctx.grupos).toEqual([]);
    expect(ctx.cargaEstructura).toBe(1);
    expect(ctx.requiereConstanciaCarga).toBe(true);
    const neutro = contextoDeclaracion(smi('benceno', 'c1ccccc1'), 'geometry_3d', files);
    expect(neutro.requiereConstanciaCarga).toBe(false);
  });
});

describe('lo que no cambia', () => {
  test('benceno sigue corriendo sin ventana, estado sin_grupos', async () => {
    const files = await criterios();
    const res = calcularGeometria3D('c1ccccc1', 'x', { files });
    expect(res.ionizacion.estado).toBe('sin_grupos');
    expect(res.cargaUsada).toBe(0);
  });

  test('ácido acético sigue pidiendo declaración de su carboxilo', async () => {
    const files = await criterios();
    expect(() => calcularGeometria3D('CC(=O)O', 'x', { files })).toThrowError(/carboxílico|carboxilo|sin estado de ionización declarado/i);
  });

  test('betaína (carga permanente + grupo detectado) sigue bloqueando por el camino de la declaración', async () => {
    const files = await criterios();
    const e = estructuraParaIonizacion({ smiles: 'C[N+](C)(C)CC(=O)[O-]' });
    expect(detectIonizableGroups(e.smiles, 7.4).map((g) => g.type)).toEqual(['acido_carboxilico']);
    expect(() => calcularGeometria3D('C[N+](C)(C)CC(=O)[O-]', 'x', { files })).toThrowError(/sin estado de ionización declarado/);
    // una constancia de carga no sirve donde hay grupos: pide la declaración de los grupos
    const constancia = construirConstanciaCarga({ ph: 7.4, carga: 0 });
    expect(() => calcularGeometria3D('C[N+](C)(C)CC(=O)[O-]', 'x', { files, declaracion: constancia })).toThrowError(/otros grupos/);
  });
});

// Ronda de corrección: «por ahora que no entren» (bitácora 31-dic 15:24). Una estructura de
// MÁS DE UN FRAGMENTO con algún átomo con carga formal (sal o mezcla con especies cargadas)
// queda bloqueada por S1, sin constancia posible. Fragmentos contados a mano sobre el SMILES
// (los puntos): C[N+](C)(C)C.[Cl-] tiene 2; [Na+].[Cl-] tiene 2; CCO.c1ccccc1 tiene 2, sin cargas.
describe('sales y mezclas con especies cargadas: no entran', () => {
  const SALES = ['C[N+](C)(C)C.[Cl-]', '[Na+].[Cl-]'];

  test.each(SALES)('%s bloquea sin constancia, con motivo de sal o mezcla', async (smiles) => {
    const files = await criterios();
    let err: unknown;
    try {
      calcularGeometria3D(smiles, 'x', { files });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(InterlockError);
    expect((err as InterlockError).regla).toBe('S1');
    expect((err as InterlockError).message).toMatch(/sal o mezcla con especies cargadas/);
    expect((err as InterlockError).message).toMatch(/dibujá sólo el ion de interés/i);
  });

  test.each(SALES)('%s bloquea también con constancia de carga 0 y con omisión', async (smiles) => {
    const files = await criterios();
    const constancia = construirConstanciaCarga({ ph: 7.4, carga: 0 });
    expect(() => calcularGeometria3D(smiles, 'x', { files, declaracion: constancia })).toThrowError(/sal o mezcla/);
    const omision = construirOmision({ ph: 7.4, grupos: [], motivo: 'prueba' });
    expect(() => calcularGeometria3D(smiles, 'x', { files, declaracion: omision })).toThrowError(/sal o mezcla/);
  });

  test.each(SALES)('%s no pide constancia en la ventana (no se abre en modo constancia)', async (smiles) => {
    const files = await criterios();
    const ctx = contextoDeclaracion(smi('sal', smiles), 'geometry_3d', files);
    expect(ctx.requiereConstanciaCarga).toBe(false);
  });

  test('acetato de sodio (sal CON grupo detectado): la ventana no se abre, bloqueada por sal', async () => {
    const files = await criterios();
    // CC(=O)[O-].[Na+]: 2 fragmentos (un punto), O con −1 y Na con +1; el carboxilo sí se detecta.
    const ctx = contextoDeclaracion(smi('acetato_sodio', 'CC(=O)[O-].[Na+]'), 'geometry_3d', files);
    expect(ctx.grupos.map((g) => g.type)).toEqual(['acido_carboxilico']);
    expect(ctx.bloqueadaPorSal).toBe(true);
    expect(() => calcularGeometria3D('CC(=O)[O-].[Na+]', 'x', { files })).toThrowError(/sal o mezcla/);
    for (const smiles of SALES) {
      expect(contextoDeclaracion(smi('sal', smiles), 'geometry_3d', files).bloqueadaPorSal).toBe(true);
    }
    for (const smiles of ['C[N+](C)(C)C', 'CC(=O)O', 'CCO.c1ccccc1']) {
      expect(contextoDeclaracion(smi('otra', smiles), 'geometry_3d', files).bloqueadaPorSal).toBe(false);
    }
  });

  test('App.tsx no abre la ventana cuando la estructura está bloqueada por sal', () => {
    const app = readFileSync(join(RAIZ, 'src', 'App.tsx'), 'utf8');
    expect(app).toMatch(/!ctx\.bloqueadaPorSal/);
  });

  test('la electrónica de una sal no llama a xTB', async () => {
    const files = await criterios();
    const espia = vi.spyOn(xtb, 'gfn2SinglePoint');
    try {
      await expect(calcularElectronica('C[N+](C)(C)C.[Cl-]', { files })).rejects.toThrowError(/sal o mezcla/);
      expect(espia).not.toHaveBeenCalled();
    } finally {
      espia.mockRestore();
    }
  });

  test('el catión solo sigue pasando con constancia', async () => {
    const files = await criterios();
    expect(() => calcularGeometria3D('C[N+](C)(C)C', 'x', { files })).toThrowError(/carga total \+1/);
    const res = calcularGeometria3D('C[N+](C)(C)C', 'x', {
      files,
      declaracion: construirConstanciaCarga({ ph: 7.4, carga: 1 }),
    });
    expect(res.cargaUsada).toBe(1);
  });

  test('una mezcla neutra de dos fragmentos se comporta como antes (sin ventana, sin_grupos, carga 0)', async () => {
    const files = await criterios();
    const res = calcularGeometria3D('CCO.c1ccccc1', 'x', { files });
    expect(res.ionizacion.estado).toBe('sin_grupos');
    expect(res.cargaUsada).toBe(0);
    expect(contextoDeclaracion(smi('mezcla', 'CCO.c1ccccc1'), 'geometry_3d', files).requiereConstanciaCarga).toBe(false);
  });
});

describe('la regla está descripta', () => {
  test('el manual, el README y la tabla de reglas activas describen el caso', () => {
    const manual = buildHelpPlainTextForRag();
    const readme = readFileSync(join(RAIZ, 'README.md'), 'utf8');
    const s1 = INTERLOCKS_ACTIVOS.find((r) => r.regla === 'S1');
    for (const texto of [manual, readme, `${s1?.titulo} ${s1?.siNoSeCumple}`]) {
      expect(texto).toMatch(/carga formal/);
      expect(texto).toMatch(/amonio cuaternario|piridinio/);
    }
    expect(manual).toContain('carga confirmada por el usuario');
    expect(manual).toMatch(/sal o mezcla con especies cargadas/);
    expect(readme).toMatch(/sal o mezcla con especies cargadas/);
    expect(`${s1?.siNoSeCumple}`).toMatch(/sal o mezcla con especies cargadas/);
    expect(readFileSync(join(RAIZ, 'server.ts'), 'utf8')).toMatch(/confirme la carga/);
    expect(readme).toContain('carga confirmada por el usuario');
  });
});
