import { describe, expect, test } from 'vitest';
import { FileKind, WorkspaceFile } from '../src/types/workspace';
import { computeSha256, textToBytes, bytesToBase64 } from '../src/lib/provenance';
import {
  KINDS_VIGENTES,
  filtrarArchivosDeTiposRetirados,
  importCampaignFromJson,
} from '../src/lib/storage';

// Hallazgo I5 de la revisión: una campaña guardada antes del recorte (issue #19)
// trae archivos de tipos que ya no existen. Al abrirla, `KIND_LABELS[f.kind]` era
// undefined y la interfaz rompía al filtrar o al listar. Se filtran y se le avisa
// al usuario. Este archivo tiene que nombrar esos tipos retirados: son el dato de
// entrada de la regresión. Vive en `tests/`, fuera del barrido de ausencia.

async function archivo(name: string, kind: string, texto = 'contenido\n'): Promise<WorkspaceFile> {
  const bytes = textToBytes(texto);
  return {
    id: `f_${name}`,
    name,
    kind: kind as FileKind,
    bytes,
    byteLength: bytes.byteLength,
    sha256: await computeSha256(bytes),
    createdAt: '2026-12-30T10:00:00.000Z',
    version: 1,
    origin: { type: 'generated', toolId: 'docking', toolLabel: 'Dockear', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: true,
  };
}

describe('campañas viejas: tipos de archivo retirados', () => {
  test('los tipos vigentes son exactamente los que la app sabe mostrar', () => {
    expect([...KINDS_VIGENTES].sort()).toEqual(
      ['descriptors', 'electronic', 'help_manual', 'mindmap', 'mol3d', 'notebook_doc', 'raw', 'smiles'].sort()
    );
  });

  test('filtra los archivos de tipos retirados y dice cuántos y de qué tipo', async () => {
    const files = [
      await archivo('ligando.smi', 'smiles'),
      await archivo('docking_activo.dlg', 'dlg'),
      await archivo('ligando.pdbqt', 'pdbqt'),
      await archivo('caja_sitio_activo.json', 'box'),
      await archivo('receptor.pdb', 'pdb'),
      await archivo('criterios_campana.toml', 'criteria'),
      await archivo('ligando_conf3d.mol', 'mol3d'),
    ];
    const res = filtrarArchivosDeTiposRetirados(files);
    expect(res.files.map((f) => f.name)).toEqual(['ligando.smi', 'ligando_conf3d.mol']);
    expect(res.omitidos).toHaveLength(5);
    expect(res.omitidos.map((o) => o.kind).sort()).toEqual(['box', 'criteria', 'dlg', 'pdb', 'pdbqt']);
    expect(res.omitidos.map((o) => o.name)).toContain('docking_activo.dlg');
  });

  test('una campaña sin archivos retirados no pierde nada ni reporta omitidos', async () => {
    const files = [await archivo('ligando.smi', 'smiles')];
    const res = filtrarArchivosDeTiposRetirados(files);
    expect(res.files).toHaveLength(1);
    expect(res.omitidos).toEqual([]);
  });

  test('importar un .ligando.json viejo deja fuera los archivos retirados y los informa', async () => {
    const viejos = [
      await archivo('ligando.smi', 'smiles'),
      await archivo('docking_activo.dlg', 'dlg'),
      await archivo('ligando.pdbqt', 'pdbqt'),
    ];
    const paquete = JSON.stringify({
      name: 'Campaña vieja',
      description: 'Exportada antes del recorte',
      createdAt: '2026-12-30T10:00:00.000Z',
      files: viejos.map(({ bytes, ...resto }) => ({ ...resto, bytesBase64: bytesToBase64(bytes) })),
      messages: [],
    });

    const res = await importCampaignFromJson(paquete);
    expect(res.campaign.files.map((f) => f.name)).toEqual(['ligando.smi']);
    expect(res.omittedFiles.map((o) => o.name).sort()).toEqual(['docking_activo.dlg', 'ligando.pdbqt']);
    expect(res.verifiedCount, 'el hash se verifica sólo sobre lo que entra').toBe(1);
  });
});
