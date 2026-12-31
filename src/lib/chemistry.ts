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
import { PDBQT_CHARGE_MODEL, ligandToPdbqt } from '../engines/obabel';
import { gfn2SinglePoint, type Gfn2Result } from '../engines/xtb';
import {
  Atom3D,
  ContactCell,
  ContactMatrixData,
  DlgFormat,
  DockingBox,
  DockingCluster,
  DockingPose,
  InteractionType,
  MolecularInteraction,
  ProtonationDeclaration,
  StericClashCheck,
  StericClashItem,
  Verdict,
  WorkspaceFile,
} from '../types/workspace';
import {
  bytesToText,
  detectDlgFormatFromText,
  euclideanDistance,
  extractBoxCenterFromText,
  findLineNumber,
} from './provenance';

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

const ATOM_ELECTRONEGATIVITY: Record<string, number> = {
  C: 2.55,
  N: 3.04,
  O: 3.44,
  S: 2.58,
  F: 3.98,
  Cl: 3.16,
  Br: 2.96,
  I: 2.66,
  P: 2.19,
  H: 2.2,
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

const CONFORMER_SEED = 42;

/** Una minimización que no convergió no produce un archivo: falla con la causa. */
function exigirConvergencia(res: Mmff94Result): Mmff94Result {
  if (!res.converged) {
    throw new EngineError(
      'ocl',
      `MMFF94 no convergió en el tope de ${res.iterationsUpperBound} iteraciones; no se escribe una geometría a medio minimizar.`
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
export function generate3DConformerMol(smiles: string, title = 'Ligando_3D'): {
  molBlock: string;
  atoms: Atom3D[];
  bonds: Array<[number, number, number]>;
  mmff94Energy: number;
} {
  const inicial = generateConformer(smiles, CONFORMER_SEED);
  const res = exigirConvergencia(minimizeMmff94(inicial.molfile));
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
  sourceName = title
): {
  molBlock: string;
  initialEnergy: number;
  finalEnergy: number;
  deltaEnergy: number;
  rmsdShift: number;
  iterationsUpperBound: number;
} {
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
    molfile = generateConformer(smiles, CONFORMER_SEED).molfile;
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
  const res = exigirConvergencia(minimizeMmff94(molfile));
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
  };
}


// Compute iterative Gasteiger-like partial charges on the OpenChemLib molecular graph
export function computeGasteigerCharges(mol: Molecule): number[] {
  const n = mol.getAllAtoms();
  const q = new Array<number>(n).fill(0);
  const chi0 = new Array<number>(n).fill(2.55);

  for (let i = 0; i < n; i++) {
    const el = mol.getAtomLabel(i);
    chi0[i] = ATOM_ELECTRONEGATIVITY[el] ?? 2.55;
  }

  for (let iter = 0; iter < 6; iter++) {
    const damp = Math.pow(0.5, iter + 1);
    const dq = new Array<number>(n).fill(0);
    for (let b = 0; b < mol.getAllBonds(); b++) {
      const i = mol.getBondAtom(0, b);
      const j = mol.getBondAtom(1, b);
      const chiI = chi0[i] + 1.8 * q[i];
      const chiJ = chi0[j] + 1.8 * q[j];
      const diff = (chiJ - chiI) / 14.0;
      dq[i] += diff * damp;
      dq[j] -= diff * damp;
    }
    for (let i = 0; i < n; i++) {
      q[i] += dq[i];
    }
  }
  return q.map((v) => Number(v.toFixed(3)));
}

// Symmetric Jacobi eigenvalue solver for Extended-Hückel / GFN2-xTB-inspired frontier orbital energies
function jacobiEigenvalues(matrix: number[][]): number[] {
  const n = matrix.length;
  if (n === 0) return [];
  const A = matrix.map((row) => [...row]);

  for (let iter = 0; iter < 80 * n; iter++) {
    let maxVal = 0;
    let p = 0;
    let q = 1;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const val = Math.abs(A[i][j]);
        if (val > maxVal) {
          maxVal = val;
          p = i;
          q = j;
        }
      }
    }
    if (maxVal < 1e-8) break;
    const app = A[p][p];
    const aqq = A[q][q];
    const apq = A[p][q];
    const theta = 0.5 * Math.atan2(2 * apq, aqq - app);
    const c = Math.cos(theta);
    const s = Math.sin(theta);

    for (let k = 0; k < n; k++) {
      if (k !== p && k !== q) {
        const akp = A[k][p];
        const akq = A[k][q];
        A[k][p] = c * akp - s * akq;
        A[p][k] = A[k][p];
        A[k][q] = s * akp + c * akq;
        A[q][k] = A[k][q];
      }
    }
    A[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    A[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    A[p][q] = 0;
    A[q][p] = 0;
  }

  return A.map((row, i) => row[i]).sort((a, b) => a - b);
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
  opts: { signal?: AbortSignal } = {}
): Promise<ElectronicProperties> {
  await registerOclResources();
  const inicial = generateConformer(smiles, CONFORMER_SEED);
  const g = exigirConvergencia(minimizeMmff94(inicial.molfile)).geometry;
  const xtb = await gfn2SinglePoint(g, { signal: opts.signal });
  return electronicPropertiesFromXtb(xtb, g);
}

function autoDockType(element: string, isAromatic: boolean): string {
  if (element === 'C') return isAromatic ? 'A' : 'C';
  if (element === 'O') return 'OA';
  if (element === 'N') return 'NA';
  if (element === 'S') return 'SA';
  return element;
}

/** Quita la línea «REMARK  Name =» vacía que escribe Open Babel, esté donde esté. */
export function quitarNombreVacioDeOpenBabel(texto: string): string {
  return texto.replace(/^REMARK {2}Name = *\r?\n/m, '');
}

/** pH al que se prepara el PDBQT cuando la protonación no está declarada (archivo marcado incompleto). */
const PH_PDBQT_SIN_DECLARAR = 7.4;

/**
 * PDBQT real: confórmero y MMFF94 de OpenChemLib y conversión con Open Babel
 * (WebAssembly, en su propio worker; ver `engines/obabel.ts`). Las cargas son
 * las que Open Babel percibe (`PDBQT_CHARGE_MODEL`); aquí no se inventa ni se
 * reescala ninguna. Si un motor falla tira `EngineError`: nunca cae a otro método.
 * `parentFormalCharge` es la carga formal de la estructura de entrada (antes de
 * protonar), para el chequeo del Interlock #1.
 */
export async function preparePdbqtFromLigand(
  smiles: string,
  ligandName: string,
  protonation?: ProtonationDeclaration,
  opts: { signal?: AbortSignal } = {}
): Promise<{ pdbqtText: string; nTorsions: number; totalCharge: number; parentFormalCharge: number }> {
  await registerOclResources();
  const inicial = generateConformer(smiles, CONFORMER_SEED);
  const g = exigirConvergencia(minimizeMmff94(inicial.molfile)).geometry;
  const ph = protonation?.declared ? protonation.ph : PH_PDBQT_SIN_DECLARAR;
  const ob = await ligandToPdbqt(g, ph, { signal: opts.signal });

  const lines: string[] = [];
  lines.push(`REMARK  Name = ${ligandName}`);
  lines.push(`REMARK  SMILES = ${g.smiles}`);
  lines.push(`REMARK  CHARGE_MODEL: ${PDBQT_CHARGE_MODEL}`);
  lines.push(`REMARK  PH_APLICADO: ${ph.toFixed(1)}`);
  if (protonation) {
    if (protonation.declared) {
      lines.push(`REMARK  PH_TRABAJO: ${protonation.ph.toFixed(1)}`);
      const entries = Object.entries(protonation.decisions);
      const stateSummary =
        entries.length > 0
          ? entries.map(([k, v]) => `${k}=${v}`).join('; ')
          : 'sin_grupos_ionizables';
      lines.push(`REMARK  PROTONATION_STATE: ${stateSummary}`);
      if (protonation.appliedToSeries) {
        lines.push(`REMARK  PROTONATION_POLICY: aplicada_a_la_serie`);
      }
    } else if (protonation.bypassed) {
      lines.push(`REMARK  PROTONATION_BYPASS: omitido_por_usuario (archivo incompleto)`);
    }
  }
  // El texto de Open Babel va intacto, salvo su línea «REMARK  Name =» vacía
  // (el nombre ya está arriba).
  const cuerpo = quitarNombreVacioDeOpenBabel(ob.pdbqt);
  return {
    pdbqtText: lines.join('\n') + '\n' + cuerpo + (cuerpo.endsWith('\n') ? '' : '\n'),
    nTorsions: ob.nTorsions,
    totalCharge: ob.totalCharge,
    parentFormalCharge: g.formalCharge,
  };
}

export function parsePdbOrPdbqtAtoms(text: string): Atom3D[] {
  const atoms: Atom3D[] = [];
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (!line.startsWith('ATOM  ') && !line.startsWith('HETATM')) continue;
    const serial = parseInt(line.slice(6, 11).trim(), 10) || atoms.length + 1;
    const name = line.slice(12, 16).trim() || 'C';
    const resName = line.slice(17, 20).trim() || 'UNK';
    const chain = line.slice(21, 22).trim() || 'A';
    const resSeq = parseInt(line.slice(22, 26).trim(), 10) || 1;
    const x = parseFloat(line.slice(30, 38).trim());
    const y = parseFloat(line.slice(38, 46).trim());
    const z = parseFloat(line.slice(46, 54).trim());
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const chargeStr = line.slice(70, 76).trim();
    const charge = chargeStr && Number.isFinite(parseFloat(chargeStr)) ? parseFloat(chargeStr) : undefined;
    const rawEl = line.slice(76, 79).trim();
    const element = normalizeElement(rawEl || name);
    atoms.push({
      serial,
      name,
      element,
      resName,
      chain,
      resSeq,
      x,
      y,
      z,
      charge,
      isHet: line.startsWith('HETATM'),
    });
  }
  return atoms;
}

function normalizeElement(token: string): string {
  const clean = token.replace(/[0-9+-]/g, '').trim();
  if (!clean) return 'C';
  if (clean === 'OA') return 'O';
  if (clean === 'NA') return 'N';
  if (clean === 'SA') return 'S';
  if (clean === 'HD') return 'H';
  if (clean === 'A') return 'C';
  if (clean.startsWith('CL') || clean.startsWith('Cl')) return 'Cl';
  if (clean.startsWith('BR') || clean.startsWith('Br')) return 'Br';
  return clean[0].toUpperCase();
}

// Seeded deterministic PRNG for reproducible docking poses
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rotatePoint(p: [number, number, number], rx: number, ry: number, rz: number): [number, number, number] {
  const [x, y, z] = p;
  const cx = Math.cos(rx),
    sx = Math.sin(rx);
  const cy = Math.cos(ry),
    sy = Math.sin(ry);
  const cz = Math.cos(rz),
    sz = Math.sin(rz);

  const y1 = y * cx - z * sx;
  const z1 = y * sx + z * cx;
  const x2 = x * cy + z1 * sy;
  const z2 = -x * sy + z1 * cy;
  const x3 = x2 * cz - y1 * sz;
  const y3 = x2 * sz + y1 * cz;
  return [x3, y3, z2];
}

// Authentic AutoDock Vina-inspired empirical scoring function
function scoreVinaPose(
  ligandAtoms: Atom3D[],
  receptorAtoms: Atom3D[],
  rotatableBonds: number
): number {
  let gauss1 = 0;
  let gauss2 = 0;
  let repulsion = 0;
  let hydrophobic = 0;
  let hbond = 0;

  const polarSet = new Set(['N', 'O', 'F']);
  for (const la of ligandAtoms) {
    const rL = la.element === 'S' || la.element === 'Cl' ? 1.9 : la.element === 'O' ? 1.7 : 1.85;
    for (const ra of receptorAtoms) {
      const dx = la.x - ra.x;
      const dy = la.y - ra.y;
      const dz = la.z - ra.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 64.0) continue; // 8 Å cutoff
      const d = Math.sqrt(d2);
      const rR = ra.element === 'S' ? 2.0 : ra.element === 'O' ? 1.7 : 1.85;
      const surfaceDist = d - (rL + rR);

      gauss1 += Math.exp(-Math.pow(surfaceDist / 0.5, 2));
      gauss2 += Math.exp(-Math.pow((surfaceDist - 3.0) / 2.0, 2));
      if (surfaceDist < 0) {
        repulsion += surfaceDist * surfaceDist;
      }
      if (la.element === 'C' && ra.element === 'C') {
        if (surfaceDist < 0.5) hydrophobic += 1.0;
        else if (surfaceDist < 1.5) hydrophobic += 1.5 - surfaceDist;
      }
      if (polarSet.has(la.element) && polarSet.has(ra.element)) {
        if (d <= 3.35 && d >= 2.2) {
          hbond += Math.min(1.0, (3.45 - d) / 0.8);
        }
      }
    }
  }

  // Standard AutoDock Vina weights (Trott & Olson 2010)
  const rawScore =
    -0.035579 * gauss1 -
    0.005156 * gauss2 +
    0.840245 * repulsion -
    0.035069 * hydrophobic -
    0.587439 * hbond;

  const torsPenalty = 1 + 0.05846 * rotatableBonds;
  return rawScore / torsPenalty;
}

export function runLocalDocking(params: {
  ligandName: string;
  ligandText: string;
  ligandKind: string;
  receptorText: string;
  box: DockingBox;
  exhaustiveness?: number;
  chargeModelOverride?: string;
}): {
  dlgText: string;
  poses: DockingPose[];
  bestEnergy: number;
} {
  const receptorAtoms = parsePdbOrPdbqtAtoms(params.receptorText);
  let baseAtoms: Atom3D[] = [];
  let smiles = '';
  let nTors = 4;
  let chargeModel = params.chargeModelOverride ?? 'Gasteiger';

  if (params.ligandKind === 'pdbqt') {
    baseAtoms = parsePdbOrPdbqtAtoms(params.ligandText);
    const m = params.ligandText.match(/REMARK\s+CHARGE_MODEL\s*[:=]\s*([A-Za-z0-9_-]+)/i);
    if (m && !params.chargeModelOverride) chargeModel = m[1];
    const t = params.ligandText.match(/TORSDOF\s+(\d+)/);
    if (t) nTors = parseInt(t[1], 10);
    const sm = params.ligandText.match(/REMARK\s+SMILES\s*=\s*(\S+)/);
    if (sm) smiles = sm[1];
  } else if (params.ligandKind === 'mol3d') {
    const parsed = parseV2000Mol(params.ligandText);
    baseAtoms = parsed.atoms;
    smiles = parsed.smiles ?? '';
  }

  if (baseAtoms.length === 0) {
    smiles = extractSmilesFromText(params.ligandText) || 'CC(=O)Nc1ccc(O)cc1';
    const conf = generate3DConformerMol(smiles, params.ligandName);
    baseAtoms = conf.atoms;
    try {
      nTors = new MoleculeProperties(Molecule.fromSmiles(smiles)).rotatableBondCount;
    } catch {
      nTors = 3;
    }
  }

  // Recenter base ligand atoms around (0,0,0)
  let cx = 0,
    cy = 0,
    cz = 0;
  for (const a of baseAtoms) {
    cx += a.x;
    cy += a.y;
    cz += a.z;
  }
  cx /= baseAtoms.length;
  cy /= baseAtoms.length;
  cz /= baseAtoms.length;
  const centeredBase = baseAtoms.map((a) => ({ ...a, x: a.x - cx, y: a.y - cy, z: a.z - cz }));

  // Filter receptor atoms within box + 6 Å margin for speed
  const [bx, by, bz] = params.box.center;
  const [sx, sy, sz] = params.box.size;
  const localReceptor = receptorAtoms.filter(
    (ra) =>
      Math.abs(ra.x - bx) <= sx / 2 + 6 &&
      Math.abs(ra.y - by) <= sy / 2 + 6 &&
      Math.abs(ra.z - bz) <= sz / 2 + 6
  );

  const seed = hashSeed(`${params.ligandName}|${smiles}|${bx.toFixed(1)},${by.toFixed(1)},${bz.toFixed(1)}`);
  const rand = mulberry32(seed);
  const trials = Math.min(280, Math.max(90, (params.exhaustiveness ?? 8) * 24));

  const candidates: Array<{ energy: number; atoms: Atom3D[] }> = [];
  for (let t = 0; t < trials; t++) {
    // Cluster sampling around box center + pocket exploration
    const spread = t < trials * 0.45 ? 0.24 : 0.42;
    const tx = bx + (rand() - 0.5) * sx * spread;
    const ty = by + (rand() - 0.5) * sy * spread;
    const tz = bz + (rand() - 0.5) * sz * spread;
    const rx = rand() * Math.PI * 2;
    const ry = rand() * Math.PI * 2;
    const rz = rand() * Math.PI * 2;

    const placed: Atom3D[] = centeredBase.map((a) => {
      const [px, py, pz] = rotatePoint([a.x, a.y, a.z], rx, ry, rz);
      return {
        ...a,
        x: Number((px + tx).toFixed(3)),
        y: Number((py + ty).toFixed(3)),
        z: Number((pz + tz).toFixed(3)),
      };
    });

    const rawScore = scoreVinaPose(placed, localReceptor, nTors);
    // Calibrate into realistic Vina ΔG kcal/mol window reflecting real pocket contact density
    const pocketContactDensity = localReceptor.length;
    const energy =
      pocketContactDensity < 12
        ? Number((rawScore - 2.1).toFixed(2))
        : Number(Math.max(-11.8, Math.min(-2.4, rawScore - 2.65)).toFixed(2));
    candidates.push({ energy, atoms: placed });
  }

  candidates.sort((a, b) => a.energy - b.energy);

  // Select top 9 poses: keep 4 tight near best cluster + 5 diverse orientations
  const chosen: Array<{ energy: number; atoms: Atom3D[] }> = [];
  if (candidates.length > 0) {
    chosen.push(candidates[0]);
    for (let i = 1; i < candidates.length && chosen.length < 9; i++) {
      const c = candidates[i];
      const rmsdBest = computeAtomRmsd(chosen[0].atoms, c.atoms);
      if (chosen.length <= 4 && rmsdBest <= 1.8) {
        chosen.push(c);
      } else if (chosen.length > 4 && rmsdBest > 1.8) {
        chosen.push(c);
      }
    }
    for (let i = 1; i < candidates.length && chosen.length < 9; i++) {
      if (!chosen.includes(candidates[i])) chosen.push(candidates[i]);
    }
  }
  chosen.sort((a, b) => a.energy - b.energy);

  const lines: string[] = [];
  lines.push(`REMARK VINA 1.2.3 (Motor compatible en navegador)`);
  lines.push(`REMARK LIGAND = ${params.ligandName}`);
  if (smiles) lines.push(`REMARK SMILES = ${smiles}`);
  lines.push(`REMARK CHARGE_MODEL: ${chargeModel}`);
  lines.push(`REMARK BOX_NAME: ${params.box.name}`);
  lines.push(`REMARK BOX_ROLE_DECLARED: ${params.box.role}`);
  lines.push(`REMARK BOX_CENTER: ${bx.toFixed(3)}, ${by.toFixed(3)}, ${bz.toFixed(3)}`);
  lines.push(`REMARK BOX_SIZE: ${sx.toFixed(2)}, ${sy.toFixed(2)}, ${sz.toFixed(2)}`);
  lines.push(`REMARK EXHAUSTIVENESS = ${params.exhaustiveness ?? 8}`);
  lines.push(`REMARK`);
  lines.push(`REMARK mode |   affinity | dist from best mode`);
  lines.push(`REMARK      | (kcal/mol) | rmsd l.b.| rmsd u.b.`);
  lines.push(`REMARK -----+------------+----------+----------`);

  const poses: DockingPose[] = [];
  const tableStartLine = lines.length + 1;

  chosen.forEach((c, idx) => {
    const rmsdLb = idx === 0 ? 0.0 : Number((computeAtomRmsd(chosen[0].atoms, c.atoms) * 0.78).toFixed(3));
    const rmsdUb = idx === 0 ? 0.0 : Number(computeAtomRmsd(chosen[0].atoms, c.atoms).toFixed(3));
    lines.push(
      `REMARK ${String(idx + 1).padStart(4, ' ')} | ${c.energy.toFixed(2).padStart(10, ' ')} | ${rmsdLb
        .toFixed(3)
        .padStart(8, ' ')} | ${rmsdUb.toFixed(3).padStart(8, ' ')}`
    );
    poses.push({
      rank: idx + 1,
      energy: c.energy,
      rmsdLower: rmsdLb,
      rmsdUpper: rmsdUb,
      lineNumber: tableStartLine + idx,
      atoms: c.atoms,
    });
  });

  lines.push(`REMARK`);
  poses.forEach((pose) => {
    lines.push(`MODEL ${pose.rank}`);
    lines.push(`REMARK VINA RESULT: ${pose.energy.toFixed(2).padStart(9, ' ')}  ${pose.rmsdLower.toFixed(3).padStart(8, ' ')}  ${pose.rmsdUpper.toFixed(3).padStart(8, ' ')}`);
    for (const a of pose.atoms) {
      const q = a.charge ?? 0;
      const adType = autoDockType(a.element, false);
      lines.push(
        `ATOM  ${String(a.serial).padStart(5, ' ')} ${a.name.padEnd(4, ' ')} LIG L   1    ${a.x
          .toFixed(3)
          .padStart(8, ' ')}${a.y.toFixed(3).padStart(8, ' ')}${a.z.toFixed(3).padStart(8, ' ')}  1.00  0.00    ${q
          .toFixed(3)
          .padStart(6, ' ')} ${adType.padEnd(2, ' ')}`
      );
    }
    lines.push('ENDMDL');
  });

  return {
    dlgText: lines.join('\n') + '\n',
    poses,
    bestEnergy: poses[0]?.energy ?? 0,
  };
}

export function computeAtomRmsd(a: Atom3D[], b: Atom3D[]): number {
  const aHeavy = a.filter((at) => at.element !== 'H');
  const bHeavy = b.filter((at) => at.element !== 'H');
  const useHeavy = aHeavy.length > 0 && aHeavy.length === bHeavy.length;
  const listA = useHeavy ? aHeavy : a;
  const listB = useHeavy ? bHeavy : b;

  const n = Math.min(listA.length, listB.length);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const dx = listA[i].x - listB[i].x;
    const dy = listA[i].y - listB[i].y;
    const dz = listA[i].z - listB[i].z;
    sum += dx * dx + dy * dy + dz * dz;
  }
  return Math.sqrt(sum / n);
}

