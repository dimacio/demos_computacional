import { expect, test } from 'vitest';
import { quitarNombreVacioDeOpenBabel } from '../../src/lib/chemistry';

// Open Babel escribe «REMARK  Name = » vacío; el nombre ya va en el encabezado
// del harness. La quita no puede depender de que sea la primera línea.
test('quita «REMARK  Name =» vacío aunque no sea la primera línea', () => {
  const t = 'REMARK  otra cosa\nREMARK  Name = \nREMARK  7 active torsions:\nROOT\n';
  expect(quitarNombreVacioDeOpenBabel(t)).toBe('REMARK  otra cosa\nREMARK  7 active torsions:\nROOT\n');
  expect(quitarNombreVacioDeOpenBabel('REMARK  Name = \r\nROOT\r\n')).toBe('ROOT\r\n');
});

test('no toca un Name con contenido', () => {
  const t = 'REMARK  Name = ibu\nROOT\n';
  expect(quitarNombreVacioDeOpenBabel(t)).toBe(t);
});
