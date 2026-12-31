import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';

// Enfoque anti-autoescaneo: se escanean sólo `src/` y `server.ts`; este archivo
// vive en `tests/`, que queda fuera del barrido, así que puede contener las
// cadenas prohibidas como datos sin dispararse a sí mismo.
const RAIZ = join(import.meta.dirname, '..');
const PROHIBIDAS = [
  'proxy local',
  'Motor compatible',
  'MMFF94_steepest_descent_140_steps',
  'LigandoLab3D',
  'CC(=O)Nc1ccc(O)cc1', // paracetamol usado como molécula de relleno
  'cargas Gasteiger', // el PDBQT lleva cargas de Open Babel («OpenBabel-percibidas»), no el modelo Gasteiger a secas
];
// Límite del filtro: sólo se leen estas extensiones (hoy `src/` tiene .ts, .tsx
// y .css). Un archivo futuro con otra extensión (.svg, .mjs, ...) quedaría
// FUERA del escaneo; si aparece uno, hay que agregarlo acá.
const EXTENSIONES_TEXTO = /\.(ts|tsx|js|jsx|css|html|json|md)$/;
// Cantidad de hallazgos de la línea de base (ver inventario de la Tarea 0).
// La Tarea 6 lo baja a 0 y TIENE que actualizar este valor.
const HALLAZGOS_LINEA_BASE = 2;

function archivos(ruta: string): string[] {
  if (statSync(ruta).isFile()) return [ruta];
  return readdirSync(ruta).flatMap((n) => archivos(join(ruta, n)));
}

function aEscanear(): string[] {
  return [...archivos(join(RAIZ, 'src')), join(RAIZ, 'server.ts')].filter((f) =>
    EXTENSIONES_TEXTO.test(f),
  );
}

function hallazgos(): string[] {
  const hits: string[] = [];
  for (const f of aEscanear()) {
    readFileSync(f, 'utf8').split('\n').forEach((linea, i) => {
      for (const p of PROHIBIDAS) {
        if (linea.includes(p)) hits.push(`${relative(RAIZ, f)}:${i + 1}  «${p}»`);
      }
    });
  }
  return hits;
}

describe('etiquetas de método', () => {
  // Control positivo (test plano, NO test.fails): `test.fails` da por bueno
  // cualquier error, también un readdirSync/readFileSync que tire. Estos tests
  // se ponen rojos si el escaneo no puede correr o si su alcance se poda.
  test('control: el escaneo cubre src/ y server.ts', () => {
    const lista = aEscanear().map((f) => relative(RAIZ, f));
    expect(lista.filter((f) => f.startsWith('src')).length).toBeGreaterThan(0);
    expect(lista).toContain('server.ts');
    expect(lista).toContain(join('src', 'lib', 'chemistry.ts'));
    expect(readFileSync(join(RAIZ, 'server.ts'), 'utf8').length).toBeGreaterThan(0);
  });

  test('control: el escaneo encuentra los hallazgos de la línea de base', () => {
    // Tarea 6: bajar HALLAZGOS_LINEA_BASE a 0 junto con la limpieza.
    expect(hallazgos()).toHaveLength(HALLAZGOS_LINEA_BASE);
  });

  // Rojo esperado hasta la Tarea 6, que quita las últimas cadenas falsas y
  // cambia `test.fails` por `test`. Mientras tanto `npm test` sale con 0.
  test.fails('ninguna etiqueta ni valor por defecto prohibido en src/ ni server.ts', () => {
    expect(hallazgos(), 'Cadenas prohibidas encontradas').toEqual([]);
  });
});
