import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { registerOclResources } from '../src/engines/ocl3d';
import { crearCampanaVacia } from '../src/lib/campanaBase';
import { ejecutarPaso } from '../src/lib/experimentos/ejecutor';
import { leerExperimento } from '../src/lib/experimentos/formato';
import { registrarPaso } from '../src/lib/experimentos/registro';
import { textToBytes } from '../src/lib/provenance';
import type { WorkspaceFile } from '../src/types/workspace';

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
  'cargas Gasteiger', // la afirmación pelada: la etiqueta Gasteiger va siempre con su advertencia de iones
];
// Límite del filtro: sólo se leen estas extensiones (hoy `src/` tiene .ts, .tsx
// y .css). Un archivo futuro con otra extensión (.svg, .mjs, ...) quedaría
// FUERA del escaneo; si aparece uno, hay que agregarlo acá.
const EXTENSIONES_TEXTO = /\.(ts|tsx|js|jsx|css|html|json|md)$/;
// Cantidad de hallazgos que quedan en el repo. Bajó de 2 a 0 con el recorte del
// issue #19: las dos cadenas prohibidas que quedaban vivían en el código que se
// quitó de `src/lib/chemistry.ts` (el SMILES de paracetamol como ligando de
// relleno del motor falso y el REMARK «Motor compatible» que escribía en su
// archivo de resultados), y se fueron con él.
const HALLAZGOS_LINEA_BASE = 0;

function archivos(ruta: string): string[] {
  if (statSync(ruta).isFile()) return [ruta];
  return readdirSync(ruta).flatMap((n) => archivos(join(ruta, n)));
}

function aEscanear(): string[] {
  return [...archivos(join(RAIZ, 'src')), join(RAIZ, 'server.ts')].filter((f) =>
    EXTENSIONES_TEXTO.test(f),
  );
}

// Excepción acotada (decisión del dueño, 31-dic-2026, issue #18): en
// `src/data/referencia/` el SMILES de paracetamol es el soluto de una tabla
// experimental con cita, no una molécula de relleno. Sólo esa cadena y sólo ese
// directorio. Lo que impide que la excepción sea un agujero es el test de
// `tests/solvatacion-referencia.test.ts` que exige que cada archivo de ese
// directorio pase `leerConjunto` (cita, DOI, tabla, temperatura, unidad, forma
// sólida).
const EXENTO_EN_REFERENCIA = 'CC(=O)Nc1ccc(O)cc1';
const DIR_REFERENCIA = join('src', 'data', 'referencia') + sep;

function hallazgos(): string[] {
  const hits: string[] = [];
  for (const f of aEscanear()) {
    const enReferencia = relative(RAIZ, f).startsWith(DIR_REFERENCIA);
    readFileSync(f, 'utf8').split('\n').forEach((linea, i) => {
      for (const p of PROHIBIDAS) {
        if (enReferencia && p === EXENTO_EN_REFERENCIA) continue;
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
    expect(hallazgos()).toHaveLength(HALLAZGOS_LINEA_BASE);
  });

  test('ninguna etiqueta ni valor por defecto prohibido en src/ ni server.ts', () => {
    expect(hallazgos(), 'Cadenas prohibidas encontradas').toEqual([]);
  });
});

// Un experimento generado sólo nombra motores que corren, con la versión de la
// librería instalada. Los esperados salen del `package.json` de cada paquete en
// `node_modules` (fuente externa al módulo que escribe el experimento).
describe('etiquetas de motor en un experimento generado', () => {
  let texto = '';

  beforeAll(async () => {
    await registerOclResources();
    const { files } = await crearCampanaVacia('Etiquetas', '', '2026-12-31T10:00:00.000Z');
    const bytes = textToBytes('CCO\tetanol\n');
    const muestra = {
      id: 'f_etanol', name: 'etanol.smi', kind: 'smiles', bytes, byteLength: bytes.byteLength, sha256: 'a'.repeat(64),
      createdAt: '2026-12-31T10:00:00.000Z', version: 1, origin: { type: 'uploaded', parentFileIds: [] },
      audit: { verdict: 'acepta', findings: [], discrepancies: [] }, selectedForContext: false,
    } as WorkspaceFile;
    let campana: { files: WorkspaceFile[]; experimentosEscritos?: string[] } = { files: [...files, muestra] };
    for (const h of ['geometry_3d', 'electronic'] as const) {
      const r = await ejecutarPaso(h, muestra, { tipo: 'muestra' }, { files: campana.files, ahora: '2026-12-31T10:05:00.000Z' });
      campana = await registrarPaso(campana, muestra, r.registro, '2026-12-31T10:05:00.000Z');
    }
    const exp = campana.files.find((f) => f.kind === 'experiment')!;
    texto = new TextDecoder().decode(exp.bytes);
  });

  test('cada motor nombrado en el texto está instalado y con su versión exacta', () => {
    const version = (p: string) => (JSON.parse(readFileSync(join(RAIZ, 'node_modules', p, 'package.json'), 'utf8')) as { version: string }).version;
    const instalados = new Map([
      ['openchemlib', version('openchemlib')],
      ['@peterspackman/occjs', version('@peterspackman/occjs')],
    ]);
    const e = leerExperimento(texto, 'etanol.experimento.toml');
    expect(e.pasos.map((p) => p.herramienta)).toEqual(['geometry_3d', 'electronic']);
    const nombrados = e.pasos.flatMap((p) => p.motores);
    expect(nombrados.length).toBeGreaterThan(0);
    for (const m of nombrados) expect(instalados.get(m.nombre), `motor «${m.nombre}»`).toBe(m.version);
    // y el texto crudo no menciona ningún otro motor
    for (const ajeno of ['xtb@', 'rdkit', 'vina', 'openbabel', 'tblite']) expect(texto.toLowerCase()).not.toContain(ajeno);
  });
});
