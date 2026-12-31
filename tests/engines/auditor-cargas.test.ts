import { expect, test } from 'vitest';
import { auditFileContent, extractChargeModelFromText } from '../../src/lib/provenance';

// El auditor lee la etiqueta de cargas del CONTENIDO (REMARK CHARGE_MODEL) y la
// contrasta con lo que dice el nombre del archivo.
const cuerpo = (modelo: string) =>
  [
    'REMARK  Name = x',
    'REMARK  SMILES = CCC',
    `REMARK  CHARGE_MODEL: ${modelo}`,
    'REMARK  PH_TRABAJO: 7.4',
    'REMARK  PROTONATION_STATE: sin_grupos_ionizables',
    'ROOT',
    'ATOM      1  C   UNL     1       0.000   0.000   0.000  0.00  0.00    +0.001 C ',
    'ENDROOT',
    'TORSDOF 0',
    '',
  ].join('\n');
const bytes = (t: string) => new TextEncoder().encode(t);

test('la etiqueta Gasteiger de la cabecera se lee como Gasteiger', () => {
  expect(extractChargeModelFromText(cuerpo('Gasteiger'))).toBe('Gasteiger');
});

test('un archivo normal (nombre neutro, cabecera Gasteiger) no tiene discrepancias', () => {
  const a = auditFileContent('ligando_base.pdbqt', 'pdbqt', bytes(cuerpo('Gasteiger')));
  expect(a.discrepancies).toEqual([]);
  expect(a.verdict).toBe('acepta');
});

test('nombre «gasteiger» y cabecera Mulliken: discrepancia y rechazo', () => {
  const a = auditFileContent('ejemplo_gasteiger_etiqueta_erronea.pdbqt', 'pdbqt', bytes(cuerpo('Mulliken')));
  expect(a.verdict).toBe('rechaza');
  expect(a.discrepancies.some((d) => d.includes('Mulliken'))).toBe(true);
});