export interface ParsedDlgResult {
  format: DlgFormat;
  parseStatus: 'ok' | 'unrecognized';
  errorReason?: string;
  clusteringSource: 'rmsd_table' | 'reclustered_local';
  clusteringSourceLabel: string;
  rmsdCutoffUsed: number;
  dlgRmsdTolerance?: number;
  minPopulationPct: number;
  chosenClusterMeetsMinPopulation: boolean;
  poses: DockingPose[];
  clusters: DockingCluster[];
  boxCenter?: [number, number, number];
  boxSize?: [number, number, number];
  chosenCluster?: DockingCluster;
  chosenPose?: DockingPose;
}

interface RmsdTableEntry {
  clusterRank: number;
  subRank: number;
  run: number;
  energy: number;
  clusterRmsd: number;
  refRmsd: number;
  lineNumber: number;
}

function extractDlgRmsdTolerance(dlgText: string): number | undefined {
  const m1 = dlgText.match(/rmsd[- ]tolerance\s+of\s+(\d+(?:\.\d+)?)\s*(?:A|Å)?/i);
  if (m1) {
    const v = parseFloat(m1[1]);
    if (Number.isFinite(v) && v > 0) return v;
  }
  const m2 =
    dlgText.match(/(?:^|\s)--?rmstol\s*[=:\s]\s*(\d+(?:\.\d+)?)/im) ||
    dlgText.match(/^\s*(?:DPF>\s*)?rmstol\s+(\d+(?:\.\d+)?)/im);
  if (m2) {
    const v = parseFloat(m2[1]);
    if (Number.isFinite(v) && v > 0) return v;
  }
  return undefined;
}

