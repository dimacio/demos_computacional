import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, test } from 'vitest';
import { generateConformer, registerOclResources } from '../src/engines/ocl3d';
import { clavesUsadas } from '../src/engines/parametros';
import { calcularElectronica, calcularGeometria3D, minimizarGeometria } from '../src/lib/calculos';
import { crearCampanaVacia } from '../src/lib/campanaBase';
import { ejecutarPaso } from '../src/lib/experimentos/ejecutor';
import { leerHarnessDeMol } from '../src/lib/harnessContenido';
import { auditFileContent, bytesToText, inferFileKind, textToBytes } from '../src/lib/provenance';
import type { FileKind, WorkspaceFile } from '../src/types/workspace';

// F3: el bloque del harness de cada salida lleva sólo los parámetros que el motor
// usó con esa entrada (la misma regla que el registro del paso). F5: el JSON de
// descriptores dice qué motor lo calculó. Los valores esperados están escritos a
// mano; las versiones se leen de node_modules/<paquete>/package.json.

const version = (paquete: string): string => JSON.parse(readFileSync(`node_modules/${paquete}/package.json`, 'utf8')).version;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

let files: WorkspaceFile[];

function archivo(nombre: string, kind: FileKind, texto: string): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id: `f_${nombre}`, name: nombre, kind, bytes, byteLength: bytes.byteLength, sha256: sha(bytes),
    createdAt: '2026-12-31T10:00:00.000Z', version: 1, origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] }, selectedForContext: false,
  };
}

beforeAll(async () => {
  await registerOclResources();
  files = (await crearCampanaVacia('Harness', 'desc', '2026-12-31T10:00:00.000Z')).files;
});

describe('F3: parámetros en el bloque del harness', () => {
  test('clavesUsadas vive en engines/parametros con la regla escrita a mano', () => {
    expect(clavesUsadas('descriptors', 'smiles')).toEqual([]);
    expect(clavesUsadas('minimize', 'mol3d')).toEqual(['max_iteraciones']);
    expect(clavesUsadas('minimize', 'smiles')).toEqual(['semilla', 'max_iteraciones']);
    expect(clavesUsadas('geometry_3d', 'mol3d')).toEqual(['semilla', 'max_iteraciones']);
    expect(clavesUsadas('electronic', 'smiles')).toEqual(['semilla', 'max_iteraciones']);
  });

  test('minimizar un .mol: HARNESS_PARAMETROS trae max_iteraciones y no semilla', () => {
    const mol = generateConformer('CCO', 42).molfile;
    const res = minimizarGeometria(mol, 'mol3d', 'm', 'etanol.mol', { files });
    expect(res.parametros).toEqual({ max_iteraciones: 4000 });
    const h = leerHarnessDeMol(res.molBlock);
    expect(h?.parametros).toEqual({ max_iteraciones: 4000 });
    expect(res.molBlock).toContain('> <HARNESS_PARAMETROS>\n{"max_iteraciones":4000}\n');
    expect(res.molBlock).not.toContain('"semilla"');
  });

  test('minimizar un SMILES: las dos claves', () => {
    const res = minimizarGeometria('CCO\tetanol\n', 'smiles', 'm', 'etanol.smi', { files });
    expect(leerHarnessDeMol(res.molBlock)?.parametros).toEqual({ semilla: 42, max_iteraciones: 4000 });
  });

  test('geometría 3D: las dos claves', () => {
    const res = calcularGeometria3D('CCO', 'etanol', { files, parametros: { semilla: 7 } });
    expect(leerHarnessDeMol(res.molBlock)?.parametros).toEqual({ semilla: 7, max_iteraciones: 4000 });
  });

  test('electrónica: el bloque del JSON trae las dos claves', async () => {
    const res = await calcularElectronica('CCO', { files });
    expect(res.harness.parametros).toEqual({ semilla: 42, max_iteraciones: 4000 });
  }, 120_000);

  test('por el ejecutor: el .mol minimizado y el registro del paso dicen lo mismo', async () => {
    const mol = archivo('etanol.mol', 'mol3d', generateConformer('CCO', 42).molfile);
    const r = await ejecutarPaso('minimize', mol, { tipo: 'muestra' }, { files, parametros: { max_iteraciones: 300 } });
    expect(r.registro.parametros).toEqual({ max_iteraciones: 300 });
    expect(leerHarnessDeMol(bytesToText(r.archivo.bytes))?.parametros).toEqual({ max_iteraciones: 300 });
  });
});

describe('F5: el JSON de descriptores registra su motor', () => {
  test('lleva motores con la versión instalada de OpenChemLib; se sigue reconociendo y auditando', async () => {
    const r = await ejecutarPaso('descriptors', archivo('etanol.smi', 'smiles', 'CCO\tetanol\n'), { tipo: 'muestra' }, { files });
    const texto = bytesToText(r.archivo.bytes);
    const json = JSON.parse(texto);
    expect(json.motores).toEqual([{ nombre: 'openchemlib', version: version('openchemlib') }]);
    expect(json.formula).toBe('C2H6O');
    expect(Object.keys(r.registro.salida!.valores)).not.toContain('motores');
    expect(inferFileKind(r.archivo.nombre, texto.slice(0, 1200))).toBe('descriptors');
    expect(auditFileContent(r.archivo.nombre, 'descriptors', r.archivo.bytes).verdict).toBe('acepta');
  });
});
