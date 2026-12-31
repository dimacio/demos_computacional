/**
 * Confórmero 3D y minimización MMFF94 con OpenChemLib.
 *
 * Adaptador de un solo motor: no conoce la interfaz gráfica ni el formato de
 * los archivos de la app. Todo fallo sale como `EngineError('ocl', ...)`; no
 * hay método sustituto.
 */
import { ConformerGenerator, ForceFieldMMFF94, Molecule, Resources } from 'openchemlib';
import { EngineError } from './errors';

export const OCL_METHOD = 'MMFF94 (OpenChemLib ForceFieldMMFF94)';

export type Geometry3D = {
  atomicNumbers: number[];
  /** Coordenadas en ångström, planas [x0,y0,z0,x1,...], con hidrógenos explícitos. */
  xyz: number[];
  molfile: string;
  smiles: string;
  formalCharge: number;
};

export type Mmff94Result = {
  geometry: Geometry3D;
  /** kcal/mol, antes de minimizar. */
  initialEnergy: number;
  /** kcal/mol, después de minimizar. */
  finalEnergy: number;
  /**
   * Cota superior de las iteraciones usadas, no el número exacto: es el tope
   * `maxIts` pasado al minimizador (4000 por defecto). OpenChemLib no expone
   * cuántas iteraciones hizo, sólo el código de retorno.
   */
  iterationsUpperBound: number;
  /** `true` si OpenChemLib devolvió 0 (gradiente y energía bajo tolerancia). */
  converged: boolean;
};

const MAX_ITERACIONES = 4000; // el valor por defecto de OpenChemLib

let recursosRegistrados = false;
let falloRegistro: EngineError | null = null;

/**
 * Registra los recursos estáticos que OpenChemLib necesita para el generador
 * de confórmeros y MMFF94. Hay que esperarla una vez antes del primer uso: en
 * Node lee el `resources.json` del paquete; en el navegador lo pide a la
 * propia app (`public/lib/ocl/resources.json`, copia del de la versión
 * instalada de `openchemlib`).
 */
export async function registerOclResources(): Promise<void> {
  if (recursosRegistrados) return;
  try {
    if (typeof window === 'undefined') {
      Resources.registerFromNodejs();
    } else {
      const url = `${import.meta.env.BASE_URL}lib/ocl/resources.json`;
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`${url} respondió ${resp.status}`);
      Resources.register(await resp.text());
    }
  } catch (e) {
    falloRegistro = new EngineError('ocl', `No se pudieron cargar los recursos de OpenChemLib: ${mensaje(e)}`);
    throw falloRegistro;
  }
  falloRegistro = null;
  recursosRegistrados = true;
}