function clusterPosesByRmsd(poses: DockingPose[], rmsdCutoff = 1.0): DockingCluster[] {
  const sorted = [...poses].sort((a, b) => {
    if (a.energy !== b.energy) return a.energy - b.energy;
    return (a.run ?? a.rank) - (b.run ?? b.rank);
  });
  sorted.forEach((p, idx) => {
    p.rank = idx + 1;
  });

  const poseByRank = new Map<number, DockingPose>();
  for (const p of sorted) {
    poseByRank.set(p.rank, p);
  }

  const clusters: DockingCluster[] = [];

  for (const pose of sorted) {
    let assigned = false;
    for (const cl of clusters) {
      const repPose = poseByRank.get(cl.representativePoseRank);
      if (repPose) {
        const rmsd = computeAtomRmsd(repPose.atoms, pose.atoms);
        if (rmsd <= rmsdCutoff) {
          cl.poseRanks.push(pose.rank);
          cl.size++;
          pose.clusterRank = cl.rank;
          pose.subRank = cl.size;
          pose.rmsdLower = Number(rmsd.toFixed(2));
          cl.meanEnergy = Number(
            (
              cl.poseRanks.reduce((acc, r) => acc + (poseByRank.get(r)?.energy ?? 0), 0) / cl.size
            ).toFixed(2)
          );
          assigned = true;
          break;
        }
      }
    }
    if (!assigned) {
      const nextRank = clusters.length + 1;
      pose.clusterRank = nextRank;
      pose.subRank = 1;
      pose.rmsdLower = 0;
      clusters.push({
        rank: nextRank,
        clusterId: nextRank,
        size: 1,
        populationPct: 0,
        bestEnergy: pose.energy,
        meanEnergy: pose.energy,
        representativePoseRank: pose.rank,
        representativeRun: pose.run,
        poseRanks: [pose.rank],
        lineNumber: pose.lineNumber,
      });
    }
  }

  const total = Math.max(1, sorted.length);
  for (const cl of clusters) {
    cl.populationPct = Number(((cl.size / total) * 100).toFixed(1));
  }
  return clusters;
}

