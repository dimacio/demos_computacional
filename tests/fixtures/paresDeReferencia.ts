/**
 * Piezas de un resultado de referencia escrito a mano para los tests (Tareas 5 y 6),
 * con la magnitud de validación de la decisión del dueño (issue #18, 1-ene-2027):
 * la fracción molar.
 *
 * - Antraceno publica la fracción molar: el valor de validación es el publicado,
 *   escrito a mano igual que él.
 * - Paracetamol publica g/kg: la fracción molar y las masas molares de un par se
 *   toman de `valorDeValidacion` porque el lector exige igualdad exacta con lo que
 *   calcula la app. Son datos de entrada del test, no un valor esperado: el control
 *   independiente de esa conversión (ChEBI + CIAAW y el script del 31-dic) está en
 *   tests/solvatacion-fraccion-molar.test.ts. Para las filas que usan estos tests
 *   (methanol, ethanol, 1,2-ethanediol, acetone, water) el orden por fracción molar
 *   es el mismo que por g/kg, así que las cuentas a mano de Spearman y Kendall de
 *   cada test no cambian.
 */
import { CONJUNTOS, FORMULA_FRACCION_MOLAR, MOTOR_DE_MASAS_MOLARES, valorDeValidacion } from '../../src/lib/solvatacion/referencia';
import type { ParDeReferencia, ResultadoDeReferencia } from '../../src/lib/solvatacion/referenciaCalculada';

const conjunto = (id: string) => {
  const c = CONJUNTOS.find((x) => x.id === id);
  if (!c) throw new Error(`fixture: no hay conjunto ${id}`);
  return c;
};

/** Un par del conjunto `id` con el valor publicado de su tabla (el nombre tiene que ser el de la tabla). */
export function parDe(id: string, solvente: string, smiles: string, publicado: number, rt_ln_gamma: number): ParDeReferencia {
  const c = conjunto(id);
  const fila = c.filas.find((f) => f.solvente === solvente);
  if (!fila) throw new Error(`fixture: ${solvente} no está en ${id}`);
  const v = valorDeValidacion(c, { ...fila, valor: publicado });
  return { solvente, smiles, publicado, valorDeValidacion: v.valor, ...(v.masasMolares ? { masasMolares: v.masasMolares } : {}), rt_ln_gamma };
}

/** Las claves de magnitud de un resultado del conjunto `id`. */
export function magnitudDe(id: string): Pick<ResultadoDeReferencia, 'valorPublicado' | 'magnitudDeValidacion' | 'conversion'> {
  const c = conjunto(id);
  return {
    valorPublicado: { magnitud: c.magnitud, unidad: c.unidad },
    magnitudDeValidacion: 'fraccion_molar',
    ...(c.magnitud === 'fraccion_molar' ? {} : { conversion: { formula: FORMULA_FRACCION_MOLAR, masasMolaresCon: { ...MOTOR_DE_MASAS_MOLARES } } }),
  };
}
