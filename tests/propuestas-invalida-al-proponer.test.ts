import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, test } from 'vitest';
import { registerOclResources } from '../src/engines/ocl3d';
import type { WorkspaceFile } from '../src/types/workspace';
import { textToBytes } from '../src/lib/provenance';
import { DEFAULT_CRITERIA_TOML, createCriteriaTomlFile } from '../src/lib/criteria';
import { crearPropuestaIonizacion, despacharPropuestaDelModelo, revalidar } from '../src/lib/propuestas';

// Issue #25: una propuesta de ionización que no coincide con la estructura
// dibujada es inválida desde que se propone (antes quedaba pendiente y la ventana
// de S1 impedía confirmarla). Esperados contados a mano sobre el SMILES:
//   CC(=O)O      ácido acético dibujado NEUTRO (un carboxilo, carga total 0)
//   CC(=O)[O-]   acetato: carboxilo dibujado DESPROTONADO (carga total -1)
//   NCC(=O)O     glicina dibujada neutra: amina NEUTRA y carboxilo NEUTRO
//   [NH3+]CC(=O)[O-]  zwitterión: amina PROTONADA y carboxilo DESPROTONADO
const AHORA = '2026-12-31T20:00:00.000Z';
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

function archivo(id: string, name: string, kind: WorkspaceFile['kind'], texto: string): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id,
    name,
    kind,
    bytes,
    byteLength: bytes.byteLength,
    sha256: sha(bytes),
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: true,
  };
}

async function campana(...ligandos: WorkspaceFile[]): Promise<WorkspaceFile[]> {
  return [await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z'), ...ligandos];
}
const smi = (id: string, smiles: string) => archivo(id, `${id}.smi`, 'smiles', `${smiles}\t${id}\n`);

function proponer(files: WorkspaceFile[], fileId: string, decisions: Record<string, string>) {
  return crearPropuestaIonizacion({ files, fileId, decisions, motivo: 'm', ahora: AHORA });
}

beforeAll(async () => {
  await registerOclResources();
});

describe('inválida desde que se propone cuando no coincide con lo dibujado', () => {
  test('CC(=O)O con carboxilo desprotonado: inválida; la nota nombra el grupo y los dos estados', async () => {
    const files = await campana(smi('acetico', 'CC(=O)O'));
    const p = proponer(files, 'acetico', { acido_carboxilico: 'desprotonado' });
    expect(p.estado).toBe('invalida');
    expect(p.resueltaEn).toBe(AHORA);
    expect(p.notaResolucion).toMatch(/carbox/i);
    expect(p.notaResolucion).toContain('dibujado neutro');
    expect(p.notaResolucion).toContain('desprotonado');
  });

  test('CC(=O)[O-] con carboxilo desprotonado: pendiente', async () => {
    const files = await campana(smi('acetato', 'CC(=O)[O-]'));
    expect(proponer(files, 'acetato', { acido_carboxilico: 'desprotonado' }).estado).toBe('pendiente');
  });

  test('glicina NCC(=O)O propuesta como zwitterión: inválida', async () => {
    const files = await campana(smi('glicina', 'NCC(=O)O'));
    const p = proponer(files, 'glicina', { amina_primaria: 'protonado', acido_carboxilico: 'desprotonado' });
    expect(p.estado).toBe('invalida');
    expect(p.notaResolucion).toContain('dibujado neutro');
  });

  test('[NH3+]CC(=O)[O-] propuesta como zwitterión: pendiente', async () => {
    const files = await campana(smi('zwitter', '[NH3+]CC(=O)[O-]'));
    const p = proponer(files, 'zwitter', { amina_primaria: 'protonado', acido_carboxilico: 'desprotonado' });
    expect(p.estado).toBe('pendiente');
  });

  test('un .mol: se evalúan las dos lecturas (SMILES y molfile); si el molfile dice otra cosa, inválida con el nombre de la lectura', async () => {
    // Átomos del molfile: etilamina (N-C-C, amina primaria neutra); la etiqueta SMILES
    // dice acetato (carboxilo desprotonado). La propuesta coincide con el SMILES y no con el molfile.
    const MOL = `etilamina
  hecho a mano

  3  2  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0
    1.4700    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    2.0000    1.4000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
  1  2  1  0  0  0  0
  2  3  1  0  0  0  0
M  END
> <SMILES>
CC(=O)[O-]

$$$$
`;
    const files = await campana(archivo('mol', 'discordante.mol', 'mol3d', MOL));
    const p = proponer(files, 'mol', { acido_carboxilico: 'desprotonado' });
    expect(p.estado).toBe('invalida');
    expect(p.notaResolucion).toMatch(/minimiz/);
  });

  test('la respuesta al modelo lleva el motivo', async () => {
    const files = await campana(smi('acetico', 'CC(=O)O'));
    const r = despacharPropuestaDelModelo(
      {
        name: 'proponer_ionizacion',
        args: { fileId: 'acetico', decisiones: [{ grupo: 'acido_carboxilico', estado: 'desprotonado' }], motivo: 'a pH 7.4' },
      },
      files,
      AHORA
    )!;
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.respuestaAlModelo).toContain('inválida');
    expect(r.respuestaAlModelo).toContain('dibujado neutro');
    expect(r.respuestaAlModelo).toContain('desprotonado');
  });

  test('revalidar: una propuesta pendiente cuyo archivo se redibujó pasa a inválida', async () => {
    const files = await campana(smi('lig', 'CC(=O)[O-]'));
    const p = proponer(files, 'lig', { acido_carboxilico: 'desprotonado' });
    expect(p.estado).toBe('pendiente');
    expect(revalidar(p, files)).toEqual({ vigente: true });
    const redibujado = await campana(smi('lig', 'CC(=O)O'));
    const v = revalidar(p, redibujado);
    expect(v.vigente).toBe(false);
    if (!v.vigente) expect(v.motivo).toContain('dibujado neutro');
  });
});
