import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { ToolDefinition } from '../src/types/workspace';
import {
  HERRAMIENTAS_DESHABILITADAS,
  herramientasOfrecidas,
  motivoDeshabilitada,
  verificarHerramientaHabilitada,
} from '../src/lib/herramientas';

// Hallazgo I4 de la revisión: con el recorte del issue #19 desaparecieron los
// tests de la guarda del despachador, que sigue viva y es la que impide correr
// una herramienta deshabilitada. Se prueba con herramientas sintéticas, sin
// depender de que haya alguna deshabilitada de verdad en el catálogo.

const MOTIVO = 'Deshabilitada de prueba: su motor no corre.';

function herramienta(id: string, extra: Partial<ToolDefinition> = {}): ToolDefinition {
  return {
    id,
    name: `Herramienta ${id}`,
    shortDesc: 'Sintética, para probar la guarda',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt: 'Correr la herramienta sintética.',
    outputHint: 'salida.json',
    ...extra,
  };
}

describe('guarda del despachador: motivoDeshabilitada', () => {
  test('una herramienta sin motivo está habilitada', () => {
    expect(motivoDeshabilitada(herramienta('sintetica'))).toBeUndefined();
  });

  test('toma el motivo de disabledReason', () => {
    expect(motivoDeshabilitada(herramienta('sintetica', { disabledReason: MOTIVO }))).toBe(MOTIVO);
  });

  test('toma el motivo del registro por id aunque el objeto no traiga disabledReason', () => {
    const registro = HERRAMIENTAS_DESHABILITADAS as Record<string, string>;
    registro['sintetica_por_id'] = MOTIVO;
    try {
      expect(motivoDeshabilitada(herramienta('sintetica_por_id'))).toBe(MOTIVO);
    } finally {
      delete registro['sintetica_por_id'];
    }
  });

  test('hoy el registro no deshabilita ninguna herramienta', () => {
    expect(Object.keys(HERRAMIENTAS_DESHABILITADAS)).toEqual([]);
  });
});

describe('guarda del despachador: verificarHerramientaHabilitada', () => {
  test('acepta una herramienta habilitada', () => {
    expect(verificarHerramientaHabilitada(herramienta('sintetica'))).toEqual({ ok: true });
  });

  test('rechaza con el motivo cuando viene en disabledReason', () => {
    expect(verificarHerramientaHabilitada(herramienta('sintetica', { disabledReason: MOTIVO }))).toEqual({
      ok: false,
      motivo: MOTIVO,
    });
  });

  test('rechaza con el motivo cuando sólo está en el registro por id', () => {
    const registro = HERRAMIENTAS_DESHABILITADAS as Record<string, string>;
    registro['sintetica_por_id'] = MOTIVO;
    try {
      expect(verificarHerramientaHabilitada(herramienta('sintetica_por_id'))).toEqual({
        ok: false,
        motivo: MOTIVO,
      });
    } finally {
      delete registro['sintetica_por_id'];
    }
  });
});

describe('guarda del despachador: herramientasOfrecidas', () => {
  test('saca de la lista las deshabilitadas y conserva el resto', () => {
    const catalogo = [
      herramienta('a'),
      herramienta('b', { disabledReason: MOTIVO }),
      herramienta('c'),
    ];
    expect(herramientasOfrecidas(catalogo).map((t) => t.id)).toEqual(['a', 'c']);
  });

  test('el despachador de App.tsx consulta la guarda antes de ejecutar', () => {
    // La guarda no sirve si nadie la llama: se verifica que siga en el camino.
    const app = readFileSync(join(import.meta.dirname, '..', 'src', 'App.tsx'), 'utf8');
    expect(app).toContain('verificarHerramientaHabilitada(');
  });
});
