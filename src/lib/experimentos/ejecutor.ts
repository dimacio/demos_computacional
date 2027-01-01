import { clavesUsadas, parametrosEfectivos, parametrosUsados, type ParametrosPaso } from '../../engines/parametros';
import { MOTORES, type MotorRegistrado } from '../../engines/versiones';
import type { FileKind, WorkspaceFile } from '../../types/workspace';
import {
  calcularDescriptores,
  calcularElectronica,
  calcularGeometria3D,
  declaracionDeArchivo,
  minimizarGeometria,
  smilesDeArchivo,
} from '../calculos';
import { DEFAULT_CRITERIA_FILENAME, resolveCampaignCriteria } from '../criteria';
import type { RegistroIonizacion, VeredictoInterlock } from '../harnessContenido';
import { InterlockError } from '../interlocks';
import { bytesToText, computeSha256, textToBytes } from '../provenance';
import type { ArchivoRef, EntradaPaso, IdHerramienta, PasoRegistrado } from './formato';

// Corre UN paso (una herramienta sobre un archivo) por las funciones gobernadas
// de `calculos.ts` y devuelve el archivo de salida más el registro del paso.
// No toca la interfaz ni el estado de la campaña: quien llama decide qué hacer
// con el archivo (crearlo en el árbol, comparar, etc.).

/** Las herramientas que hoy corren (`solvation` y `solvent_order` existen en el formato pero todavía no se ejecutan). */
export type HerramientaImplementada = Exclude<IdHerramienta, 'solvation' | 'solvent_order'>;

/** Tipos de archivo que admite cada herramienta que corre, en el orden en que los busca el panel. */
export const TIPOS_ADMITIDOS: Record<HerramientaImplementada, Array<'smiles' | 'mol3d'>> = {
  descriptors: ['smiles', 'mol3d'],
  geometry_3d: ['smiles', 'mol3d'],
  minimize: ['mol3d', 'smiles'],
  electronic: ['smiles', 'mol3d'],
};

const TIPOS_ADMITIDOS_NUEVAS: Record<Exclude<IdHerramienta, HerramientaImplementada>, Array<'smiles' | 'mol3d'>> = {
  solvation: ['smiles', 'mol3d'],
  // Su entrada son pasos anteriores, nunca un archivo de estructura.
  solvent_order: [],
};

/** Tipos de archivo de estructura que admite cualquier herramienta del formato, también las que todavía no corren. */
export function tiposAdmitidos(herramienta: IdHerramienta): Array<'smiles' | 'mol3d'> {
  return herramienta === 'solvation' || herramienta === 'solvent_order' ? TIPOS_ADMITIDOS_NUEVAS[herramienta] : TIPOS_ADMITIDOS[herramienta];
}

export function esImplementada(herramienta: IdHerramienta): herramienta is HerramientaImplementada {
  return herramienta !== 'solvation' && herramienta !== 'solvent_order';
}

/**
 * Mensaje de rechazo de una herramienta que el formato conoce pero que todavía no corre.
 * Nunca se devuelve un resultado ni se omite el paso en silencio.
 */
export function motivoNoImplementada(herramienta: IdHerramienta): string {
  return `La herramienta «${herramienta}» todavía no está implementada: no corre, no deja ningún número y el paso no se registra como hecho.`;
}

export interface ResultadoPaso {
  archivo: { nombre: string; kind: FileKind; bytes: Uint8Array };
  /** El texto que se le muestra al usuario al terminar la herramienta. */
  resumen: string;
  veredictos: VeredictoInterlock[];
  /** Registro del paso, estado `ok`. */
  registro: PasoRegistrado;
}

/** Un control (S1 o S3) frenó el paso: no hay archivo de salida ni números. */
export class PasoBloqueado extends Error {
  constructor(
    public causa: InterlockError,
    public registro: PasoRegistrado
  ) {
    super(causa.message);
    this.name = 'PasoBloqueado';
  }
}

