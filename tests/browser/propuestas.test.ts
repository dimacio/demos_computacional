import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { Campaign, ProtonationDeclaration, WorkspaceFile } from '../../src/types/workspace';
import { textToBytes } from '../../src/lib/provenance';
import { DEFAULT_CRITERIA_TOML, createCriteriaTomlFile } from '../../src/lib/criteria';
import { registerOclResources } from '../../src/engines/ocl3d';
import { detectIonizableGroups } from '../../src/lib/interlocks';
import { borrarTodasLasCampanas, loadAllCampaigns, saveCampaign } from '../../src/lib/storage';
import { crearPropuestaCriterio, crearPropuestaIonizacion, type Propuesta } from '../../src/lib/propuestas';
import { DeclaracionIonizacionModal } from '../../src/components/InterlockModals';
import App from '../../src/App';

// Tarea 3 de issue #23, en Chromium con la app entera montada y el IndexedDB
// real: el usuario abre «Propuestas», revisa, acepta o rechaza con clics, y lo
// que queda guardado se lee del almacenamiento (no del estado de React).
// Esperados a mano: ácido acético = un carboxilo; pH por omisión 7.4; los SHA-256
// se calculan acá con SubtleCrypto.

const AHORA = '2026-12-31T18:00:00.000Z';
const CAMP = 'camp_propuestas_ui';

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

async function guardarCampana(hacer: (files: WorkspaceFile[]) => Propuesta[]): Promise<Campaign> {
  const files = [await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z'), await ligando()];
  const c: Campaign = {
    id: CAMP,
    name: 'Propuestas UI',
    description: '',
    createdAt: '2026-12-31T10:00:00.000Z',
    updatedAt: '2026-12-31T10:00:00.000Z',
    files,
    messages: [],
    propuestas: hacer(files),
  };
  await saveCampaign(c);
  return c;
}

/** Espera a que el texto del elemento cumpla `re` (lee el DOM real). */
async function esperarTexto(loc: ReturnType<typeof page.getByTestId>, re: RegExp): Promise<void> {
  await vi.waitFor(() => {
    expect(loc.element().textContent ?? '').toMatch(re);
  });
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
  await expect.element(page.getByRole('button', { name: /Propuestas de la IA/ })).toBeVisible();
}

function desmontar(): void {
  root?.unmount();
  host?.remove();
  root = null;
  host = null;
}

beforeEach(async () => {
  await registerOclResources();
  await borrarTodasLasCampanas();
});

afterEach(async () => {
  desmontar();
  await borrarTodasLasCampanas();
});

const ionizacionNeutro = (files: WorkspaceFile[]) => [
  crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'Medio ácido en el ensayo.', ahora: AHORA }),
];

test('ionización: «Revisar» abre la ventana con lo propuesto y «Propuesta por la IA»; confirmar acepta y guarda la declaración con su linaje', async () => {
  await guardarCampana(ionizacionNeutro);
  await montarApp();
  await expect.element(page.getByTestId('contador-propuestas')).toHaveTextContent('1');

  await userEvent.click(page.getByRole('button', { name: /Propuestas de la IA/ }));
  await userEvent.click(page.getByRole('button', { name: 'Revisar' }));

  await expect.element(page.getByText('Propuesta por la IA', { exact: true })).toBeVisible();
  await expect.element(page.getByText('Motivo de la IA: Medio ácido en el ensayo.').last()).toBeVisible();
  // Lo propuesto (neutro) está seleccionado, aunque a pH 7.4 el sugerido sería desprotonado.
  const select = page.getByRole('combobox', { name: /Estado de/ });
  await expect.element(select).toHaveValue('neutro');

  await userEvent.click(page.getByRole('button', { name: 'Confirmar la declaración' }));

  await vi.waitFor(async () => {
    const c = await guardada();
    expect(c.propuestas![0].estado).toBe('aceptada');
  });
  const c = await guardada();
  const f = c.files.find((x) => x.id === 'f_acetico')!;
  expect(f.declaracionIonizacion?.declared).toBe(true);
  expect(f.declaracionIonizacion?.decisions).toEqual({ acido_carboxilico: 'neutro' });
  const linaje = (f.lineageNotes ?? []).join('\n');
  expect(linaje).toContain('Propuesta por la IA');
  expect(linaje).toContain('confirmada por el usuario');
  await expect.element(page.getByTestId('contador-propuestas')).toHaveTextContent('0');
  await esperarTexto(page.getByTestId('estado').first(), /^aceptada por el usuario$/);
});

