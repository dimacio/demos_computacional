import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { TOOL_CATALOG } from '../src/data/tpCampaign';
import {
  DOCKING_DESHABILITADO_MOTIVO,
  herramientasOfrecidas,
  verificarHerramientaHabilitada,
} from '../src/lib/herramientas';

// Issue #16: el docking se descarta y la herramienta queda deshabilitada sin
// borrar código. server.ts arranca un servidor y pide clave de API al importarse,
// así que NO se importa: se lee como texto, igual que en etiquetas.test.ts.
const RAIZ = join(import.meta.dirname, '..');
const servidor = readFileSync(join(RAIZ, 'server.ts'), 'utf8');
const app = readFileSync(join(RAIZ, 'src', 'App.tsx'), 'utf8');

function declaracionesDeHerramientas(): string {
  const ini = servidor.indexOf('CHEMISTRY_TOOLS');
  expect(ini).toBeGreaterThanOrEqual(0);
  const fin = servidor.indexOf('\n];', ini);
  expect(fin).toBeGreaterThan(ini);
  return servidor.slice(ini, fin);
}

describe('docking deshabilitado: motivo', () => {
  test('el motivo es exactamente el texto acordado', () => {
    expect(DOCKING_DESHABILITADO_MOTIVO).toBe(
      'La herramienta de docking está deshabilitada: el motor de esta app no es AutoDock Vina y sus números no se pueden usar (decisión del 31-dic-2026, issue #16).',
    );
  });
});

describe('docking deshabilitado: modelo de chat (server.ts, leído como texto)', () => {
  test('CHEMISTRY_TOOLS no declara run_docking ni ofrece ejecutar docking', () => {
    const decl = declaracionesDeHerramientas();
    expect(decl).not.toContain('run_docking');
    expect(decl).not.toMatch(/Ejecuta docking/i);
    expect(decl).toContain('run_read_results'); // el recorte no se llevó puesto el resto
  });

  test('el prompt de sistema dice que el docking está deshabilitado', () => {
    expect(servidor).toMatch(/docking (está|esta) deshabilitado/i);
  });

  test('App.tsx ya no mapea run_docking a una herramienta', () => {
    expect(app).not.toContain('run_docking');
  });
});

describe('docking deshabilitado: catálogo y herramientas ofrecidas', () => {
  test('el catálogo marca docking como deshabilitada con el motivo', () => {
    const docking = TOOL_CATALOG.find((t) => t.id === 'docking');
    expect(docking, 'docking sigue en el catálogo (no se borra)').toBeDefined();
    expect(docking?.disabledReason).toBe(DOCKING_DESHABILITADO_MOTIVO);
  });

  test('las demás herramientas no están deshabilitadas', () => {
    const deshabilitadas = TOOL_CATALOG.filter((t) => t.disabledReason).map((t) => t.id);
    expect(deshabilitadas).toEqual(['docking']);
  });

  test('la lista ofrecida no incluye docking y conserva las habilitadas', () => {
    const ids = herramientasOfrecidas(TOOL_CATALOG).map((t) => t.id);
    expect(ids).not.toContain('docking');
    for (const id of ['geometry_3d', 'minimize', 'electronic', 'prepare_pdbqt', 'descriptors', 'read_results']) {
      expect(ids, id).toContain(id);
    }
    expect(ids).toHaveLength(TOOL_CATALOG.length - 1);
  });
});

describe('docking deshabilitado: guarda del despachador', () => {
  test('rechaza docking con el motivo', () => {
    const docking = TOOL_CATALOG.find((t) => t.id === 'docking')!;
    expect(verificarHerramientaHabilitada(docking)).toEqual({ ok: false, motivo: DOCKING_DESHABILITADO_MOTIVO });
  });

  test('rechaza docking aunque el objeto no traiga disabledReason (por id)', () => {
    const { disabledReason: _omitido, ...sinMotivo } = TOOL_CATALOG.find((t) => t.id === 'docking')!;
    expect(verificarHerramientaHabilitada(sinMotivo)).toEqual({ ok: false, motivo: DOCKING_DESHABILITADO_MOTIVO });
  });

  test('acepta electronic', () => {
    const electronic = TOOL_CATALOG.find((t) => t.id === 'electronic')!;
    expect(verificarHerramientaHabilitada(electronic)).toEqual({ ok: true });
  });

  test('App.tsx usa la guarda antes de despachar', () => {
    expect(app).toContain('verificarHerramientaHabilitada(');
  });
});