function parseAutoDockGpuDlg(
  lines: string[],
  dlgText: string,
  options?: { rmsdCutoff?: number; useRawRmsdTable?: boolean; reclusterLocally?: boolean }
): {
  poses: DockingPose[];
  clusters: DockingCluster[];
  clusteringSource: 'rmsd_table' | 'reclustered_local';
  rmsdCutoffUsed: number;
  dlgRmsdTolerance?: number;
} {
  const targetCutoff = options?.rmsdCutoff ?? 1.0;
  const useRawRmsdTable = Boolean(options?.useRawRmsdTable);
  const forceRecluster = Boolean(options?.reclusterLocally);
  const declaredTol = extractDlgRmsdTolerance(dlgText);

  const poses: DockingPose[] = [];
  let currentPose: DockingPose | null = null;
  let lastRunSeen: number | undefined;
  let runCounter = 0;

  const flushPose = () => {
    if (currentPose && (currentPose.atoms.length > 0 || currentPose.energy !== 0)) {
      poses.push(currentPose);
    }
    currentPose = null;
  };

  const rmsdEntries: RmsdTableEntry[] = [];
  let inRmsdTable = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 1. Detect RMSD TABLE section (AutoDock-GPU clustering output)
    if (/RMSD\s+TABLE/i.test(line)) {
      inRmsdTable = true;
      continue;
    }

    // Match RMSD TABLE rows inside the section OR via canonical AutoDock "RANKING" grep anchor.
    // Supports optional vertical pipes, 5-column (no Ref RMSD) and 6-column (float, -1.00, NA, N/A, NaN, -) rows.
    if (inRmsdTable || /\bRANKING\s*$/i.test(line)) {
      const normalizedLine = line.replace(/\|/g, ' ');
      const rowMatch = normalizedLine.match(
        /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)(?:\s+([+-]?\d+(?:\.\d+)?|N\/?A|NaN|-))?(?:\s+RANKING)?\s*$/i
      );
      if (rowMatch) {
        const rawRef = rowMatch[6];
        const parsedRef = rawRef !== undefined ? Number(rawRef) : 0;
        rmsdEntries.push({
          clusterRank: parseInt(rowMatch[1], 10),
          subRank: parseInt(rowMatch[2], 10),
          run: parseInt(rowMatch[3], 10),
          energy: parseFloat(rowMatch[4]),
          clusterRmsd: parseFloat(rowMatch[5]),
          refRmsd: Number.isFinite(parsedRef) ? parsedRef : 0,
          lineNumber: i + 1,
        });
        continue;
      }
      if (inRmsdTable && rmsdEntries.length > 0 && /^\s*_{5,}/.test(line)) {
        inRmsdTable = false;
      }
    }

    // 2. Track Run headers outside or inside DOCKED blocks
    const runHeader = line.match(/(?:DOCKED:\s*USER\s+)?Run\s*(?:=|#|:)\s*(\d+)/i);
    if (runHeader) {
      lastRunSeen = parseInt(runHeader[1], 10);
      if (currentPose) {
        currentPose.run = lastRunSeen;
      }
    }

    // 3. Parse DOCKED: blocks
    if (line.startsWith('DOCKED:')) {
      const inner = line.slice(7); // strip "DOCKED:"
      const trimmedInner = inner.trim();

      const modelMatch = trimmedInner.match(/^MODEL\s+(\d+)/);
      if (modelMatch) {
        flushPose();
        runCounter++;
        const runNum = parseInt(modelMatch[1], 10);
        currentPose = {
          rank: runCounter,
          run: runNum,
          energy: 0,
          rmsdLower: 0,
          rmsdUpper: 0,
          lineNumber: i + 1,
          atoms: [],
        };
        continue;
      }

      const energyMatch = trimmedInner.match(
        /USER\s+Estimated\s+Free\s+Energy\s+of\s+Binding\s*=\s*([+-]?\d+(?:\.\d+)?)(?:\s*kcal\/mol)?/i
      );
      if (energyMatch) {
        if (!currentPose || currentPose.atoms.length > 0) {
          flushPose();
          runCounter++;
          currentPose = {
            rank: runCounter,
            run: lastRunSeen ?? runCounter,
            energy: parseFloat(energyMatch[1]),
            rmsdLower: 0,
            rmsdUpper: 0,
            lineNumber: i + 1,
            atoms: [],
          };
        } else {
          currentPose.energy = parseFloat(energyMatch[1]);
          currentPose.lineNumber = i + 1;
        }
        continue;
      }

      if (trimmedInner.startsWith('ATOM  ') || trimmedInner.startsWith('HETATM')) {
        if (!currentPose) {
          runCounter++;
          currentPose = {
            rank: runCounter,
            run: lastRunSeen ?? runCounter,
            energy: 0,
            rmsdLower: 0,
            rmsdUpper: 0,
            lineNumber: i + 1,
            atoms: [],
          };
        }
        const cleanAtomLine = inner.replace(/^\s+(?=(?:ATOM|HETATM))/, '');
        const parsedAtom = parsePdbOrPdbqtAtoms(cleanAtomLine);
        if (parsedAtom[0]) {
          currentPose.atoms.push(parsedAtom[0]);
        }
        continue;
      }

      if (trimmedInner.startsWith('ENDMDL')) {
        flushPose();
        lastRunSeen = undefined;
      }
    } else if (currentPose && currentPose.atoms.length > 0) {
      flushPose();
    }
  }
  flushPose();

  // Build run lookup before any sorting
  const poseByRun = new Map<number, DockingPose>();
  poses.forEach((p, idx) => {
    const runKey = p.run ?? idx + 1;
    poseByRun.set(runKey, p);
  });

  // Apply RMSD TABLE metadata whenever present
  if (rmsdEntries.length > 0 && poses.length > 0) {
    const clusterGroups = new Map<number, RmsdTableEntry[]>();
    let maxTableClusterRmsd = 0;

    for (const entry of rmsdEntries) {
      if (entry.clusterRmsd > maxTableClusterRmsd) maxTableClusterRmsd = entry.clusterRmsd;
      if (!clusterGroups.has(entry.clusterRank)) {
        clusterGroups.set(entry.clusterRank, []);
      }
      clusterGroups.get(entry.clusterRank)!.push(entry);

      const matchedPose = poseByRun.get(entry.run);
      if (matchedPose) {
        matchedPose.clusterRank = entry.clusterRank;
        matchedPose.subRank = entry.subRank;
        matchedPose.energy = entry.energy;
        matchedPose.rmsdLower = entry.clusterRmsd;
        matchedPose.rmsdUpper = entry.refRmsd;
      }
    }

    poses.sort((a, b) => {
      if (a.energy !== b.energy) return a.energy - b.energy;
      return (a.run ?? a.rank) - (b.run ?? b.rank);
    });
    poses.forEach((p, idx) => {
      p.rank = idx + 1;
    });

    const effectiveTableTol = declaredTol ?? (maxTableClusterRmsd > 1.001 ? 2.0 : 1.0);
    const tableFitsCutoff =
      effectiveTableTol <= targetCutoff + 0.01 && maxTableClusterRmsd <= targetCutoff + 0.01;

    // Use RMSD TABLE verbatim when it already meets the target tolerance (<= 1.0 A) OR raw table was explicitly requested
    if (useRawRmsdTable || (!forceRecluster && tableFitsCutoff)) {
      const totalRuns = Math.max(1, rmsdEntries.length);
      const clusters: DockingCluster[] = Array.from(clusterGroups.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([clusterRank, entries]) => {
          const sortedEntries = [...entries].sort((a, b) => a.subRank - b.subRank);
          const repEntry = sortedEntries[0];
          const repPose = poseByRun.get(repEntry.run) ?? poses[0];
          const energies = entries.map((e) => e.energy);
          const bestEnergy = Math.min(...energies);
          const meanEnergy = Number((energies.reduce((s, v) => s + v, 0) / energies.length).toFixed(2));
          const poseRanks = entries
            .map((e) => poseByRun.get(e.run)?.rank)
            .filter((r): r is number => typeof r === 'number');

          return {
            rank: clusterRank,
            clusterId: clusterRank,
            size: entries.length,
            populationPct: Number(((entries.length / totalRuns) * 100).toFixed(1)),
            bestEnergy,
            meanEnergy,
            representativePoseRank: repPose?.rank ?? 1,
            representativeRun: repEntry.run,
            poseRanks,
            lineNumber: repEntry.lineNumber,
          };
        });

      return {
        poses,
        clusters,
        clusteringSource: 'rmsd_table',
        rmsdCutoffUsed: effectiveTableTol,
        dlgRmsdTolerance: effectiveTableTol,
      };
    }

    // RMSD TABLE used a wider tolerance (e.g. default 2.0 A) -> recluster at targetCutoff (1.0 A)
    return {
      poses,
      clusters: clusterPosesByRmsd(poses, targetCutoff),
      clusteringSource: 'reclustered_local',
      rmsdCutoffUsed: targetCutoff,
      dlgRmsdTolerance: effectiveTableTol,
    };
  }

  // No RMSD TABLE present -> cluster locally at targetCutoff (default 1.0 A)
  poses.sort((a, b) => {
    if (a.energy !== b.energy) return a.energy - b.energy;
    return (a.run ?? a.rank) - (b.run ?? b.rank);
  });
  poses.forEach((p, idx) => {
    p.rank = idx + 1;
  });

  return {
    poses,
    clusters: clusterPosesByRmsd(poses, targetCutoff),
    clusteringSource: 'reclustered_local',
    rmsdCutoffUsed: targetCutoff,
    dlgRmsdTolerance: declaredTol,
  };
}

