import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { Campaign, WorkspaceFile } from '../../src/types/workspace';
import { textToBytes } from '../../src/lib/provenance';
import { DEFAULT_CRITERIA_TOML, createCriteriaTomlFile } from '../../src/lib/criteria';
import { registerOclResources } from '../../src/engines/ocl3d';
import { borrarTodasLasCampanas, loadAllCampaigns, saveCampaign } from '../../src/lib/storage';
import { crearPropuestaCriterio } from '../../src/lib/propuestas';
import App from '../../src/App';

// Ronda de corrección, Importante 1: «Aceptar» y enseguida «Rechazar» sobre la
// misma propuesta. Queda un solo estado final, el archivo de criterios coincide
// con ese estado (SHA-256 calculado acá con SubtleCrypto) y el último aviso no
// afirma algo que no pasó. Los dos clics van en el mismo turno del navegador,
// antes de que React vuelva a dibujar la fila.

const AHORA = '2026-12-31T18:00:00.000Z';
const CAMP = 'camp_propuestas_carrera';

async function sha256(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function ligando(): Promise<WorkspaceFile> {
  const bytes = textToBytes('CC(=O)O\tacetico\n');
  return {
    id: 'f_acetico',
    name: 'acetico.smi',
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

async function guardada(): Promise<Campaign> {
  const { campaigns } = await loadAllCampaigns();
  return campaigns.find((c) => c.id === CAMP)!;
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(async () => {
  await registerOclResources();
  await borrarTodasLasCampanas();
});

afterEach(async () => {
  root?.unmount();
  host?.remove();
  await borrarTodasLasCampanas();
});

function textoDelAviso(): string {
  return document.querySelector('[data-testid="aviso"]')?.textContent ?? document.querySelector('div.fixed.bottom-4.right-4')?.textContent ?? '';
}

test('Aceptar y Rechazar encadenados: un solo estado final, el archivo coincide y el aviso no miente', async () => {
  const files = [await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z'), await ligando()];
  const shaAntes = await sha256(files[0].bytes);
  await saveCampaign({
    id: CAMP,
    name: 'Carrera',
    description: '',
    createdAt: AHORA,
    updatedAt: AHORA,
    files,
    messages: [],
    propuestas: [crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA })],
  });

  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(App));
  await expect.element(page.getByRole('button', { name: /Propuestas de la IA/ })).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: /Propuestas de la IA/ }));
  await userEvent.fill(page.getByLabelText(/Nota \(obligatoria para rechazar/), 'mejor no');

  const aceptar = page.getByRole('button', { name: 'Aceptar y cambiar el archivo de criterios' }).element() as HTMLButtonElement;
  const rechazar = page.getByRole('button', { name: 'Rechazar' }).element() as HTMLButtonElement;
  aceptar.click();
  rechazar.click();

  await vi.waitFor(async () => {
    expect((await guardada()).propuestas![0].estado).not.toBe('pendiente');
  });
  // Deja terminar la aceptación asíncrona y su aviso.
  await new Promise((r) => setTimeout(r, 1500));

  const c = await guardada();
  expect(c.propuestas).toHaveLength(1);
  const estado = c.propuestas![0].estado;
  const crit = c.files.find((f) => f.name === 'criterios.toml')!;
  const shaAhora = await sha256(crit.bytes);
  expect(crit.sha256).toBe(shaAhora);
  const aviso = textoDelAviso();
  expect(aviso).not.toBe('');
  if (estado === 'aceptada') {
    expect(shaAhora).not.toBe(shaAntes);
    expect(aviso).toMatch(/cambiado/);
  } else {
    expect(estado).toBe('rechazada');
    expect(shaAhora).toBe(shaAntes);
    expect(aviso).not.toMatch(/cambiado|se aplicó/i);
  }
});
