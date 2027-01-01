/**
 * Tests del resultado del caso de referencia empaquetado en la app
 * (`src/data/referencia-calculada/resultado-calculado.json`), Tarea 7, paso 1.
 *
 * PENDIENTES: hoy el archivo va vacío (`{ "conjuntos": [] }`) y estos tests están
 * en rojo por eso. Viven en `tests/referencia/` (fuera del proyecto `node`: sólo
 * los corre `REFERENCIA=1 npx vitest run --project referencia-pendiente`) para
 * que la suite normal siga en verde entre tareas. La Tarea 7B los mueve a
 * `tests/solvatacion-referencia-calculada.test.ts` junto con el archivo lleno.
 *
 * Ninguno pasa por no correr: cada test busca el resultado de SU conjunto y
 * falla si no está.
 *
 * De dónde sale lo esperado (no del lector que se prueba):
 * - los conjuntos y sus filas: las tablas experimentales (`CONJUNTOS`, con su cita);
 * - las versiones: `node_modules/<paquete>/package.json`;
 * - la configuración: escrita a mano abajo (y además igual a `CONFIGURACION_COSMORS`);
 * - Spearman y Kendall: recalculados acá con `estadistica.ts` a partir de los
 *   pares guardados (igualdad exacta: mismo cálculo sobre los mismos números,
 *   redondeado a los decimales con que se guardan).
 *
 * Pares no calculados: un par que no terminó (bloqueado o con error) no entra a
 * `pares` y tiene que figurar con su motivo en `no_calculados` del resultado de
 * su conjunto. El lector estricto de hoy (`leerResultadoDeReferencia`) NO admite
 * esa clave: si la corrida deja algún par sin calcular, la Tarea 7B tiene que
 * ampliar el lector (decisión de diseño, informada), no sacar la fila en silencio.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { CONFIGURACION_COSMORS } from '../../src/engines/cosmors';
import { kendallTauB, spearman } from '../../src/lib/solvatacion/estadistica';
import { CONJUNTOS, smilesCanonico } from '../../src/lib/solvatacion/referencia';
import { leerResultadosCalculados, type ResultadoDeReferencia } from '../../src/lib/solvatacion/referenciaCalculada';

const RAIZ = join(import.meta.dirname, '..', '..');
const RUTA = 'src/data/referencia-calculada/resultado-calculado.json';
const crudo = JSON.parse(readFileSync(join(RAIZ, RUTA), 'utf8')) as { conjuntos: Array<Record<string, unknown>> };
const paquete = (ruta: string) => JSON.parse(readFileSync(join(RAIZ, 'node_modules', ruta, 'package.json'), 'utf8')) as { name: string; version: string };
const CONFIGURACION_A_MANO = { metodo: 'b3lyp', base: 'def2-svp', puntos_angulares: 590, radio_sonda: 0, volumen_liquido: 0 };
const DECIMALES = 3;
const redondear = (x: number) => Number(x.toFixed(DECIMALES));

/** El resultado leído por el lector estricto de la app para un conjunto (falla si no está). */
function resultadoDe(id: string): ResultadoDeReferencia {
  const r = leerResultadosCalculados(crudo, RUTA).filter((x) => x.conjunto === id);
  expect(r.map((x) => x.conjunto), `resultado-calculado.json tiene que traer un resultado del conjunto ${id}`).toEqual([id]);
  return r[0];
}

describe('resultado-calculado.json (caso de referencia calculado con el motor de la app)', () => {
  test('un resultado por conjunto de CONJUNTOS, ni más ni menos', () => {
    const ids = leerResultadosCalculados(crudo, RUTA).map((r) => r.conjunto).sort();
    expect(ids).toEqual(CONJUNTOS.map((c) => c.id).sort());
  });

  describe.each(CONJUNTOS.map((c) => [c.id, c] as const))('%s', (id, c) => {
    test('motores con las versiones instaladas (node_modules/*/package.json)', () => {
      const r = resultadoDe(id);
      const ocl = paquete('openchemlib');
      const occ = paquete('@peterspackman/occjs');
      expect([...r.motores].sort((a, b) => a.nombre.localeCompare(b.nombre))).toEqual(
        [{ nombre: occ.name, version: occ.version }, { nombre: ocl.name, version: ocl.version }].sort((a, b) => a.nombre.localeCompare(b.nombre)),
      );
    });

    test('configuración: la fija de esta versión', () => {
      const r = resultadoDe(id);
      expect(r.configuracion).toEqual(CONFIGURACION_A_MANO);
      expect(r.configuracion).toEqual({ ...CONFIGURACION_COSMORS });
    });

    test('temperatura del conjunto y parámetros por defecto (semilla 42, tope 4000)', () => {
      const r = resultadoDe(id);
      expect(r.temperaturaK).toBe(c.temperaturaK);
      expect(r.parametros).toEqual({ semilla: 42, max_iteraciones: 4000 });
    });

    test('n = filas de la tabla − pares no calculados, y cada fila está en pares o en no_calculados con su motivo', () => {
      const r = resultadoDe(id);
      const bruto = crudo.conjuntos.find((x) => x.conjunto === id);
      const noCalculados = ((bruto?.no_calculados ?? []) as Array<{ solvente: string; smiles: string; motivo: string }>);
      for (const nc of noCalculados) expect(nc.motivo.trim(), `motivo de ${nc.solvente}`).not.toBe('');
      expect(r.n).toBe(c.filas.length - noCalculados.length);
      expect(r.pares).toHaveLength(r.n);
      const enPares = r.pares.map((p) => p.smiles);
      const enNoCalculados = noCalculados.map((p) => smilesCanonico(p.smiles));
      expect([...enPares, ...enNoCalculados].sort()).toEqual(c.filas.map((f) => smilesCanonico(f.smiles)).sort());
    });

    test('Spearman y Kendall recalculados de los pares guardados = los escritos', () => {
      const r = resultadoDe(id);
      const x = r.pares.map((p) => p.experimental);
      const y = r.pares.map((p) => -p.rt_ln_gamma);
      expect(r.spearman).toBe(redondear(spearman(x, y)));
      expect(r.kendall).toBe(redondear(kendallTauB(x, y)));
    });
  });
});