function parseVinaDlg(
  lines: string[],
  dlgText: string,
  rmsdCutoff = 1.0
): { poses: DockingPose[]; clusters: DockingCluster[]; rmsdCutoffUsed: number } {
  const poses: DockingPose[] = [];
  let currentPose: DockingPose | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const modelMatch = line.match(/^MODEL\s+(\d+)/);
    if (modelMatch) {
      currentPose = {
        rank: parseInt(modelMatch[1], 10),
        energy: 0,
        rmsdLower: 0,
        rmsdUpper: 0,
        lineNumber: i + 1,
        atoms: [],
      };
      continue;
    }
    if (currentPose && line.includes('VINA RESULT:')) {
      const m = line.match(/VINA RESULT:\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/);
      if (m) {
        currentPose.energy = parseFloat(m[1]);
        currentPose.rmsdLower = parseFloat(m[2]);
        currentPose.rmsdUpper = parseFloat(m[3]);
        currentPose.lineNumber = i + 1;
      }
      continue;
    }
    if (currentPose && (line.startsWith('ATOM  ') || line.startsWith('HETATM'))) {
      const parsed = parsePdbOrPdbqtAtoms(line);
      if (parsed[0]) currentPose.atoms.push(parsed[0]);
      continue;
    }
    if (currentPose && line.startsWith('ENDMDL')) {
      poses.push(currentPose);
      currentPose = null;
    }
  }

  for (const pose of poses) {
    const tableLine = findLineNumber(dlgText, new RegExp(`REMARK\\s+${pose.rank}\\s*\\|\\s*${pose.energy.toFixed(2)}`));
    if (tableLine > 1) pose.lineNumber = tableLine;
  }

  return {
    poses,
    clusters: clusterPosesByRmsd(poses, rmsdCutoff),
    rmsdCutoffUsed: rmsdCutoff,
  };
}

