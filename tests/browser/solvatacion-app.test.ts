import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { Campaign, WorkspaceFile } from '../../src/types/workspace';
import { textToBytes } from '../../src/lib/provenance';
import { DEFAULT_CRITERIA_TOML, createCriteriaTomlFile } from '../../src/lib/criteria';
import { registerOclResources } from '../../src/engines/ocl3d';
import { leerExperimento } from '../../src/lib/experimentos/formato';
import { leerSalidaSolvatacion } from '../../src/lib/solvatacion/salida';
import { leerArchivoOrdenamiento } from '../../src/lib/solvatacion/archivoOrdenamiento';
import { DEFINICION_CORRELACION, leerResultadosCalculados } from '../../src/lib/solvatacion/referenciaCalculada';
import resultadoCalculado from '../../src/data/referencia-calculada/resultado-calculado.json';
import { borrarTodasLasCampanas, loadAllCampaigns, saveCampaign } from '../../src/lib/storage';
import App from '../../src/App';

// Con la app entera montada, el IndexedDB real y el motor real (worker de
// openCOSMO-RS en Chromium): etanol como soluto a 303.15 K en dos solventes de la
// lista (etanol y metanol) → dos salidas y un experimento con dos pasos
// solvation; «Ordenar» arma el ordenamiento (S6 pasa: la app trae el caso de
// referencia calculado con el mismo motor y la misma configuración), lo abre en el
// inspector con la validación de los dos conjuntos leída del archivo y la
// definición de la correlación. La negativa de S6 se prueba en los tests de nodo
// (solvatacion-ordenamiento y solvatacion-cola), con un resultado vacío explícito.
//
// Esperados escritos a mano: los nombres de archivo; el SMILES canónico de
// OpenChemLib de etanol «CCO» y de metanol «CO»; etanol en etanol es el mismo
// archivo (autosolvatación, no se crea otro .smi).
//
// Presupuesto: dos cálculos reales (~30–60 s cada uno, más la carga de occjs en
// cada worker nuevo). Por eso el test tiene un tiempo límite propio, explícito.
const TIMEOUT_MS = 420_000;
const ESPERA_CALCULOS_MS = 360_000;

const CAMP = 'camp_solvatacion_ui';