test('ionización: cerrar la ventana deja la propuesta pendiente y no declara nada', async () => {
  await guardarCampana(ionizacionNeutro);
  await montarApp();
  await userEvent.click(page.getByRole('button', { name: /Propuestas de la IA/ }));
  await userEvent.click(page.getByRole('button', { name: 'Revisar' }));
  await userEvent.click(page.getByRole('button', { name: 'Cerrar (la propuesta queda pendiente)' }));
  await expect.element(page.getByText('Propuesta por la IA', { exact: true })).not.toBeInTheDocument();
  // Un gesto que dispara el autoguardado no cambia nada de la propuesta.
  await new Promise((r) => setTimeout(r, 300));
  const c = await guardada();
  expect(c.propuestas![0].estado).toBe('pendiente');
  expect(c.files.find((x) => x.id === 'f_acetico')!.declaracionIonizacion).toBeUndefined();
  await expect.element(page.getByTestId('contador-propuestas')).toHaveTextContent('1');
});

test('ionización: «Omitir dejando constancia» en la ventana deja la propuesta rechazada con «el usuario omitió la declaración»', async () => {
  await guardarCampana(ionizacionNeutro);
  await montarApp();
  await userEvent.click(page.getByRole('button', { name: /Propuestas de la IA/ }));
  await userEvent.click(page.getByRole('button', { name: 'Revisar' }));
  await userEvent.fill(page.getByPlaceholder('Motivo de la omisión'), 'quiero ver qué pasa sin declarar');
  await userEvent.click(page.getByRole('button', { name: 'Omitir dejando constancia' }));
  await vi.waitFor(async () => {
    expect((await guardada()).propuestas![0].estado).toBe('rechazada');
  });
  const c = await guardada();
  expect(c.propuestas![0].notaResolucion).toBe('el usuario omitió la declaración');
  expect(c.files.find((x) => x.id === 'f_acetico')!.declaracionIonizacion?.bypassed).toBe(true);
});

test('criterio pH 5.0: se ven 7.4 y 5.0; aceptar cambia el archivo y la propuesta queda aceptada; reabrir conserva todo', async () => {
  const inicial = await guardarCampana((files) => [
    crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'El ensayo es en medio ácido.', ahora: AHORA }),
  ]);
  const shaAntes = await sha256(inicial.files[0].bytes);
  await montarApp();
  await userEvent.click(page.getByRole('button', { name: /Propuestas de la IA/ }));
  await expect.element(page.getByTestId('valor-actual')).toHaveTextContent('7.4');
  await expect.element(page.getByTestId('valor-propuesto')).toHaveTextContent('5.0');
  await userEvent.click(page.getByRole('button', { name: 'Aceptar y cambiar el archivo de criterios' }));

  await vi.waitFor(async () => {
    expect((await guardada()).propuestas![0].estado).toBe('aceptada');
  });
  const c = await guardada();
  const crit = c.files.find((f) => f.name === 'criterios.toml')!;
  const texto = new TextDecoder().decode(crit.bytes);
  expect(texto).toMatch(/^pH = 5(\.0)?\b/m);
  const shaDespues = await sha256(crit.bytes);
  expect(crit.sha256).toBe(shaDespues);
  expect(shaDespues).not.toBe(shaAntes);
  const p = c.propuestas![0];
  expect(p.tipo === 'criterio' && p.sha256Antes).toBe(shaAntes);
  expect(p.tipo === 'criterio' && p.sha256Despues).toBe(shaDespues);

  // Reabrir la campaña (app nueva, mismo IndexedDB).
  desmontar();
  await montarApp();
  await userEvent.click(page.getByRole('button', { name: /Propuestas de la IA/ }));
  await esperarTexto(page.getByTestId('estado').first(), /^aceptada por el usuario$/);
  await esperarTexto(page.getByTestId('hoy').first(), /ionizacion\.pH = 5(\.0)?\b/);
  const reabierta = await guardada();
  expect(reabierta.propuestas).toEqual(c.propuestas);
  expect(await sha256(reabierta.files.find((f) => f.name === 'criterios.toml')!.bytes)).toBe(shaDespues);
});