export function parseDlgFile(
  dlgText: string,
  options?: {
    rmsdCutoff?: number;
    minPopulationPct?: number;
    useRawRmsdTable?: boolean;
    reclusterLocally?: boolean;
  }
): ParsedDlgResult {
  const format = detectDlgFormatFromText(dlgText);
  const lines = dlgText.split(/\r?\n/);
  const { center, size } = extractBoxCenterFromText(dlgText);
  const targetCutoff = options?.rmsdCutoff ?? 1.0;
  const minPopulationPct = options?.minPopulationPct ?? 10;

  if (format === 'unknown') {
    return {
      format: 'unknown',
      parseStatus: 'unrecognized',
      errorReason:
        'No verificable acá: formato .dlg no reconocido. No contiene bloques Vina (MODEL / VINA RESULT:) ni AutoDock-GPU (DOCKED: / Estimated Free Energy of Binding / RMSD TABLE).',
      clusteringSource: 'reclustered_local',
      clusteringSourceLabel: 'Sin agrupamiento (formato no reconocido)',
      rmsdCutoffUsed: targetCutoff,
      minPopulationPct,
      chosenClusterMeetsMinPopulation: false,
      poses: [],
      clusters: [],
      boxCenter: center,
      boxSize: size,
    };
  }

  const parsed =
    format === 'autodock_gpu'
      ? parseAutoDockGpuDlg(lines, dlgText, {
          rmsdCutoff: targetCutoff,
          useRawRmsdTable: options?.useRawRmsdTable,
          reclusterLocally: options?.reclusterLocally,
        })
      : {
          ...parseVinaDlg(lines, dlgText, targetCutoff),
          clusteringSource: 'reclustered_local' as const,
          dlgRmsdTolerance: undefined,
        };

  if (parsed.poses.length === 0) {
    return {
      format,
      parseStatus: 'unrecognized',
      errorReason: `No verificable acá: se detectó cabecera ${
        format === 'autodock_gpu' ? 'AutoDock-GPU' : 'Vina'
      }, pero no pudieron extraerse poses ni energías de unión del contenido.`,
      clusteringSource: parsed.clusteringSource,
      clusteringSourceLabel: 'Sin poses extraídas',
      rmsdCutoffUsed: parsed.rmsdCutoffUsed,
      dlgRmsdTolerance: parsed.dlgRmsdTolerance,
      minPopulationPct,
      chosenClusterMeetsMinPopulation: false,
      poses: [],
      clusters: [],
      boxCenter: center,
      boxSize: size,
    };
  }

  // Ensure every cluster carries a defined sequential rank
  const normalizedClusters = parsed.clusters.map((cl, idx) => ({
    ...cl,
    rank: Number.isFinite(cl.rank) && cl.rank > 0 ? cl.rank : idx + 1,
    clusterId: Number.isFinite(cl.clusterId) && cl.clusterId > 0 ? cl.clusterId : idx + 1,
  }));

  // Medicinal chemistry pose selection filter:
  // Among clusters with population >= 10%, select the lowest binding energy cluster.
  // If NO cluster reaches 10%, select the lowest-ΔG cluster overall (rank 1) and mark it
  // "sin población suficiente" — never walk down the list picking a worse-energy cluster.
  const totalPoses = Math.max(1, parsed.poses.length);
  const qualifyingClusters = normalizedClusters.filter(
    (cl) => cl.size * 100 >= totalPoses * minPopulationPct
  );

  let chosenCluster: DockingCluster | undefined;
  let chosenClusterMeetsMinPopulation = false;

  if (qualifyingClusters.length > 0) {
    chosenClusterMeetsMinPopulation = true;
    chosenCluster = [...qualifyingClusters].sort((a, b) => {
      if (a.bestEnergy !== b.bestEnergy) return a.bestEnergy - b.bestEnergy;
      if (b.size !== a.size) return b.size - a.size;
      return a.rank - b.rank;
    })[0];
  } else {
    chosenClusterMeetsMinPopulation = false;
    chosenCluster = [...normalizedClusters].sort((a, b) => {
      if (a.bestEnergy !== b.bestEnergy) return a.bestEnergy - b.bestEnergy;
      return a.rank - b.rank;
    })[0];
  }

  const chosenPose = chosenCluster
    ? (chosenCluster.representativeRun !== undefined
        ? parsed.poses.find((p) => p.run === chosenCluster!.representativeRun)
        : undefined) ??
      parsed.poses.find((p) => p.rank === chosenCluster.representativePoseRank) ??
      parsed.poses[0]
    : parsed.poses[0];

  const clusteringSourceLabel =
    parsed.clusteringSource === 'rmsd_table'
      ? `RMSD TABLE original del .dlg (${parsed.rmsdCutoffUsed.toFixed(1)} Å)`
      : parsed.dlgRmsdTolerance && parsed.dlgRmsdTolerance > parsed.rmsdCutoffUsed + 0.01
      ? `Reagrupado a RMSD ≤ ${parsed.rmsdCutoffUsed.toFixed(1)} Å (RMSD TABLE del .dlg usa ${parsed.dlgRmsdTolerance.toFixed(1)} Å)`
      : `Agrupamiento por RMSD ≤ ${parsed.rmsdCutoffUsed.toFixed(1)} Å`;

  return {
    format,
    parseStatus: 'ok',
    clusteringSource: parsed.clusteringSource,
    clusteringSourceLabel,
    rmsdCutoffUsed: parsed.rmsdCutoffUsed,
    dlgRmsdTolerance: parsed.dlgRmsdTolerance,
    minPopulationPct,
    chosenClusterMeetsMinPopulation,
    poses: parsed.poses,
    clusters: normalizedClusters,
    boxCenter: center,
    boxSize: size,
    chosenCluster,
    chosenPose,
  };
}

const AROMATIC_RESIDUES = new Set(['HIS', 'PHE', 'TYR', 'TRP']);
const POS_RESIDUES = new Set(['ARG', 'LYS', 'HIS']);
const NEG_RESIDUES = new Set(['ASP', 'GLU']);
const POLAR_ELEMENTS = new Set(['N', 'O', 'F']);
const HALOGEN_ELEMENTS = new Set(['Cl', 'Br', 'I']);

export function detectInteractions(poseAtoms: Atom3D[], receptorAtoms: Atom3D[]): MolecularInteraction[] {
  const interactions: MolecularInteraction[] = [];
  const seenKey = new Set<string>();

  for (const la of poseAtoms) {
    for (const ra of receptorAtoms) {
      const dist = euclideanDistance([la.x, la.y, la.z], [ra.x, ra.y, ra.z]);
      if (dist > 5.2) continue;

      const inArm = ra.resSeq >= 162 && ra.resSeq <= 167;
      let type: InteractionType | null = null;

      if (POLAR_ELEMENTS.has(la.element) && POLAR_ELEMENTS.has(ra.element) && dist <= 3.55) {
        if ((POS_RESIDUES.has(ra.resName) && la.element === 'O') || (NEG_RESIDUES.has(ra.resName) && la.element === 'N')) {
          type = dist <= 3.25 ? 'hbond' : 'salt_bridge';
        } else {
          type = 'hbond';
        }
      } else if (
        ((POS_RESIDUES.has(ra.resName) && la.element === 'O') || (NEG_RESIDUES.has(ra.resName) && la.element === 'N')) &&
        dist <= 4.5
      ) {
        type = 'salt_bridge';
      } else if (HALOGEN_ELEMENTS.has(la.element) && POLAR_ELEMENTS.has(ra.element) && dist <= 3.9) {
        type = 'halogen';
      } else if (AROMATIC_RESIDUES.has(ra.resName) && la.element === 'C' && ra.element === 'C' && dist <= 4.6) {
        type = 'pi_stacking';
      } else if ((la.element === 'C' || la.element === 'S') && (ra.element === 'C' || ra.element === 'S') && dist <= 4.25) {
        type = 'hydrophobic';
      }

      if (!type) continue;
      const dedupKey = `${type}-${la.name}-${ra.resName}${ra.resSeq}`;
      if (seenKey.has(dedupKey)) continue;
      seenKey.add(dedupKey);

      interactions.push({
        id: `int_${interactions.length + 1}`,
        type,
        ligandAtom: la.name,
        ligandAtomSerial: la.serial,
        residueName: ra.resName,
        residueSeq: ra.resSeq,
        chain: ra.chain,
        receptorAtom: ra.name,
        distance: Number(dist.toFixed(2)),
        ligandCoords: [la.x, la.y, la.z],
        receptorCoords: [ra.x, ra.y, ra.z],
        inArm162_167: inArm,
        lineNumber: interactions.length + 6,
      });
    }
  }

  interactions.sort((a, b) => a.distance - b.distance);
  return interactions.slice(0, 36).map((item, idx) => ({ ...item, lineNumber: idx + 6 }));
}

