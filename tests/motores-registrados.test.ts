import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { registerOclResources, generateConformer } from '../src/engines/ocl3d';
import { XTB_METHOD } from '../src/engines/xtb';
import { parametrosEfectivos } from '../src/engines/parametros';
import { MOTORES } from '../src/engines/versiones';
import { calcularDescriptores, calcularElectronica, calcularGeometria3D, minimizarGeometria } from '../src/lib/calculos';
import { crearCampanaVacia } from '../src/lib/campanaBase';
import { leerHarnessDeMol } from '../src/lib/harnessContenido';
import { InterlockError } from '../src/lib/interlocks';
import type { WorkspaceFile } from '../src/types/workspace';

// Cada salida de un cálculo dice qué librería (y versión) corrió y con qué
// parámetros. Los valores esperados no salen del módulo que se prueba: las
// versiones se leen acá de node_modules/<paquete>/package.json.

function versionInstalada(paquete: string): string {
  return JSON.parse(readFileSync(`node_modules/${paquete}/package.json`, 'utf8')).version;
}

let files: WorkspaceFile[];

beforeAll(async () => {
  await registerOclResources();
  files = (await crearCampanaVacia('Motores', 'desc', '2026-12-31T10:00:00.000Z')).files;
});

describe('versión de los motores', () => {
  test('MOTORES lleva la versión de la librería instalada', () => {
    expect(MOTORES.openchemlib).toEqual({ nombre: 'openchemlib', version: versionInstalada('openchemlib') });
    expect(MOTORES.occjs).toEqual({ nombre: '@peterspackman/occjs', version: versionInstalada('@peterspackman/occjs') });
  });

  test('la etiqueta del método xTB contiene la versión de occjs instalada', () => {
    expect(XTB_METHOD).toContain(versionInstalada('@peterspackman/occjs'));
  });
});

describe('motor y parámetros en cada salida', () => {
  test('geometría 3D registra motor y parámetros, y viajan dentro del .mol', () => {
    const res = calcularGeometria3D('CCO', 'etanol', { files });
    expect(res.motores).toEqual([MOTORES.openchemlib]);
    expect(res.parametros).toEqual({ semilla: 42, max_iteraciones: 4000 });
    const leido = leerHarnessDeMol(res.molBlock);
    expect(leido?.motores).toEqual(res.motores);
    expect(leido?.parametros).toEqual(res.parametros);
  });

  test('la semilla pasada en el contexto llega al motor', () => {
    const base = calcularGeometria3D('CCCCO', 'butanol', { files });
    const otra = calcularGeometria3D('CCCCO', 'butanol', { files, parametros: { semilla: 7 } });
    expect(otra.parametros.semilla).toBe(7);
    expect(otra.parametros.max_iteraciones).toBe(4000);
    expect(otra.molBlock).not.toBe(base.molBlock);
  });

  test('max_iteraciones llega al minimizador (tope 1, no 4000)', () => {
    const sinMinimizar = generateConformer('CCCCO', 42).molfile;
    let res: ReturnType<typeof minimizarGeometria> | undefined;
    let error: unknown;
    try {
      res = minimizarGeometria(sinMinimizar, 'mol3d', 'm', 'butanol.mol', { files, parametros: { max_iteraciones: 1 } });
    } catch (e) {
      error = e;
    }
    if (res) {
      expect(res.iterationsUpperBound).toBe(1);
      expect(res.parametros.max_iteraciones).toBe(1);
    } else {
      expect(error).toBeInstanceOf(InterlockError);
      expect((error as Error).message).toMatch(/S3/);
      expect((error as Error).message).toMatch(/tope de 1 iteraciones/);
    }
  });

  test('parametrosEfectivos ignora las claves undefined y usa el valor por defecto', () => {
    expect(parametrosEfectivos({ semilla: undefined })).toEqual({ semilla: 42, max_iteraciones: 4000 });
    expect(parametrosEfectivos({ semilla: 7, max_iteraciones: undefined })).toEqual({ semilla: 7, max_iteraciones: 4000 });
  });

  test.each([
    ['semilla', Number.NaN],
    ['semilla', 0],
    ['max_iteraciones', -3],
    ['max_iteraciones', 2.5],
    ['max_iteraciones', Number.POSITIVE_INFINITY],
  ] as const)('parametrosEfectivos rechaza %s = %s nombrando la clave y «entero positivo»', (clave, valor) => {
    expect(() => parametrosEfectivos({ [clave]: valor })).toThrow(new RegExp(`${clave}.*entero positivo`));
  });

  test('parametrosEfectivos rechaza una clave desconocida nombrándola', () => {
    expect(() => parametrosEfectivos({ temperatura: 3 } as never)).toThrow(/temperatura/);
    expect(() => parametrosEfectivos({ semilla: 7, ruido: 1 } as never)).toThrow(/ruido/);
  });

  test('minimización registra el motor y los parámetros efectivos', () => {
    const res = minimizarGeometria('CCO\tetanol\n', 'smiles', 'm', 'etanol.smi', { files });
    expect(res.motores).toEqual([MOTORES.openchemlib]);
    expect(res.parametros).toEqual({ semilla: 42, max_iteraciones: 4000 });
  });

  test('descriptores registran sólo OpenChemLib', () => {
    const res = calcularDescriptores('CCO', { files });
    expect(res.motores).toEqual([MOTORES.openchemlib]);
    expect(res.formula).toBe('C2H6O');
  });

  test('electrónica registra OpenChemLib y occjs en su bloque del harness', async () => {
    const res = await calcularElectronica('CCO', { files });
    expect(res.harness.motores).toEqual([MOTORES.openchemlib, MOTORES.occjs]);
    expect(res.harness.parametros).toEqual({ semilla: 42, max_iteraciones: 4000 });
  });
});

describe('archivos anteriores a este cambio', () => {
  test('un .mol sin motores ni parámetros se lee sin error', () => {
    const viejo = [
      'etanol', '  escrito a mano', '', '  0  0  0  0  0  0  0  0  0  0999 V2000', 'M  END',
      '> <IONIZACION>', '{"estado":"sin_grupos","ph":7.4,"cargaEstructura":0,"cargaDeclarada":null,"cargaUsada":0}', '',
      '> <HARNESS_CRITERIOS>', `criterios.toml sha256=${'a'.repeat(64)}`, '',
      '> <HARNESS_VEREDICTOS>', '[]', '', '$$$$', '',
    ].join('\n');
    const leido = leerHarnessDeMol(viejo);
    expect(leido).not.toBeNull();
    expect(leido?.criterios?.sha256).toBe('a'.repeat(64));
    expect(leido?.motores).toBeUndefined();
    expect(leido?.parametros).toBeUndefined();
  });
});
