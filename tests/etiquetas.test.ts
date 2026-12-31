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
];
const EXTENSIONES_TEXTO = /\.(ts|tsx|js|jsx|css|html|json|md)$/;

function archivos(ruta: string): string[] {
  if (statSync(ruta).isFile()) return [ruta];
  return readdirSync(ruta).flatMap((n) => archivos(join(ruta, n)));
}

function hallazgos(): string[] {
  const hits: string[] = [];
  for (const f of [...archivos(join(RAIZ, 'src')), join(RAIZ, 'server.ts')]) {
    if (!EXTENSIONES_TEXTO.test(f)) continue;
    readFileSync(f, 'utf8').split('\n').forEach((linea, i) => {
      for (const p of PROHIBIDAS) {
        if (linea.includes(p)) hits.push(`${relative(RAIZ, f)}:${i + 1}  «${p}»`);
      }
    });
  }
  return hits;
}

describe('etiquetas de método', () => {
  // Rojo esperado hasta la Tarea 6, que quita las últimas cadenas falsas y
  // cambia `test.fails` por `test`. Mientras tanto `npm test` sale con 0.
  test.fails('ninguna etiqueta ni valor por defecto prohibido en src/ ni server.ts', () => {
    expect(hallazgos(), 'Cadenas prohibidas encontradas').toEqual([]);
  });
});