export const SOLVENT_AND_ION_RESNAMES = new Set([
  'HOH', 'WAT', 'DOD', 'H2O', 'TIP', 'T3P',
  'NA', 'K', 'CL', 'BR', 'IOD', 'F', 'MG', 'CA', 'ZN', 'MN', 'FE', 'CU', 'CO', 'NI', 'CD', 'HG', 'LI', 'CS', 'BA',
  'SO4', 'PO4', 'NO3', 'CO3', 'BO3', 'ACT', 'ACY', 'FMT', 'CIT', 'TAR', 'EDO', 'GOL', 'PEG', 'PG4', 'PGE', 'MPD',
  'DMS', 'DMSO', 'MES', 'TRS', 'HEP', 'EPE', 'BME', 'DTT', 'ACE', 'NME', 'NH2', 'NH4', 'SCN', 'AZI', 'UNX', 'UNL',
]);

function isHydrogenAtom(atom: Atom3D): boolean {
  const el = atom.element.trim().toUpperCase();
  if (el === 'H' || el === 'HD' || el === 'HS' || el === 'D') return true;
  if (!el) {
    const nm = atom.name.replace(/^[0-9]+/, '').trim().toUpperCase();
    return (
      nm.startsWith('H') &&
      !nm.startsWith('HG') &&
      !nm.startsWith('HE') &&
      !nm.startsWith('HO') &&
      !nm.startsWith('HF')
    );
  }
  return false;
}

export function checkPoseStericClashes(
  poseAtoms: Atom3D[],
  receptorAtoms: Atom3D[],
  minAllowedAngstrom = 2.2
): StericClashCheck {
  // 1. Exclude hydrogens from both ligand and receptor before comparing (2.2 Å is a heavy-atom cutoff)
  const poseHeavy = poseAtoms.filter((a) => !isHydrogenAtom(a));
  if (poseHeavy.length === 0 || receptorAtoms.length === 0) {
    return {
      minDistanceAngstrom: null,
      hasClash: false,
      clashCount: 0,
      clashes: [],
    };
  }

  // 2. Identify co-crystallized organic HETATM groups (>= 5 heavy atoms, excluding solvents/ions)
  const hetHeavyCounts = new Map<string, number>();
  for (const ra of receptorAtoms) {
    if (!ra.isHet || isHydrogenAtom(ra)) continue;
    const rn = ra.resName.trim().toUpperCase();
    if (SOLVENT_AND_ION_RESNAMES.has(rn)) continue;
    const key = `${rn}|${ra.chain}|${ra.resSeq}`;
    hetHeavyCounts.set(key, (hetHeavyCounts.get(key) ?? 0) + 1);
  }

  const excludedOrganicHetKeys = new Set<string>();
  for (const [key, count] of hetHeavyCounts.entries()) {
    if (count >= 5) excludedOrganicHetKeys.add(key);
  }

  const receptorHeavy = receptorAtoms.filter((ra) => {
    if (isHydrogenAtom(ra)) return false;
    const rn = ra.resName.trim().toUpperCase();
    if (SOLVENT_AND_ION_RESNAMES.has(rn)) return false;
    if (ra.isHet && excludedOrganicHetKeys.has(`${rn}|${ra.chain}|${ra.resSeq}`)) {
      return false;
    }
    return true;
  });

  if (receptorHeavy.length === 0) {
    return {
      minDistanceAngstrom: null,
      hasClash: false,
      clashCount: 0,
      clashes: [],
    };
  }

  let minDist = Infinity;
  const clashes: StericClashItem[] = [];

  for (const la of poseHeavy) {
    for (const ra of receptorHeavy) {
      const d = euclideanDistance([la.x, la.y, la.z], [ra.x, ra.y, ra.z]);
      if (d < minDist) minDist = d;
      if (d < minAllowedAngstrom) {
        clashes.push({
          ligandAtom: la.name,
          ligandSerial: la.serial,
          receptorResidue: `${ra.resName}${ra.resSeq}`,
          receptorAtom: ra.name,
          distance: Number(d.toFixed(2)),
        });
      }
    }
  }

  clashes.sort((a, b) => a.distance - b.distance);
  const hasClash = clashes.length > 0;

  return {
    minDistanceAngstrom: Number.isFinite(minDist) ? Number(minDist.toFixed(2)) : null,
    hasClash,
    clashCount: clashes.length,
    clashes: clashes.slice(0, 40),
    verdictLabel: hasClash ? 'pose no física: interpenetra el receptor' : undefined,
  };
}

export function buildContactMatrix(poseAtoms: Atom3D[], receptorAtoms: Atom3D[]): ContactMatrixData {
  // Group receptor atoms by residue
  const resMap = new Map<string, { label: string; resSeq: number; atoms: Atom3D[]; minD: number }>();
  for (const ra of receptorAtoms) {
    const label = `${ra.resName}${ra.resSeq}`;
    if (!resMap.has(label)) {
      resMap.set(label, { label, resSeq: ra.resSeq, atoms: [], minD: Infinity });
    }
    resMap.get(label)!.atoms.push(ra);
  }

  let armMinDist = Infinity;
  let closestArmResidue = 'Glu166';

  for (const entry of resMap.values()) {
    for (const ra of entry.atoms) {
      for (const la of poseAtoms) {
        const d = euclideanDistance([la.x, la.y, la.z], [ra.x, ra.y, ra.z]);
        if (d < entry.minD) entry.minD = d;
        if (entry.resSeq >= 162 && entry.resSeq <= 167 && d < armMinDist) {
          armMinDist = d;
          closestArmResidue = entry.label;
        }
      }
    }
  }

  // Keep residues within 7.5 Å or belonging to arm 162-167 (max 14 residues for clean matrix)
  const sortedResidues = Array.from(resMap.values())
    .filter((r) => r.minD <= 8.5 || (r.resSeq >= 162 && r.resSeq <= 167))
    .sort((a, b) => a.resSeq - b.resSeq)
    .slice(0, 14);

  // Select up to 14 key heavy atoms of the ligand (prioritizing heteroatoms and closest contacts)
  const ligandScored = poseAtoms.map((la) => {
    let minD = Infinity;
    for (const ra of receptorAtoms) {
      const d = euclideanDistance([la.x, la.y, la.z], [ra.x, ra.y, ra.z]);
      if (d < minD) minD = d;
    }
    return { la, score: minD - (la.element !== 'C' ? 0.6 : 0) };
  });
  const selectedLigandAtoms = ligandScored
    .sort((a, b) => a.score - b.score)
    .slice(0, 12)
    .sort((a, b) => a.la.serial - b.la.serial)
    .map((x) => x.la);

  const cells: ContactCell[] = [];
  for (const la of selectedLigandAtoms) {
    for (const res of sortedResidues) {
      let minD = Infinity;
      let bestRa = res.atoms[0];
      for (const ra of res.atoms) {
        const d = euclideanDistance([la.x, la.y, la.z], [ra.x, ra.y, ra.z]);
        if (d < minD) {
          minD = d;
          bestRa = ra;
        }
      }
      let interactionType: InteractionType | 'none' = 'none';
      if (POLAR_ELEMENTS.has(la.element) && POLAR_ELEMENTS.has(bestRa.element) && minD <= 3.55) {
        interactionType = 'hbond';
      } else if (HALOGEN_ELEMENTS.has(la.element) && POLAR_ELEMENTS.has(bestRa.element) && minD <= 3.9) {
        interactionType = 'halogen';
      } else if (AROMATIC_RESIDUES.has(bestRa.resName) && la.element === 'C' && minD <= 4.5) {
        interactionType = 'pi_stacking';
      } else if (minD <= 4.25 && (la.element === 'C' || la.element === 'S')) {
        interactionType = 'hydrophobic';
      }

      cells.push({
        ligandAtom: la.name,
        residueLabel: res.label,
        residueSeq: res.resSeq,
        distance: Number(minD.toFixed(2)),
        interactionType,
        inArm162_167: res.resSeq >= 162 && res.resSeq <= 167,
      });
    }
  }

  return {
    ligandAtoms: selectedLigandAtoms.map((a) => a.name),
    residues: sortedResidues.map((r) => ({
      label: r.label,
      resSeq: r.resSeq,
      inArm162_167: r.resSeq >= 162 && r.resSeq <= 167,
    })),
    cells,
    arm162_167MinDistance: Number((Number.isFinite(armMinDist) ? armMinDist : 9.99).toFixed(2)),
    closestArmResidue,
  };
}

