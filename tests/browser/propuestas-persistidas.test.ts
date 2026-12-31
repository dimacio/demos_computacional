import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Campaign, WorkspaceFile } from '../../src/types/workspace';
import { computeSha256, textToBytes } from '../../src/lib/provenance';
import { DEFAULT_CRITERIA_TOML, createCriteriaTomlFile } from '../../src/lib/criteria';
import { registerOclResources } from '../../src/engines/ocl3d';
import { borrarTodasLasCampanas, loadAllCampaigns, saveCampaign } from '../../src/lib/storage';
import {
  crearPropuestaCriterio,
  crearPropuestaIonizacion,
  crearPropuestaRegla,
  rechazar,
  type Propuesta,
} from '../../src/lib/propuestas';

// Registro de propuestas de la IA (issue #23): guardar en IndexedDB y reabrir
// conserva todas las propuestas con su estado, y una campaña guardada antes de
// que existiera el campo abre con la lista vacía.

async function ligando(): Promise<WorkspaceFile> {
  const bytes = textToBytes('CC(=O)O\tacetico\n');
  return {
    id: 'f_acetico',
    name: 'acetico.smi',
    kind: 'smiles',
    bytes,
    byteLength: bytes.byteLength,
    sha256: await computeSha256(bytes),
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: true,
  };
}

async function campana(id: string, conPropuestas: boolean): Promise<Campaign> {
  const files = [await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z'), await ligando()];
  const c: Campaign = {
    id,
    name: 'Propuestas',
    description: '',
    createdAt: '2026-12-31T10:00:00.000Z',
    updatedAt: '2026-12-31T10:00:00.000Z',
    files,
    messages: [],
  };
  if (!conPropuestas) return c;
  const ahora = '2026-12-31T16:00:00.000Z';
  const propuestas: Propuesta[] = [
    crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm1', ahora }),
    rechazar(crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm2', ahora }), 'no', ahora),
    crearPropuestaRegla({ files, titulo: '', queControlar: 'q', errorQueEvita: 'e', motivo: 'm3', ahora }),
  ];
  return { ...c, propuestas };
}

beforeEach(async () => {
  await registerOclResources();
  await borrarTodasLasCampanas();
});

afterEach(async () => {
  await borrarTodasLasCampanas();
});

test('guardar y reabrir conserva las tres propuestas, idénticas y con su estado', async () => {
  const c = await campana('camp_prop_1', true);
  expect(c.propuestas!.map((p) => p.estado)).toEqual(['pendiente', 'rechazada', 'invalida']);
  await saveCampaign(c);
  const { campaigns } = await loadAllCampaigns();
  expect(campaigns.find((x) => x.id === 'camp_prop_1')!.propuestas).toEqual(c.propuestas);
});

test('una campaña guardada sin el campo abre con la lista vacía', async () => {
  await saveCampaign(await campana('camp_prop_2', false));
  const { campaigns } = await loadAllCampaigns();
  expect(campaigns.find((x) => x.id === 'camp_prop_2')!.propuestas).toEqual([]);
});

test('una campaña guardada con basura en propuestas abre con las buenas y avisa cuántas se descartaron', async () => {
  const c = await campana('camp_prop_3', true);
  await saveCampaign({ ...c, propuestas: ['basura', null, ...c.propuestas!, { estado: 'aceptada', motivo: 5 }] as never });
  const r = await loadAllCampaigns();
  expect(r.campaigns.find((x) => x.id === 'camp_prop_3')!.propuestas).toEqual(c.propuestas);
  expect(r.propuestasDescartadas).toBe(3);
});
