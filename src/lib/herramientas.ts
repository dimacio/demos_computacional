import type { ToolDefinition } from '../types/workspace';

/**
 * Docking descartado (issue #16): el motor que hay en la app (`runLocalDocking`)
 * no es AutoDock Vina. La herramienta queda deshabilitada, sin borrar código.
 */
export const DOCKING_DESHABILITADO_MOTIVO =
  'La herramienta de docking está deshabilitada: el motor de esta app no es AutoDock Vina y sus números no se pueden usar (decisión del 31-dic-2026, issue #16).';

/** Herramientas deshabilitadas por id → motivo. Fuente de la guarda del despachador. */
export const HERRAMIENTAS_DESHABILITADAS: Readonly<Record<string, string>> = {
  docking: DOCKING_DESHABILITADO_MOTIVO,
};

/** Motivo por el que la herramienta no se puede correr, o undefined si está habilitada. */
export function motivoDeshabilitada(tool: Pick<ToolDefinition, 'id' | 'disabledReason'>): string | undefined {
  return tool.disabledReason ?? HERRAMIENTAS_DESHABILITADAS[tool.id];
}

/** Herramientas que la interfaz ofrece como ejecutables (panel de herramientas). */
export function herramientasOfrecidas(catalogo: readonly ToolDefinition[]): ToolDefinition[] {
  return catalogo.filter((t) => motivoDeshabilitada(t) === undefined);
}

export type ResultadoHabilitada = { ok: true } | { ok: false; motivo: string };

/** Guarda del despachador: ¿se puede correr esta herramienta? */
export function verificarHerramientaHabilitada(
  tool: Pick<ToolDefinition, 'id' | 'disabledReason'>,
): ResultadoHabilitada {
  const motivo = motivoDeshabilitada(tool);
  return motivo === undefined ? { ok: true } : { ok: false, motivo };
}
