import { Molecule, MoleculeProperties } from 'openchemlib';
import { EngineError } from '../engines/errors';
import {
  generateConformer,
  minimizeMmff94,
  OCL_METHOD,
  registerOclResources,
  type Geometry3D,
  type Mmff94Result,
} from '../engines/ocl3d';
import { parametrosEfectivos, type ParametrosPaso } from '../engines/parametros';
import { gfn2SinglePoint, type Gfn2Result } from '../engines/xtb';
import { Atom3D, Verdict } from '../types/workspace';

// Standard atomic symbols & weights / covalent radii / Wildman-Crippen MR estimates
const ELEMENT_MR: Record<string, number> = {
  C: 3.1,
  N: 2.6,
  O: 1.85,
  S: 7.59,
  F: 1.1,
  Cl: 5.84,
  Br: 8.9,
  I: 13.94,
  P: 6.92,
  H: 1.06,
};


export function extractSmilesFromText(text: string): string {
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('REMARK')) continue;
    const token = trimmed.split(/[\s,\t]+/)[0];
    if (token && token.length >= 2) {
      return token;
    }
  }
  return '';
}

export function validateAndDepictSmiles(smiles: string): {
  valid: boolean;
  canonicalSmiles: string;
  formula: string;
  heavyAtoms: number;
  svg: string;
  error?: string;
} {
  try {
    const clean = smiles.trim();
    if (!clean) {
      return { valid: false, canonicalSmiles: '', formula: '', heavyAtoms: 0, svg: '', error: 'SMILES vacío.' };
    }
    const mol = Molecule.fromSmiles(clean);
    const heavyAtoms = mol.getAllAtoms();
    if (heavyAtoms === 0) {
      return { valid: false, canonicalSmiles: '', formula: '', heavyAtoms: 0, svg: '', error: 'No se reconocieron átomos en el SMILES.' };
    }
    const formulaObj = mol.getMolecularFormula();
    const svg = mol.toSVG(380, 240, undefined, {
      autoCrop: true,
      autoCropMargin: 18,
      noStereoProblem: true,
      suppressChiralText: false,
    });
    return {
      valid: true,
      canonicalSmiles: mol.toSmiles(),
      formula: formulaObj.formula,
      heavyAtoms,
      svg,
    };
  } catch (err) {
    return {
      valid: false,
      canonicalSmiles: '',
      formula: '',
      heavyAtoms: 0,
      svg: '',
      error: err instanceof Error ? err.message : 'SMILES químicamente inválido.',
    };
  }
}

export interface ComputedDescriptors {
  smiles: string;
  formula: string;
  molecularWeight: number;
  clogP: number;
  tpsa: number;
  molarRefractivity: number;
  hbd: number;
  hba: number;
  rotatableBonds: number;
  heavyAtoms: number;
  lipinskiViolations: number;
  lipinskiVerdict: Verdict;
}

export function computeDescriptorsFromSmiles(smiles: string): ComputedDescriptors {
  const mol = Molecule.fromSmiles(smiles.trim());
  const props = new MoleculeProperties(mol);
  const formulaObj = mol.getMolecularFormula();
  const mw = Number(formulaObj.relativeWeight.toFixed(2));
  const clogP = Number(props.logP.toFixed(2));
  const tpsa = Number(props.polarSurfaceArea.toFixed(2));
  const hbd = props.donorCount;
  const hba = props.acceptorCount;
  const rotatableBonds = props.rotatableBondCount;
  const heavyAtoms = mol.getAllAtoms();

  // Wildman-Crippen atom-based molar refractivity (accounting for implicit hydrogens)
  let mr = 0;
  for (let i = 0; i < heavyAtoms; i++) {
    const label = mol.getAtomLabel(i);
    const impH = mol.getImplicitHydrogens(i);
    const base = ELEMENT_MR[label] ?? 3.0;
    const aromBonus = mol.isAromaticAtom(i) ? 0.38 : 0;
    mr += base + aromBonus + impH * ELEMENT_MR.H;
  }
  const molarRefractivity = Number(mr.toFixed(2));

  let violations = 0;
  if (mw > 500) violations++;
  if (clogP > 5) violations++;
  if (hbd > 5) violations++;
  if (hba > 10) violations++;

  return {
    smiles: mol.toSmiles(),
    formula: formulaObj.formula,
    molecularWeight: mw,
    clogP,
    tpsa,
    molarRefractivity,
    hbd,
    hba,
    rotatableBonds,
    heavyAtoms,
    lipinskiViolations: violations,
    lipinskiVerdict: violations <= 1 ? 'acepta' : 'rechaza',
  };
}

