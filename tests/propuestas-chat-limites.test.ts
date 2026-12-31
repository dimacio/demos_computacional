import { beforeAll, describe, expect, test } from 'vitest';
import { registerOclResources } from '../src/engines/ocl3d';
import type { WorkspaceFile } from '../src/types/workspace';
import { textToBytes } from '../src/lib/provenance';
import { DEFAULT_CRITERIA_TOML, createCriteriaTomlFile } from '../src/lib/criteria';
import { despacharPropuestaDelModelo, trazaDePropuesta } from '../src/lib/propuestas';

// Hallazgos menores de la revisión de la tarea 2 (issue #23):
// (a) cualquier clave de los argumentos que contenga «omit» o «bypass» invalida
//     la propuesta, aunque las decisiones sean válidas;
// (b) tope de 4000 caracteres por campo de texto libre;
// (c) la traza del chat de una propuesta inválida no dice «ok».
// Los esperados (4000, los nombres de campo, las longitudes) están escritos a mano.

const AHORA = '2026-12-31T17:00:00.000Z';
const TOPE = 4000;

function smi(name: string, smiles: string): WorkspaceFile {
  const bytes = textToBytes(`${smiles}\t${name}\n`);
  return {
    id: `f_${name}`,
    name: `${name}.smi`,
    kind: 'smiles',
    bytes,
    byteLength: bytes.byteLength,
    sha256: 'x'.repeat(64),
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: true,
  };
}

