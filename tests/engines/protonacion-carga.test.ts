import { expect, test } from 'vitest';
import { cargaImplicadaPorProtonacion, compararProtonacionConCarga } from '../../src/lib/interlocks';
import type { IonizableGroupHit, ProtonationDeclaration } from '../../src/types/workspace';

// Lógica pura del Interlock #1: la carga total que implica el estado de
// protonación declarado (a partir de la carga del parent neutro) se compara con
// la que dio Open Babel. Los valores esperados son aritmética de cargas
// formales: un ácido desprotonado suma −1 por grupo, una base protonada +1, y
// «neutro» o el estado no ionizado suma 0. Tolerancia de la comparación: 0,5 e
// (la carga del PDBQT es una suma de cargas parciales con 3 decimales; la
// carga implicada es un entero).

function grupo(type: IonizableGroupHit['type'], count = 1): IonizableGroupHit {
  return { type, label: type, count, approxPka: 0, suggestedStateAt74: 'neutro', note: '' };
}

function declaracion(
  grupos: IonizableGroupHit[],
  decisions: ProtonationDeclaration['decisions'],
): ProtonationDeclaration {
  return { ph: 7.4, groupsDetected: grupos, decisions, declared: true, declaredAt: '2026-12-31T00:00:00.000Z' };
}

test('ácido carboxílico desprotonado implica −1; protonado y neutro implican 0', () => {
  const g = [grupo('acido_carboxilico')];
  expect(cargaImplicadaPorProtonacion(declaracion(g, { acido_carboxilico: 'desprotonado' }))).toBe(-1);
  expect(cargaImplicadaPorProtonacion(declaracion(g, { acido_carboxilico: 'protonado' }))).toBe(0);
  expect(cargaImplicadaPorProtonacion(declaracion(g, { acido_carboxilico: 'neutro' }))).toBe(0);
});

test('amina protonada implica +1 por grupo; dos grupos suman', () => {
  const g = [grupo('amina_primaria', 2), grupo('acido_carboxilico')];
  const d = declaracion(g, { amina_primaria: 'protonado', acido_carboxilico: 'desprotonado' });
  expect(cargaImplicadaPorProtonacion(d)).toBe(1); // +2 −1
});

test('sin decisión para un grupo detectado: la carga implicada no se puede calcular', () => {
  const g = [grupo('acido_carboxilico')];
  expect(cargaImplicadaPorProtonacion(declaracion(g, {}))).toBeNull();
});

test('declaración no declarada o con bypass: no implica ninguna carga', () => {
  const d = { ...declaracion([grupo('acido_carboxilico')], {}), declared: false, bypassed: true };
  expect(cargaImplicadaPorProtonacion(d)).toBeNull();
});

test('coinciden: sin discrepancia', () => {
  const d = declaracion([grupo('acido_carboxilico')], { acido_carboxilico: 'desprotonado' });
  expect(compararProtonacionConCarga(d, -1.001, 0)).toEqual({ estado: 'coincide', cargaImplicada: -1 });
});

test('no coinciden: discrepancia con ambos valores, ninguno corregido', () => {
  const d = declaracion([grupo('acido_carboxilico')], { acido_carboxilico: 'desprotonado' });
  const r = compararProtonacionConCarga(d, 0.001, 0);
  expect(r.estado).toBe('discrepa');
  if (r.estado !== 'discrepa') return;
  expect(r.cargaImplicada).toBe(-1);
  expect(r.mensaje).toContain('−1');
  expect(r.mensaje).toContain('0,001');
});

test('el parent ya cargado: no se compara (la base no es neutra) y se dice', () => {
  const d = declaracion([grupo('acido_carboxilico')], { acido_carboxilico: 'desprotonado' });
  const r = compararProtonacionConCarga(d, -1.0, -1);
  expect(r.estado).toBe('no_comparable');
});

// ---- La discrepancia tiene que sobrevivir a una re-auditoría ----
// App.tsx re-audita todos los archivos (auditFileContent sobre sus bytes) cada
// vez que se agrega una caja. Por eso la discrepancia no puede vivir sólo en
// `wf.audit`: va escrita en el propio archivo como `REMARK PROTONATION_CHARGE_CHECK`
// y el auditor la lee del contenido.
import { auditFileContent } from '../../src/lib/provenance';
import { agregarRemarkCargaProtonacion } from '../../src/lib/interlocks';

const PDBQT_BASE = [
  'REMARK  Name = x',
  'REMARK  SMILES = CCC(=O)O',
  'REMARK  CHARGE_MODEL: OpenBabel-percibidas',
  'REMARK  PH_TRABAJO: 7.4',
  'REMARK  PROTONATION_STATE: acido_carboxilico=desprotonado',
  'ROOT',
  'ATOM      1  C   UNL     1       0.000   0.000   0.000  0.00  0.00    +0.001 C ',
  'ENDROOT',
  'TORSDOF 0',
  '',
].join('\n');

test('la discrepancia de protonación se deriva del archivo: sobrevive a re-auditar', () => {
  const d = declaracion([grupo('acido_carboxilico')], { acido_carboxilico: 'desprotonado' });
  const cmp = compararProtonacionConCarga(d, 0.001, 0);
  const texto = agregarRemarkCargaProtonacion(PDBQT_BASE, cmp, d.ph, 0.001);
  const bytes = new TextEncoder().encode(texto);
  for (let vez = 0; vez < 2; vez++) {
    const audit = auditFileContent('x.pdbqt', 'pdbqt', bytes);
    expect(audit.verdict).toBe('rechaza');
    expect(audit.discrepancies.some((m) => m.includes('Discrepancia de protonación') && m.includes('−1') && m.includes('0,001'))).toBe(true);
  }
});

test('sin discrepancia el archivo no cambia y el auditor no inventa nada', () => {
  const d = declaracion([grupo('acido_carboxilico')], { acido_carboxilico: 'desprotonado' });
  const cmp = compararProtonacionConCarga(d, -1.001, 0);
  expect(agregarRemarkCargaProtonacion(PDBQT_BASE, cmp, d.ph, -1.001)).toBe(PDBQT_BASE);
  expect(auditFileContent('x.pdbqt', 'pdbqt', new TextEncoder().encode(PDBQT_BASE)).discrepancies).toEqual([]);
});

test('no comparable: queda como hallazgo derivado del archivo, sin rechazar', () => {
  const d = declaracion([grupo('acido_carboxilico')], { acido_carboxilico: 'desprotonado' });
  const cmp = compararProtonacionConCarga(d, -1.0, -1);
  const texto = agregarRemarkCargaProtonacion(PDBQT_BASE, cmp, d.ph, -1.0);
  const audit = auditFileContent('x.pdbqt', 'pdbqt', new TextEncoder().encode(texto));
  expect(audit.discrepancies).toEqual([]);
  expect(audit.findings.some((f) => f.includes('no se contrastó con la protonación'))).toBe(true);
});
