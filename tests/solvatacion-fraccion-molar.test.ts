/**
 * Magnitud con que se valida el ordenamiento (decisión del dueño, issue #18,
 * 1-ene-2027): la fracción molar del soluto. Antraceno (Acree 2013) ya se publica
 * como fracción molar y se usa tal cual. Paracetamol (Granberg y Rasmuson 1999) se
 * publica en g de paracetamol por kg de solvente: el valor publicado se conserva y
 * la fracción molar se deriva con
 *   x₁ = (m/M₁) / (m/M₁ + 1000/M₂)
 * m = g de soluto por kg de solvente (el valor publicado), M₁ y M₂ = masas molares
 * del soluto y del solvente (g/mol), calculadas por OpenChemLib desde el SMILES.
 *
 * De dónde sale lo esperado (no del módulo que se prueba):
 * - Fórmulas: las de ChEBI, columna «Fórmula» de docs/validacion/solventes-referencia.md.
 * - Masas atómicas: CIAAW (IUPAC), «Abridged Standard Atomic Weights 2024»
 *   (https://ciaaw.org/abridged-atomic-weights.htm), basadas en Prohaska et al.,
 *   «Standard atomic weights of the elements 2021 (IUPAC Technical Report)»,
 *   Pure Appl. Chem. 2022, 94(5), doi:10.1515/pac-2019-0603. Valores abreviados a
 *   cinco cifras: H 1.0080(2), C 12.011(2), N 14.007(1), O 15.999(1),
 *   F 18.998(1), S 32.06(2), Cl 35.45(1).
 * - Conversión: las fracciones molares que calculó el coordinador el 31-dic-2026
 *   con un script propio (issue #18), copiadas en
 *   tests/fixtures/paracetamol-fraccion-molar-31dic.json.
 * - Un caso a mano: m = 1000 g/kg con M₁ = M₂ da x₁ = 1/2 exacto.
 *
 * Comparaciones (ninguna usa tolerancia):
 * - Masas molares, igualdad redondeadas a 1 decimal. OpenChemLib 9.26.0 usa
 *   H 1.00794, S 32.066 y Cl 35.453 (su tabla interna); contra los valores
 *   abreviados eso da a lo sumo 0.012 g/mol de diferencia en estas moléculas
 *   (CCl4: 4 × 0.003). Con 2 decimales ya difieren cloroformo, tetracloruro,
 *   agua y decano sólo por las masas atómicas (y los valores abreviados no
 *   sostienen 2 decimales con cuatro Cl: ±0.04); con 1 decimal coinciden todas,
 *   y una fórmula equivocada (un H de más o de menos: ≥ 1.008) no pasaría.
 * - Fracciones molares contra el script del 31-dic, igualdad redondeadas a 4
 *   cifras significativas. Las dos conversiones usan masas atómicas que difieren
 *   en la quinta cifra; la diferencia relativa medida es a lo sumo 8.7e-6 (DMSO)
 *   y con 5 cifras algunas filas caen de distinto lado del redondeo
 *   (1-propanol: 0.0501364 frente a 0.0501367). Con 4 cifras coinciden las 26.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Molecule } from 'openchemlib';
import { describe, expect, test } from 'vitest';
import {
  CONJUNTOS,
  FORMULA_FRACCION_MOLAR,
  MAGNITUD_DE_VALIDACION,
  MOTOR_DE_MASAS_MOLARES,
  descripcionDeValidacion,
  fraccionMolarDesdeGPorKg,
  masaMolar,
  valorDeValidacion,
} from '../src/lib/solvatacion/referencia';
import { DEFINICION_CORRELACION } from '../src/lib/solvatacion/referenciaCalculada';

const RAIZ = join(import.meta.dirname, '..');
const paracetamol = CONJUNTOS.find((c) => c.id === 'paracetamol-granberg1999')!;
const antraceno = CONJUNTOS.find((c) => c.id === 'antraceno-acree2013')!;

/** CIAAW, Abridged Standard Atomic Weights 2024 (ver arriba). */
const MASA_ATOMICA_ABREVIADA: Record<string, number> = { H: 1.008, C: 12.011, N: 14.007, O: 15.999, F: 18.998, S: 32.06, Cl: 35.45 };