export interface ContextoPaso {
  files: WorkspaceFile[];
  parametros?: Partial<ParametrosPaso>;
  signal?: AbortSignal;
  ahora?: string;
  /** Va antes de la extensión del nombre de salida (p. ej. para no pisar el archivo de otra corrida). */
  sufijo?: string;
}

/** Nombre base de un archivo de usuario: sin extensión, en minúscula, sólo [a-z0-9_-], hasta 36 caracteres. */
export function sanitizeBaseName(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 36) || 'ligando';
}

/** Librerías que intervienen en cada herramienta (lo que `R1` compara con lo registrado). */
export const MOTORES_POR_HERRAMIENTA: Record<IdHerramienta, MotorRegistrado[]> = {
  descriptors: [MOTORES.openchemlib],
  geometry_3d: [MOTORES.openchemlib],
  minimize: [MOTORES.openchemlib],
  electronic: [MOTORES.openchemlib, MOTORES.occjs],
  solvation: [MOTORES.openchemlib, MOTORES.occjs],
  // Ordena resultados ya calculados: no tiene motor de cálculo propio.
  solvent_order: [],
};

/** Sólo los números finitos de primer nivel del resultado (el bloque `harness` y los textos quedan afuera). */
function valoresDe(resultado: object): Record<string, number> {
  const valores: Record<string, number> = {};
  for (const [k, v] of Object.entries(resultado)) {
    if (typeof v === 'number' && Number.isFinite(v)) valores[k] = v;
  }
  return valores;
}

/** La regla de qué parámetros usa cada herramienta vive en `engines/parametros.ts`; se reexporta para la cadena y la repetición. */
export { clavesUsadas };

function conSufijo(base: string, sufijo: string | undefined, extension: string): string {
  return `${base}${sufijo ?? ''}${extension}`;
}

