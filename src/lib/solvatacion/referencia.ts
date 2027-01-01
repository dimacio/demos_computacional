/**
 * Datos experimentales de referencia para la solvatación y lista de solventes.
 *
 * Dos tablas publicadas, empaquetadas tal cual las imprime la fuente, con su
 * cita, su temperatura y su unidad (`src/data/referencia/*.json`). Este módulo
 * las lee con un lector estricto (S8): un conjunto incompleto no entra, y lo
 * que la fuente no informa se escribe «no informada por la fuente», no se
 * infiere. No calcula nada a partir de los valores.
 */
import { Molecule } from 'openchemlib';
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
