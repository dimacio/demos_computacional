import { afterEach, beforeEach, expect, test } from 'vitest';
import { server } from 'vitest/browser';
import { MOTORES } from '../../src/engines/versiones';
import { DEFAULT_CRITERIA_TOML, createCriteriaTomlFile } from '../../src/lib/criteria';
import { ejecutarPaso } from '../../src/lib/experimentos/ejecutor';
import { leerExperimento } from '../../src/lib/experimentos/formato';
import { escritoPorLaApp, registrarPaso } from '../../src/lib/experimentos/registro';
import { repetirExperimento } from '../../src/lib/experimentos/repeticion';
import { computeSha256, textToBytes } from '../../src/lib/provenance';
import { registerOclResources } from '../../src/engines/ocl3d';
import { borrarTodasLasCampanas } from '../../src/lib/storage';
import type { WorkspaceFile } from '../../src/types/workspace';

// Etanol (CCO) en Chromium, con los motores reales: se graban geometría 3D,
// minimización y energías electrónicas, y se repite tres veces. El test afirma la
// ESTRUCTURA de lo que pasa (tres pasos ok, tres comparaciones presentes, origen
// de repetición), no que los valores sean idénticos: si lo fueran o no es lo que
// mide `docs/validacion/repeticion-experimentos.md`, y esa medición no es un
// test. Al terminar vuelca la tabla cruda con la que se arma ese documento en
// `.vitest/medicion-repeticion.json` (carpeta ignorada por git); no la lee nadie más.

const AHORA = '2026-12-31T20:00:00.000Z';

async function archivo(id: string, name: string, kind: WorkspaceFile['kind'], texto: string): Promise<WorkspaceFile> {
  const bytes = textToBytes(texto);
  return {
    id, name, kind, bytes, byteLength: bytes.byteLength, sha256: await computeSha256(bytes),
    createdAt: '2026-12-31T10:00:00.000Z', version: 1, origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] }, selectedForContext: false,
  };
}

beforeEach(async () => {
  await registerOclResources();
  await borrarTodasLasCampanas();
});
afterEach(async () => {
  await borrarTodasLasCampanas();
});

test('etanol: geometría 3D, minimizar y energías electrónicas se graban y se repiten tres veces', async () => {
  const criterios = await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z');
  const muestra = await archivo('f_etanol', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
  let campana: { files: WorkspaceFile[]; experimentosEscritos?: string[] } = { files: [criterios, muestra] };

  // Original: tres pasos encadenados (cada uno parte de la salida del anterior, como desde el panel), cada uno grabado.
  let entrada = muestra;
  for (const h of ['geometry_3d', 'minimize', 'electronic'] as const) {
    const r = await ejecutarPaso(h, entrada, { tipo: 'muestra' }, { files: campana.files, ahora: AHORA });
    expect(r.registro.estado).toBe('ok');
    const salida = await archivo(`f_${h}`, r.archivo.nombre, r.archivo.kind, new TextDecoder().decode(r.archivo.bytes));
    salida.origin = { type: 'generated', toolId: h, toolLabel: h, parentFileIds: [entrada.id] };
    campana = await registrarPaso({ files: [...campana.files, salida], experimentosEscritos: campana.experimentosEscritos }, entrada, r.registro, AHORA);
    // los tres encadenan por la salida del paso anterior: `electronic` recibe el .mol minimizado y lee de él su SMILES (arma su propia geometría).
    if (h !== 'electronic') entrada = campana.files.find((f) => f.id === salida.id)!;
  }
  const original = campana.files.find((f) => f.kind === 'experiment')!;
  const exp0 = leerExperimento(new TextDecoder().decode(original.bytes), original.name);
  expect(exp0.pasos.map((p) => [p.herramienta, p.estado])).toEqual([
    ['geometry_3d', 'ok'], ['minimize', 'ok'], ['electronic', 'ok'],
  ]);

  const repeticiones: Array<ReturnType<typeof leerExperimento>> = [];
  for (let k = 1; k <= 3; k++) {
    const r = await repetirExperimento(original, campana, { ahora: `2026-12-31T20:0${k}:00.000Z` });
    campana = r.campana;
    expect(r.detenidoEn).toBeUndefined();
    const e = leerExperimento(new TextDecoder().decode(r.experimento.bytes), r.experimento.name);
    expect(e.origen.tipo).toBe('repeticion');
    expect(e.pasos.map((p) => p.estado)).toEqual(['ok', 'ok', 'ok']);
    expect(e.pasos.map((p) => p.comparacion !== undefined)).toEqual([true, true, true]);
    expect(escritoPorLaApp(r.experimento, campana)).toBe(true);
    repeticiones.push(e);
  }

  // Tabla cruda para la medición (no se afirma nada sobre si los valores coinciden).
  const filas = exp0.pasos.map((p, i) => ({
    paso: i + 1,
    herramienta: p.herramienta,
    comparaciones: repeticiones.map((e) => e.pasos[i].comparacion ?? []),
    original: p.salida?.valores ?? {},
    repeticiones: repeticiones.map((e) => e.pasos[i].salida?.valores ?? {}),
  }));
  await server.commands.writeFile(
    '.vitest/medicion-repeticion.json',
    JSON.stringify(
      {
        navegador: navigator.userAgent,
        motores: MOTORES,
        filas,
        // Texto de cada archivo de salida (original y repeticiones), para comparar a mano qué cambia entre corridas.
        textos: Object.fromEntries(
          campana.files.filter((f) => f.kind === 'mol3d' || f.kind === 'electronic').map((f) => [f.name, new TextDecoder().decode(f.bytes)])
        ),
        hashes: {
          original: exp0.pasos.map((p) => p.salida?.sha256),
          repeticiones: repeticiones.map((e) => e.pasos.map((p) => p.salida?.sha256)),
        },
      },
      null,
      2
    )
  );
}, 180_000);