/** Una minimización que no convergió no produce un archivo: falla con la causa. */
function exigirConvergencia(res: Mmff94Result): Mmff94Result {
  if (!res.converged) {
    throw new EngineError(
      'ocl',
      `MMFF94 no convergió en el tope de ${res.iterationsUpperBound} iteraciones; no se escribe una geometría a medio minimizar.`,
      { noConvergio: true }
    );
  }
  return res;
}

function coordsOf(mol: Molecule): number[] {
  const out: number[] = [];
  for (let i = 0; i < mol.getAllAtoms(); i++) out.push(mol.getAtomX(i), mol.getAtomY(i), mol.getAtomZ(i));
  return out;
}

/** Pasa una geometría de OpenChemLib al bloque MOL V2000 de la app (con cargas formales). */
function geometryToMolBlock(
  title: string,
  geometry: Geometry3D,
  metadata: Record<string, string>
): { molBlock: string; atoms: Atom3D[]; bonds: Array<[number, number, number]> } {
  const mol = Molecule.fromMolfile(geometry.molfile);
  const atoms: Atom3D[] = [];
  const formalCharges: number[] = [];
  for (let i = 0; i < mol.getAllAtoms(); i++) {
    const el = mol.getAtomLabel(i);
    atoms.push({
      serial: i + 1,
      name: `${el}${i + 1}`,
      element: el,
      resName: 'LIG',
      chain: 'L',
      resSeq: 1,
      x: Number(geometry.xyz[3 * i].toFixed(4)),
      y: Number(geometry.xyz[3 * i + 1].toFixed(4)),
      z: Number(geometry.xyz[3 * i + 2].toFixed(4)),
      isHet: true,
    });
    formalCharges.push(mol.getAtomCharge(i));
  }
  const bonds: Array<[number, number, number]> = [];
  for (let b = 0; b < mol.getAllBonds(); b++) {
    bonds.push([mol.getBondAtom(0, b), mol.getBondAtom(1, b), mol.getBondOrder(b)]);
  }
  return { molBlock: serializeV2000Mol(title, atoms, bonds, metadata, formalCharges), atoms, bonds };
}

/**
 * Confórmero 3D en formato MOL V2000 a partir de un SMILES: confórmero de
 * OpenChemLib (semilla fija) minimizado con MMFF94. Devuelve todos los átomos,
 * hidrógenos incluidos (los pesados primero, en el orden del SMILES). Un SMILES
 * vacío o ilegible, o un elemento que MMFF94 no parametriza, tira EngineError.
 */
export function generate3DConformerMol(
  smiles: string,
  title = 'Ligando_3D',
  parametros?: Partial<ParametrosPaso>
): {
  molBlock: string;
  atoms: Atom3D[];
  bonds: Array<[number, number, number]>;
  mmff94Energy: number;
  /** Suma de cargas formales de la geometría que se escribió. */
  formalCharge: number;
} {
  const p = parametrosEfectivos(parametros);
  const inicial = generateConformer(smiles, p.semilla);
  const res = exigirConvergencia(minimizeMmff94(inicial.molfile, { maxIterations: p.max_iteraciones }));
  const out = geometryToMolBlock(title, res.geometry, {
    SMILES: res.geometry.smiles,
    METHOD: OCL_METHOD,
    MMFF94_ENERGY_KCAL_MOL: res.finalEnergy.toFixed(2),
  });
  return {
    molBlock: out.molBlock,
    atoms: out.atoms,
    bonds: out.bonds,
    mmff94Energy: Number(res.finalEnergy.toFixed(2)),
    formalCharge: res.geometry.formalCharge,
  };
}

export function serializeV2000Mol(
  title: string,
  atoms: Atom3D[],
  bonds: Array<[number, number, number]>,
  metadata: Record<string, string>,
  formalCharges?: number[]
): string {
  const lines: string[] = [];
  lines.push(title);
  lines.push('  OpenChemLib 3D');
  lines.push(`  Generado con OpenChemLib (${new Date().toISOString()})`);
  lines.push(
    `${String(atoms.length).padStart(3, ' ')}${String(bonds.length).padStart(3, ' ')}  0  0  0  0  0  0  0  0999 V2000`
  );
  for (const a of atoms) {
    lines.push(
      `${a.x.toFixed(4).padStart(10, ' ')}${a.y.toFixed(4).padStart(10, ' ')}${a.z
        .toFixed(4)
        .padStart(10, ' ')} ${a.element.padEnd(3, ' ')} 0  0  0  0  0  0  0  0  0  0  0  0`
    );
  }
  for (const [u, v, order] of bonds) {
    lines.push(
      `${String(u + 1).padStart(3, ' ')}${String(v + 1).padStart(3, ' ')}${String(order).padStart(3, ' ')}  0  0  0  0`
    );
  }
  // Cargas formales (M  CHG), de a 8 átomos por línea como pide el formato V2000.
  const cargados = (formalCharges ?? []).flatMap((q, i) => (q !== 0 ? [[i + 1, q]] : []));
  for (let k = 0; k < cargados.length; k += 8) {
    const tramo = cargados.slice(k, k + 8);
    lines.push(
      `M  CHG${String(tramo.length).padStart(3, ' ')}` +
        tramo.map(([i, q]) => `${String(i).padStart(4, ' ')}${String(q).padStart(4, ' ')}`).join('')
    );
  }
  lines.push('M  END');
  for (const [k, v] of Object.entries(metadata)) {
    lines.push(`> <${k}>`);
    lines.push(v);
    lines.push('');
  }
  lines.push('$$$$');
  return lines.join('\n') + '\n';
}

