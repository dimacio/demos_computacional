import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Campaign, FileKind, WorkspaceFile } from '../../src/types/workspace';
import { computeSha256, textToBytes } from '../../src/lib/provenance';
import {
  borrarTodasLasCampanas,
  exportCampaignToJson,
  importCampaignFromJson,
  loadAllCampaigns,
  normalizarCampanaCargada,
  saveCampaign,
} from '../../src/lib/storage';

// Hallazgo C-R1 de la re-revisión: la app filtraba los archivos de tipos
// retirados al cargar, pero `updateActiveCampaign` autoguarda en cualquier gesto
// (marcar una casilla, mandar un mensaje, correr una herramienta), así que el
// filtrado terminaba borrándolos de IndexedDB sin que el usuario lo decidiera.
//
// Camino real, en Chromium y con el IndexedDB de verdad: guardar una campaña
// vieja, abrirla, editarla (lo que dispara el autoguardado) y volver a abrirla.
// Los archivos retirados tienen que seguir ahí, byte a byte, sin duplicarse.

const KIND_RETIRADO = 'dlg' as FileKind;

async function archivo(name: string, kind: FileKind, texto: string): Promise<WorkspaceFile> {
  const bytes = textToBytes(texto);
  return {
    id: `f_${name}`,
    name,
    kind,
    bytes,
    byteLength: bytes.byteLength,
    sha256: await computeSha256(bytes),
    createdAt: '2026-12-30T10:00:00.000Z',
    version: 1,
    origin: { type: 'generated', toolLabel: 'Herramienta de la etapa anterior', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: ['Almacenado byte a byte.'], discrepancies: [] },
    selectedForContext: true,
  };
}

/** Campaña tal como la dejó la versión anterior: con un archivo de tipo retirado adentro de `files`. */
async function campanaVieja(id: string, opts: { conManual: boolean }): Promise<Campaign> {
  const files = [
    await archivo('ligando.smi', 'smiles', 'CCO\tetanol\n'),
    await archivo('resultado_viejo.res', KIND_RETIRADO, 'RESULTADO DE LA ETAPA ANTERIOR\nlinea 2\n'),
  ];
  if (opts.conManual) files.push(await archivo('manual_ayuda.html', 'help_manual', '<html></html>'));
  return {
    id,
    name: 'Campaña vieja',
    description: 'Guardada antes del recorte',
    createdAt: '2026-12-30T10:00:00.000Z',
    updatedAt: '2026-12-30T10:00:00.000Z',
    files,
    messages: [],
  };
}

function textoDe(f: WorkspaceFile): string {
  return new TextDecoder().decode(f.bytes);
}

beforeEach(async () => {
  await borrarTodasLasCampanas();
});

afterEach(async () => {
  await borrarTodasLasCampanas();
});

test('el autoguardado de una edición no borra los archivos de tipos retirados', async () => {
  await saveCampaign(await campanaVieja('camp_vieja_1', { conManual: true }));

  // 1. Apertura: los retirados se apartan, no se muestran entre los archivos.
  const primera = await loadAllCampaigns();
  const camp1 = primera.campaigns.find((c) => c.id === 'camp_vieja_1')!;
  expect(camp1.files.map((f) => f.name)).toEqual(['ligando.smi', 'manual_ayuda.html']);
  expect(camp1.archivosRetirados?.map((f) => f.name)).toEqual(['resultado_viejo.res']);
  expect(primera.omittedFiles.map((o) => o.kind)).toEqual([KIND_RETIRADO]);

  // 2. Edición cualquiera: es la forma exacta en que App.tsx rearma la campaña
  //    antes de autoguardar (spread + files nuevos).
  const editada: Campaign = {
    ...camp1,
    updatedAt: new Date().toISOString(),
    files: camp1.files.map((f) => ({ ...f, selectedForContext: false })),
  };
  await saveCampaign(editada);

  // 3. Segunda apertura: el archivo retirado sigue guardado, byte a byte.
  const segunda = await loadAllCampaigns();
  const camp2 = segunda.campaigns.find((c) => c.id === 'camp_vieja_1')!;
  expect(camp2.archivosRetirados).toHaveLength(1);
  expect(camp2.archivosRetirados![0].bytes).toBeInstanceOf(Uint8Array);
  expect(textoDe(camp2.archivosRetirados![0])).toBe('RESULTADO DE LA ETAPA ANTERIOR\nlinea 2\n');
  expect(camp2.archivosRetirados![0].sha256).toBe(camp1.archivosRetirados![0].sha256);
  expect(camp2.files.map((f) => f.name)).toEqual(['ligando.smi', 'manual_ayuda.html']);
});