/** SMILES → fórmula de ChEBI, leídas de la tabla del documento. */
const FORMULA_CHEBI = (() => {
  const doc = readFileSync(join(RAIZ, 'docs/validacion/solventes-referencia.md'), 'utf8');
  const m = new Map<string, string>();
  for (const l of doc.split('\n')) {
    const r = l.match(/^\| [^|]+ \| `([^`]+)` \| ([A-Za-z0-9]+) \|/);
    if (r) m.set(r[1], r[2]);
  }
  return m;
})();

function composicion(formula: string): Record<string, number> {
  const c: Record<string, number> = {};
  for (const [, el, n] of formula.matchAll(/([A-Z][a-z]?)(\d*)/g)) c[el] = (c[el] ?? 0) + (n ? Number(n) : 1);
  return c;
}
function masaDesdeFormula(formula: string): number {
  return Object.entries(composicion(formula)).reduce((s, [el, n]) => {
    const w = MASA_ATOMICA_ABREVIADA[el];
    if (w === undefined) throw new Error(`sin masa atómica para ${el}`);
    return s + w * n;
  }, 0);
}

const TODOS_LOS_SMILES = [...new Set(CONJUNTOS.flatMap((c) => [c.soluto.smiles, ...c.filas.map((f) => f.smiles)]))];

describe('masas molares de OpenChemLib contra las fórmulas de ChEBI', () => {
  test('el documento tiene la fórmula de cada soluto y solvente de los conjuntos', () => {
    for (const s of TODOS_LOS_SMILES) expect(FORMULA_CHEBI.get(s), s).toBeDefined();
    expect(TODOS_LOS_SMILES).toHaveLength(41);
  });

  test.each(TODOS_LOS_SMILES)('%s: misma composición que ChEBI y la misma masa a 1 decimal', (s) => {
    const formula = FORMULA_CHEBI.get(s)!;
    expect(composicion(Molecule.fromSmiles(s).getMolecularFormula().formula)).toEqual(composicion(formula));
    expect(masaMolar(s).toFixed(1)).toBe(masaDesdeFormula(formula).toFixed(1));
  });

  test('las masas las calcula el OpenChemLib instalado (nombre y versión de node_modules)', () => {
    const p = JSON.parse(readFileSync(join(RAIZ, 'node_modules/openchemlib/package.json'), 'utf8')) as { name: string; version: string };
    expect(MOTOR_DE_MASAS_MOLARES).toEqual({ nombre: p.name, version: p.version });
  });

  test('un SMILES ilegible es un error que lo nombra, no un número', () => {
    expect(() => masaMolar('C1CC')).toThrow(/C1CC/);
  });
});

describe('fracción molar derivada de g/kg', () => {
  test('caso a mano: m = 1000 g/kg con M₁ = M₂ da 1/2', () => {
    expect(fraccionMolarDesdeGPorKg(1000, 80, 80)).toBe(0.5);
  });

  test.each([
    ['m cero', 0, 151, 18],
    ['m negativa', -1, 151, 18],
    ['m no finita', Number.NaN, 151, 18],
    ['M₁ cero', 17.39, 0, 18],
    ['M₂ infinita', 17.39, 151, Number.POSITIVE_INFINITY],
  ])('%s: error con nombre, nunca un número', (_caso, m, m1, m2) => {
    expect(() => fraccionMolarDesdeGPorKg(m, m1, m2)).toThrow(/fracción molar/);
  });

  test('paracetamol: las 26 filas coinciden con la conversión independiente del 31-dic a 4 cifras significativas', () => {
    const externo = JSON.parse(readFileSync(join(RAIZ, 'tests/fixtures/paracetamol-fraccion-molar-31dic.json'), 'utf8')) as {
      filas: Array<{ solvente: string; g_kg: number; x: number }>;
    };
    expect(externo.filas.map((f) => f.solvente)).toEqual(paracetamol.filas.map((f) => f.solvente));
    paracetamol.filas.forEach((f, i) => {
      const e = externo.filas[i];
      expect(e.g_kg, f.solvente).toBe(f.valor);
      const v = valorDeValidacion(paracetamol, f);
      expect(v.valor.toPrecision(4), f.solvente).toBe(e.x.toPrecision(4));
      expect(v.masasMolares, f.solvente).toEqual({ soluto: masaMolar(paracetamol.soluto.smiles), solvente: masaMolar(f.smiles) });
    });
  });

  test('antraceno: el valor de validación es el publicado, sin conversión ni masas molares', () => {
    for (const f of antraceno.filas) expect(valorDeValidacion(antraceno, f)).toEqual({ valor: f.valor });
  });

  test('el valor publicado no se toca: paracetamol sigue en g/kg', () => {
    expect(paracetamol.magnitud).toBe('g_por_kg_solvente');
    expect(paracetamol.filas.find((f) => f.solvente === 'water')!.valor).toBe(17.39);
  });
});

describe('textos fijos', () => {
  test('la fórmula, con sus símbolos', () => {
    expect(MAGNITUD_DE_VALIDACION).toBe('fraccion_molar');
    expect(FORMULA_FRACCION_MOLAR).toContain('x₁ = (m/M₁) / (m/M₁ + 1000/M₂)');
    expect(FORMULA_FRACCION_MOLAR).toMatch(/m = g de soluto por kg de solvente/);
    expect(FORMULA_FRACCION_MOLAR).toMatch(/M₁ = masa molar del soluto/);
    expect(FORMULA_FRACCION_MOLAR).toMatch(/M₂ = masa molar del solvente/);
    expect(FORMULA_FRACCION_MOLAR).toMatch(/OpenChemLib/);
  });

  test('cada conjunto dice qué se correlaciona: antraceno la publicada; paracetamol la derivada, con la fórmula', () => {
    expect(descripcionDeValidacion(antraceno)).toMatch(/fracción molar publicada/);
    expect(descripcionDeValidacion(antraceno)).toMatch(/sin conversión/);
    expect(descripcionDeValidacion(paracetamol)).toMatch(/fracción molar derivada/);
    expect(descripcionDeValidacion(paracetamol)).toContain(paracetamol.unidad);
    expect(descripcionDeValidacion(paracetamol)).toContain(FORMULA_FRACCION_MOLAR);
    for (const c of CONJUNTOS) expect(DEFINICION_CORRELACION).toContain(`${c.soluto.nombre}: ${descripcionDeValidacion(c)}`);
    expect(DEFINICION_CORRELACION).toMatch(/−rt_ln_gamma/);
    expect(DEFINICION_CORRELACION).not.toMatch(/solubilidad/i);
  });
});
