import { Molecule } from 'openchemlib';
import { CONFIGURACION_COSMORS, cosmoRs, type TerminosCosmoRs } from '../engines/cosmors';
import { smilesCanonico } from './solvatacion/referencia';
import { EngineError } from '../engines/errors';
import { generateConformer, minimizeMmff94, registerOclResources, type Geometry3D } from '../engines/ocl3d';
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
  cargaImplicadaPorProtonacion,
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

/**
 * Anillos de una molécula: número ciclomático (enlaces − átomos + fragmentos),
 * igual al tamaño del conjunto mínimo de anillos, con los átomos y enlaces de
 * OpenChemLib. Al leer el SMILES, OpenChemLib convierte los H explícitos comunes
 * («[H]») en implícitos, que no cuentan; un H que queda como átomo (p. ej. un
 * isótopo, «[2H]») suma un átomo y un enlace, y se cancela. No se usa `getRingSet().getSize()`: en sistemas
 * puenteados cuenta anillos de más (norbornano 3, cubano 22; el mínimo es 2 y 5).
 */
export function anillosDe(smiles: string): number {
  const mol = Molecule.fromSmiles(smiles);
  mol.ensureHelperArrays(Molecule.cHelperNeighbours);
  return mol.getAllBonds() - mol.getAllAtoms() + mol.getFragments().length;
}

export interface SolvatacionGobernada {
  terminos: TerminosCosmoRs;
  /** residual + combinatorial (kJ/mol). */
  rt_ln_gamma: number;
  temperaturaK: number;
  /** `smiles` tal como llegó; la geometría y los anillos salen de `canonico`. */
  soluto: { smiles: string; canonico: string; anillos: number; geometria: Geometry3D };
  /** Los anillos del solvente se cuentan y se registran; occjs recibe sólo los del soluto. */
  solvente: { nombre: string; smiles: string; canonico: string; anillos: number; geometria: Geometry3D };
  configuracion: typeof CONFIGURACION_COSMORS;
  /** Qué se hizo con los confórmeros, armado de los parámetros. */
  confórmeros: string;
  harness: BloqueHarness;
}

/** «un confórmero por molécula, MMFF94, semilla N, tope M iteraciones». */
export function textoConformeros(p: { semilla: number; max_iteraciones: number }): string {
  return `un confórmero por molécula, MMFF94, semilla ${p.semilla}, tope ${p.max_iteraciones} iteraciones`;
}

/** openCOSMO-RS sólo se calcula con especies neutras (carga total 0) de un solo fragmento: si no, S1 bloquea sin calcular. */
function exigirNeutraDeUnFragmento(
  rol: 'soluto' | 'solvente',
  etiqueta: string,
  e: { cargaFormal: number; fragmentos: number },
  criterios: ResolvedCampaignCriteria,
  ahora?: string
) {
  const problemas = [
    ...(e.cargaFormal !== 0 ? [`tiene carga formal total ${e.cargaFormal}`] : []),
    ...(e.fragmentos > 1 ? [`tiene ${e.fragmentos} fragmentos`] : []),
  ];
  if (problemas.length === 0) return;
  throw new InterlockError(
    veredicto(
      'S1',
      'bloquea',
      `S1: el ${rol} ${etiqueta} ${problemas.join(' y ')}; openCOSMO-RS se calcula sólo con especies neutras de un solo fragmento. No se calculó.`,
      criterios,
      ahora
    )
  );
}

/** Confórmero de OpenChemLib + MMFF94; una minimización que no convergió es S3 (nombra la molécula). */
function geometriaMmff(
  rol: 'soluto' | 'solvente',
  smiles: string,
  p: { semilla: number; max_iteraciones: number },
  criterios: ResolvedCampaignCriteria,
  ahora?: string
): Geometry3D {
  try {
    const res = minimizeMmff94(generateConformer(smiles, p.semilla).molfile, { maxIterations: p.max_iteraciones });
    if (!res.converged) {
      throw new EngineError('ocl', `MMFF94 no convergió en el tope de ${res.iterationsUpperBound} iteraciones para el ${rol}; no se calcula con una geometría a medio minimizar.`, {
        noConvergio: true,
      });
    }
    return res.geometry;
  } catch (e) {
    throw comoS3(e, criterios, ahora);
  }
}

