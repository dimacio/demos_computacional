import { EngineError } from '../engines/errors';
import { parametrosEfectivos, parametrosUsados, type ParametrosPaso } from '../engines/parametros';
import { MOTORES, type MotorRegistrado } from '../engines/versiones';
import type { ProtonationDeclaration, WorkspaceFile } from '../types/workspace';
import {
  computeDescriptorsFromSmiles,
  computeElectronicProperties,
  extractSmilesFromText,
  generate3DConformerMol,
  minimizeGeometry3D,
  type ComputedDescriptors,
  type ElectronicProperties,
} from './chemistry';
import { resolveCampaignCriteria, type ResolvedCampaignCriteria } from './criteria';
import {
  agregarPropiedadesMol,
  leerHarnessDeMol,
  propiedadesMolDelHarness,
  type BloqueHarness,
  type RegistroIonizacion,
  type VeredictoInterlock,
} from './harnessContenido';
import {
  detectIonizableGroups,
  estructuraParaIonizacion,
  evaluarIonizacion,
  tieneCargaFormal,
  esSalOMezclaCargada,
  InterlockError,
  veredicto,
} from './interlocks';
import type { IonizableGroupHit } from '../types/workspace';
import { bytesToText } from './provenance';

// Cálculos gobernados por el harness. La app llama SÓLO a estas funciones para
// geometría 3D, minimización y propiedades electrónicas: antes de cada motor
// corre el interlock S1 (ionización declarada, carga declarada) y después el S3
// (convergencia). Cada salida lleva sus veredictos con el SHA-256 del archivo de
// criterios que los gobernó.

export interface ContextoCalculo {
  /** Archivos de la campaña: de acá sale el archivo de criterios. */
  files: WorkspaceFile[];
  /** Declaración de ionización (S1) para esta estructura. */
  declaracion?: ProtonationDeclaration;
  ahora?: string;
  /** Parámetros pedidos para el motor; los que faltan toman el valor por defecto. */
  parametros?: Partial<ParametrosPaso>;
}

export interface SalidaGobernada {
  veredictos: VeredictoInterlock[];
  ionizacion: RegistroIonizacion;
  /** Carga total que recibió el motor. */
  cargaUsada: number;
  /** Librerías y versiones que corrieron el cálculo. */
  motores: MotorRegistrado[];
  /** Parámetros que el motor usó con esta entrada (los mismos que registra el paso: `clavesUsadas`). */
  parametros: Partial<ParametrosPaso>;
}

/** Declaración de ionización de un archivo: la que hizo el usuario o la que viaja en su contenido (.mol de salida). */
export function declaracionDeArchivo(file: WorkspaceFile): ProtonationDeclaration | undefined {
  if (file.declaracionIonizacion) return file.declaracionIonizacion;
  if (file.kind === 'mol3d') return leerHarnessDeMol(bytesToText(file.bytes))?.ionizacion?.declaracion;
  return undefined;
}

/** SMILES de un archivo de ligando (.smi, o la propiedad SMILES de un .mol). */
export function smilesDeArchivo(file: WorkspaceFile): string {
  const text = bytesToText(file.bytes);
  if (file.kind === 'smiles') return extractSmilesFromText(text);
  const sdfMatch = text.match(/> <SMILES>\r?\n([^\r\n]+)/);
  if (sdfMatch) return sdfMatch[1].trim();
  return extractSmilesFromText(text);
}

/** La estructura que S1 evalúa para ese archivo y esa herramienta (la minimización de un .mol usa su molfile; el resto, el SMILES). */
function estructuraDelPaso(file: WorkspaceFile, toolId: string) {
  return toolId === 'minimize' && file.kind === 'mol3d'
    ? estructuraParaIonizacion({ molfile: bytesToText(file.bytes) })
    : estructuraParaIonizacion({ smiles: smilesDeArchivo(file) });
}

/** La ventana de declaración de S1 puede destrabar este caso: criterios válidos, no es sal y hay grupos o carga que constatar. */
export function ventanaS1Aplica(ctx: Pick<ReturnType<typeof contextoDeclaracion>, 'criteriosValidos' | 'bloqueadaPorSal' | 'grupos' | 'requiereConstanciaCarga'>): boolean {
  return ctx.criteriosValidos && !ctx.bloqueadaPorSal && (ctx.grupos.length > 0 || ctx.requiereConstanciaCarga);
}

/**
 * S1 evaluado ANTES de correr, con la misma estructura y la misma declaración
 * (`declaracionDeArchivo`) que usa el paso. `bloquea` con `ventana: true` es lo
 * que la ventana de S1 puede resolver declarando; `bloquea` con `ventana: false`
 * (sal, criterios inválidos) no lo resuelve nada que el usuario pueda declarar.
 * No corre ningún motor.
 */