test('rechazar sin nota no procede; con nota queda rechazada y el archivo de criterios no cambió (SHA-256 igual)', async () => {
  const inicial = await guardarCampana((files) => [
    crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA }),
  ]);
  const shaAntes = await sha256(inicial.files[0].bytes);
  await montarApp();
  await userEvent.click(page.getByRole('button', { name: /Propuestas de la IA/ }));

  await userEvent.click(page.getByRole('button', { name: 'Rechazar' }));
  await esperarTexto(page.getByRole('alert'), /Para rechazar escribí una nota/);
  await new Promise((r) => setTimeout(r, 300));
  expect((await guardada()).propuestas![0].estado).toBe('pendiente');

  await userEvent.fill(page.getByLabelText(/Nota \(obligatoria para rechazar/), 'El pH de trabajo es 7.4.');
  await userEvent.click(page.getByRole('button', { name: 'Rechazar' }));
  await vi.waitFor(async () => {
    expect((await guardada()).propuestas![0].estado).toBe('rechazada');
  });
  const c = await guardada();
  expect(c.propuestas![0].notaResolucion).toBe('El pH de trabajo es 7.4.');
  const crit = c.files.find((f) => f.name === 'criterios.toml')!;
  expect(await sha256(crit.bytes)).toBe(shaAntes);
  expect(crit.sha256).toBe(shaAntes);
  // Resuelta: el panel ya no ofrece acciones sobre ella.
  await expect.element(page.getByRole('button', { name: 'Rechazar' })).not.toBeInTheDocument();
});

test('la ventana de S1 sin propuesta: mismos botones de siempre y «Declarar y calcular» entrega sólo la declaración', async () => {
  const grupos = detectIonizableGroups('CC(=O)O', 7.4, { pkaMin: 6.0, pkaMax: 10.0 });
  const recibido: unknown[][] = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(
    React.createElement(DeclaracionIonizacionModal, {
      pedido: {
        fileName: 'acetico.smi',
        smiles: 'CC(=O)O',
        cargaEstructura: 0,
        grupos,
        ph: 7.4,
        criteriosArchivo: 'criterios.toml',
        criteriosSha256: null,
        motivo: 'S1: prueba.',
      },
      onClose: () => {},
      onDeclarar: (...args: unknown[]) => {
        recibido.push(args);
      },
    })
  );
  await expect.element(page.getByRole('button', { name: 'Cancelar (no calcula)' })).toBeVisible();
  await expect.element(page.getByText('Propuesta por la IA', { exact: true })).not.toBeInTheDocument();
  await userEvent.selectOptions(page.getByRole('combobox', { name: /Estado de/ }), 'neutro');
  await userEvent.click(page.getByRole('button', { name: 'Declarar y calcular' }));
  expect(recibido).toHaveLength(1);
  expect(recibido[0]).toHaveLength(1);
  expect((recibido[0][0] as ProtonationDeclaration).decisions).toEqual({ acido_carboxilico: 'neutro' });
});

test('el aviso de propuestas descartadas, sin archivos apartados, no muestra una lista vacía', async () => {
  const c = await guardarCampana(ionizacionNeutro);
  await saveCampaign({ ...c, propuestas: ['basura', ...c.propuestas!] as never });
  await montarApp();
  const aviso = page.getByText(/propuesta\(s\) de la IA se descartaron/);
  await expect.element(aviso).toBeVisible();
  const caja = aviso.element().closest('div.fixed')!;
  expect(caja).not.toBeNull();
  expect(caja.querySelectorAll('ul').length).toBe(0);
  expect(caja.textContent).not.toMatch(/archivo\(s\) apartados/);
});
