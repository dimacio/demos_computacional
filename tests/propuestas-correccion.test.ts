import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { registerOclResources } from '../src/engines/ocl3d';
import type { Campaign, WorkspaceFile } from '../src/types/workspace';
import { textToBytes } from '../src/lib/provenance';
import { DEFAULT_CRITERIA_TOML, createCriteriaTomlFile } from '../src/lib/criteria';
import { construirDeclaracion, detectIonizableGroups } from '../src/lib/interlocks';
import { crearPropuestaCriterio, crearPropuestaIonizacion, despacharPropuestaDelModelo } from '../src/lib/propuestas';
import { aceptarDesdePanel, aplicarDecisionACampana, confirmarDesdeVentana, rechazarDesdePanel } from '../src/lib/propuestasUi';

// Ronda de corrección de la revisión final de la rama ia-propone (issue #23).
// Esperados escritos a mano; SHA-256 con node:crypto.

const RAIZ = join(import.meta.dirname, '..');
const AHORA = '2026-12-31T18:00:00.000Z';
const DESPUES = '2026-12-31T18:05:00.000Z';
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

function archivo(id: string, name: string, texto: string): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id,
    name,
    kind: 'smiles',
    bytes,
    byteLength: bytes.byteLength,
    sha256: sha(texto),
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: true,
  };
}

async function campana(): Promise<WorkspaceFile[]> {
  return [
    await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z'),
    archivo('f_acetico', 'acetico.smi', 'CC(=O)O\tacetico\n'),
    archivo('f_acetato', 'acetato.smi', 'CC(=O)[O-]\tacetato\n'),
  ];
}

beforeAll(async () => {
  await registerOclResources();
});

describe('Importante 1: la decisión que gana es la primera; la otra no guarda nada y lo dice', () => {
  test('rechazo guardado y después una aceptación sobre la misma base: guardado=false, la campaña no cambia', async () => {
    const files = await campana();
    const p = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA });
    const c0: Campaign = { id: 'c', name: 'c', description: '', createdAt: AHORA, updatedAt: AHORA, files, messages: [], propuestas: [p] };
    const rech = rechazarDesdePanel(p, 'no', DESPUES);
    if (!rech.ok) throw new Error(rech.error);
    const r1 = aplicarDecisionACampana(c0, files, { files, propuesta: rech.propuesta });
    expect(r1.guardado).toBe(true);
    expect(r1.campaign.propuestas![0].estado).toBe('rechazada');

    const acep = await aceptarDesdePanel(p, files, '', DESPUES);
    const r2 = aplicarDecisionACampana(r1.campaign, files, acep);
    expect(r2.guardado).toBe(false);
    expect(r2.motivo).toMatch(/ya estaba resuelta|rechazada/);
    expect(r2.campaign).toBe(r1.campaign);
    expect(r2.campaign.files[0].sha256).toBe(sha(DEFAULT_CRITERIA_TOML));
  });

  test('el archivo tocado cambió desde la base: guardado=false con motivo', async () => {
    const files = await campana();
    const p = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA });
    const acep = await aceptarDesdePanel(p, files, '', DESPUES);
    const otro = { ...files[0], sha256: 'f'.repeat(64) };
    const c0: Campaign = { id: 'c', name: 'c', description: '', createdAt: AHORA, updatedAt: AHORA, files: [otro, ...files.slice(1)], messages: [], propuestas: [p] };
    const r = aplicarDecisionACampana(c0, files, acep);
    expect(r.guardado).toBe(false);
    expect(r.motivo).toMatch(/cambió/);
  });
});

describe('Importante 2: README «Qué es»', () => {
  const readme = readFileSync(join(RAIZ, 'README.md'), 'utf8');
  const ini = readme.indexOf('## Qué es');
  const fin = readme.indexOf('\n## ', ini + 1);
  const seccion = readme.slice(ini, fin);

  test('control: la sección existe', () => {
    expect(ini).toBeGreaterThanOrEqual(0);
    expect(fin).toBeGreaterThan(ini);
  });

  test('no dice que lo rechazado «no se cita» sin la salvedad de que es una regla impuesta al modelo', () => {
    if (/no se cita/i.test(seccion)) {
      expect(seccion).toMatch(/regla impuesta al modelo, no un bloqueo en código/);
    }
    expect(seccion).toContain('el prompt le exige declararlas antes de citar; esto es una regla impuesta al modelo, no un bloqueo en código.');
    expect(seccion).toContain('Si la ionización no está declarada ni omitida con constancia, o el cálculo no converge, no hay número.');
  });
});