export function evaluarS1Previo(
  file: WorkspaceFile,
  toolId: string,
  files: WorkspaceFile[],
  ahora?: string
): { veredicto: VeredictoInterlock; ventana: boolean } {
  const r = evaluarIonizacion({
    estructura: estructuraDelPaso(file, toolId),
    declaracion: declaracionDeArchivo(file),
    criterios: resolveCampaignCriteria(files),
    ahora,
  });
  return { veredicto: r.veredicto, ventana: r.veredicto.estado === 'bloquea' && ventanaS1Aplica(contextoDeclaracion(file, toolId, files)) };
}

/**
 * Lo que necesita la ventana de declaración de S1 para un archivo y una
 * herramienta: la misma estructura que evalúa el cálculo gobernado (la
 * minimización de un .mol usa su molfile; el resto, el SMILES), sus grupos
 * ionizables y el pH del archivo de criterios.
 */
export function contextoDeclaracion(
  file: WorkspaceFile,
  toolId: string,
  files: WorkspaceFile[]
): {
  smiles: string;
  cargaEstructura: number;
  grupos: IonizableGroupHit[];
  /** Carga formal y ningún grupo detectado: la ventana pide constancia de la carga total. */
  requiereConstanciaCarga: boolean;
  /** Sal o mezcla con especies cargadas: S1 la bloquea sin constancia posible; la ventana no puede destrabarla. */
  bloqueadaPorSal: boolean;
  ph: number;
  criteriosArchivo: string | null;
  criteriosSha256: string | null;
  criteriosValidos: boolean;
} {
  const criterios = resolveCampaignCriteria(files);
  const e = estructuraDelPaso(file, toolId);
  const ion = criterios.criteria.ionizacion;
  const grupos = detectIonizableGroups(e.smiles, ion.pH, { pkaMin: ion.pka_min, pkaMax: ion.pka_max });
  return {
    smiles: e.smiles,
    cargaEstructura: e.cargaFormal,
    grupos,
    bloqueadaPorSal: esSalOMezclaCargada(e),
    requiereConstanciaCarga: grupos.length === 0 && tieneCargaFormal(e) && !esSalOMezclaCargada(e),
    ph: ion.pH,
    criteriosArchivo: criterios.fileName,
    criteriosSha256: criterios.sha256,
    criteriosValidos: criterios.valid,
  };
}

function gobernarS1(
  estructura: { smiles: string; cargaFormal: number; atomosConCarga?: number; fragmentos?: number },
  ctx: ContextoCalculo
): { criterios: ResolvedCampaignCriteria; v1: VeredictoInterlock; registro: RegistroIonizacion } {
  const criterios = resolveCampaignCriteria(ctx.files);
  const r = evaluarIonizacion({ estructura, declaracion: ctx.declaracion, criterios, ahora: ctx.ahora });
  if (r.veredicto.estado === 'bloquea' || !r.registro) throw new InterlockError(r.veredicto);
  return { criterios, v1: r.veredicto, registro: r.registro };
}

/** Un motor que no convergió sale como S3; cualquier otro error sale tal cual. */
function comoS3(e: unknown, criterios: ResolvedCampaignCriteria, ahora?: string): unknown {
  if (e instanceof EngineError && e.noConvergio) {
    return new InterlockError(veredicto('S3', 'bloquea', `S3: ${e.cause}`, criterios, ahora));
  }
  return e;
}

function exigirCarga(obtenida: number, registro: RegistroIonizacion, criterios: ResolvedCampaignCriteria, ahora?: string) {
  if (obtenida !== registro.cargaUsada) {
    throw new InterlockError(
      veredicto(
        'S1',
        'bloquea',
        `S1: el motor recibió carga ${obtenida} y la carga que correspondía era ${registro.cargaUsada}; no se informa el resultado.`,
        criterios,
        ahora
      )
    );
  }
}

function bloque(
  criterios: ResolvedCampaignCriteria,
  registro: RegistroIonizacion,
  veredictos: VeredictoInterlock[],
  motores: MotorRegistrado[],
  parametros: Partial<ParametrosPaso>
): BloqueHarness {
  return {
    criterios: { archivo: criterios.fileName ?? '', sha256: criterios.sha256 ?? '' },
    ionizacion: registro,
    veredictos,
    motores,
    parametros,
  };
}

/** Descriptores moleculares (OpenChemLib). No aplica ningún interlock; sólo registra el motor. */
export function calcularDescriptores(smiles: string, _ctx: ContextoCalculo): ComputedDescriptors & { motores: MotorRegistrado[] } {
  return { ...computeDescriptorsFromSmiles(smiles), motores: [MOTORES.openchemlib] };
}

