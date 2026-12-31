/**
 * Parámetros que cada paso de cálculo le pasa a su motor. Los valores por
 * defecto son los que antes estaban fijos en el código (semilla del generador
 * de confórmeros y tope de iteraciones de MMFF94); ahora viajan registrados en
 * cada salida.
 */
export interface ParametrosPaso {
  /** Semilla del generador de confórmeros de OpenChemLib. */
  semilla: number;
  /** Tope de iteraciones del minimizador MMFF94. */
  max_iteraciones: number;
}

export const PARAMETROS_POR_DEFECTO: ParametrosPaso = { semilla: 42, max_iteraciones: 4000 };

/** Parámetros efectivos: los pedidos encima de los de por defecto. */
export function parametrosEfectivos(pedidos?: Partial<ParametrosPaso>): ParametrosPaso {
  return { ...PARAMETROS_POR_DEFECTO, ...pedidos };
}