test('abrir y guardar muchas veces no duplica ni anida los archivos apartados', async () => {
  await saveCampaign(await campanaVieja('camp_vieja_2', { conManual: true }));

  for (let i = 0; i < 3; i++) {
    const { campaigns } = await loadAllCampaigns();
    const c = campaigns.find((x) => x.id === 'camp_vieja_2')!;
    expect(c.archivosRetirados, `vuelta ${i}`).toHaveLength(1);
    await saveCampaign({ ...c, updatedAt: new Date().toISOString() });
  }

  const { campaigns } = await loadAllCampaigns();
  const final = campaigns.find((x) => x.id === 'camp_vieja_2')!;
  expect(final.archivosRetirados).toHaveLength(1);
  expect(final.files.filter((f) => f.name === 'resultado_viejo.res')).toEqual([]);
});

test('el camino de arranque sin manual de ayuda tampoco los pierde', async () => {
  await saveCampaign(await campanaVieja('camp_vieja_3', { conManual: false }));

  const { campaigns } = await loadAllCampaigns();
  const c = campaigns.find((x) => x.id === 'camp_vieja_3')!;
  expect(c.files.some((f) => f.kind === 'help_manual')).toBe(false);

  // App.tsx agrega el manual y guarda: exactamente este objeto.
  const hidratada: Campaign = {
    ...c,
    files: [...c.files, await archivo('manual_ayuda.html', 'help_manual', '<html></html>')],
  };
  await saveCampaign(hidratada);

  const { campaigns: despues } = await loadAllCampaigns();
  const c2 = despues.find((x) => x.id === 'camp_vieja_3')!;
  expect(c2.archivosRetirados).toHaveLength(1);
  expect(textoDe(c2.archivosRetirados![0])).toBe('RESULTADO DE LA ETAPA ANTERIOR\nlinea 2\n');
});

test('exportar e importar conserva los archivos apartados, sin mostrarlos', async () => {
  await saveCampaign(await campanaVieja('camp_vieja_4', { conManual: true }));
  const { campaigns } = await loadAllCampaigns();
  const c = campaigns.find((x) => x.id === 'camp_vieja_4')!;

  const json = exportCampaignToJson(c);
  const { campaign: importada, omittedFiles } = await importCampaignFromJson(json);

  expect(importada.files.map((f) => f.name)).toEqual(['ligando.smi', 'manual_ayuda.html']);
  expect(importada.archivosRetirados).toHaveLength(1);
  expect(textoDe(importada.archivosRetirados![0])).toBe('RESULTADO DE LA ETAPA ANTERIOR\nlinea 2\n');
  expect(omittedFiles.map((o) => o.name)).toEqual(['resultado_viejo.res']);

  // Y la vuelta completa: guardar lo importado y reabrirlo.
  await saveCampaign(importada);
  const { campaigns: tras } = await loadAllCampaigns();
  const reabierta = tras.find((x) => x.id === importada.id)!;
  expect(reabierta.archivosRetirados).toHaveLength(1);
  expect(textoDe(reabierta.archivosRetirados![0])).toBe('RESULTADO DE LA ETAPA ANTERIOR\nlinea 2\n');
});

test('guardar una campaña sin el campo no borra lo que ya estaba apartado', async () => {
  // Red de seguridad: si alguna rama futura rearma la campaña desde cero y pierde
  // el campo, el guardado no tiene que llevarse puestos los archivos apartados.
  await saveCampaign(await campanaVieja('camp_vieja_6', { conManual: true }));
  const { campaigns } = await loadAllCampaigns();
  const c = campaigns.find((x) => x.id === 'camp_vieja_6')!;
  expect(c.archivosRetirados).toHaveLength(1);

  const sinCampo: Campaign = { ...c };
  delete sinCampo.archivosRetirados;
  await saveCampaign(sinCampo);

  const { campaigns: despues } = await loadAllCampaigns();
  const c2 = despues.find((x) => x.id === 'camp_vieja_6')!;
  expect(c2.archivosRetirados).toHaveLength(1);
  expect(textoDe(c2.archivosRetirados![0])).toBe('RESULTADO DE LA ETAPA ANTERIOR\nlinea 2\n');
});

test('normalizarCampanaCargada no vuelve a apartar lo ya apartado', async () => {
  const c = await campanaVieja('camp_vieja_5', { conManual: true });
  const unaVez = normalizarCampanaCargada(c);
  const dosVeces = normalizarCampanaCargada(unaVez.campaign);
  expect(unaVez.campaign.archivosRetirados).toHaveLength(1);
  expect(dosVeces.campaign.archivosRetirados).toHaveLength(1);
  expect(dosVeces.omitidos).toEqual([]); // la segunda pasada no reporta nada nuevo
});

