/**
 * Tests del resultado del caso de referencia empaquetado en la app
 * (`src/data/referencia-calculada/resultado-calculado.json`), Tarea 7.
 *
 * El archivo lo arma `scripts/referencia-resumen.mts` a partir de la corrida
 * guardada en el repositorio (docs/validacion/datos/caso-de-referencia-pares-c4db3e0.jsonl,
 * copia byte por byte de `.referencia/pares.jsonl`, 48 pares, todos ok, commit c4db3e0).
 *
 * De dónde sale lo esperado (no del lector que se prueba):
 * - los conjuntos y sus filas: las tablas experimentales (`CONJUNTOS`, con su cita);
 * - las versiones: `node_modules/<paquete>/package.json`;
 * - la configuración: escrita a mano abajo (y además igual a `CONFIGURACION_COSMORS`);
 * - la fracción molar de paracetamol: recalculada acá con la fórmula escrita a
 *   mano, del valor publicado y de las masas molares guardadas; las masas, con
 *   OpenChemLib directamente (`Molecule…getMolecularFormula().relativeWeight`; su
 *   control externo, contra ChEBI y CIAAW, está en solvatacion-fraccion-molar.test.ts);
 * - Spearman y Kendall: recalculados acá con `estadistica.ts` a partir de los
 *   pares guardados (igualdad exacta: mismo cálculo sobre los mismos números,
 *   redondeado a los 3 decimales con que se guardan) y, además, los que calculó
 *   el coordinador con SciPy el 1-ene-2027 sobre la misma corrida (otra
 *   implementación): antraceno ρ 0.9469, τb 0.8442; paracetamol contra la
 *   fracción molar ρ 0.8489, τb 0.7169; redondeados a 3 decimales;
 * - la huella del archivo de la corrida: `node:crypto`, igual a la escrita en
 *   docs/validacion/caso-de-referencia.md;
 * - el archivo entero: lo que produce la función pura del script con el archivo
 *   de la corrida guardado (igualdad de texto).
 *
 * Pares no calculados: no hay (48 de 48 ok). El lector no admite la clave
 * `no_calculados`: si una corrida futura deja pares sin calcular, el script se
 * niega a armar el archivo.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Molecule } from 'openchemlib';
import { describe, expect, test } from 'vitest';
import { ARCHIVO_LINEA_DE_COMANDOS, ARCHIVO_PARES_GUARDADO, armarResultado, bloqueDelDocumento, bloqueEnDocumento, serializarResultado } from '../scripts/referencia-resumen.mts';
import { buildHelpPlainTextForRag } from '../src/data/helpManual';
import { CONFIGURACION_COSMORS } from '../src/engines/cosmors';
import { kendallTauB, spearman } from '../src/lib/solvatacion/estadistica';
import { CONJUNTOS, FORMULA_FRACCION_MOLAR, smilesCanonico } from '../src/lib/solvatacion/referencia';
import { DEFINICION_CORRELACION, leerResultadosCalculados, resultadosDeReferencia, type ResultadoDeReferencia } from '../src/lib/solvatacion/referenciaCalculada';
import { ErrorDeFormato } from '../src/lib/experimentos/formato';

const RAIZ = join(import.meta.dirname, '..');
const RUTA = 'src/data/referencia-calculada/resultado-calculado.json';
const TEXTO = readFileSync(join(RAIZ, RUTA), 'utf8');
const crudo = JSON.parse(TEXTO) as { conjuntos: Array<Record<string, unknown>> };
const paquete = (ruta: string) => JSON.parse(readFileSync(join(RAIZ, 'node_modules', ruta, 'package.json'), 'utf8')) as { name: string; version: string };
const CONFIGURACION_A_MANO = { metodo: 'b3lyp', base: 'def2-svp', puntos_angulares: 590, radio_sonda: 0, volumen_liquido: 0 };
const DECIMALES = 3;
const redondear = (x: number) => Number(x.toFixed(DECIMALES));
const COMMIT = 'c4db3e04a3ce4481ff9faea167bb377d789054f0';
const SHA256_PARES = '52598931d57167434fe2dca38586b8ff81440302d73984013a55de049a589107';
const masaOcl = (s: string) => Molecule.fromSmiles(s).getMolecularFormula().relativeWeight;

/** El resultado leído por el lector estricto de la app para un conjunto (falla si no está). */
function resultadoDe(id: string): ResultadoDeReferencia {
  const r = leerResultadosCalculados(crudo, RUTA).filter((x) => x.conjunto === id);
  expect(r.map((x) => x.conjunto), `resultado-calculado.json tiene que traer un resultado del conjunto ${id}`).toEqual([id]);
  return r[0];
}

