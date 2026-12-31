import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { registerOclResources, generateConformer } from '../src/engines/ocl3d';
import { MOTORES } from '../src/engines/versiones';
import { crearCampanaVacia } from '../src/lib/campanaBase';
import { InterlockError } from '../src/lib/interlocks';
import { ejecutarPaso, PasoBloqueado, TIPOS_ADMITIDOS } from '../src/lib/experimentos/ejecutor';
import { textToBytes } from '../src/lib/provenance';
import type { FileKind, WorkspaceFile } from '../src/types/workspace';

// Los valores esperados no salen del módulo que se prueba: los hashes se
// calculan acá con node:crypto, las versiones salen de MOTORES (que lee
// node_modules) y los textos de resumen están copiados a mano de App.tsx.

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

let files: WorkspaceFile[];
let criterios: WorkspaceFile;

function archivo(nombre: string, kind: FileKind, texto: string): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id: `f_${nombre}`,
    name: nombre,
    kind,
    bytes,
    byteLength: bytes.byteLength,
    sha256: sha(bytes),
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: false,
  } as WorkspaceFile;
}
const smiles = (smi: string, nombre = 'etanol.smi') => archivo(nombre, 'smiles', `${smi}\t${nombre}\n`);
const AHORA = '2026-12-31T10:05:00.000Z';

beforeAll(async () => {
  await registerOclResources();
  files = (await crearCampanaVacia('Ejecutor', 'desc', '2026-12-31T10:00:00.000Z')).files;
  criterios = files.find((f) => f.kind === 'criteria')!;
});

