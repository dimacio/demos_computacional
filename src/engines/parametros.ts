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
  /**
   * Temperatura en kelvin (número real, no entero). Sólo la usa `solvation`. No
   * tiene valor por defecto en ningún lado: `parametrosEfectivos` no la completa y
   * quien la necesita y no la recibe falla nombrándola.
   */
  temperatura?: number;
}

export const PARAMETROS_POR_DEFECTO: ParametrosPaso = { semilla: 42, max_iteraciones: 4000 };

/**
 * Parámetros efectivos: los pedidos encima de los de por defecto. Una clave
 * con valor `undefined` cuenta como no pedida; `semilla` y `max_iteraciones`
 * tienen que ser enteros positivos. `temperatura` sólo la admite `solvation`
 * (segundo argumento) y tiene que ser un número finito mayor que cero; nunca se
 * completa: sin ella el resultado no la trae. Cualquier otra clave, o un valor
 * inválido, es un error (nunca se cae en un valor por defecto en silencio).
 */
export function parametrosEfectivos(pedidos?: Partial<ParametrosPaso>, herramienta?: HerramientaConParametros): ParametrosPaso {
  const efectivos: ParametrosPaso = { ...PARAMETROS_POR_DEFECTO };
  for (const [clave, valor] of Object.entries(pedidos ?? {})) {
    // Una clave con valor `undefined` cuenta como no pedida, sea cual sea la herramienta.
    if (valor === undefined && (clave === 'temperatura' || clave === 'semilla' || clave === 'max_iteraciones')) continue;
    if (clave === 'temperatura') {
      if (herramienta !== 'solvation') {
        throw new Error(
          `Parámetro «temperatura» no corresponde${herramienta ? ` a «${herramienta}»` : ' a esta herramienta'}: sólo lo usa «solvation».`
        );
      }
      if (valor === undefined) continue;
      if (typeof valor !== 'number' || !Number.isFinite(valor) || valor <= 0) {
        throw new Error(`Parámetro «temperatura» inválido: se esperaba un número finito mayor que cero (kelvin) y llegó ${String(valor)}.`);
      }
      efectivos.temperatura = valor;
      continue;
    }
    if (clave !== 'semilla' && clave !== 'max_iteraciones') {
      throw new Error(`Parámetro «${clave}» desconocido: los parámetros de un paso son temperatura (sólo solvation), semilla y max_iteraciones.`);
    }
    if (valor === undefined) continue;
    if (typeof valor !== 'number' || !Number.isSafeInteger(valor) || valor <= 0) {
      throw new Error(`Parámetro «${clave}» inválido: se esperaba un entero positivo y llegó ${String(valor)}.`);
    }
    efectivos[clave] = valor;
  }
  return efectivos;
}

/** Herramientas de cálculo que reciben parámetros (la misma lista que `IdHerramienta` del formato de experimentos). */
export type HerramientaConParametros = 'descriptors' | 'geometry_3d' | 'minimize' | 'electronic' | 'solvation' | 'solvent_order';

/**
 * Las claves de parámetro que la herramienta realmente usa con esa entrada (tipo
 * de archivo `smiles` o `mol3d`): un parámetro registrado que el motor no usa sería
 * una afirmación falsa sobre lo que se hizo. Es la única fuente de esta regla: la
 * usan el bloque del harness de cada salida (`calculos.ts`), el registro del paso
 * (`ejecutor.ts`) y la verificación previa de un método o de una repetición.
 */
export function clavesUsadas(herramienta: HerramientaConParametros, entrada: string): Array<keyof ParametrosPaso> {
  if (herramienta === 'descriptors' || herramienta === 'solvent_order') return [];
  if (herramienta === 'solvation') return ['temperatura', 'semilla', 'max_iteraciones'];
  // Desde un .mol no se genera confórmero: la semilla no tiene efecto.
  if (herramienta === 'minimize' && entrada === 'mol3d') return ['max_iteraciones'];
  return ['semilla', 'max_iteraciones'];
}

/**
 * De los parámetros efectivos, sólo los que la herramienta usa con esa entrada.
 * Si la herramienta usa `temperatura` y no llegó, es un error que la nombra.
 */
export function parametrosUsados(herramienta: HerramientaConParametros, entrada: string, p: ParametrosPaso): Partial<ParametrosPaso> {
  const usados: Partial<ParametrosPaso> = {};
  for (const clave of clavesUsadas(herramienta, entrada)) {
    const valor = p[clave];
    if (valor === undefined) {
      throw new Error(`Falta el parámetro «${clave}» que «${herramienta}» usa: no hay valor por defecto, hay que pasarlo.`);
    }
    usados[clave] = valor;
  }
  return usados;
}