/**
 * Energía libre de solvatación openCOSMO-RS de un soluto en un solvente,
 * gobernada. Antes de calcular: soluto y solvente neutros y de un solo
 * fragmento (S1 bloquea), y el soluto además pasa por S1 como siempre. Cada
 * molécula: un confórmero de OpenChemLib + MMFF94 con la semilla y el tope de los
 * parámetros, generado desde su SMILES CANÓNICO (`smilesCanonico`): dos escrituras
 * de la misma molécula dan la misma geometría y los mismos números. Los anillos del soluto (número ciclomático con OpenChemLib, `anillosDe`) se pasan
 * explícitos al motor. Sin convergencia (MMFF94 o un SCF de openCOSMO-RS) → S3,
 * sin número; un cálculo cancelado sale como el `EngineError` con `cancelado`
 * del motor; cualquier otro error del motor sale tal cual, nombrándolo. La
 * temperatura es obligatoria (no tiene valor por defecto).
 */
export async function calcularSolvatacion(
  soluto: { smiles: string },
  solvente: { smiles: string; nombre: string },
  ctx: ContextoCalculo & { signal?: AbortSignal }
): Promise<SolvatacionGobernada> {
  const efectivos = parametrosEfectivos(ctx.parametros, 'solvation');
  const parametros = parametrosUsados('solvation', 'smiles', efectivos);
  const temperaturaK = parametros.temperatura as number;
  const motores = [MOTORES.openchemlib, MOTORES.occjs];
  const criterios = resolveCampaignCriteria(ctx.files);
  const eSoluto = estructuraParaIonizacion({ smiles: soluto.smiles });
  exigirNeutraDeUnFragmento('soluto', `«${soluto.smiles}»`, eSoluto, criterios, ctx.ahora);
  const eSolvente = estructuraParaIonizacion({ smiles: solvente.smiles });
  exigirNeutraDeUnFragmento('solvente', `«${solvente.nombre}» («${solvente.smiles}»)`, eSolvente, criterios, ctx.ahora);
  // Un estado ionizado DECLARADO tampoco se calcula: la especie que se pide es cargada, aunque esté dibujada neutra.
  const implicada = ctx.declaracion ? cargaImplicadaPorProtonacion(ctx.declaracion) : null;
  if (implicada !== null && implicada !== 0) {
    throw new InterlockError(
      veredicto(
        'S1',
        'bloquea',
        `S1: la ionización declarada para el soluto implica carga ${implicada}; openCOSMO-RS se calcula sólo con especies neutras de un solo fragmento. No se calculó.`,
        criterios,
        ctx.ahora
      )
    );
  }
  const { v1, registro } = gobernarS1(eSoluto, ctx);
  exigirCarga(0, registro, criterios, ctx.ahora);

  await registerOclResources();
  const canonicoSoluto = smilesCanonico(soluto.smiles);
  const canonicoSolvente = smilesCanonico(solvente.smiles);
  const gSoluto = geometriaMmff('soluto', canonicoSoluto, efectivos, criterios, ctx.ahora);
  const gSolvente = geometriaMmff('solvente', canonicoSolvente, efectivos, criterios, ctx.ahora);
  exigirCarga(gSoluto.formalCharge, registro, criterios, ctx.ahora);
  const anillos = anillosDe(canonicoSoluto);
  const anillosSolvente = anillosDe(canonicoSolvente);

  let terminos: TerminosCosmoRs;
  try {
    terminos = await cosmoRs({ soluto: gSoluto, solvente: gSolvente, temperaturaK, anillosSoluto: anillos }, { signal: ctx.signal });
  } catch (e) {
    throw comoS3(e, criterios, ctx.ahora);
  }
  if (terminos.numRings !== anillos) {
    throw new EngineError('cosmors', `occjs informó ${String(terminos.numRings)} anillos y se le pasaron ${anillos}; no se informa el resultado.`);
  }
  const noFinitos = Object.entries(terminos).filter(([, v]) => typeof v !== 'number' || !Number.isFinite(v));
  if (noFinitos.length > 0) {
    throw new EngineError('cosmors', `openCOSMO-RS devolvió valores que no son números finitos: ${noFinitos.map(([k]) => k).join(', ')}.`);
  }
  const v3 = veredicto('S3', 'pasa', 'S3: MMFF94 (soluto y solvente) y los SCF de openCOSMO-RS convergieron.', criterios, ctx.ahora);
  return {
    terminos: { ...terminos },
    rt_ln_gamma: terminos.residual + terminos.combinatorial,
    temperaturaK,
    soluto: { smiles: soluto.smiles, canonico: canonicoSoluto, anillos, geometria: gSoluto },
    solvente: { nombre: solvente.nombre, smiles: solvente.smiles, canonico: canonicoSolvente, anillos: anillosSolvente, geometria: gSolvente },
    configuracion: CONFIGURACION_COSMORS,
    confórmeros: textoConformeros(efectivos),
    harness: bloque(criterios, registro, [v1, v3], motores, parametros),
  };
}