/** Confórmero 3D + MMFF94, gobernado por S1 y S3. */
export function calcularGeometria3D(
  smiles: string,
  title: string,
  ctx: ContextoCalculo
): ReturnType<typeof generate3DConformerMol> & SalidaGobernada {
  const efectivos = parametrosEfectivos(ctx.parametros);
  const parametros = parametrosUsados('geometry_3d', 'smiles', efectivos);
  const motores = [MOTORES.openchemlib];
  const { criterios, v1, registro } = gobernarS1(estructuraParaIonizacion({ smiles }), ctx);
  let conf: ReturnType<typeof generate3DConformerMol>;
  try {
    conf = generate3DConformerMol(smiles, title, efectivos);
  } catch (e) {
    throw comoS3(e, criterios, ctx.ahora);
  }
  exigirCarga(conf.formalCharge, registro, criterios, ctx.ahora);
  const v3 = veredicto('S3', 'pasa', 'S3: MMFF94 convergió.', criterios, ctx.ahora);
  const veredictos = [v1, v3];
  return {
    ...conf,
    molBlock: agregarPropiedadesMol(conf.molBlock, propiedadesMolDelHarness(bloque(criterios, registro, veredictos, motores, parametros))),
    veredictos,
    ionizacion: registro,
    cargaUsada: registro.cargaUsada,
    motores,
    parametros,
  };
}

/** Minimización MMFF94 de un .mol 3D o de un SMILES, gobernada por S1 y S3. */
export function minimizarGeometria(
  inputText: string,
  fileKind: string,
  title: string,
  sourceName: string,
  ctx: ContextoCalculo
): ReturnType<typeof minimizeGeometry3D> & SalidaGobernada {
  const efectivos = parametrosEfectivos(ctx.parametros);
  const parametros = parametrosUsados('minimize', fileKind, efectivos);
  const motores = [MOTORES.openchemlib];
  let estructura: { smiles: string; cargaFormal: number; atomosConCarga?: number; fragmentos?: number };
  let declaracion = ctx.declaracion;
  if (fileKind === 'mol3d') {
    if (!inputText.includes('V2000')) throw new Error(`No se pudo leer una estructura de ${sourceName}`);
    estructura = estructuraParaIonizacion({ molfile: inputText });
    declaracion ??= leerHarnessDeMol(inputText)?.ionizacion?.declaracion;
  } else {
    const smiles = extractSmilesFromText(inputText);
    if (!smiles) throw new Error(`No se pudo leer una estructura de ${sourceName}`);
    estructura = estructuraParaIonizacion({ smiles });
  }
  const { criterios, v1, registro } = gobernarS1(estructura, { ...ctx, declaracion });
  let min: ReturnType<typeof minimizeGeometry3D>;
  try {
    min = minimizeGeometry3D(inputText, fileKind, title, sourceName, efectivos);
  } catch (e) {
    throw comoS3(e, criterios, ctx.ahora);
  }
  exigirCarga(min.formalCharge, registro, criterios, ctx.ahora);
  const v3 = veredicto('S3', 'pasa', 'S3: MMFF94 convergió.', criterios, ctx.ahora);
  const veredictos = [v1, v3];
  return {
    ...min,
    molBlock: agregarPropiedadesMol(min.molBlock, propiedadesMolDelHarness(bloque(criterios, registro, veredictos, motores, parametros))),
    veredictos,
    ionizacion: registro,
    cargaUsada: registro.cargaUsada,
    motores,
    parametros,
  };
}

export type ElectronicaGobernada = ElectronicProperties & { harness: BloqueHarness };

/**
 * Propiedades electrónicas GFN2-xTB, gobernadas por S1 (la carga que recibe xTB
 * es la declarada) y S3 (un SCF sin converger no da ningún número: falla).
 */
export async function calcularElectronica(
  smiles: string,
  ctx: ContextoCalculo & { signal?: AbortSignal }
): Promise<ElectronicaGobernada> {
  const efectivos = parametrosEfectivos(ctx.parametros);
  const parametros = parametrosUsados('electronic', 'smiles', efectivos);
  const motores = [MOTORES.openchemlib, MOTORES.occjs];
  const { criterios, v1, registro } = gobernarS1(estructuraParaIonizacion({ smiles }), ctx);
  let el: ElectronicProperties;
  try {
    el = await computeElectronicProperties(smiles, { signal: ctx.signal }, efectivos);
  } catch (e) {
    throw comoS3(e, criterios, ctx.ahora);
  }
  if (!el.converged) {
    throw new InterlockError(
      veredicto('S3', 'bloquea', `S3: ${el.cause ?? 'el SCF de GFN2-xTB no convergió.'}`, criterios, ctx.ahora)
    );
  }
  exigirCarga(el.charge, registro, criterios, ctx.ahora);
  const v3 = veredicto('S3', 'pasa', 'S3: MMFF94 y el SCF de GFN2-xTB convergieron.', criterios, ctx.ahora);
  return { ...el, harness: bloque(criterios, registro, [v1, v3], motores, parametros) };
}
