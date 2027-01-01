import type { MotorRegistrado } from '../engines/versiones';
import type { ParametrosPaso } from '../engines/parametros';
import type { ProtonationDeclaration } from '../types/workspace';

// Formato con que los veredictos del harness viajan DENTRO del archivo de salida
// de cada cálculo (propiedades del .mol, clave `harness` del .json). El auditor
// los lee del contenido, no de metadatos sueltos: si se pierde el hash del
// archivo de criterios, o la ionización se omitió, el archivo queda rechazado y
// sus discrepancias viajan al modelo (S2).

/**
 * Reglas con un control en el código (diseño 2026-12-31). S4–S7 las aplica el
 * ordenamiento de solventes (`solvent_order`) y quedan en su archivo como
 * veredictos; S8 (lector de los datos de referencia) y S9 (formato del paso y
 * ordenamiento por SMILES canónico) corren sin emitir veredictos. La lista que
 * ven el usuario y el modelo es `INTERLOCKS_ACTIVOS`.
 */
export type ReglaActiva = 'S1' | 'S2' | 'S3' | 'R1' | 'S4' | 'S5' | 'S6' | 'S7' | 'S8' | 'S9';

export type EstadoVeredicto = 'pasa' | 'bloquea' | 'omitida';

export interface VeredictoInterlock {
  regla: ReglaActiva;
  estado: EstadoVeredicto;
  motivo: string;
  /** Nombre del archivo de criterios que gobernó el veredicto (null: la campaña no tenía). */
  criteriosArchivo: string | null;
  /** SHA-256 de ese archivo en el momento del veredicto (null: la campaña no tenía). */
  criteriosSha256: string | null;
  evaluadoEn: string;
}

export interface RegistroIonizacion {
  estado: 'declarada' | 'omitida' | 'sin_grupos' | 'carga_confirmada';
  ph: number;
  /** Suma de cargas formales de la estructura de entrada. */
  cargaEstructura: number;
  /** Carga que implica la declaración (null si no hay declaración). */
  cargaDeclarada: number | null;
  /** Carga que recibieron los motores. */
  cargaUsada: number;
  declaracion?: ProtonationDeclaration;
}

export interface BloqueHarness {
  criterios: { archivo: string; sha256: string };
  ionizacion: RegistroIonizacion;
  veredictos: VeredictoInterlock[];
  /** Librerías y versiones que corrieron el cálculo (los archivos anteriores no lo traen). */
  motores?: MotorRegistrado[];
  /** Parámetros que el motor usó con esa entrada (los archivos anteriores no lo traen). */
  parametros?: Partial<ParametrosPaso>;
}

const PROP_CRITERIOS = 'HARNESS_CRITERIOS';
const PROP_VEREDICTOS = 'HARNESS_VEREDICTOS';
const PROP_IONIZACION = 'IONIZACION';
const PROP_MOTORES = 'HARNESS_MOTORES';
const PROP_PARAMETROS = 'HARNESS_PARAMETROS';

/** Propiedades del bloque MOL (una línea de JSON por propiedad). */
export function propiedadesMolDelHarness(b: BloqueHarness): Record<string, string> {
  return {
    [PROP_IONIZACION]: JSON.stringify(b.ionizacion),
    [PROP_CRITERIOS]: `${b.criterios.archivo} sha256=${b.criterios.sha256}`,
    [PROP_VEREDICTOS]: JSON.stringify(b.veredictos),
    ...(b.motores ? { [PROP_MOTORES]: JSON.stringify(b.motores) } : {}),
    ...(b.parametros ? { [PROP_PARAMETROS]: JSON.stringify(b.parametros) } : {}),
  };
}

/** Agrega propiedades al final de un registro MOL/SDF, antes de `$$$$`. */
export function agregarPropiedadesMol(molBlock: string, props: Record<string, string>): string {
  const extra = Object.entries(props)
    .map(([k, v]) => `> <${k}>\n${v}\n`)
    .join('\n');
  const i = molBlock.lastIndexOf('$$$$');
  if (i < 0) return `${molBlock}${extra}\n$$$$\n`;
  return `${molBlock.slice(0, i)}${extra}\n${molBlock.slice(i)}`;
}

function propiedadMol(text: string, nombre: string): string | undefined {
  const lineas = text.split(/\r?\n/);
  const i = lineas.findIndex((l) => l.trim() === `> <${nombre}>`);
  return i >= 0 ? lineas[i + 1] : undefined;
}

function jsonSeguro<T>(s: string | undefined): T | undefined {
  if (s === undefined) return undefined;
  try {
    return JSON.parse(s) as T;
  } catch {
    return undefined;
  }
}

/** Bloque del harness leído de un .mol (null si el archivo no trae ninguno: p. ej. uno subido por el usuario). */
export function leerHarnessDeMol(text: string): Partial<BloqueHarness> | null {
  const crit = propiedadMol(text, PROP_CRITERIOS);
  const ver = propiedadMol(text, PROP_VEREDICTOS);
  const ion = propiedadMol(text, PROP_IONIZACION);
  const mot = propiedadMol(text, PROP_MOTORES);
  const par = propiedadMol(text, PROP_PARAMETROS);
  if ([crit, ver, ion, mot, par].every((p) => p === undefined)) return null;
  const m = crit?.match(/^(.*?) sha256=(\S*)\s*$/);
  return {
    criterios: m ? { archivo: m[1], sha256: m[2] } : undefined,
    veredictos: jsonSeguro<VeredictoInterlock[]>(ver),
    ionizacion: jsonSeguro<RegistroIonizacion>(ion),
    motores: jsonSeguro<MotorRegistrado[]>(mot),
    parametros: jsonSeguro<Partial<ParametrosPaso>>(par),
  };
}

/** Bloque del harness leído de un .json de salida (null si no trae la clave `harness`). */
export function leerHarnessDeJson(text: string): Partial<BloqueHarness> | null {
  const obj = jsonSeguro<{ harness?: Partial<BloqueHarness> }>(text);
  if (!obj || typeof obj !== 'object' || !obj.harness) return null;
  return obj.harness;
}

const HEX64 = /^[0-9a-f]{64}$/;

/** Lo que el auditor objeta de un bloque del harness. Vacío: el bloque está completo. */
export function discrepanciasDelHarness(b: Partial<BloqueHarness>): string[] {
  const out: string[] = [];
  const sha = b.criterios?.sha256 ?? '';
  if (!HEX64.test(sha)) {
    out.push('El archivo no registra el SHA-256 del archivo de criterios que gobernó el cálculo.');
  }
  if (!Array.isArray(b.veredictos) || b.veredictos.length === 0) {
    out.push('El archivo no registra los veredictos de los interlocks que gobernaron el cálculo.');
  } else {
    for (const v of b.veredictos) {
      if (!HEX64.test(v.criteriosSha256 ?? '')) {
        out.push(`Veredicto ${v.regla} sin hash del archivo de criterios: no se puede saber qué criterios lo gobernaron.`);
      } else if (HEX64.test(sha) && v.criteriosSha256 !== sha) {
        out.push(`Veredicto ${v.regla} con un hash de criterios distinto del registrado en el archivo.`);
      }
      if (v.estado === 'omitida') {
        out.push(`${v.regla}: ${v.motivo}`);
      } else if (v.estado === 'bloquea') {
        out.push(`${v.regla} bloqueaba el cálculo y aun así hay un resultado: ${v.motivo}`);
      }
    }
  }
  return out;
}