export async function ejecutarPaso(
  herramienta: IdHerramienta,
  entrada: WorkspaceFile,
  entradaPaso: EntradaPaso,
  ctx: ContextoPaso
): Promise<ResultadoPaso> {
  if (!esImplementada(herramienta)) throw new Error(motivoNoImplementada(herramienta));
  if (!(TIPOS_ADMITIDOS[herramienta] as FileKind[]).includes(entrada.kind)) {
    throw new Error(
      `La herramienta «${herramienta}» no admite archivos de tipo «${entrada.kind}» (${entrada.name}); admite: ${TIPOS_ADMITIDOS[herramienta].join(', ')}.`
    );
  }
  const fecha = ctx.ahora ?? new Date().toISOString();
  const base = sanitizeBaseName(entrada.name);
  const criterios = resolveCampaignCriteria(ctx.files);
  // Sin archivo de criterios no hay con qué gobernar el paso ni qué registrar: no se calcula ni se registra un nombre vacío.
  if (criterios.fileName === null || criterios.sha256 === null) {
    throw new Error(
      `La herramienta «${herramienta}» no puede correr: la campaña no tiene archivo de criterios (${DEFAULT_CRITERIA_FILENAME}) que gobierne el paso.`
    );
  }
  const refCriterios: ArchivoRef = { nombre: criterios.fileName, sha256: criterios.sha256 };
  const entradaArchivo: ArchivoRef = { nombre: entrada.name, sha256: entrada.sha256 };
  // Valida los pedidos antes de calcular: una clave desconocida o inválida es un error, no un valor por defecto.
  const parametros = parametrosUsados(herramienta, entrada.kind, parametrosEfectivos(ctx.parametros, herramienta));
  const calculo = {
    files: ctx.files,
    declaracion: declaracionDeArchivo(entrada),
    ahora: ctx.ahora,
    parametros: ctx.parametros,
  };

  let nombre: string;
  let kind: FileKind;
  let texto: string;
  let resumen: string;
  let veredictos: VeredictoInterlock[] = [];
  let ionizacion: RegistroIonizacion | undefined;
  let motores: MotorRegistrado[] = MOTORES_POR_HERRAMIENTA[herramienta];
  let valores: Record<string, number>;

  try {
    if (herramienta === 'descriptors') {
      const { motores: usados, ...desc } = calcularDescriptores(smilesDeArchivo(entrada), calculo);
      motores = usados;
      nombre = conSufijo(`${base}_descriptores`, ctx.sufijo, '.json');
      kind = 'descriptors';
      // Como toda salida nueva, el archivo dice qué motor lo calculó (los números de `valores` no lo incluyen).
      texto = JSON.stringify({ ...desc, motores: usados }, null, 2) + '\n';
      resumen = `MW ${desc.molecularWeight} Da, cLogP ${desc.clogP}, TPSA ${desc.tpsa} Å², MR ${desc.molarRefractivity}`;
      valores = valoresDe(desc);
    } else if (herramienta === 'geometry_3d') {
      const conf = calcularGeometria3D(smilesDeArchivo(entrada), base, calculo);
      nombre = conSufijo(`${base}_conf3d`, ctx.sufijo, '.mol');
      kind = 'mol3d';
      texto = conf.molBlock;
      resumen = `Confórmero 3D MMFF94 generado (${conf.atoms.length} átomos, con hidrógenos; carga ${conf.cargaUsada})`;
      veredictos = conf.veredictos;
      ionizacion = conf.ionizacion;
      motores = conf.motores;
      valores = valoresDe(conf);
    } else if (herramienta === 'minimize') {
      const min = minimizarGeometria(bytesToText(entrada.bytes), entrada.kind, `${base}_min`, entrada.name, calculo);
      nombre = conSufijo(`${base}_minimizado`, ctx.sufijo, '.mol');
      kind = 'mol3d';
      texto = min.molBlock;
      resumen = `Energía ${min.initialEnergy} → ${min.finalEnergy} kcal/mol (ΔE ${min.deltaEnergy}, RMSD ${min.rmsdShift} Å)`;
      veredictos = min.veredictos;
      ionizacion = min.ionizacion;
      motores = min.motores;
      valores = valoresDe(min);
    } else {
      const el = await calcularElectronica(smilesDeArchivo(entrada), { ...calculo, signal: ctx.signal });
      nombre = conSufijo(`${base}_electronica`, ctx.sufijo, '.json');
      kind = 'electronic';
      texto = JSON.stringify(el, null, 2) + '\n';
      // calcularElectronica ya falló si el SCF no convergió: acá siempre hay convergencia.
      resumen = `HOMO ${el.homoEv} eV, LUMO ${el.lumoEv} eV, Gap ${el.gapEv} eV, Dipolo ${el.dipoleDebye} D (${el.method}; carga ${el.charge})`;
      veredictos = el.harness.veredictos;
      ionizacion = el.harness.ionizacion;
      motores = el.harness.motores ?? motores;
      valores = valoresDe(el);
    }
  } catch (e) {
    if (e instanceof InterlockError) {
      const registro: PasoRegistrado = {
        herramienta,
        entrada: entradaPaso,
        parametros,
        estado: 'bloqueado',
        fecha,
        entradaArchivo,
        motores,
        criterios: refCriterios,
        veredictos: [e.veredicto],
      };
      throw new PasoBloqueado(e, registro);
    }
    throw e;
  }

  const bytes = textToBytes(texto);
  const registro: PasoRegistrado = {
    herramienta,
    entrada: entradaPaso,
    parametros,
    estado: 'ok',
    fecha,
    entradaArchivo,
    motores,
    criterios: refCriterios,
    veredictos,
    salida: { nombre, sha256: await computeSha256(bytes), valores },
  };
  if (ionizacion) registro.ionizacion = ionizacion;
  return { archivo: { nombre, kind, bytes }, resumen, veredictos, registro };
}
