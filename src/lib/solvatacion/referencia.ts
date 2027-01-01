/**
 * Datos experimentales de referencia para la solvatación y lista de solventes.
 *
 * Dos tablas publicadas, empaquetadas tal cual las imprime la fuente, con su
 * cita, su temperatura y su unidad (`src/data/referencia/*.json`). Este módulo
 * las lee con un lector estricto (S8): un conjunto incompleto no entra, y lo
 * que la fuente no informa se escribe «no informada por la fuente», no se
 * infiere. El valor publicado no se toca.
 *
 * Magnitud de validación (decisión del dueño, issue #18, 1-ene-2027): el orden
 * calculado se compara siempre con la fracción molar del soluto. Si la fuente la
 * publica (antraceno, Acree 2013), se usa tal cual, sin conversión. Si publica
 * g de soluto por kg de solvente (paracetamol, Granberg y Rasmuson 1999), la
 * fracción molar se deriva al cargar, con `FORMULA_FRACCION_MOLAR` y las masas
 * molares que calcula OpenChemLib desde los SMILES (`valorDeValidacion`); el
 * valor publicado queda junto a ella.
 */
import { Molecule } from 'openchemlib';
import { MOTORES, type MotorRegistrado } from '../../engines/versiones';
import antracenoAcree2013 from '../../data/referencia/antraceno-acree2013.json';
import paracetamolGranberg1999 from '../../data/referencia/paracetamol-granberg1999.json';

export interface FilaExperimental {
  solvente: string;
  smiles: string;
  valor: number;
  nota?: string;
}

export interface ConjuntoExperimental {
  id: 'paracetamol-granberg1999' | 'antraceno-acree2013';
  soluto: { nombre: string; smiles: string };
  magnitud: 'fraccion_molar' | 'g_por_kg_solvente';
  unidad: string;
  temperaturaK: number;
  formaSolida: string;
  fuente: { cita: string; doi: string; tabla: string };
  filas: FilaExperimental[];
  /** Solventes de la fuente que no entraron, con el motivo. */
  excluidos?: { solvente: string; motivo: string }[];
}

export class ErrorDeReferencia extends Error {
  readonly conjunto: string;
  readonly campo: string;
  constructor(conjunto: string, campo: string, esperado: string) {
    super(`Referencia «${conjunto}»: el campo «${campo}» ${esperado}.`);
    this.name = 'ErrorDeReferencia';
    this.conjunto = conjunto;
    this.campo = campo;
  }
}

const IDS = ['paracetamol-granberg1999', 'antraceno-acree2013'] as const;
const MAGNITUDES = ['fraccion_molar', 'g_por_kg_solvente'] as const;

function objeto(v: unknown, conjunto: string, campo: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    throw new ErrorDeReferencia(conjunto, campo, 'falta o no es un objeto');
  }
  return v as Record<string, unknown>;
}

function soloClaves(o: Record<string, unknown>, permitidas: string[], conjunto: string, prefijo: string): void {
  for (const k of Object.keys(o)) {
    if (!permitidas.includes(k)) {
      throw new ErrorDeReferencia(conjunto, prefijo + k, `es una clave desconocida (se esperan: ${permitidas.join(', ')})`);
    }
  }
}

function smilesLegible(smiles: string, conjunto: string, campo: string): void {
  try {
    Molecule.fromSmiles(smiles);
  } catch (e) {
    throw new ErrorDeReferencia(
      conjunto,
      campo,
      `no es un SMILES que OpenChemLib pueda leer («${smiles}»: ${e instanceof Error ? e.message : String(e)})`,
    );
  }
}

function texto(o: Record<string, unknown>, clave: string, conjunto: string, campo: string): string {
  const v = o[clave];
  if (typeof v !== 'string' || v.trim() === '') {
    throw new ErrorDeReferencia(conjunto, campo, 'falta o no es un texto no vacío');
  }
  return v;
}