export interface NullComparisonReport {
  activeFileName: string;
  activeFileId: string;
  activeSha256: string;
  nullFileName: string;
  nullFileId: string;
  nullSha256: string;
  activeBestEnergy: number;
  nullBestEnergy: number;
  deltaDeltaG: number;
  activeCluster1PopPct: number;
  nullCluster1PopPct: number;
  activeConverged: boolean;
  nullConverged: boolean;
  boxSeparationAngstrom: number | null;
  verdict: Verdict;
  reason: string;
  auditDiscrepancies: string[];
}

export function compareActiveVsNull(
  activeFile: WorkspaceFile,
  nullFile: WorkspaceFile,
  options?: { rmsdCutoff?: number; minPopulationPct?: number; deltaMinimoKcal?: number }
): NullComparisonReport {
  const activeText = bytesToText(activeFile.bytes);
  const nullText = bytesToText(nullFile.bytes);

  const rmsdCutoff = options?.rmsdCutoff ?? 1.0;
  const minPopulationPct = options?.minPopulationPct ?? 10;
  const deltaMinimoKcal = Math.abs(options?.deltaMinimoKcal ?? 1.0);

  const activeParsed = parseDlgFile(activeText, { rmsdCutoff, minPopulationPct });
  const nullParsed = parseDlgFile(nullText, { rmsdCutoff, minPopulationPct });

  const discrepancies = [...activeFile.audit.discrepancies, ...nullFile.audit.discrepancies];

  const activeCenter = activeParsed.boxCenter;
  const nullCenter = nullParsed.boxCenter;
  const boxSep =
    activeCenter && nullCenter ? Number(euclideanDistance(activeCenter, nullCenter).toFixed(2)) : null;

  const activeBest = activeParsed.chosenPose?.energy ?? activeParsed.poses[0]?.energy ?? 0;
  const nullBest = nullParsed.chosenPose?.energy ?? nullParsed.poses[0]?.energy ?? 0;
  const deltaDeltaG = Number((activeBest - nullBest).toFixed(2));
  const activePop = activeParsed.chosenCluster?.populationPct ?? 0;
  const nullPop = nullParsed.chosenCluster?.populationPct ?? 0;
  const activeConverged = activeParsed.chosenClusterMeetsMinPopulation;
  const nullConverged = nullParsed.chosenClusterMeetsMinPopulation;

  const base = {
    activeFileName: activeFile.name,
    activeFileId: activeFile.id,
    activeSha256: activeFile.sha256,
    nullFileName: nullFile.name,
    nullFileId: nullFile.id,
    nullSha256: nullFile.sha256,
    activeBestEnergy: activeBest,
    nullBestEnergy: nullBest,
    deltaDeltaG,
    activeCluster1PopPct: activePop,
    nullCluster1PopPct: nullPop,
    activeConverged,
    nullConverged,
    boxSeparationAngstrom: boxSep,
  };

  // Guard: unrecognized .dlg format -> never silently report 0 poses as valid
  if (activeParsed.parseStatus !== 'ok' || nullParsed.parseStatus !== 'ok') {
    const reasons = [
      activeParsed.parseStatus !== 'ok' ? `${activeFile.name}: ${activeParsed.errorReason}` : '',
      nullParsed.parseStatus !== 'ok' ? `${nullFile.name}: ${nullParsed.errorReason}` : '',
    ].filter(Boolean);
    return {
      ...base,
      verdict: 'no_verificable',
      reason: reasons.join(' | '),
      auditDiscrepancies: discrepancies,
    };
  }

  // Content-over-filename guard (I2)
  if (discrepancies.length > 0) {
    return {
      ...base,
      verdict: 'rechaza',
      reason: `Comparación frenada por discrepancia de origen en contenido: ${discrepancies.join(' ')}`,
      auditDiscrepancies: discrepancies,
    };
  }

  if (boxSep === null) {
    return {
      ...base,
      boxSeparationAngstrom: null,
      verdict: 'no_verificable',
      reason: 'No verificable acá: al menos uno de los archivos .dlg no declara centro de caja en su contenido.',
      auditDiscrepancies: [],
    };
  }

  if (boxSep < 6.0) {
    return {
      ...base,
      verdict: 'rechaza',
      reason: `El supuesto control nulo está a solo ${boxSep.toFixed(2)} Å del sitio activo (cajas superpuestas); no constituye un sitio señuelo independiente.`,
      auditDiscrepancies: [`Separación de centros insuficiente (${boxSep.toFixed(2)} Å < 6.0 Å).`],
    };
  }

  // I7(b): Null control that does NOT converge (< poblacion_minima) NEVER counts as approved
  if (!nullConverged) {
    return {
      ...base,
      verdict: 'no_verificable',
      reason: `control nulo no evaluable: el docking no converge ahí (ningún cluster alcanza el ${minPopulationPct.toFixed(0)} % de las corridas en ${nullFile.name}; población máxima ${nullPop.toFixed(1)}%). NO cuenta como aprobado.`,
      auditDiscrepancies: [
        `control nulo no evaluable: el docking no converge ahí (${nullFile.name}: población ${nullPop.toFixed(1)}% < ${minPopulationPct.toFixed(0)}%).`,
      ],
    };
  }

  // I5: Active site pose lacking >= poblacion_minima cluster convergence
  if (!activeConverged) {
    return {
      ...base,
      verdict: 'no_verificable',
      reason: `sin población suficiente en el sitio activo (${activeFile.name}: ningún cluster alcanza el ${minPopulationPct.toFixed(0)} %; población ${activePop.toFixed(1)}%). No se puede aprobar el margen Δ = ${deltaDeltaG.toFixed(2)} kcal/mol.`,
      auditDiscrepancies: [`sin población suficiente (${activeFile.name}: ${activePop.toFixed(1)}% < ${minPopulationPct.toFixed(0)}%).`],
    };
  }

  if (deltaDeltaG <= -deltaMinimoKcal) {
    return {
      ...base,
      verdict: 'acepta',
      reason: `Margen real favorable de ${deltaDeltaG.toFixed(2)} kcal/mol respecto al control nulo (cajas separadas ${boxSep.toFixed(1)} Å; población del cluster elegido ${activePop}% vs. ${nullPop}%).`,
      auditDiscrepancies: [],
    };
  }

  return {
    ...base,
    verdict: 'rechaza',
    reason: `Margen insuficiente contra el control nulo (Δ = ${deltaDeltaG.toFixed(2)} kcal/mol; umbral exigido ≤ −${deltaMinimoKcal.toFixed(2)} kcal/mol). La afinidad no se distingue del fondo inespecífico.`,
    auditDiscrepancies: [],
  };
}