async function campana(): Promise<WorkspaceFile[]> {
  return [await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z'), smi('acetico', 'CC(=O)O')];
}

beforeAll(async () => {
  await registerOclResources();
});

const decisionesValidas = [{ grupo: 'acido_carboxilico', estado: 'neutro' }];

describe('(a) la IA no puede proponer omitir, ni con un campo extra', () => {
  test('control: con decisiones válidas y sin campo extra, la propuesta queda pendiente', async () => {
    const r = despacharPropuestaDelModelo(
      { name: 'proponer_ionizacion', args: { fileId: 'f_acetico', decisiones: decisionesValidas, motivo: 'm' } },
      await campana(),
      AHORA
    )!;
    expect(r.propuesta.estado).toBe('pendiente');
  });

  test('decisiones válidas + omitir: true → inválida con la nota que nombra el campo', async () => {
    const r = despacharPropuestaDelModelo(
      { name: 'proponer_ionizacion', args: { fileId: 'f_acetico', decisiones: decisionesValidas, omitir: true, motivo: 'm' } },
      await campana(),
      AHORA
    )!;
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.propuesta.notaResolucion).toContain('la IA no puede proponer omitir (campo recibido: omitir)');
    expect(r.respuestaAlModelo).toContain('la IA no puede proponer omitir (campo recibido: omitir)');
  });

  test('bypass: true y motivoOmision: «x» → inválida, nombra los dos campos', async () => {
    const r = despacharPropuestaDelModelo(
      {
        name: 'proponer_ionizacion',
        args: { fileId: 'f_acetico', decisiones: decisionesValidas, bypass: true, motivoOmision: 'x', motivo: 'm' },
      },
      await campana(),
      AHORA
    )!;
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.propuesta.notaResolucion).toContain('la IA no puede proponer omitir (campo recibido: bypass)');
    expect(r.propuesta.notaResolucion).toContain('la IA no puede proponer omitir (campo recibido: motivoOmision)');
  });

  test('sin distinguir mayúsculas y en las otras dos funciones', async () => {
    const files = await campana();
    const casos = [
      { name: 'proponer_criterio', args: { clave: 'ionizacion.pH', valor: 6.5, motivo: 'm', OMITIRControl: 1 } },
      { name: 'proponer_regla', args: { titulo: 't', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', ByPass: 'si' } },
    ];
    for (const c of casos) {
      const r = despacharPropuestaDelModelo(c, files, AHORA)!;
      expect(r.propuesta.estado, c.name).toBe('invalida');
      expect(r.propuesta.notaResolucion, c.name).toMatch(/la IA no puede proponer omitir \(campo recibido: (OMITIRControl|ByPass)\)/);
    }
  });
});

describe('(b) tope de 4000 caracteres por campo de texto libre', () => {
  const largo = 'a'.repeat(TOPE + 1);

  test('control: exactamente 4000 caracteres no invalida', async () => {
    const r = despacharPropuestaDelModelo(
      { name: 'proponer_regla', args: { titulo: 't', queControlar: 'q'.repeat(TOPE), errorQueEvita: 'e', motivo: 'm' } },
      await campana(),
      AHORA
    )!;
    expect(r.propuesta.estado).toBe('pendiente');
  });

  test('regla: cada campo de texto con 4001 caracteres → inválida, nombra el campo y la cantidad; se guarda recortado', async () => {
    const files = await campana();
    for (const campo of ['titulo', 'queControlar', 'errorQueEvita', 'motivo'] as const) {
      const args: Record<string, unknown> = { titulo: 't', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', [campo]: largo };
      const r = despacharPropuestaDelModelo({ name: 'proponer_regla', args }, files, AHORA)!;
      expect(r.propuesta.estado, campo).toBe('invalida');
      expect(r.propuesta.notaResolucion, campo).toContain(`«${campo}»`);
      expect(r.propuesta.notaResolucion, campo).toContain('4001 caracteres');
      if (r.propuesta.tipo !== 'regla') throw new Error('tipo');
      const guardado = campo === 'motivo' ? r.propuesta.motivo : r.propuesta[campo];
      expect(guardado.length, campo).toBe(TOPE);
    }
  });

  test('criterio: clave y valor larguísimos → inválida, nombra el campo; se guarda recortado', async () => {
    const files = await campana();
    const r = despacharPropuestaDelModelo({ name: 'proponer_criterio', args: { clave: largo, valor: 6.5, motivo: 'm' } }, files, AHORA)!;
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.propuesta.notaResolucion).toContain('«clave»');
    expect(r.propuesta.notaResolucion).toContain('4001 caracteres');
    if (r.propuesta.tipo !== 'criterio') throw new Error('tipo');
    expect(r.propuesta.clave.length).toBe(TOPE);

    const v = '1'.repeat(TOPE + 5);
    const r2 = despacharPropuestaDelModelo({ name: 'proponer_criterio', args: { clave: 'ionizacion.pH', valor: v, motivo: 'm' } }, files, AHORA)!;
    expect(r2.propuesta.estado).toBe('invalida');
    expect(r2.propuesta.notaResolucion).toContain('«valor»');
    expect(r2.propuesta.notaResolucion).toContain('4005 caracteres');
    if (r2.propuesta.tipo !== 'criterio') throw new Error('tipo');
    expect(r2.propuesta.valorPropuesto.length).toBe(TOPE);
  });

  test('ionización: motivo de 4001 → inválida aunque las decisiones sean válidas; motivo recortado', async () => {
    const r = despacharPropuestaDelModelo(
      { name: 'proponer_ionizacion', args: { fileId: 'f_acetico', decisiones: decisionesValidas, motivo: largo } },
      await campana(),
      AHORA
    )!;
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.propuesta.notaResolucion).toContain('«motivo»');
    expect(r.propuesta.notaResolucion).toContain('4001 caracteres');
    expect(r.propuesta.motivo.length).toBe(TOPE);
  });
});

describe('(c) traza del chat', () => {
  test('una propuesta inválida no figura como «ok»; una pendiente sí', async () => {
    const files = await campana();
    const mala = despacharPropuestaDelModelo({ name: 'proponer_criterio', args: { clave: 'x.y', valor: 1, motivo: 'm' } }, files, AHORA)!;
    const buena = despacharPropuestaDelModelo({ name: 'proponer_criterio', args: { clave: 'ionizacion.pH', valor: 6.5, motivo: 'm' } }, files, AHORA)!;
    const tm = trazaDePropuesta('proponer_criterio', mala);
    const tb = trazaDePropuesta('proponer_criterio', buena);
    expect(tm.status).toBe('error');
    expect(tm.summary).toBe(mala.respuestaAlModelo);
    expect(tm.toolName).toBe('proponer_criterio');
    expect(tb.status).toBe('ok');
  });
});