/** S8: lee un conjunto y rechaza, nombrando el campo, todo lo incompleto o mal tipado. */
export function leerConjunto(dato: unknown): ConjuntoExperimental {
  const crudo = objeto(dato, '(sin id)', '(conjunto)');
  const id = crudo.id;
  if (typeof id !== 'string' || !(IDS as readonly string[]).includes(id)) {
    throw new ErrorDeReferencia(String(id ?? '(sin id)'), 'id', `debe ser uno de ${IDS.join(', ')}`);
  }
  const c = id;
  soloClaves(crudo, ['id', 'soluto', 'magnitud', 'unidad', 'temperaturaK', 'formaSolida', 'fuente', 'filas', 'excluidos'], c, '');

  const solutoCrudo = objeto(crudo.soluto, c, 'soluto');
  soloClaves(solutoCrudo, ['nombre', 'smiles'], c, 'soluto.');
  const soluto = {
    nombre: texto(solutoCrudo, 'nombre', c, 'soluto.nombre'),
    smiles: texto(solutoCrudo, 'smiles', c, 'soluto.smiles'),
  };

  smilesLegible(soluto.smiles, c, 'soluto.smiles');

  const magnitud = crudo.magnitud;
  if (typeof magnitud !== 'string' || !(MAGNITUDES as readonly string[]).includes(magnitud)) {
    throw new ErrorDeReferencia(c, 'magnitud', `debe ser uno de ${MAGNITUDES.join(', ')}`);
  }
  const unidad = texto(crudo, 'unidad', c, 'unidad');

  const temperaturaK = crudo.temperaturaK;
  if (typeof temperaturaK !== 'number' || !Number.isFinite(temperaturaK) || temperaturaK <= 0) {
    throw new ErrorDeReferencia(c, 'temperaturaK', 'falta o no es un número finito positivo');
  }
  const formaSolida = texto(crudo, 'formaSolida', c, 'formaSolida');

  const f = objeto(crudo.fuente, c, 'fuente');
  soloClaves(f, ['cita', 'doi', 'tabla'], c, 'fuente.');
  const fuente = {
    cita: texto(f, 'cita', c, 'fuente.cita'),
    doi: texto(f, 'doi', c, 'fuente.doi'),
    tabla: texto(f, 'tabla', c, 'fuente.tabla'),
  };

  if (!Array.isArray(crudo.filas) || crudo.filas.length === 0) {
    throw new ErrorDeReferencia(c, 'filas', 'falta o está vacío');
  }
  const filas: FilaExperimental[] = crudo.filas.map((fila: unknown, i: number) => {
    const o = objeto(fila, c, `filas[${i}]`);
    soloClaves(o, ['solvente', 'smiles', 'valor', 'nota'], c, `filas[${i}].`);
    const valor = o.valor;
    if (typeof valor !== 'number' || !Number.isFinite(valor) || valor <= 0) {
      throw new ErrorDeReferencia(c, `filas[${i}].valor`, 'falta o no es un número finito mayor que cero');
    }
    const salida: FilaExperimental = {
      solvente: texto(o, 'solvente', c, `filas[${i}].solvente`),
      smiles: texto(o, 'smiles', c, `filas[${i}].smiles`),
      valor,
    };
    smilesLegible(salida.smiles, c, `filas[${i}].smiles`);
    if (o.nota !== undefined) salida.nota = texto(o, 'nota', c, `filas[${i}].nota`);
    return salida;
  });

  const conjunto: ConjuntoExperimental = {
    id: c as ConjuntoExperimental['id'],
    soluto,
    magnitud: magnitud as ConjuntoExperimental['magnitud'],
    unidad,
    temperaturaK,
    formaSolida,
    fuente,
    filas,
  };

  if (crudo.excluidos !== undefined) {
    if (!Array.isArray(crudo.excluidos)) {
      throw new ErrorDeReferencia(c, 'excluidos', 'no es una lista');
    }
    conjunto.excluidos = crudo.excluidos.map((e: unknown, i: number) => {
      const o = objeto(e, c, `excluidos[${i}]`);
      soloClaves(o, ['solvente', 'motivo'], c, `excluidos[${i}].`);
      return {
        solvente: texto(o, 'solvente', c, `excluidos[${i}].solvente`),
        motivo: texto(o, 'motivo', c, `excluidos[${i}].motivo`),
      };
    });
  }
  return conjunto;
}

export const CONJUNTOS: readonly ConjuntoExperimental[] = [
  leerConjunto(paracetamolGranberg1999),
  leerConjunto(antracenoAcree2013),
];

/** SMILES canónico de OpenChemLib: el mismo para dos escrituras equivalentes (no lleva H explícitos). */
export function smilesCanonico(smiles: string): string {
  let mol: Molecule;
  try {
    mol = Molecule.fromSmiles(smiles);
  } catch (e) {
    throw new ErrorDeReferencia(
      '(smiles)',
      smiles,
      `no es un SMILES que OpenChemLib pueda leer (${e instanceof Error ? e.message : String(e)})`,
    );
  }
  return mol.toSmiles();
}

