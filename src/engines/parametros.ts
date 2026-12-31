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

/**
 * Parámetros efectivos: los pedidos encima de los de por defecto. Una clave
 * con valor `undefined` cuenta como no pedida; cualquier otro valor que no sea
 * un entero positivo es un error, y una clave que no sea `semilla` ni
 * `max_iteraciones` también (nunca se cae en un valor por defecto en silencio).
 */
export function parametrosEfectivos(pedidos?: Partial<ParametrosPaso>): ParametrosPaso {
  const efectivos: ParametrosPaso = { ...PARAMETROS_POR_DEFECTO };
  for (const [clave, valor] of Object.entries(pedidos ?? {})) {
    if (clave !== 'semilla' && clave !== 'max_iteraciones') {
      throw new Error(`Parámetro «${clave}» desconocido: los parámetros de un paso son semilla y max_iteraciones.`);
    }
    if (valor === undefined) continue;
    if (typeof valor !== 'number' || !Number.isSafeInteger(valor) || valor <= 0) {
      throw new Error(`Parámetro «${clave}» inválido: se esperaba un entero positivo y llegó ${String(valor)}.`);
    }
    (efectivos as unknown as Record<string, number>)[clave] = valor;
  }
  return efectivos;
}