async function sha256(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function smiles(id: string, name: string, texto: string): Promise<WorkspaceFile> {
  const bytes = textToBytes(texto);
  return {
    id, name, kind: 'smiles', bytes, byteLength: bytes.byteLength, sha256: await sha256(bytes), createdAt: '2026-12-31T10:00:00.000Z', version: 1,
    origin: { type: 'uploaded', parentFileIds: [] }, audit: { verdict: 'acepta', findings: [], discrepancies: [] }, selectedForContext: true,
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
  root = null;
  host = null;
  await borrarTodasLasCampanas();
});

test(
  'etanol a 303.15 K en etanol y metanol: dos salidas, dos pasos solvation; «Ordenar» arma el ordenamiento con la validación de los dos conjuntos',
  async () => {
    const etanol = await smiles('f_etanol', 'etanol.smi', 'CCO\tetanol\n');
    await saveCampaign({
      id: CAMP, name: 'Solvatación UI', description: '', createdAt: '2026-12-31T10:00:00.000Z', updatedAt: '2026-12-31T10:00:00.000Z',
      files: [await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z'), etanol], messages: [],
    });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    root.render(React.createElement(App));
    await expect.element(page.getByRole('button', { name: 'Solvatación' })).toBeVisible();

    await userEvent.click(page.getByRole('button', { name: 'Solvatación' }));
    await userEvent.click(page.getByRole('button', { name: 'Abrir panel de solvatación' }));
    await expect.element(page.getByRole('combobox', { name: 'Soluto' })).toBeVisible();
    const calcular = page.getByRole('button', { name: 'Calcular en estos solventes' });
    // Sin temperatura no se ofrece calcular.
    await userEvent.click(page.getByRole('checkbox', { name: 'ethanol · CCO' }));
    await userEvent.click(page.getByRole('checkbox', { name: 'methanol · CO' }));
    await expect.element(calcular).toBeDisabled();
    await userEvent.fill(page.getByRole('textbox', { name: 'Temperatura (K)' }), '303.15');
    await expect.element(calcular).toBeEnabled();
    await userEvent.click(calcular);

    // Avance: el solvente en curso y el tiempo transcurrido.
    await expect.element(page.getByText(/En curso: ethanol/)).toBeVisible();
    await expect.element(page.getByText(/Transcurrido/)).toBeVisible();

    await vi.waitFor(
      async () => {
        const c = await guardada();
        expect(c.files.filter((f) => f.kind === 'solvation').map((f) => f.name).sort()).toEqual(['etanol_solv_ethanol.json', 'etanol_solv_methanol.json']);
        const exp = c.files.find((f) => f.kind === 'experiment');
        expect(exp && leerExperimento(new TextDecoder().decode(exp.bytes), exp.name).pasos.length).toBe(2);
      },
      { timeout: ESPERA_CALCULOS_MS, interval: 1_000 }
    );

    let c = await guardada();
    const exps = c.files.filter((f) => f.kind === 'experiment');
    expect(exps.map((f) => f.name)).toEqual(['etanol.experimento.toml']);
    const e = leerExperimento(new TextDecoder().decode(exps[0].bytes), exps[0].name);
    expect(e.muestra.nombre).toBe('etanol.smi');
    expect(e.pasos.map((p) => [p.herramienta, p.estado, p.solvente?.nombre, p.solvente?.smiles, p.parametros.temperatura])).toEqual([
      ['solvation', 'ok', 'ethanol', 'CCO', 303.15],
      ['solvation', 'ok', 'methanol', 'CO', 303.15],
    ]);
    // Etanol en etanol: el solvente es la muestra misma (no se creó otro .smi); metanol: se creó su .smi, generado, con linaje.
    expect(e.pasos[0].solvente?.archivo).toEqual({ nombre: 'etanol.smi', sha256: etanol.sha256 });
    expect(c.files.filter((f) => f.kind === 'smiles').map((f) => f.name).sort()).toEqual(['etanol.smi', 'methanol.smi']);
    const metanol = c.files.find((f) => f.name === 'methanol.smi')!;
    expect(metanol.origin.type).toBe('generated');
    expect((metanol.lineageNotes ?? []).join('\n')).toMatch(/lista de solventes/);
    expect(e.pasos[1].solvente?.archivo).toEqual({ nombre: 'methanol.smi', sha256: metanol.sha256 });
    for (const [i, nombre] of [[0, 'etanol_solv_ethanol.json'], [1, 'etanol_solv_methanol.json']] as const) {
      const f = c.files.find((x) => x.name === nombre)!;
      expect(e.pasos[i].salida?.sha256).toBe(await sha256(f.bytes));
      const s = leerSalidaSolvatacion(new TextDecoder().decode(f.bytes), f.name);
      expect(s.temperatura_k).toBe(303.15);
      expect(s.mismo_archivo).toBe(i === 0);
    }

    await userEvent.click(page.getByRole('button', { name: 'Ordenar' }));
    await vi.waitFor(async () => {
      c = await guardada();
      expect(c.files.filter((x) => x.kind === 'solvent_order').map((x) => x.name)).toEqual(['etanol_ordenamiento.json']);
      const f = c.files.find((x) => x.kind === 'experiment')!;
      expect(leerExperimento(new TextDecoder().decode(f.bytes), f.name).pasos).toHaveLength(3);
    });
    const f = c.files.find((x) => x.kind === 'experiment')!;
    const p3 = leerExperimento(new TextDecoder().decode(f.bytes), f.name).pasos[2];
    expect([p3.herramienta, p3.estado]).toEqual(['solvent_order', 'ok']);
    expect(p3.entrada).toEqual({ tipo: 'pasos', numeros: [1, 2] });
    expect(p3.veredictos.map((v) => [v.regla, v.estado])).toEqual([['S4', 'pasa'], ['S5', 'pasa'], ['S6', 'pasa'], ['S7', 'pasa']]);
    const archivoOrden = c.files.find((x) => x.kind === 'solvent_order')!;
    expect(p3.salida?.sha256).toBe(await sha256(archivoOrden.bytes));
    const orden = leerArchivoOrdenamiento(new TextDecoder().decode(archivoOrden.bytes), archivoOrden.name);
    expect(orden.ordenamiento.map((x) => x.smiles).sort()).toEqual(['CCO', 'CO']);
    expect(orden.ordenamiento.map((x) => x.paso).sort()).toEqual([1, 2]);
    expect(orden.temperaturaK).toBe(303.15);
    // La validación del archivo es el caso de referencia que trae la app, los dos conjuntos.
    expect(orden.validacion).toEqual(leerResultadosCalculados(resultadoCalculado, 'resultado-calculado.json'));
    expect(orden.validacion.map((r) => r.conjunto)).toEqual(['paracetamol-granberg1999', 'antraceno-acree2013']);
    expect(orden.correlacion).toBe(DEFINICION_CORRELACION);

    // El inspector abre el ordenamiento: la validación de cada conjunto, leída del archivo, y la definición.
    await expect.element(page.getByText('Validación del método (S6): caso de referencia calculado con este motor y esta configuración')).toBeVisible();
    for (const r of orden.validacion) {
      await expect.element(page.getByText(new RegExp(`Spearman ${r.spearman} · Kendall ${r.kendall} · n = ${r.n}`))).toBeVisible();
    }
    await expect.element(page.getByText(DEFINICION_CORRELACION, { exact: true })).toBeVisible();
  },
  TIMEOUT_MS
);
