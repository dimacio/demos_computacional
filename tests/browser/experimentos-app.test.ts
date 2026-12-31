import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { Campaign, WorkspaceFile } from '../../src/types/workspace';
import { auditFileContent, textToBytes } from '../../src/lib/provenance';
import { DEFAULT_CRITERIA_TOML, createCriteriaTomlFile } from '../../src/lib/criteria';
import { registerOclResources } from '../../src/engines/ocl3d';
import { leerExperimento, leerMetodo } from '../../src/lib/experimentos/formato';
import { escritoPorLaApp } from '../../src/lib/experimentos/registro';
import { borrarTodasLasCampanas, loadAllCampaigns, saveCampaign } from '../../src/lib/storage';
import App from '../../src/App';

// Con la app entera montada y el IndexedDB real: cada paso que el usuario corre
// desde el panel queda grabado en el experimento de su muestra, dentro del mismo
// guardado que agrega la salida. Esperados a mano: etanol = C2H6O sin grupos
// ionizables; ácido acético = un carboxilo, que sin declarar bloquea S1.

const CAMP = 'camp_experimentos_ui';

async function sha256(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function smiles(id: string, name: string, texto: string): Promise<WorkspaceFile> {
  const bytes = textToBytes(texto);
  return {
    id,
    name,
    kind: 'smiles',
    bytes,
    byteLength: bytes.byteLength,
    sha256: await sha256(bytes),
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: true,
  };
}

async function guardarCampana(ligando: WorkspaceFile): Promise<void> {
  const c: Campaign = {
    id: CAMP,
    name: 'Experimentos UI',
    description: '',
    createdAt: '2026-12-31T10:00:00.000Z',
    updatedAt: '2026-12-31T10:00:00.000Z',
    files: [await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z'), ligando],
    messages: [],
  };
  await saveCampaign(c);
}

async function guardada(): Promise<Campaign> {
  const { campaigns } = await loadAllCampaigns();
  return campaigns.find((c) => c.id === CAMP)!;
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function montarApp(): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(App));
  await expect.element(page.getByRole('button', { name: 'Geometría 3D' })).toBeVisible();
}

async function correr(herramienta: string): Promise<void> {
  await userEvent.click(page.getByRole('button', { name: herramienta }));
  await userEvent.click(page.getByRole('button', { name: 'Ejecutar' }));
}

beforeEach(async () => {
  await registerOclResources();
  await borrarTodasLasCampanas();
});

afterEach(async () => {
  root?.unmount();
  host?.remove();
  root = null;
  host = null;
  await borrarTodasLasCampanas();
});

test('geometría y minimización desde el panel: un experimento con dos pasos, la entrada del segundo es el paso 1', async () => {
  await guardarCampana(await smiles('f_etanol', 'etanol.smi', 'CCO\tetanol\n'));
  await montarApp();

  await correr('Geometría 3D');
  await vi.waitFor(async () => {
    const c = await guardada();
    expect(c.files.some((f) => f.name === 'etanol_conf3d.mol')).toBe(true);
    expect(c.files.some((f) => f.kind === 'experiment')).toBe(true);
  });
  // El panel mantiene elegido el ligando anterior: se elige el confórmero para que el paso salga de la salida del paso 1.
  await userEvent.click(page.getByRole('button', { name: 'Minimizar' }));
  await userEvent.selectOptions(page.getByRole('combobox'), 'etanol_conf3d.mol');
  await userEvent.click(page.getByRole('button', { name: 'Ejecutar' }));
  await vi.waitFor(async () => {
    const c = await guardada();
    expect(c.files.some((f) => f.name === 'etanol_conf3d_minimizado.mol')).toBe(true);
    expect(c.files.find((f) => f.kind === 'experiment')?.version).toBe(2);
  });

  const c = await guardada();
  const exps = c.files.filter((f) => f.kind === 'experiment');
  expect(exps.map((f) => f.name)).toEqual(['etanol.experimento.toml']);
  const exp = exps[0];
  const e = leerExperimento(new TextDecoder().decode(exp.bytes), exp.name);
  expect(e.muestra.nombre).toBe('etanol.smi');
  expect(e.pasos.map((p) => [p.herramienta, p.estado])).toEqual([['geometry_3d', 'ok'], ['minimize', 'ok']]);
  expect(e.pasos[0].entrada).toEqual({ tipo: 'muestra' });
  expect(e.pasos[1].entrada).toEqual({ tipo: 'paso', numero: 1 });
  const conf = c.files.find((f) => f.name === 'etanol_conf3d.mol')!;
  expect(e.pasos[0].salida?.sha256).toBe(await sha256(conf.bytes));
  expect(c.experimentosEscritos).toContain(exp.sha256);
  expect(escritoPorLaApp(exp, c)).toBe(true);
  // La salida del paso sigue siendo lo que se abre; el experimento se ve en el árbol.
  await expect.element(page.getByText('etanol.experimento.toml').first()).toBeVisible();
});

test('un paso bloqueado por S1 queda en el experimento sin salida ni números, y la nota de intento sigue en el linaje', async () => {
  await guardarCampana(await smiles('f_acetico', 'acetico.smi', 'CC(=O)O\tacetico\n'));
  await montarApp();

  await correr('Geometría 3D');
  await vi.waitFor(async () => {
    expect((await guardada()).files.some((f) => f.kind === 'experiment')).toBe(true);
  });
  const c = await guardada();
  const exp = c.files.find((f) => f.kind === 'experiment')!;
  const e = leerExperimento(new TextDecoder().decode(exp.bytes), exp.name);
  expect(e.pasos).toHaveLength(1);
  expect(e.pasos[0].estado).toBe('bloqueado');
  expect(e.pasos[0].salida).toBeUndefined();
  expect(e.pasos[0].veredictos[0]).toMatchObject({ regla: 'S1', estado: 'bloquea' });
  expect(new TextDecoder().decode(exp.bytes)).not.toContain('valores');
  expect(c.files.some((f) => f.name.endsWith('_conf3d.mol'))).toBe(false);
  const lig = c.files.find((f) => f.id === 'f_acetico')!;
  expect((lig.lineageNotes ?? []).join('\n')).toContain('Intento bloqueado');
});

const METODO_GEOMETRIA = `formato = 1
creado = "2026-12-31T10:00:00.000Z"
tipoMuestra = ["smiles"]

[[pasos]]
herramienta = "geometry_3d"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
semilla = 42
max_iteraciones = 4000
`;

test('«Aplicar a…»: sin declaración abre la ventana de S1 una vez, no corre nada hasta declarar, y al declarar aplica el método con esa declaración', async () => {
  const acetico = await smiles('f_acetico', 'acetico.smi', 'CC(=O)O\tacetico\n');
  const bytes = textToBytes(METODO_GEOMETRIA);
  const metodo: WorkspaceFile = {
    id: 'f_metodo', name: 'receta.metodo.toml', kind: 'method', bytes, byteLength: bytes.byteLength, sha256: await sha256(bytes),
    createdAt: '2026-12-31T10:00:00.000Z', version: 1, origin: { type: 'uploaded', parentFileIds: [] },
    audit: auditFileContent('receta.metodo.toml', 'method', bytes), selectedForContext: false,
  };
  await saveCampaign({
    id: CAMP, name: 'Experimentos UI', description: '', createdAt: '2026-12-31T10:00:00.000Z', updatedAt: '2026-12-31T10:00:00.000Z',
    files: [await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z'), acetico, metodo], messages: [],
  });
  await montarApp();

  await userEvent.click(page.getByText('receta.metodo.toml').first());
  await userEvent.click(page.getByRole('button', { name: 'Aplicar a…' }));
  // S1 pide la declaración: la ventana de siempre, y todavía no corrió ni se grabó nada
  await expect.element(page.getByRole('button', { name: 'Declarar y calcular' })).toBeVisible();
  let c = await guardada();
  expect(c.files.some((f) => f.kind === 'experiment')).toBe(false);
  expect(c.files.some((f) => f.name.endsWith('_conf3d_m1.mol') || f.name.endsWith('_conf3d.mol'))).toBe(false);

  await userEvent.selectOptions(page.getByRole('combobox', { name: /Estado de/ }), 'neutro');
  await userEvent.click(page.getByRole('button', { name: 'Declarar y calcular' }));
  await vi.waitFor(async () => {
    c = await guardada();
    expect(c.files.some((f) => f.name === 'acetico.experimento_m1.toml')).toBe(true);
  });
  const exp = c.files.find((f) => f.name === 'acetico.experimento_m1.toml')!;
  const e = leerExperimento(new TextDecoder().decode(exp.bytes), exp.name);
  expect(e.origen).toEqual({ tipo: 'metodo', metodo: { nombre: 'receta.metodo.toml', sha256: await sha256(bytes) } });
  expect(e.pasos.map((p) => [p.herramienta, p.estado])).toEqual([['geometry_3d', 'ok']]);
  expect(e.pasos[0].ionizacion?.estado).toBe('declarada');
  expect(c.files.some((f) => f.name === 'acetico_conf3d_m1.mol')).toBe(true);
  expect(c.experimentosEscritos).toContain(exp.sha256);
  // la declaración quedó en el archivo de la muestra, no en el método
  expect(c.files.find((f) => f.id === 'f_acetico')?.declaracionIonizacion?.declared).toBe(true);
  expect(new TextDecoder().decode(c.files.find((f) => f.id === 'f_metodo')!.bytes)).toBe(METODO_GEOMETRIA);
});

test('«Guardar como método»: el experimento de una muestra deja un archivo .metodo.toml sin ionización ni resultados', async () => {
  await guardarCampana(await smiles('f_etanol', 'etanol.smi', 'CCO\tetanol\n'));
  await montarApp();
  await correr('Geometría 3D');
  await vi.waitFor(async () => {
    expect((await guardada()).files.some((f) => f.kind === 'experiment')).toBe(true);
  });
  await userEvent.click(page.getByText('etanol.experimento.toml').first());
  await userEvent.click(page.getByRole('button', { name: 'Guardar como método' }));
  await vi.waitFor(async () => {
    expect((await guardada()).files.some((f) => f.kind === 'method')).toBe(true);
  });
  const c = await guardada();
  const f = c.files.find((g) => g.kind === 'method')!;
  expect(f.name).toBe('etanol.metodo.toml');
  const texto = new TextDecoder().decode(f.bytes);
  const m = leerMetodo(texto, f.name);
  expect(m.pasos.map((p) => p.herramienta)).toEqual(['geometry_3d']);
  expect(m.derivadoDe?.sha256).toBe(c.files.find((g) => g.kind === 'experiment')!.sha256);
  for (const prohibido of ['ionizacion', 'salida', 'veredictos', 'estado']) expect(texto).not.toContain(prohibido);
});