function mensaje(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function exigirRecursos(): void {
  if (!recursosRegistrados) {
    if (falloRegistro) throw falloRegistro;
    throw new EngineError(
      'ocl',
      'Los recursos de OpenChemLib no están registrados: falta esperar registerOclResources() al arrancar.',
    );
  }
}

function aGeometria(mol: Molecule, smiles: string): Geometry3D {
  const n = mol.getAllAtoms();
  const atomicNumbers: number[] = [];
  const xyz: number[] = [];
  let formalCharge = 0;
  for (let i = 0; i < n; i++) {
    atomicNumbers.push(mol.getAtomicNo(i));
    xyz.push(mol.getAtomX(i), mol.getAtomY(i), mol.getAtomZ(i));
    formalCharge += mol.getAtomCharge(i);
  }
  return { atomicNumbers, xyz, molfile: mol.toMolfile(), smiles, formalCharge };
}

/** Confórmero 3D (con H explícitos) a partir de un SMILES. No minimiza. */
export function generateConformer(smiles: string, seed: number): Geometry3D {
  exigirRecursos();
  const texto = (smiles ?? '').trim();
  if (!texto) {
    throw new EngineError('ocl', 'No se pudo leer una estructura: el SMILES está vacío.');
  }
  let mol: Molecule;
  try {
    mol = Molecule.fromSmiles(texto);
  } catch (e) {
    throw new EngineError('ocl', `No se pudo leer el SMILES «${texto}»: ${mensaje(e)}`);
  }
  if (mol.getAllAtoms() === 0) {
    throw new EngineError('ocl', `No se pudo leer una estructura del SMILES «${texto}».`);
  }
  const canonico = mol.toIsomericSmiles();
  let conf: Molecule | null;
  try {
    conf = new ConformerGenerator(seed).getOneConformerAsMolecule(mol);
  } catch (e) {
    throw new EngineError('ocl', `El generador de confórmeros falló para «${texto}»: ${mensaje(e)}`);
  }
  if (!conf) {
    throw new EngineError('ocl', `El generador de confórmeros no encontró ninguna geometría para «${texto}».`);
  }
  return aGeometria(conf, canonico);
}

/**
 * Lee un molfile 3D tal cual, sin minimizar ni regenerar nada: las coordenadas
 * de salida son las del molfile. Se prefiere a `minimizeMmff94(..., {maxIterations: 0})`
 * porque no pasa por el campo de fuerzas y no hay nada que pueda moverlas.
 */
export function geometryFromMolfile(molfile: string): Geometry3D {
  let mol: Molecule;
  try {
    mol = Molecule.fromMolfile(molfile);
  } catch (e) {
    throw new EngineError('ocl', `No se pudo leer el molfile: ${mensaje(e)}`);
  }
  if (mol.getAllAtoms() === 0) {
    throw new EngineError('ocl', 'No se pudo leer una estructura: el molfile no tiene átomos.');
  }
  return aGeometria(mol, mol.toIsomericSmiles());
}

/** Minimiza con MMFF94 un molfile 3D. */
export function minimizeMmff94(molfile: string, opts: { maxIterations?: number } = {}): Mmff94Result {
  const tope = opts.maxIterations ?? MAX_ITERACIONES;
  exigirRecursos();
  let mol: Molecule;
  try {
    mol = Molecule.fromMolfile(molfile);
  } catch (e) {
    throw new EngineError('ocl', `No se pudo leer el molfile: ${mensaje(e)}`);
  }
  if (mol.getAllAtoms() === 0) {
    throw new EngineError('ocl', 'No se pudo leer una estructura: el molfile no tiene átomos.');
  }
  const smiles = mol.toIsomericSmiles();

  let ff: ForceFieldMMFF94;
  let initialEnergy: number;
  try {
    ff = new ForceFieldMMFF94(mol, ForceFieldMMFF94.MMFF94);
    initialEnergy = ff.getTotalEnergy();
  } catch (e) {
    throw new EngineError('ocl', causaMmff94(mol, e));
  }

  let codigo: number;
  try {
    codigo = ff.minimise({ maxIts: tope });
  } catch (e) {
    throw new EngineError('ocl', `MMFF94 falló al minimizar: ${mensaje(e)}`);
  }
  const finalEnergy = ff.getTotalEnergy();
  if (!Number.isFinite(finalEnergy) || !Number.isFinite(initialEnergy)) {
    throw new EngineError('ocl', 'MMFF94 devolvió una energía que no es un número finito.');
  }
  return {
    geometry: aGeometria(mol, smiles),
    initialEnergy,
    finalEnergy,
    iterationsUpperBound: tope,
    converged: codigo === 0,
  };
}

/** Arma la causa de un fallo al construir el campo de fuerzas, nombrando el elemento. */
function causaMmff94(mol: Molecule, e: unknown): string {
  const original = mensaje(e);
  const m = original.match(/\(([A-Z][a-z]?)\)/);
  let elemento = m?.[1];
  if (!elemento) {
    const idx = original.match(/atom (\d+)/)?.[1];
    if (idx !== undefined && Number(idx) < mol.getAllAtoms()) elemento = mol.getAtomLabel(Number(idx));
  }
  return elemento
    ? `MMFF94 no parametriza el elemento ${elemento} (${original})`
    : `MMFF94 no pudo construir el campo de fuerzas: ${original}`;
}