describe('resultado-calculado.json (caso de referencia calculado con el motor de la app)', () => {
  test('un resultado por conjunto de CONJUNTOS, ni más ni menos; es el que usa la app', () => {
    const ids = leerResultadosCalculados(crudo, RUTA).map((r) => r.conjunto).sort();
    expect(ids).toEqual(CONJUNTOS.map((c) => c.id).sort());
    expect(resultadosDeReferencia().map((r) => r.conjunto).sort()).toEqual(ids);
  });

  test('es exactamente lo que arma el script con la corrida guardada en el repositorio', () => {
    const pares = readFileSync(join(RAIZ, ARCHIVO_PARES_GUARDADO), 'utf8');
    expect(serializarResultado(armarResultado(pares))).toBe(TEXTO);
  });

  test('el bloque de números de docs/validacion/caso-de-referencia.md es el que da el script con los archivos guardados', () => {
    const pares = readFileSync(join(RAIZ, ARCHIVO_PARES_GUARDADO), 'utf8');
    const cli = readFileSync(join(RAIZ, ARCHIVO_LINEA_DE_COMANDOS), 'utf8');
    expect(bloqueEnDocumento(readFileSync(join(RAIZ, 'docs/validacion/caso-de-referencia.md'), 'utf8'))).toBe(bloqueDelDocumento(pares, cli));
  });

  test('la corrida guardada: su SHA-256 es el del documento y, si está el archivo de avance, son el mismo archivo', () => {
    const bytes = readFileSync(join(RAIZ, ARCHIVO_PARES_GUARDADO));
    const h = createHash('sha256').update(bytes).digest('hex');
    expect(h).toBe(SHA256_PARES);
    expect(readFileSync(join(RAIZ, 'docs/validacion/caso-de-referencia.md'), 'utf8')).toContain(SHA256_PARES);
    const avance = join(RAIZ, '.referencia/pares.jsonl');
    if (existsSync(avance)) expect(createHash('sha256').update(readFileSync(avance)).digest('hex')).toBe(SHA256_PARES);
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

    test('generado en el commit c4db3e0, en Chromium sin ventana', () => {
      const r = resultadoDe(id);
      expect(r.generado.commit).toBe(COMMIT);
      expect(r.generado.navegador).toMatch(/HeadlessChrome\//);
      expect(r.generado.fecha).toMatch(/^2027-01-01T/);
    });

    test('n = filas de la tabla (no quedó ningún par sin calcular), y cada fila está una vez en pares', () => {
      const r = resultadoDe(id);
      const bruto = crudo.conjuntos.find((x) => x.conjunto === id)!;
      expect(bruto).not.toHaveProperty('no_calculados');
      expect(r.n).toBe(c.filas.length);
      expect(r.pares).toHaveLength(r.n);
      expect(r.pares.map((p) => p.smiles).sort()).toEqual(c.filas.map((f) => smilesCanonico(f.smiles)).sort());
    });

    test('cada par lleva el valor publicado tal cual la tabla y la magnitud con que se valida', () => {
      const r = resultadoDe(id);
      expect(r.magnitudDeValidacion).toBe('fraccion_molar');
      expect(r.valorPublicado).toEqual({ magnitud: c.magnitud, unidad: c.unidad });
      for (const p of r.pares) {
        const fila = c.filas.find((f) => smilesCanonico(f.smiles) === p.smiles)!;
        expect(p.publicado, p.solvente).toBe(fila.valor);
        expect(p.solvente).toBe(fila.solvente);
      }
    });

    test('Spearman y Kendall recalculados de los pares guardados (fracción molar frente a −rt_ln_gamma) = los escritos', () => {
      const r = resultadoDe(id);
      const x = r.pares.map((p) => p.valorDeValidacion);
      const y = r.pares.map((p) => -p.rt_ln_gamma);
      expect(r.spearman).toBe(redondear(spearman(x, y)));
      expect(r.kendall).toBe(redondear(kendallTauB(x, y)));
    });
  });

  test('antraceno: se valida con la fracción molar publicada, sin conversión', () => {
    const r = resultadoDe('antraceno-acree2013');
    expect(r.conversion).toBeUndefined();
    for (const p of r.pares) {
      expect(p.valorDeValidacion, p.solvente).toBe(p.publicado);
      expect(p.masasMolares, p.solvente).toBeUndefined();
    }
  });

  test('paracetamol: fracción molar derivada de los g/kg publicados, con la fórmula y las masas molares de OpenChemLib', () => {
    const r = resultadoDe('paracetamol-granberg1999');
    const c = CONJUNTOS.find((x) => x.id === r.conjunto)!;
    const ocl = paquete('openchemlib');
    expect(r.conversion).toEqual({ formula: FORMULA_FRACCION_MOLAR, masasMolaresCon: { nombre: ocl.name, version: ocl.version } });
    for (const p of r.pares) {
      const fila = c.filas.find((f) => smilesCanonico(f.smiles) === p.smiles)!;
      expect(p.masasMolares, p.solvente).toEqual({ soluto: masaOcl(c.soluto.smiles), solvente: masaOcl(fila.smiles) });
      const m = p.publicado;
      const { soluto: m1, solvente: m2 } = p.masasMolares!;
      expect(p.valorDeValidacion, p.solvente).toBe(m / m1 / (m / m1 + 1000 / m2));
    }
  });

  test('los números del coordinador (SciPy, misma corrida), a 3 decimales', () => {
    const a = resultadoDe('antraceno-acree2013');
    const p = resultadoDe('paracetamol-granberg1999');
    expect([a.n, a.spearman, a.kendall]).toEqual([22, redondear(0.9469), redondear(0.8442)]);
    expect([p.n, p.spearman, p.kendall]).toEqual([26, redondear(0.8489), redondear(0.7169)]);
  });

  test('1,3-dimetilbenceno: el par lleva el canónico de su fila aunque OpenChemLib no lo reescriba igual; otra escritura se rechaza nombrando la fila', () => {
    // toSmiles de OpenChemLib 9.26.0 no es idempotente para esta molécula: aplicado a
    // su propia salida da otra escritura (y aplicado otra vez vuelve a la primera).
    const fila = CONJUNTOS.find((c) => c.id === 'antraceno-acree2013')!.filas.find((f) => f.solvente === '1,3-dimethylbenzene')!;
    const canonico = smilesCanonico(fila.smiles);
    expect(canonico).toBe('CC1=CC(C)=CC=C1');
    expect(smilesCanonico(canonico)).toBe('CC1=CC=CC(C)=C1');
    const i = crudo.conjuntos.findIndex((x) => x.conjunto === 'antraceno-acree2013');
    const pares = crudo.conjuntos[i].pares as Array<Record<string, unknown>>;
    const j = pares.findIndex((p) => p.solvente === '1,3-dimethylbenzene');
    expect(pares[j].smiles).toBe(canonico);
    const otro = structuredClone(crudo);
    (otro.conjuntos[i].pares as Array<Record<string, unknown>>)[j].smiles = 'CC1=CC=CC(C)=C1';
    const e = (() => {
      try {
        leerResultadosCalculados(otro, RUTA);
      } catch (x) {
        return x;
      }
    })();
    expect(e).toBeInstanceOf(ErrorDeFormato);
    expect((e as Error).message).toContain(`conjuntos[${i + 1}].pares[${j + 1}].smiles`);
    expect((e as Error).message).toContain('«1,3-dimethylbenzene»');
  });

  test('el manual muestra, por conjunto, la magnitud correlacionada, n, Spearman y Kendall del archivo, y qué se correlaciona', () => {
    const t = buildHelpPlainTextForRag();
    for (const r of resultadosDeReferencia()) {
      expect(t).toContain(`${r.conjunto}: n = ${r.n}, Spearman ${r.spearman}, Kendall ${r.kendall}`);
    }
    expect(t).toMatch(/paracetamol-granberg1999: n = 26, Spearman 0\.849, Kendall 0\.717/);
    expect(t).toMatch(/antraceno-acree2013: n = 22, Spearman 0\.947, Kendall 0\.844/);
    expect(t).toContain(DEFINICION_CORRELACION);
  });

  test('ningún texto del archivo dice «solubilidad»', () => {
    expect(TEXTO).not.toMatch(/solubilidad/i);
  });
});