describe('ejecutarPaso', () => {
  test('geometry_3d: archivo, registro ok, hashes y motores', async () => {
    const entrada = smiles('CCO');
    const r = await ejecutarPaso('geometry_3d', entrada, { tipo: 'muestra' }, { files, ahora: AHORA });
    expect(r.archivo.nombre).toMatch(/_conf3d\.mol$/);
    expect(r.archivo.nombre).toBe('etanol_conf3d.mol');
    expect(r.archivo.kind).toBe('mol3d');
    expect(r.registro.estado).toBe('ok');
    expect(r.registro.herramienta).toBe('geometry_3d');
    expect(r.registro.entrada).toEqual({ tipo: 'muestra' });
    expect(r.registro.fecha).toBe(AHORA);
    expect(r.registro.entradaArchivo).toEqual({ nombre: 'etanol.smi', sha256: sha(entrada.bytes) });
    expect(r.registro.salida?.sha256).toBe(sha(r.archivo.bytes));
    expect(r.registro.salida?.nombre).toBe(r.archivo.nombre);
    expect(r.registro.motores).toEqual([MOTORES.openchemlib]);
    expect(r.registro.criterios).toEqual({ nombre: criterios.name, sha256: sha(criterios.bytes) });
    expect(r.registro.parametros).toEqual({ semilla: 42, max_iteraciones: 4000 });
    expect(r.registro.ionizacion?.estado).toBe('sin_grupos');
    expect(r.veredictos.map((v) => v.regla)).toEqual(['S1', 'S3']);
    expect(r.registro.veredictos).toEqual(r.veredictos);
    expect(Number.isFinite(r.registro.salida?.valores.mmff94Energy)).toBe(true);
    expect(r.resumen).toMatch(/^Confórmero 3D MMFF94 generado \(\d+ átomos, con hidrógenos; carga 0\)$/);
  });

  test('ctx.sufijo va antes de la extensión', async () => {
    const r = await ejecutarPaso('geometry_3d', smiles('CCO'), { tipo: 'muestra' }, { files, sufijo: '_rep' });
    expect(r.archivo.nombre).toBe('etanol_conf3d_rep.mol');
  });

  test('ácido acético sin declaración: PasoBloqueado con registro bloqueado, sin salida ni números', async () => {
    const entrada = smiles('CC(=O)O', 'acetico.smi');
    const p = ejecutarPaso('geometry_3d', entrada, { tipo: 'muestra' }, { files, ahora: AHORA });
    await expect(p).rejects.toBeInstanceOf(PasoBloqueado);
    const e = (await p.catch((x: unknown) => x)) as PasoBloqueado;
    expect(e.causa).toBeInstanceOf(InterlockError);
    expect(e.registro.estado).toBe('bloqueado');
    expect(e.registro.salida).toBeUndefined();
    expect(e.registro.veredictos[0].regla).toBe('S1');
    expect(e.registro.veredictos[0].estado).toBe('bloquea');
    expect(e.registro.entradaArchivo).toEqual({ nombre: 'acetico.smi', sha256: sha(entrada.bytes) });
    expect(e.registro.criterios.sha256).toBe(sha(criterios.bytes));
    expect(e.message).toBe(e.causa.message);
  });

  test('archivo de tipo no admitido: error con herramienta y tipo, que no es PasoBloqueado', async () => {
    const desc = archivo('x_descriptores.json', 'descriptors', '{}');
    const e = await ejecutarPaso('minimize', desc, { tipo: 'muestra' }, { files }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(PasoBloqueado);
    expect((e as Error).message).toContain('minimize');
    expect((e as Error).message).toContain('descriptors');
  });

  test('S3: un cálculo que no converge da PasoBloqueado sin salida ni números', async () => {
    // Icosano (cadena de 20 carbonos, flexible): con tope de 1 iteración MMFF94 no puede converger.
    const entrada = smiles('CCCCCCCCCCCCCCCCCCCC', 'icosano.smi');
    const p = ejecutarPaso('geometry_3d', entrada, { tipo: 'muestra' }, { files, ahora: AHORA, parametros: { max_iteraciones: 1 } });
    await expect(p).rejects.toBeInstanceOf(PasoBloqueado);
    const e = (await p.catch((x: unknown) => x)) as PasoBloqueado;
    expect(e.registro.estado).toBe('bloqueado');
    expect(e.registro.salida).toBeUndefined();
    expect(e.registro.veredictos).toHaveLength(1);
    expect(e.registro.veredictos[0].regla).toBe('S3');
    expect(e.registro.veredictos[0].estado).toBe('bloquea');
    expect(e.registro.parametros).toEqual({ semilla: 42, max_iteraciones: 1 });
    expect(e.causa.regla).toBe('S3');
  });

  test('sin archivo de criterios: error con la herramienta y «criterios», antes de calcular, que no es PasoBloqueado', async () => {
    const sinCriterios = files.filter((f) => f.kind !== 'criteria');
    for (const herramienta of ['descriptors', 'geometry_3d', 'minimize', 'electronic'] as const) {
      const e = await ejecutarPaso(herramienta, smiles('CCO'), { tipo: 'muestra' }, { files: sinCriterios }).catch((x: unknown) => x);
      expect(e, herramienta).toBeInstanceOf(Error);
      expect(e, herramienta).not.toBeInstanceOf(PasoBloqueado);
      expect(e, herramienta).not.toBeInstanceOf(InterlockError);
      expect((e as Error).message, herramienta).toContain(herramienta);
      expect((e as Error).message, herramienta).toContain('criterios');
    }
  });

  test('TIPOS_ADMITIDOS: los de hoy', () => {
    expect(TIPOS_ADMITIDOS).toEqual({
      descriptors: ['smiles', 'mol3d'],
      geometry_3d: ['smiles', 'mol3d'],
      minimize: ['mol3d', 'smiles'],
      electronic: ['smiles', 'mol3d'],
    });
  });

  test('parámetro desconocido o inválido: error común, no PasoBloqueado', async () => {
    const e = await ejecutarPaso('geometry_3d', smiles('CCO'), { tipo: 'muestra' }, { files, parametros: { temperatura: 3 } as never }).catch((x: unknown) => x);
    expect(e).not.toBeInstanceOf(PasoBloqueado);
    expect((e as Error).message).toContain('temperatura');
  });

  test('parámetros registrados: sólo los que la herramienta usa con esa entrada', async () => {
    const m = generateConformer('CCCCO', 42).molfile;
    const mol = archivo('butanol.mol', 'mol3d', m);
    const deMol = await ejecutarPaso('minimize', mol, { tipo: 'muestra' }, { files, parametros: { semilla: 9, max_iteraciones: 300 } });
    expect(deMol.registro.parametros).toEqual({ max_iteraciones: 300 });
    expect(deMol.archivo.nombre).toBe('butanol_minimizado.mol');
    const deSmi = await ejecutarPaso('minimize', smiles('CCCCO', 'butanol.smi'), { tipo: 'muestra' }, { files, parametros: { semilla: 9 } });
    expect(deSmi.registro.parametros).toEqual({ semilla: 9, max_iteraciones: 4000 });
    const desc = await ejecutarPaso('descriptors', smiles('CCO'), { tipo: 'muestra' }, { files, parametros: { semilla: 9 } });
    expect(desc.registro.parametros).toEqual({});
  });

  test('minimize: resumen, valores y entrada de otro paso', async () => {
    const r = await ejecutarPaso('minimize', smiles('CCCCO', 'butanol.smi'), { tipo: 'paso', numero: 1 }, { files });
    expect(r.registro.entrada).toEqual({ tipo: 'paso', numero: 1 });
    expect(r.resumen).toMatch(/^Energía -?\d+(\.\d+)? → -?\d+(\.\d+)? kcal\/mol \(ΔE -?\d+(\.\d+)?, RMSD \d+(\.\d+)? Å\)$/);
    const v = r.registro.salida!.valores;
    for (const k of ['initialEnergy', 'finalEnergy', 'deltaEnergy', 'rmsdShift']) expect(Number.isFinite(v[k])).toBe(true);
    for (const n of Object.values(v)) expect(Number.isFinite(n)).toBe(true);
  });

  test('descriptors: archivo con su motor (objetivo 7 del diseño), resumen y registro sin ionización', async () => {
    const r = await ejecutarPaso('descriptors', smiles('CCO'), { tipo: 'muestra' }, { files });
    expect(r.archivo.nombre).toBe('etanol_descriptores.json');
    expect(r.archivo.kind).toBe('descriptors');
    const json = JSON.parse(new TextDecoder().decode(r.archivo.bytes));
    expect(json.formula).toBe('C2H6O');
    expect(json.motores).toEqual([MOTORES.openchemlib]);
    expect(new TextDecoder().decode(r.archivo.bytes).endsWith('}\n')).toBe(true);
    expect(r.resumen).toMatch(/^MW \d+(\.\d+)? Da, cLogP -?\d+(\.\d+)?, TPSA \d+(\.\d+)? Å², MR \d+(\.\d+)?$/);
    expect(r.registro.ionizacion).toBeUndefined();
    expect(r.registro.veredictos).toEqual([]);
    expect(r.registro.motores).toEqual([MOTORES.openchemlib]);
    expect(r.registro.salida?.valores.molecularWeight).toBe(json.molecularWeight);
    expect(r.registro.salida?.sha256).toBe(sha(r.archivo.bytes));
  });

  test('electronic: archivo con harness, valores sin el bloque del harness, motores y parámetros', async () => {
    const r = await ejecutarPaso('electronic', smiles('CCO'), { tipo: 'muestra' }, { files });
    expect(r.archivo.nombre).toBe('etanol_electronica.json');
    expect(r.archivo.kind).toBe('electronic');
    const json = JSON.parse(new TextDecoder().decode(r.archivo.bytes));
    expect(json.harness.motores).toEqual([MOTORES.openchemlib, MOTORES.occjs]);
    expect(r.registro.motores).toEqual([MOTORES.openchemlib, MOTORES.occjs]);
    expect(r.registro.parametros).toEqual({ semilla: 42, max_iteraciones: 4000 });
    expect(r.registro.ionizacion).toEqual(json.harness.ionizacion);
    expect(r.registro.salida?.valores.homoEv).toBe(json.homoEv);
    expect(Object.keys(r.registro.salida!.valores)).not.toContain('harness');
    expect(r.resumen).toMatch(/^HOMO -?\d+(\.\d+)? eV, LUMO -?\d+(\.\d+)? eV, Gap \d+(\.\d+)? eV, Dipolo \d+(\.\d+)? D \(.+; carga 0\)$/);
  }, 120_000);
});

describe('guarda de fuente', () => {
  test('App.tsx ya no llama directo a los cálculos', () => {
    const app = readFileSync('src/App.tsx', 'utf8');
    for (const llamada of ['calcularGeometria3D(', 'minimizarGeometria(', 'calcularElectronica(', 'computeDescriptorsFromSmiles(']) {
      expect(app, llamada).not.toContain(llamada);
    }
  });
});