test('harness (I-019): el archivo de criterios de la etapa anterior queda apartado y la campaña recibe el nuevo', async () => {
  const { asegurarArchivosBase } = await import('../../src/lib/campanaBase');
  const { DEFAULT_CRITERIA_FILENAME, NOMBRE_CRITERIOS_ETAPA_ANTERIOR } = await import('../../src/lib/criteria');
  const viejoTexto = '[pose]\nvalor_de_la_etapa_anterior = 1.0\n';
  const vieja: Campaign = {
    id: 'camp_vieja_criterios',
    name: 'Campaña vieja con criterios',
    description: '',
    createdAt: '2026-12-30T10:00:00.000Z',
    updatedAt: '2026-12-30T10:00:00.000Z',
    files: [
      await archivo(NOMBRE_CRITERIOS_ETAPA_ANTERIOR, 'criteria', viejoTexto),
      await archivo('ligando.smi', 'smiles', 'CCO\tetanol\n'),
      await archivo('manual_ayuda.html', 'help_manual', '<html></html>'),
    ],
    messages: [],
  };
  await saveCampaign(vieja);

  // Arranque de la app: carga (aparta) + asegurarArchivosBase (agrega el nuevo) + guarda.
  const primera = await loadAllCampaigns();
  const c1 = primera.campaigns.find((c) => c.id === vieja.id)!;
  expect(c1.archivosRetirados?.map((f) => f.name)).toEqual([NOMBRE_CRITERIOS_ETAPA_ANTERIOR]);
  const { campaign: hidratada, cambiada } = await asegurarArchivosBase(c1);
  expect(cambiada).toBe(true);
  await saveCampaign(hidratada);

  // Autoguardado de una edición y reapertura.
  await saveCampaign({ ...hidratada, files: hidratada.files.map((f) => ({ ...f, selectedForContext: false })) });
  const segunda = await loadAllCampaigns();
  const c2 = segunda.campaigns.find((c) => c.id === vieja.id)!;
  expect(c2.files.filter((f) => f.kind === 'criteria').map((f) => f.name)).toEqual([DEFAULT_CRITERIA_FILENAME]);
  expect(c2.archivosRetirados).toHaveLength(1);
  expect(textoDe(c2.archivosRetirados![0])).toBe(viejoTexto);
  expect(segunda.omittedFiles).toEqual([]); // ya estaba apartado: no es novedad
  // La segunda hidratación no agrega otro.
  expect((await asegurarArchivosBase(c2)).cambiada).toBe(false);
});

test('M1: un archivo apartado que vuelve a llegar en files no queda guardado en los dos lados', async () => {
  const { NOMBRE_CRITERIOS_ETAPA_ANTERIOR } = await import('../../src/lib/criteria');
  const viejo = await archivo(NOMBRE_CRITERIOS_ETAPA_ANTERIOR, 'criteria', '[x]\n');
  // Así quedaba tras subir en la sesión un archivo con ese nombre y autoguardar dos veces.
  await saveCampaign({ ...(await campanaVieja('camp_dup', { conManual: true })), files: [viejo] });
  await saveCampaign({ ...(await campanaVieja('camp_dup', { conManual: true })), files: [viejo], archivosRetirados: [viejo] });
  const { campaigns } = await loadAllCampaigns();
  const c = campaigns.find((x) => x.id === 'camp_dup')!;
  expect(c.files.map((f) => f.name)).toEqual([]);
  expect(c.archivosRetirados?.map((f) => f.name)).toEqual([NOMBRE_CRITERIOS_ETAPA_ANTERIOR]);
});

test('I4: al cargar de IndexedDB se re-audita por contenido', async () => {
  const mol = ['x', '  OpenChemLib 3D', '', '  1  0  0  0  0  0  0  0  0  0999 V2000',
    '    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0', 'M  END', '> <METHOD>', 'MMFF94', '', '$$$$', ''].join('\n');
  const f = await archivo('x_conf3d.mol', 'mol3d', mol); // auditoría guardada: acepta
  await saveCampaign({ ...(await campanaVieja('camp_reaudit', { conManual: true })), files: [f] });
  const { campaigns } = await loadAllCampaigns();
  const c = campaigns.find((x) => x.id === 'camp_reaudit')!;
  expect(c.files[0].audit.verdict).not.toBe('acepta');
  expect(c.files[0].audit.discrepancies.join(' ')).toMatch(/no gobernada/i);
});