describe('(a) segunda defensa: no se guarda una declaración que S1 bloquearía', () => {
  test('CC(=O)O con desprotonado: no se guarda, la propuesta sigue pendiente y se devuelve el motivo', async () => {
    const files = await campana();
    const p = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA });
    const grupos = detectIonizableGroups('CC(=O)O', 7.4, { pkaMin: 6.0, pkaMax: 10.0 });
    const decl = construirDeclaracion({ ph: 7.4, grupos, decisiones: { acido_carboxilico: 'desprotonado' }, ahora: DESPUES });
    const r = confirmarDesdeVentana(p, files, decl, '', DESPUES);
    expect(r.files).toBe(files);
    expect(r.propuesta).toBe(p);
    expect(r.propuesta.estado).toBe('pendiente');
    expect(r.motivo).toBeTruthy();
  });

  test('control: acetato dibujado y declarado desprotonado (lo propuesto) sí se guarda, sin modificación', async () => {
    const files = await campana();
    const p = crearPropuestaIonizacion({ files, fileId: 'f_acetato', decisions: { acido_carboxilico: 'desprotonado' }, motivo: 'm', ahora: AHORA });
    expect(p.estado).toBe('pendiente');
    const grupos = detectIonizableGroups('CC(=O)[O-]', 7.4, { pkaMin: 6.0, pkaMax: 10.0 });
    const decl = construirDeclaracion({ ph: 7.4, grupos, decisiones: { acido_carboxilico: 'desprotonado' }, ahora: DESPUES });
    const r = confirmarDesdeVentana(p, files, decl, '', DESPUES);
    expect(r.motivo).toBeUndefined();
    expect(r.propuesta.estado).toBe('aceptada');
    expect((r.files.find((f) => f.id === 'f_acetato')!.lineageNotes ?? []).join('\n')).not.toContain('(modificada por el usuario)');
  });
});

describe('(c) y (d): omitir dentro de decisiones; tope en fileId y grupo', () => {
  test('una clave omitir dentro de un elemento de decisiones invalida', async () => {
    const r = despacharPropuestaDelModelo(
      { name: 'proponer_ionizacion', args: { fileId: 'f_acetico', decisiones: [{ grupo: 'acido_carboxilico', estado: 'neutro', omitir: true }], motivo: 'm' } },
      await campana(),
      AHORA
    )!;
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.propuesta.notaResolucion).toContain('la IA no puede proponer omitir (campo recibido: omitir)');
  });

  test('fileId de 4001 caracteres: inválida, nombra el campo', async () => {
    const r = despacharPropuestaDelModelo(
      { name: 'proponer_ionizacion', args: { fileId: 'x'.repeat(4001), decisiones: [{ grupo: 'acido_carboxilico', estado: 'neutro' }], motivo: 'm' } },
      await campana(),
      AHORA
    )!;
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.propuesta.notaResolucion).toContain('«fileId»');
    expect(r.propuesta.notaResolucion).toContain('4001 caracteres');
    if (r.propuesta.tipo !== 'ionizacion') throw new Error('tipo');
    expect(r.propuesta.fileId.length).toBe(4000);
  });

  test('grupo de 4001 caracteres: inválida, nombra el campo', async () => {
    const r = despacharPropuestaDelModelo(
      { name: 'proponer_ionizacion', args: { fileId: 'f_acetico', decisiones: [{ grupo: 'g'.repeat(4001), estado: 'neutro' }], motivo: 'm' } },
      await campana(),
      AHORA
    )!;
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.propuesta.notaResolucion).toContain('«grupo»');
    expect(r.propuesta.notaResolucion).toContain('4001 caracteres');
  });
});
