import { afterEach, expect, test, vi } from 'vitest';
import original from '../src/data/referencia/paracetamol-granberg1999.json';

// S8 con un dato empaquetado incompleto: el lector de los conjuntos corre al
// cargar el módulo y lo rechaza nombrando el conjunto y el campo; como todo lo
// que ordena (y la app) importa ese módulo, la app no carga. Se prueba
// reemplazando el JSON por una copia a la que le falta la forma sólida.

afterEach(() => {
  vi.doUnmock('../src/data/referencia/paracetamol-granberg1999.json');
  vi.resetModules();
});

test('un conjunto sin forma sólida: el módulo de referencia no se carga y el error nombra conjunto y campo', async () => {
  const { formaSolida: _, ...sinForma } = original as Record<string, unknown>;
  vi.resetModules();
  vi.doMock('../src/data/referencia/paracetamol-granberg1999.json', () => ({ default: sinForma }));
  await expect(import('../src/lib/solvatacion/referencia')).rejects.toThrowError(/paracetamol-granberg1999.*formaSolida/);
});