function unirSolventes(): ReadonlyArray<{ nombre: string; smiles: string; conjuntos: string[] }> {
  const porCanonico = new Map<string, { nombre: string; smiles: string; conjuntos: string[] }>();
  for (const c of CONJUNTOS) {
    for (const fila of c.filas) {
      const clave = smilesCanonico(fila.smiles);
      const previo = porCanonico.get(clave);
      if (previo) previo.conjuntos.push(c.id);
      else porCanonico.set(clave, { nombre: fila.solvente, smiles: fila.smiles, conjuntos: [c.id] });
    }
  }
  return [...porCanonico.values()];
}

/** Unión de los solventes de ambos conjuntos, por SMILES canónico; el nombre es el de la primera fuente que lo trae. */
export const SOLVENTES_DE_LISTA = unirSolventes();

/** La magnitud experimental con que se compara el orden calculado, para todos los conjuntos. */
export const MAGNITUD_DE_VALIDACION = 'fraccion_molar' as const;

/** Conversión de g/kg a fracción molar. Texto fijo: va donde se muestre el valor derivado o la correlación. */
export const FORMULA_FRACCION_MOLAR =
  'x₁ = (m/M₁) / (m/M₁ + 1000/M₂), con m = g de soluto por kg de solvente (el valor publicado), M₁ = masa molar del soluto y M₂ = masa molar del solvente, en g/mol, calculadas por OpenChemLib (relativeWeight de la fórmula molecular) desde el SMILES del conjunto';

/** Quién calcula las masas molares de la conversión (el OpenChemLib instalado). */
export const MOTOR_DE_MASAS_MOLARES: MotorRegistrado = MOTORES.openchemlib;

/** Masa molar (g/mol) de la molécula de un SMILES, con la tabla de masas atómicas de OpenChemLib. */
export function masaMolar(smiles: string): number {
  let mol: Molecule;
  try {
    mol = Molecule.fromSmiles(smiles);
  } catch (e) {
    throw new ErrorDeReferencia('(masa molar)', smiles, `no es un SMILES que OpenChemLib pueda leer (${e instanceof Error ? e.message : String(e)})`);
  }
  const m = mol.getMolecularFormula().relativeWeight;
  if (!Number.isFinite(m) || m <= 0) throw new ErrorDeReferencia('(masa molar)', smiles, `da una masa molar que no es un número positivo (${m})`);
  return m;
}

/** `FORMULA_FRACCION_MOLAR`. Estricta: toda entrada tiene que ser un número finito mayor que cero. */
export function fraccionMolarDesdeGPorKg(m: number, masaSoluto: number, masaSolvente: number): number {
  for (const [nombre, v] of [['m (g/kg)', m], ['M₁', masaSoluto], ['M₂', masaSolvente]] as const) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      throw new Error(`No se puede calcular la fracción molar: ${nombre} tiene que ser un número finito mayor que cero (llegó ${String(v)}).`);
    }
  }
  const nSoluto = m / masaSoluto;
  return nSoluto / (nSoluto + 1000 / masaSolvente);
}

export interface ValorDeValidacion {
  /** Fracción molar del soluto. */
  valor: number;
  /** Sólo si se derivó de g/kg: las masas molares usadas (g/mol). */
  masasMolares?: { soluto: number; solvente: number };
}

/** El valor experimental con que se valida una fila: la fracción molar publicada, o la derivada de g/kg. */
export function valorDeValidacion(c: ConjuntoExperimental, fila: FilaExperimental): ValorDeValidacion {
  if (c.magnitud === 'fraccion_molar') return { valor: fila.valor };
  const soluto = masaMolar(c.soluto.smiles);
  const solvente = masaMolar(fila.smiles);
  return { valor: fraccionMolarDesdeGPorKg(fila.valor, soluto, solvente), masasMolares: { soluto, solvente } };
}

/** Qué se correlaciona en un conjunto, en palabras (va en `DEFINICION_CORRELACION`). */
export function descripcionDeValidacion(c: ConjuntoExperimental): string {
  return c.magnitud === 'fraccion_molar'
    ? `la fracción molar publicada (${c.unidad}), sin conversión`
    : `la fracción molar derivada de los valores publicados (${c.unidad}), que se conservan al lado: ${FORMULA_FRACCION_MOLAR}`;
}