export function parseV2000Mol(text: string): {
  atoms: Atom3D[];
  bonds: Array<[number, number, number]>;
  smiles?: string;
} {
  const lines = text.split(/\r?\n/);
  const countsIdx = lines.findIndex((l) => l.includes('V2000'));
  if (countsIdx < 0) {
    return { atoms: [], bonds: [] };
  }
  const nAtoms = parseInt(lines[countsIdx].slice(0, 3).trim(), 10) || 0;
  const nBonds = parseInt(lines[countsIdx].slice(3, 6).trim(), 10) || 0;
  const atoms: Atom3D[] = [];
  for (let i = 0; i < nAtoms; i++) {
    const line = lines[countsIdx + 1 + i] || '';
    const x = parseFloat(line.slice(0, 10));
    const y = parseFloat(line.slice(10, 20));
    const z = parseFloat(line.slice(20, 30));
    const el = line.slice(31, 34).trim() || 'C';
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      atoms.push({
        serial: i + 1,
        name: `${el}${i + 1}`,
        element: el,
        resName: 'LIG',
        chain: 'L',
        resSeq: 1,
        x,
        y,
        z,
        isHet: true,
      });
    }
  }
  const bonds: Array<[number, number, number]> = [];
  for (let i = 0; i < nBonds; i++) {
    const line = lines[countsIdx + 1 + nAtoms + i] || '';
    const a = parseInt(line.slice(0, 3).trim(), 10) - 1;
    const b = parseInt(line.slice(3, 6).trim(), 10) - 1;
    const order = parseInt(line.slice(6, 9).trim(), 10) || 1;
    if (a >= 0 && b >= 0 && a < atoms.length && b < atoms.length) {
      bonds.push([a, b, order]);
    }
  }
  const smilesTagIdx = lines.findIndex((l) => l.trim() === '> <SMILES>');
  const smiles = smilesTagIdx >= 0 ? lines[smilesTagIdx + 1]?.trim() : undefined;
  return { atoms, bonds, smiles };
}

/**
 * Minimiza con MMFF94 (OpenChemLib) la geometría de un ligando. Si el archivo
 * es un .mol 3D se minimiza tal cual; si trae un SMILES se genera primero un
 * confórmero. Un archivo sin estructura legible falla: nunca se reemplaza por
 * otra molécula.
 */
export function minimizeGeometry3D(
  inputText: string,
  fileKind: string,
  title = 'Ligando_minimizado',
  sourceName = title,
  parametros?: Partial<ParametrosPaso>
): {
  molBlock: string;
  initialEnergy: number;
  finalEnergy: number;
  deltaEnergy: number;
  rmsdShift: number;
  iterationsUpperBound: number;
  /** Suma de cargas formales de la geometría que se escribió. */
  formalCharge: number;
} {
  const p = parametrosEfectivos(parametros);
  const sinEstructura = () => new Error(`No se pudo leer una estructura de ${sourceName}`);
  let molfile: string;
  let smiles = '';

  if (fileKind === 'mol3d') {
    if (!inputText.includes('V2000')) throw sinEstructura();
    molfile = inputText;
    smiles = parseV2000Mol(inputText).smiles ?? '';
  } else {
    smiles = extractSmilesFromText(inputText);
    if (!smiles) throw sinEstructura();
    molfile = generateConformer(smiles, p.semilla).molfile;
  }

  const entrada = Molecule.fromMolfile(molfile);
  for (let i = 0; i < entrada.getAllAtoms(); i++) {
    if (entrada.getImplicitHydrogens(i) > 0) {
      throw new EngineError(
        'ocl',
        `${sourceName} no tiene hidrógenos explícitos; MMFF94 necesita la molécula completa. Generá de nuevo el confórmero 3D.`
      );
    }
  }
  const inicial = coordsOf(entrada);
  const res = exigirConvergencia(minimizeMmff94(molfile, { maxIterations: p.max_iteraciones }));
  const final = res.geometry.xyz;
  let sq = 0;
  for (let i = 0; i < inicial.length; i++) sq += (final[i] - inicial[i]) ** 2;
  const rmsdShift = Math.sqrt(sq / (inicial.length / 3));
  const deltaEnergy = res.finalEnergy - res.initialEnergy;

  const molBlock = geometryToMolBlock(title, res.geometry, {
    SMILES: smiles || res.geometry.smiles,
    METHOD: OCL_METHOD,
    INITIAL_ENERGY_KCAL_MOL: res.initialEnergy.toFixed(3),
    FINAL_ENERGY_KCAL_MOL: res.finalEnergy.toFixed(3),
    DELTA_ENERGY_KCAL_MOL: deltaEnergy.toFixed(3),
    RMSD_SHIFT_ANGSTROM: rmsdShift.toFixed(3),
  }).molBlock;

  return {
    molBlock,
    initialEnergy: Number(res.initialEnergy.toFixed(3)),
    finalEnergy: Number(res.finalEnergy.toFixed(3)),
    deltaEnergy: Number(deltaEnergy.toFixed(3)),
    rmsdShift: Number(rmsdShift.toFixed(3)),
    iterationsUpperBound: res.iterationsUpperBound,
    formalCharge: res.geometry.formalCharge,
  };
}


