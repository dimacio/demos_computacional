import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';
import { TOOL_CATALOG } from '../src/data/herramientas-catalogo';
import { herramientasOfrecidas, verificarHerramientaHabilitada } from '../src/lib/herramientas';

// Issue #19: el dueño enfoca el producto en solubilidad y ordena quitar todo lo
// de docking, incluida la preparación de PDBQT y Open Babel (el PDBQT sólo sirve
// para docking). Este archivo es el único del repo que puede nombrar esos
// métodos: vive en `tests/`, que queda fuera del barrido de etiquetas.test.ts y
// del de acá abajo.
const RAIZ = join(import.meta.dirname, '..');
const EXTENSIONES_TEXTO = /\.(ts|tsx|js|jsx|mjs|css|html|json|py|wasm)$/;
// Mismo criterio que el grep de aceptación: «vina» se busca como subcadena, no
// como palabra, para que no se cuele «Vina 1.2.3» ni «vina_result». Se suman las
// cadenas que delatan la maquinaria que colgaba del docking (ronda 1 de
// correcciones): el formato .dlg, los umbrales de go/no-go y el receptor, que
// sólo tenía sentido para acoplar.
//
// «interlock» se prohibía desde la ronda 1 y se sacó de esta lista por el
// incidente I-019: el mecanismo de interlocks no era de docking sino del harness
// (diseño 2026-12-31, reglas S1–S3), y volvió. Lo que sí era de docking de
// aquellos interlocks (cajas, poses, receptor, control nulo, réplicas de MD) se
// sigue buscando por sus propios términos acá y en IDS_RETIRADOS.
const PROHIBIDAS = [
  /docking/i,
  /vina/i,
  /pdbqt/i,
  /webina/i,
  /open ?babel/i,
  /obabel/i,
  /\.dlg/i,
  /rmstol/i,
  /control_nulo/i,
  /receptor/i,
  // Ronda de correcciones del harness: las notas heredadas de los grupos
  // ionizables hablaban de ranking y de unión a receptor. El barrido lee en
  // latin1: «catión-π» llega con la ó partida en dos bytes, por eso `.{1,2}`.
  /ranking/i,
  /puentes? salin/i,
  /cati.{1,2}n-/i,
];

function archivos(ruta: string): string[] {
  if (!existsSync(ruta)) return [];
  if (statSync(ruta).isFile()) return [ruta];
  return readdirSync(ruta).flatMap((n) => archivos(join(ruta, n)));
}

function aEscanear(): string[] {
  return [
    ...archivos(join(RAIZ, 'src')),
    ...archivos(join(RAIZ, 'public')),
    join(RAIZ, 'server.ts'),
  ].filter((f) => EXTENSIONES_TEXTO.test(f));
}

function hallazgos(): string[] {
  const hits: string[] = [];
  for (const f of aEscanear()) {
    const contenido = readFileSync(f, 'latin1');
    contenido.split('\n').forEach((linea, i) => {
      for (const p of PROHIBIDAS) {
        if (p.test(linea)) hits.push(`${relative(RAIZ, f)}:${i + 1}  «${p.source}»`);
      }
    });
  }
  return hits;
}

describe('sin docking: el código no nombra docking, PDBQT ni Open Babel', () => {
  test('control: el barrido cubre src/, public/ y server.ts', () => {
    const lista = aEscanear().map((f) => relative(RAIZ, f));
    expect(lista.filter((f) => f.startsWith('src')).length).toBeGreaterThan(0);
    expect(lista).toContain('server.ts');
    expect(lista).toContain(join('src', 'lib', 'chemistry.ts'));
  });

  test('ningún archivo de src/, public/ ni server.ts nombra docking, PDBQT ni Open Babel', () => {
    expect(hallazgos(), 'Menciones de docking/PDBQT/Open Babel encontradas').toEqual([]);
  });

  test('tampoco queda la maquinaria que colgaba del docking', () => {
    // Redundante con el barrido de arriba, pero deja dicho qué se busca: si
    // alguien repone una de estas piezas, el mensaje del test lo nombra.
    const texto = aEscanear()
      .map((f) => readFileSync(f, 'latin1'))
      .join('\n');
    for (const aguja of ['.dlg', 'rmstol', 'control_nulo', 'Receptor']) {
      expect(texto.toLowerCase(), aguja).not.toContain(aguja.toLowerCase());
    }
  });

  test('no queda el directorio de Open Babel en public/lib', () => {
    expect(existsSync(join(RAIZ, 'public', 'lib', 'openbabel'))).toBe(false);
  });

  test('el módulo de Open Babel ya no existe', () => {
    expect(existsSync(join(RAIZ, 'src', 'engines', 'obabel.ts'))).toBe(false);
  });
});

describe('sin docking: catálogo de herramientas', () => {
  const IDS_RETIRADOS = [
    'prepare_pdbqt',
    'define_box',
    'docking',
    'rank_ligands',
    'read_results',
    'interactions',
    'contact_map',
    'view_site',
    'view_boxes',
    'compare_null',
    'propose_modifications',
    'external_md',
    'external_mmgbsa',
  ];

  test('el catálogo no ofrece ninguna herramienta de docking', () => {
    const ids = TOOL_CATALOG.map((t) => t.id);
    for (const id of IDS_RETIRADOS) expect(ids, id).not.toContain(id);
  });

  test('las herramientas que quedan siguen en el catálogo', () => {
    const ids = TOOL_CATALOG.map((t) => t.id);
    for (const id of ['draw_smiles', 'geometry_3d', 'minimize', 'electronic', 'descriptors']) {
      expect(ids, id).toContain(id);
    }
  });

  test('ninguna herramienta queda deshabilitada: la lista ofrecida es el catálogo entero', () => {
    expect(herramientasOfrecidas(TOOL_CATALOG).map((t) => t.id)).toEqual(TOOL_CATALOG.map((t) => t.id));
    for (const t of TOOL_CATALOG) {
      expect(verificarHerramientaHabilitada(t), t.id).toEqual({ ok: true });
    }
  });
});

describe('sin docking: despachador y modelo de chat', () => {
  const app = readFileSync(join(RAIZ, 'src', 'App.tsx'), 'utf8');
  const servidor = readFileSync(join(RAIZ, 'server.ts'), 'utf8');

  test('executeToolAction no conoce ninguna rama de docking ni de PDBQT', () => {
    for (const marca of [
      "tool.id === 'docking'",
      "tool.id === 'prepare_pdbqt'",
      "tool.id === 'define_box'",
      "tool.id === 'read_results'",
      'runLocalDocking',
      'preparePdbqtFromLigand',
    ]) {
      expect(app, marca).not.toContain(marca);
    }
  });

  test('CHEMISTRY_TOOLS no declara herramientas de docking', () => {
    const ini = servidor.indexOf('CHEMISTRY_TOOLS');
    expect(ini).toBeGreaterThanOrEqual(0);
    const fin = servidor.indexOf('\n];', ini);
    expect(fin).toBeGreaterThan(ini);
    const decl = servidor.slice(ini, fin);
    for (const marca of ['run_docking', 'run_prepare_pdbqt', 'run_define_box', 'run_read_results']) {
      expect(decl, marca).not.toContain(marca);
    }
    expect(decl).toContain('run_descriptors'); // el recorte no se llevó puesto el resto
  });
});
