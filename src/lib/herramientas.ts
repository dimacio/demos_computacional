import type { ToolDefinition } from '../types/workspace';

/**
 * Herramientas deshabilitadas por id → motivo. Hoy no hay ninguna: el docking,
 * la única que estaba deshabilitada, se quitó entera (issue #19). El mecanismo
 * queda porque el despachador y el panel lo consultan.
 */
export const HERRAMIENTAS_DESHABILITADAS: Readonly<Record<string, string>> = {};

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
