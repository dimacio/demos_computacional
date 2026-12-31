import { expect, test } from 'vitest';
import { cargaImplicadaPorProtonacion } from '../../src/lib/interlocks';
import type { IonizableGroupHit, ProtonationDeclaration } from '../../src/types/workspace';

// Restaurado de 2939505 (tests 1–4 de tests/engines/protonacion-carga.test.ts),
// con la forma actual del grupo detectado (`suggestedState`, `ambiguo`). Lógica
// pura del interlock S1: la carga total que implica el estado declarado, a partir
// del parent neutro. Los valores esperados son aritmética de cargas formales: un
// ácido desprotonado suma −1 por grupo, una base protonada +1, y «neutro» o el
// estado no ionizado suma 0.

function grupo(type: IonizableGroupHit['type'], count = 1): IonizableGroupHit {
  return { type, label: type, count, approxPka: 0, suggestedState: 'neutro', ambiguo: false, note: '' };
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
