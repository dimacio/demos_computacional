import { afterEach, beforeEach, expect, test } from 'vitest';
import { registrarPaso, escritoPorLaApp } from '../../src/lib/experimentos/registro';
import { computeSha256, textToBytes } from '../../src/lib/provenance';
import {
  borrarTodasLasCampanas,
  exportCampaignToJson,
  importCampaignFromJson,
  loadAllCampaigns,
  saveCampaign,
} from '../../src/lib/storage';
import type { Campaign, FileKind, WorkspaceFile } from '../../src/types/workspace';

// Camino real, en Chromium y con el IndexedDB de verdad: un paso grabado en el
// experimento de su muestra sobrevive a guardar, recargar, exportar e importar,
// con el archivo byte a byte y la lista de huellas de lo que escribió la app.

async function archivo(id: string, name: string, kind: FileKind, texto: string): Promise<WorkspaceFile> {
  const bytes = textToBytes(texto);
  return {
    id,
    name,
    kind,
    bytes,
    byteLength: bytes.byteLength,
    sha256: await computeSha256(bytes),
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: false,
  };
}

const AHORA = '2026-12-31T11:00:00.000Z';

async function campanaConUnPaso(): Promise<Campaign> {
  const smi = await archivo('f_smi', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
  const salida = await archivo('f_conf', 'etanol_conf3d.mol', 'mol3d', 'conf3d\n');
  const r = await registrarPaso({ files: [smi, salida] }, smi, {
    herramienta: 'geometry_3d',
    entrada: { tipo: 'muestra' },
    parametros: { semilla: 42, max_iteraciones: 4000 },
    estado: 'ok',
    fecha: AHORA,
    entradaArchivo: { nombre: smi.name, sha256: smi.sha256 },
    motores: [{ nombre: 'openchemlib', version: '9.9.9' }],
    criterios: { nombre: 'criterios.toml', sha256: 'c'.repeat(64) },
    ionizacion: { estado: 'sin_grupos', ph: 7.4, cargaEstructura: 0, cargaDeclarada: null, cargaUsada: 0 },
    veredictos: [],
    salida: { nombre: salida.name, sha256: salida.sha256, valores: { mmff94Energy: -1.5 } },
  }, AHORA);
  return {
    id: 'camp_experimentos',
    name: 'Con experimento',
    description: 'Un paso grabado',
    createdAt: AHORA,
    updatedAt: AHORA,
    files: r.files,
    experimentosEscritos: r.experimentosEscritos,
    messages: [],
  };
}

beforeEach(async () => {
  await borrarTodasLasCampanas();
});
afterEach(async () => {
  await borrarTodasLasCampanas();
});

test('guardar, recargar, exportar e importar conserva el experimento y la lista de huellas', async () => {
  const original = await campanaConUnPaso();
  const exp0 = original.files.find((f) => f.kind === 'experiment')!;
  expect(original.experimentosEscritos).toEqual([exp0.sha256]);

  await saveCampaign(original);
  const { campaigns, omittedFiles } = await loadAllCampaigns();
  expect(omittedFiles).toEqual([]);
  const recargada = campaigns.find((c) => c.id === 'camp_experimentos')!;
  const exp1 = recargada.files.find((f) => f.kind === 'experiment')!;
  expect(exp1.name).toBe('etanol.experimento.toml');
  expect(exp1.bytes).toBeInstanceOf(Uint8Array);
  expect(Array.from(exp1.bytes)).toEqual(Array.from(exp0.bytes));
  expect(exp1.sha256).toBe(exp0.sha256);
  expect(recargada.experimentosEscritos).toEqual([exp0.sha256]);
  expect(escritoPorLaApp(exp1, recargada)).toBe(true);

  const { campaign: importada, mismatchCount } = await importCampaignFromJson(exportCampaignToJson(recargada));
  expect(mismatchCount).toBe(0);
  const exp2 = importada.files.find((f) => f.kind === 'experiment')!;
  expect(Array.from(exp2.bytes)).toEqual(Array.from(exp0.bytes));
  expect(importada.experimentosEscritos).toEqual([exp0.sha256]);
  expect(escritoPorLaApp(exp2, importada)).toBe(true);
});

test('una campaña guardada antes de este cambio carga con la lista vacía y sin experimentos nuevos', async () => {
  const smi = await archivo('f_smi', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
  const vieja: Campaign = {
    id: 'camp_vieja_exp',
    name: 'Vieja',
    description: 'Sin experimentosEscritos',
    createdAt: AHORA,
    updatedAt: AHORA,
    files: [smi],
    messages: [],
  };
  await saveCampaign(vieja);
  const { campaigns } = await loadAllCampaigns();
  const c = campaigns.find((x) => x.id === 'camp_vieja_exp')!;
  expect(c.experimentosEscritos).toEqual([]);
  expect(c.files.map((f) => f.name)).toEqual(['etanol.smi']);
});