export interface ElectronicProperties {
  smiles: string;
  /** Método que corrió (importado de `engines/xtb.ts`; no se escribe a mano). */
  method: Gfn2Result['method'];
  /** Método con el que se relajó la geometría de entrada. */
  geometryMethod: string;
  converged: boolean;
  /** Carga total pasada a xTB (carga formal de la estructura). */
  charge: number;
  nElectrons: number;
  energyHartree: number;
  iterations: number;
  /** Sólo cuando el SCF no convergió: el cálculo no es verificable. */
  verdict?: 'no_verificable';
  cause?: string;
  /** Ausentes si `converged` es falso: no se informa ningún orbital de un SCF sin converger. */
  homoEv?: number;
  lumoEv?: number;
  gapEv?: number;
  dipoleDebye?: number;
  hardnessEv?: number;
  chemicalPotentialEv?: number;
}

const redondear = (x: number, decimales: number) => Number(x.toFixed(decimales));

/**
 * Pasa el resultado crudo de xTB al contenido del archivo `*_electronica.json`.
 * Pura. Si el SCF no convergió: veredicto `no_verificable`, causa, y NINGUNA de
 * las claves homoEv/lumoEv/gapEv/dipoleDebye/hardnessEv/chemicalPotentialEv.
 */
export function electronicPropertiesFromXtb(
  xtb: Gfn2Result,
  g: Pick<Geometry3D, 'smiles' | 'atomicNumbers'>
): ElectronicProperties {
  const base = {
    smiles: g.smiles,
    method: xtb.method,
    geometryMethod: OCL_METHOD,
    converged: xtb.converged,
    charge: xtb.charge,
    nElectrons: g.atomicNumbers.reduce((suma, z) => suma + z, 0) - xtb.charge,
    energyHartree: redondear(xtb.energyHartree, 8),
    iterations: xtb.iterations,
  };
  if (!xtb.converged) {
    return {
      ...base,
      verdict: 'no_verificable',
      cause: `El SCF de GFN2-xTB no convergió en ${xtb.iterations} iteraciones; no se informan HOMO, LUMO ni gap.`,
    };
  }
  return {
    ...base,
    homoEv: redondear(xtb.homoEv, 4),
    lumoEv: redondear(xtb.lumoEv, 4),
    gapEv: redondear(xtb.gapEv, 4),
    dipoleDebye: redondear(xtb.dipoleDebye, 3),
    hardnessEv: redondear(xtb.gapEv / 2, 4),
    chemicalPotentialEv: redondear((xtb.homoEv + xtb.lumoEv) / 2, 4),
  };
}

/**
 * Propiedades electrónicas con GFN2-xTB real (occjs): confórmero y MMFF94 de
 * OpenChemLib y punto simple xTB con la carga formal de la estructura. Si el
 * SCF no converge devuelve `converged: false` sin HOMO/LUMO; si un motor falla
 * (SMILES ilegible, elemento sin parámetros, occjs no carga, cancelación) tira
 * EngineError. Nunca cae a otro método.
 */
export async function computeElectronicProperties(
  smiles: string,
  opts: { signal?: AbortSignal } = {},
  parametros?: Partial<ParametrosPaso>
): Promise<ElectronicProperties> {
  await registerOclResources();
  const p = parametrosEfectivos(parametros);
  const inicial = generateConformer(smiles, p.semilla);
  const g = exigirConvergencia(minimizeMmff94(inicial.molfile, { maxIterations: p.max_iteraciones })).geometry;
  const xtb = await gfn2SinglePoint(g, { signal: opts.signal });
  return electronicPropertiesFromXtb(xtb, g);
}
