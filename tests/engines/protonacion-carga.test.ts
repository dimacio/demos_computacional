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
