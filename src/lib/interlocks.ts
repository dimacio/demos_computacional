import { Molecule } from 'openchemlib';
import {
  Atom3D,
  BindingSiteInterlockCheck,
  Campaign,
  CatalyticResidueDeclaration,
  ExternalReplicateDeclaration,
  ExternalStatisticType,
  IonizableGroupHit,
  IonizableGroupType,
  PositiveControlEvaluation,
  ProtonationDeclaration,
  ProtonationStateChoice,
  StericClashCheck,
  WorkspaceFile,
} from '../types/workspace';
import { bytesToText, euclideanDistance, mensajeDiscrepanciaProtonacion } from './provenance';
import {
  SOLVENT_AND_ION_RESNAMES,
  checkPoseStericClashes,
  parseDlgFile,
  parsePdbOrPdbqtAtoms,
} from './chemistry';
import {
  CampaignCriteria,
  DEFAULT_CAMPAIGN_CRITERIA,
  resolveCampaignCriteria,
} from './criteria';

const R_KCAL_MOL_K = 0.00198720425864083; // R in kcal / (mol · K)

// ============================================================================
// INTERLOCK #1: PROTONACIÓN POR COMPUESTO (OpenChemLib molecular graph)
// ============================================================================

export function suggestStateAtPh(
  type: IonizableGroupType,
  approxPka: number,
  ph: number
): ProtonationStateChoice {
  const isBase =
    type === 'amina_primaria' ||
    type === 'amina_secundaria' ||
    type === 'amina_terciaria' ||
    type === 'amidina' ||
    type === 'guanidina';
  if (isBase) {
    return ph < approxPka ? 'protonado' : 'neutro';
  }
  // Acids: carboxylic acid, phosphate, acidic sulfonamide, tetrazole, EWG-phenol
  return ph > approxPka ? 'desprotonado' : 'neutro';
}

const TIPOS_BASE: ReadonlySet<IonizableGroupType> = new Set<IonizableGroupType>([
  'amina_primaria',
  'amina_secundaria',
  'amina_terciaria',
  'amidina',
  'guanidina',
]);

/**
 * Carga total que implica el estado de protonación declarado, partiendo del
 * parent neutro: un ácido «desprotonado» suma −1 por grupo, una base
 * «protonada» suma +1, y «neutro» o el estado no ionizado suma 0. Devuelve
 * `null` si la declaración no está hecha (omitida o con bypass) o si falta la
 * decisión de algún grupo detectado: en ese caso no hay carga implicada.
 */
export function cargaImplicadaPorProtonacion(decl: ProtonationDeclaration): number | null {
  if (!decl.declared) return null;
  let total = 0;
  for (const g of decl.groupsDetected) {
    const decision = decl.decisions[g.type];
    if (!decision) return null;
    if (TIPOS_BASE.has(g.type)) {
      if (decision === 'protonado') total += g.count;
    } else if (decision === 'desprotonado') {
      total -= g.count;
    }
  }
  return total;
}

export type ComparacionProtonacionCarga =
  | { estado: 'coincide'; cargaImplicada: number }
  | { estado: 'discrepa'; cargaImplicada: number; mensaje: string }
  | { estado: 'no_comparable'; motivo: string };

const TOLERANCIA_CARGA_ENTERA = 0.5;

/**
 * Interlock #1: contrasta la carga total que implica la protonación declarada
 * con la que dio Open Babel a ese pH. No corrige ninguna de las dos: si
 * difieren, devuelve el mensaje de discrepancia con ambos valores.
 * `cargaParent` es la carga formal de la estructura de entrada; si no es 0 la
 * base de la cuenta no es el parent neutro y no se compara.
 */
export function compararProtonacionConCarga(
  decl: ProtonationDeclaration,
  cargaOpenBabel: number,
  cargaParent: number
): ComparacionProtonacionCarga {
  const implicada = cargaImplicadaPorProtonacion(decl);
  if (implicada === null) {
    return { estado: 'no_comparable', motivo: 'La protonación no está declarada para todos los grupos detectados.' };
  }
  if (cargaParent !== 0) {
    return {
      estado: 'no_comparable',
      motivo: `La estructura de entrada ya tiene carga formal ${cargaParent}: la carga implicada por la protonación se cuenta desde un parent neutro y no es comparable.`,
    };
  }
  if (Math.abs(cargaOpenBabel - implicada) <= TOLERANCIA_CARGA_ENTERA) {
    return { estado: 'coincide', cargaImplicada: implicada };
  }
  return {
    estado: 'discrepa',
    cargaImplicada: implicada,
    mensaje: mensajeDiscrepanciaProtonacion(decl.ph, implicada, cargaOpenBabel),
  };
}

/**
 * Escribe el resultado del chequeo de carga en el propio PDBQT
 * (`REMARK  PROTONATION_CHARGE_CHECK`), para que el auditor lo derive del
 * contenido y no se pierda al re-auditar. Si coincide, devuelve el texto igual.
 * No colisiona con los REMARK que lee el harness (SMILES, CHARGE_MODEL, PH_TRABAJO,
 * PROTONATION_STATE, ...): tiene nombre propio. Va antes de la primera línea ROOT.
 */
export function agregarRemarkCargaProtonacion(
  pdbqt: string,
  cmp: ComparacionProtonacionCarga,
  ph: number,
  cargaOpenBabel: number
): string {
  let linea: string;
  if (cmp.estado === 'discrepa') {
    linea = `REMARK  PROTONATION_CHARGE_CHECK: discrepancia ph=${ph.toFixed(1)} carga_implicada=${cmp.cargaImplicada} carga_openbabel=${cargaOpenBabel}`;
  } else if (cmp.estado === 'no_comparable') {
    linea = `REMARK  PROTONATION_CHARGE_CHECK: no_comparable motivo=${cmp.motivo.replace(/\s+/g, ' ')}`;
  } else {
    return pdbqt;
  }
  const i = pdbqt.search(/^ROOT\s*$/m);
  return i < 0 ? pdbqt + linea + '\n' : pdbqt.slice(0, i) + linea + '\n' + pdbqt.slice(i);
}

export function detectIonizableGroups(
  smiles: string,
  ph = 7.4,
  pkaWindow?: { pkaMin: number; pkaMax: number }
): IonizableGroupHit[] {
  const trimmed = smiles.trim();
  if (!trimmed) return [];

  let mol: Molecule;
  try {
    mol = Molecule.fromSmiles(trimmed);
  } catch {
    return [];
  }

  const nAtoms = mol.getAllAtoms();
  const counts = new Map<IonizableGroupType, number>();
  const bump = (t: IonizableGroupType) => counts.set(t, (counts.get(t) ?? 0) + 1);

  const getNeighbors = (atomIdx: number): Array<{ idx: number; atomicNo: number; bondOrder: number }> => {
    const out: Array<{ idx: number; atomicNo: number; bondOrder: number }> = [];
    const nConn = mol.getConnAtoms(atomIdx);
    for (let k = 0; k < nConn; k++) {
      const nb = mol.getConnAtom(atomIdx, k);
      const bond = mol.getConnBond(atomIdx, k);
      out.push({
        idx: nb,
        atomicNo: mol.getAtomicNo(nb),
        bondOrder: mol.getBondOrder(bond),
      });
    }
    return out;
  };

  const isCarbonylOrSulfonylNeighbor = (nbIdx: number, atomicNo: number): boolean => {
    if (atomicNo === 6) {
      // Check C=O, C=S, C#N
      const nbs = getNeighbors(nbIdx);
      return nbs.some(
        (x) =>
          (x.atomicNo === 8 && x.bondOrder === 2) ||
          (x.atomicNo === 16 && x.bondOrder === 2) ||
          (x.atomicNo === 7 && x.bondOrder === 3)
      );
    }
    if (atomicNo === 16) {
      // Check S(=O) or S(=O)(=O)
      const nbs = getNeighbors(nbIdx);
      return nbs.some((x) => x.atomicNo === 8 && x.bondOrder === 2);
    }
    if (atomicNo === 15) {
      const nbs = getNeighbors(nbIdx);
      return nbs.some((x) => x.atomicNo === 8 && x.bondOrder === 2);
    }
    return false;
  };

  // Track nitrogens already classified as amidine/guanidine/tetrazole/sulfonamide
  const classifiedN = new Set<number>();

  // 1. Detect tetrazole rings (5-membered aromatic ring with 4 N and 1 C)
  const ringSet = mol.getRingSet();
  const ringCount = ringSet.getSize();
  const ringAtomsUsedForTetrazole = new Set<number>();
  for (let r = 0; r < ringCount; r++) {
    const rSize = ringSet.getRingSize(r);
    if (rSize !== 5) continue;
    const rAtoms = ringSet.getRingAtoms(r);
    let nCount = 0;
    let cCount = 0;
    for (const aIdx of rAtoms) {
      const z = mol.getAtomicNo(aIdx);
      if (z === 7) nCount++;
      else if (z === 6) cCount++;
    }
    if (nCount === 4 && cCount === 1) {
      // Check if any N has an implicit/explicit H (acidic NH tetrazole, not N-alkylated)
      const hasNH = rAtoms.some((aIdx) => mol.getAtomicNo(aIdx) === 7 && mol.getAllHydrogens(aIdx) >= 1);
      if (hasNH) {
        bump('tetrazol');
        for (const aIdx of rAtoms) {
          if (mol.getAtomicNo(aIdx) === 7) classifiedN.add(aIdx);
          ringAtomsUsedForTetrazole.add(aIdx);
        }
      }
    }
  }

  // 2. Detect guanidine & amidine centered on sp2 carbon
  for (let i = 0; i < nAtoms; i++) {
    if (mol.getAtomicNo(i) !== 6) continue;
    if (mol.isAromaticAtom(i)) continue;
    const nbs = getNeighbors(i);
    const doubleN = nbs.filter((nb) => nb.atomicNo === 7 && nb.bondOrder === 2);
    const singleN = nbs.filter((nb) => nb.atomicNo === 7 && nb.bondOrder === 1);
    if (doubleN.length === 1 && singleN.length >= 2) {
      bump('guanidina');
      doubleN.forEach((x) => classifiedN.add(x.idx));
      singleN.forEach((x) => classifiedN.add(x.idx));
    } else if (doubleN.length === 1 && singleN.length === 1) {
      // Exclude urea/thiourea/carbamate/amide (only if no =O or =S)
      const hasOorS = nbs.some((nb) => nb.atomicNo === 8 || nb.atomicNo === 16);
      if (!hasOorS) {
        bump('amidina');
        doubleN.forEach((x) => classifiedN.add(x.idx));
        singleN.forEach((x) => classifiedN.add(x.idx));
      }
    }
  }

  // 3. Detect carboxylic acids: C(=O)-OH (or carboxylate C(=O)-[O-])
  for (let i = 0; i < nAtoms; i++) {
    if (mol.getAtomicNo(i) !== 6) continue;
    const nbs = getNeighbors(i);
    const hasDoubleO = nbs.some((nb) => nb.atomicNo === 8 && nb.bondOrder === 2);
    const hasAcidicO = nbs.some(
      (nb) =>
        nb.atomicNo === 8 &&
        nb.bondOrder === 1 &&
        mol.getConnAtoms(nb.idx) === 1 &&
        (mol.getAllHydrogens(nb.idx) >= 1 || mol.getAtomCharge(nb.idx) < 0)
    );
    if (hasDoubleO && hasAcidicO) {
      bump('acido_carboxilico');
    }
  }

  // 4. Detect phosphates / phosphonates: P(=O)(-OH/-O-)
  for (let i = 0; i < nAtoms; i++) {
    if (mol.getAtomicNo(i) !== 15) continue;
    const nbs = getNeighbors(i);
    const hasDoubleO = nbs.some((nb) => nb.atomicNo === 8 && nb.bondOrder === 2);
    const acidicOs = nbs.filter(
      (nb) =>
        nb.atomicNo === 8 &&
        nb.bondOrder === 1 &&
        mol.getConnAtoms(nb.idx) === 1 &&
        (mol.getAllHydrogens(nb.idx) >= 1 || mol.getAtomCharge(nb.idx) < 0)
    );
    if (hasDoubleO && acidicOs.length >= 1) {
      bump('fosfato');
    }
  }

  // 5. Detect acidic sulfonamides: -S(=O)(=O)-NH- (with aromatic, acyl, or carbonyl neighbor, or primary -SO2NH2)
  for (let i = 0; i < nAtoms; i++) {
    if (mol.getAtomicNo(i) !== 16) continue;
    const nbs = getNeighbors(i);
    const doubleOs = nbs.filter((nb) => nb.atomicNo === 8 && nb.bondOrder === 2);
    if (doubleOs.length < 2) continue;
    for (const nb of nbs) {
      if (nb.atomicNo !== 7 || nb.bondOrder !== 1) continue;
      if (mol.getAllHydrogens(nb.idx) >= 1 || mol.getAtomCharge(nb.idx) < 0) {
        const nNbs = getNeighbors(nb.idx).filter((x) => x.idx !== i);
        const hasAcidifyingGroup =
          nNbs.length === 0 || // -SO2NH2
          nNbs.some((x) => mol.isAromaticAtom(x.idx) || isCarbonylOrSulfonylNeighbor(x.idx, x.atomicNo));
        if (hasAcidifyingGroup) {
          bump('sulfonamida_acida');
          classifiedN.add(nb.idx);
        }
      }
    }
  }

  // 6. Detect phenols with electron-withdrawing substituents (EWG)
  for (let i = 0; i < nAtoms; i++) {
    if (mol.getAtomicNo(i) !== 8) continue;
    if (mol.getConnAtoms(i) !== 1) continue;
    if (mol.getAllHydrogens(i) < 1 && mol.getAtomCharge(i) >= 0) continue;
    const cIdx = mol.getConnAtom(i, 0);
    if (mol.getAtomicNo(cIdx) !== 6 || !mol.isAromaticAtom(cIdx)) continue;

    // Inspect aromatic ring containing cIdx for EWG substituents
    let hasEwg = false;
    for (let r = 0; r < ringCount; r++) {
      const rAtoms = ringSet.getRingAtoms(r);
      if (!rAtoms.includes(cIdx)) continue;
      for (const ra of rAtoms) {
        if (ra === cIdx) continue;
        // Ring heteroatom like pyridine/pyrimidine N lowers pKa significantly
        if (mol.getAtomicNo(ra) === 7) {
          hasEwg = true;
          break;
        }
        const raNbs = getNeighbors(ra).filter((x) => !rAtoms.includes(x.idx));
        for (const sub of raNbs) {
          // Halogens (F, Cl, Br)
          if (sub.atomicNo === 9 || sub.atomicNo === 17 || sub.atomicNo === 35) {
            hasEwg = true;
            break;
          }
          // Nitro -NO2
          if (sub.atomicNo === 7) {
            const subNbs = getNeighbors(sub.idx);
            if (subNbs.filter((x) => x.atomicNo === 8).length >= 2) {
              hasEwg = true;
              break;
            }
          }
          // Cyano, carbonyl, CF3
          if (sub.atomicNo === 6) {
            const subNbs = getNeighbors(sub.idx);
            const fCount = subNbs.filter((x) => x.atomicNo === 9).length;
            const hasCeqO = subNbs.some((x) => x.atomicNo === 8 && x.bondOrder === 2);
            const hasCtripleN = subNbs.some((x) => x.atomicNo === 7 && x.bondOrder === 3);
            if (fCount >= 2 || hasCeqO || hasCtripleN) {
              hasEwg = true;
              break;
            }
          }
          // Sulfonyl -SO2-
          if (sub.atomicNo === 16) {
            const subNbs = getNeighbors(sub.idx);
            if (subNbs.filter((x) => x.atomicNo === 8 && x.bondOrder === 2).length >= 2) {
              hasEwg = true;
              break;
            }
          }
        }
        if (hasEwg) break;
      }
      if (hasEwg) break;
    }

    if (hasEwg) {
      bump('fenol_ewg');
    }
  }

  // 7. Detect aliphatic primary, secondary & tertiary amines (sp3 N, non-aromatic, non-amide/aniline/nitro)
  for (let i = 0; i < nAtoms; i++) {
    if (mol.getAtomicNo(i) !== 7) continue;
    if (classifiedN.has(i)) continue;
    if (mol.isAromaticAtom(i)) continue;

    const nbs = getNeighbors(i);
    // Must have only single bonds (excludes imines, nitriles, nitro, azides)
    if (nbs.some((nb) => nb.bondOrder > 1)) continue;
    // Exclude N bonded to O (hydroxylamine/nitro) or N bonded to carbonyl/sulfonyl/aromatic ring (amide, sulfonamide, aniline)
    if (
      nbs.some(
        (nb) =>
          nb.atomicNo === 8 ||
          mol.isAromaticAtom(nb.idx) ||
          isCarbonylOrSulfonylNeighbor(nb.idx, nb.atomicNo)
      )
    ) {
      continue;
    }
    const carbonNbs = nbs.filter((nb) => nb.atomicNo === 6);
    if (carbonNbs.length !== nbs.length) continue;

    const hCount = mol.getAllHydrogens(i);
    const charge = mol.getAtomCharge(i);
    // Ignore permanent quaternary ammonium (4 carbons)
    if (carbonNbs.length === 1 && (hCount >= 2 || (charge > 0 && hCount >= 3))) {
      bump('amina_primaria');
    } else if (carbonNbs.length === 2 && (hCount >= 1 || (charge > 0 && hCount >= 2))) {
      bump('amina_secundaria');
    } else if (carbonNbs.length === 3) {
      bump('amina_terciaria');
    }
  }

  const catalog: Record<IonizableGroupType, { label: string; approxPka: number; note: string }> = {
    amina_primaria: {
      label: 'Amina primaria alifática (-NH₂)',
      approxPka: 9.8,
      note: 'Predomina catiónica (-NH₃⁺) a pH fisiológico 7,4.',
    },
    amina_secundaria: {
      label: 'Amina secundaria alifática (-NH-)',
      approxPka: 8.6,
      note: 'A pH 7,4 suele ser mayoritariamente catiónica (-NH₂⁺-); calcularla neutra puede invertir el ranking.',
    },
    amina_terciaria: {
      label: 'Amina terciaria alifática (-NR₂)',
      approxPka: 8.8,
      note: 'A pH 7,4 suele protonarse (-NHR₂⁺) y formar puentes salinos o catión-π.',
    },
    amidina: {
      label: 'Amidina (-C(=NH)NH₂)',
      approxPka: 11.5,
      note: 'Base fuerte; prácticamente 100 % protonada (+1) a pH 7,4.',
    },
    guanidina: {
      label: 'Guanidina (-NH-C(=NH)NH₂)',
      approxPka: 12.5,
      note: 'Base muy fuerte; siempre protonada (+1) a pH 7,4.',
    },
    acido_carboxilico: {
      label: 'Ácido carboxílico (-COOH)',
      approxPka: 4.2,
      note: 'A pH 7,4 predomina como carboxilato desprotonado (-COO⁻).',
    },
    fosfato: {
      label: 'Fosfato / fosfonato (-PO₃H₂)',
      approxPka: 6.5,
      note: 'Aniónico a pH 7,4; declarar mono- o di-desprotonado.',
    },
    sulfonamida_acida: {
      label: 'Sulfonamida ácida (-SO₂NH-)',
      approxPka: 7.4,
      note: 'pKₐ cercano al pH fisiológico; verificar especie neutra vs. aniónica.',
    },
    tetrazol: {
      label: 'Tetrazol ácido',
      approxPka: 4.8,
      note: 'Bioisóstero de carboxilato; desprotonado (−1) a pH 7,4.',
    },
    fenol_ewg: {
      label: 'Fenol con sustituyentes atractores (EWG)',
      approxPka: 7.2,
      note: 'Sustituyentes electronegativos bajan el pKₐ cerca de 7,4; confirmar estado.',
    },
  };

  const hits: IonizableGroupHit[] = [];
  for (const [type, count] of counts.entries()) {
    const meta = catalog[type];
    if (pkaWindow && (meta.approxPka < pkaWindow.pkaMin || meta.approxPka > pkaWindow.pkaMax)) {
      continue;
    }
    hits.push({
      type,
      label: meta.label,
      count,
      approxPka: meta.approxPka,
      suggestedStateAt74: suggestStateAtPh(type, meta.approxPka, ph),
      note: meta.note,
    });
  }
  return hits;
}

export function extractProtonationFromPdbqt(text: string): {
  ph?: number;
  declaredStates?: string;
  declared: boolean;
} {
  const phMatch = text.match(/REMARK\s+PH_TRABAJO\s*[:=]\s*([0-9]+(?:\.[0-9]+)?)/i);
  const stateMatch = text.match(/REMARK\s+PROTONATION_STATE\s*[:=]\s*(.+)/i);
  const ph = phMatch ? parseFloat(phMatch[1]) : undefined;
  const declaredStates = stateMatch ? stateMatch[1].trim() : undefined;
  return {
    ph: ph !== undefined && Number.isFinite(ph) ? ph : undefined,
    declaredStates,
    declared: Boolean(phMatch && stateMatch),
  };
}

/**
 * I1: Sum partial charges q_total = Σ q_i across all atoms of a .pdbqt file.
 */
export function computePdbqtTotalCharge(pdbqtText: string): {
  qTotal: number | null;
  atomCount: number;
  heavyAtomCount: number;
} {
  const atoms = parsePdbOrPdbqtAtoms(pdbqtText);
  if (atoms.length === 0) return { qTotal: null, atomCount: 0, heavyAtomCount: 0 };
  let sum = 0;
  let withCharge = 0;
  let heavy = 0;
  for (const a of atoms) {
    if (a.element !== 'H') heavy++;
    if (typeof a.charge === 'number' && Number.isFinite(a.charge)) {
      sum += a.charge;
      withCharge++;
    }
  }
  return {
    qTotal: withCharge > 0 ? Number(sum.toFixed(3)) : null,
    atomCount: atoms.length,
    heavyAtomCount: heavy,
  };
}

/**
 * I1: Check ionizable groups (pKa ~6-10 + acids/bases) + PDBQT q_total ≈ 0.
 * If >= 1 ionizable group AND (q_total rounds to 0 without explicit declaration, OR undeclared/bypassed) -> 'no declarada'.
 */
export function evaluateLigandProtonationI1(params: {
  smiles?: string;
  pdbqtText?: string;
  metadataDeclared?: boolean;
  metadataBypassed?: boolean;
  ph?: number;
  pkaMin?: number;
  pkaMax?: number;
}): {
  status: 'declarada' | 'no declarada' | 'no evaluable';
  qTotal: number | null;
  ionizableGroups: IonizableGroupHit[];
  reason: string;
} {
  const { smiles, pdbqtText, metadataDeclared, metadataBypassed } = params;
  const ph = params.ph ?? DEFAULT_CAMPAIGN_CRITERIA.protonacion.pH;
  const pkaMin = params.pkaMin ?? DEFAULT_CAMPAIGN_CRITERIA.protonacion.pka_min;
  const pkaMax = params.pkaMax ?? DEFAULT_CAMPAIGN_CRITERIA.protonacion.pka_max;
  const chargeInfo = pdbqtText ? computePdbqtTotalCharge(pdbqtText) : { qTotal: null, atomCount: 0, heavyAtomCount: 0 };
  const pdbqtProt = pdbqtText ? extractProtonationFromPdbqt(pdbqtText) : { declared: false };
  const explicitDeclared = Boolean(metadataDeclared || pdbqtProt.declared);

  let effectiveSmiles = smiles?.trim() ?? '';
  if (!effectiveSmiles && pdbqtText) {
    const m = pdbqtText.match(/REMARK\s+SMILES\s*=\s*(\S+)/i);
    if (m) effectiveSmiles = m[1];
  }

  const ionHits = effectiveSmiles
    ? detectIonizableGroups(effectiveSmiles, ph, { pkaMin, pkaMax })
    : [];
  const hasPka6to10OrIonizable = ionHits.length > 0;
  const qRoundsToZero = chargeInfo.qTotal !== null && Math.round(chargeInfo.qTotal) === 0;

  if (metadataBypassed || (pdbqtText && /REMARK\s+PROTONATION_BYPASS/i.test(pdbqtText))) {
    return {
      status: 'no declarada',
      qTotal: chargeInfo.qTotal,
      ionizableGroups: ionHits,
      reason: `protonación no declarada (omitida por usuario; q_total = ${chargeInfo.qTotal !== null ? chargeInfo.qTotal.toFixed(2) : 'N/D'}).`,
    };
  }

  if (hasPka6to10OrIonizable) {
    // Spec I1: If ionizable group present AND q_total rounds to 0 without explicit declaration -> flag 'protonación no declarada'
    if (qRoundsToZero && !explicitDeclared) {
      return {
        status: 'no declarada',
        qTotal: chargeInfo.qTotal,
        ionizableGroups: ionHits,
        reason: `protonación no declarada (${ionHits.map((h) => h.label).join(', ')} con q_total = ${chargeInfo.qTotal!.toFixed(2)} ≈ 0).`,
      };
    }
    if (!explicitDeclared && chargeInfo.qTotal === null) {
      return {
        status: 'no declarada',
        qTotal: null,
        ionizableGroups: ionHits,
        reason: `protonación no declarada (${ionHits.map((h) => h.label).join(', ')} sin pH ni cargas verificadas).`,
      };
    }
    // Even if declared, warn if q_total rounds to 0 while an ionizable group is suggested charged and no explicit neutro choice
    if (qRoundsToZero && explicitDeclared && pdbqtProt.declaredStates && !/neutro/i.test(pdbqtProt.declaredStates)) {
      return {
        status: 'no declarada',
        qTotal: chargeInfo.qTotal,
        ionizableGroups: ionHits,
        reason: `protonación no declarada (grupos ionizables detectados pero q_total del .pdbqt = ${chargeInfo.qTotal!.toFixed(2)} ≈ 0).`,
      };
    }
    return {
      status: 'declarada',
      qTotal: chargeInfo.qTotal,
      ionizableGroups: ionHits,
      reason: `Protonación declarada${pdbqtProt.ph ? ` a pH ${pdbqtProt.ph.toFixed(1)}` : ''}${chargeInfo.qTotal !== null ? ` (q_total = ${chargeInfo.qTotal.toFixed(2)})` : ''}.`,
    };
  }

  if (effectiveSmiles) {
    return {
      status: 'declarada',
      qTotal: chargeInfo.qTotal,
      ionizableGroups: [],
      reason: `Sin grupos ionizables en rango pKa 6–10${chargeInfo.qTotal !== null ? ` (q_total = ${chargeInfo.qTotal.toFixed(2)})` : ''}.`,
    };
  }

  if (explicitDeclared) {
    return {
      status: 'declarada',
      qTotal: chargeInfo.qTotal,
      ionizableGroups: [],
      reason: `Protonación declarada en cabecera${chargeInfo.qTotal !== null ? ` (q_total = ${chargeInfo.qTotal.toFixed(2)})` : ''}.`,
    };
  }

  return {
    status: 'no evaluable',
    qTotal: chargeInfo.qTotal,
    ionizableGroups: [],
    reason: 'Sin SMILES ni declaración de protonación asociada para verificar grupos ionizables.',
  };
}

// ============================================================================
// INTERLOCK #3: SITIO QUE UNE SIN INHIBIR (Geometría HETATM vs residuo catalítico)
// ============================================================================

export interface CoCrystalLigandInfo {
  resName: string;
  chain: string;
  resSeq: number;
  atomCount: number;
  atoms: Atom3D[];
}

export function extractCoCrystallizedLigands(pdbText: string): CoCrystalLigandInfo[] {
  const atoms = parsePdbOrPdbqtAtoms(pdbText);
  const groups = new Map<string, CoCrystalLigandInfo>();

  for (const a of atoms) {
    if (!a.isHet) continue;
    const rn = a.resName.toUpperCase();
    if (SOLVENT_AND_ION_RESNAMES.has(rn)) continue;
    if (a.element === 'H') continue;
    const key = `${rn}|${a.chain}|${a.resSeq}`;
    if (!groups.has(key)) {
      groups.set(key, { resName: rn, chain: a.chain, resSeq: a.resSeq, atomCount: 0, atoms: [] });
    }
    const g = groups.get(key)!;
    g.atomCount++;
    g.atoms.push(a);
  }

  // Keep genuine organic ligands (>= 5 heavy atoms)
  return Array.from(groups.values())
    .filter((g) => g.atomCount >= 5)
    .sort((a, b) => b.atomCount - a.atomCount);
}

export function analyzeReceptorCoCrystalDistance(
  pdbText: string,
  catalytic: CatalyticResidueDeclaration,
  maxDistanceAngstrom = 15.0
): BindingSiteInterlockCheck {
  const atoms = parsePdbOrPdbqtAtoms(pdbText);
  const catAtoms = atoms.filter(
    (a) =>
      !a.isHet &&
      a.resSeq === catalytic.resSeq &&
      (!catalytic.chain || a.chain.toUpperCase() === catalytic.chain.toUpperCase())
  );

  // Prefer catalytic heteroatom (SG, OG, OG1, NE2, OD1, OE1) or specified atomName, else all atoms of residue
  const specificCatAtom =
    (catalytic.atomName
      ? catAtoms.find((a) => a.name.toUpperCase() === catalytic.atomName!.toUpperCase())
      : undefined) ??
    catAtoms.find((a) => ['SG', 'OG', 'OG1', 'NE2', 'ND1', 'OD1', 'OE1'].includes(a.name.toUpperCase())) ??
    catAtoms.find((a) => a.name.toUpperCase() === 'CA') ??
    catAtoms[0];

  const catLabel = `${catalytic.resName || specificCatAtom?.resName || 'RES'}${catalytic.resSeq}${
    catalytic.chain ? `:${catalytic.chain}` : specificCatAtom?.chain ? `:${specificCatAtom.chain}` : ''
  }${specificCatAtom ? `.${specificCatAtom.name}` : ''}`;

  const hetLigands = extractCoCrystallizedLigands(pdbText);

  if (hetLigands.length === 0) {
    return {
      catalyticResidueLabel: catLabel,
      exceeds15A: false,
    };
  }

  if (!specificCatAtom) {
    return {
      catalyticResidueLabel: catLabel,
      coCrystalHetName: hetLigands[0].resName,
      coCrystalChain: hetLigands[0].chain,
      coCrystalResSeq: hetLigands[0].resSeq,
      exceeds15A: false,
      warning: `El residuo catalítico declarado (${catLabel}) no aparece en este PDB; verificá numeración y cadena.`,
    };
  }

  // Measure minimum heavy-atom distance between primary co-crystallized ligand and catalytic atom
  const primaryHet = hetLigands[0];
  let minDist = Infinity;
  for (const ha of primaryHet.atoms) {
    const d = euclideanDistance([ha.x, ha.y, ha.z], [specificCatAtom.x, specificCatAtom.y, specificCatAtom.z]);
    if (d < minDist) minDist = d;
  }

  const distRounded = Number(minDist.toFixed(1));
  const exceeds15A = distRounded > maxDistanceAngstrom;

  return {
    catalyticResidueLabel: catLabel,
    coCrystalHetName: primaryHet.resName,
    coCrystalChain: primaryHet.chain,
    coCrystalResSeq: primaryHet.resSeq,
    distanceAngstrom: distRounded,
    exceeds15A,
    warning: exceeds15A
      ? `Este ligando co-cristalizado (${primaryHet.resName} ${primaryHet.chain}:${primaryHet.resSeq}) no está en el sitio catalítico: se encuentra a ${distRounded.toFixed(1)} Å de ${catLabel} (> ${maxDistanceAngstrom.toFixed(1)} Å). Definir la caja alrededor de este HETATM evaluaría unión alostérica/superficial sin inhibición catalítica.`
      : undefined,
  };
}

/**
 * I3: Compute Euclidean distance d = ||c - r|| between box center c and declared catalytic atom r in receptor.
 * Triggers "la caja no cubre el sitio catalítico" if d > 15 Å.
 */
export function checkBoxCoversCatalyticSite(
  pdbText: string,
  boxCenter: [number, number, number],
  catalytic: CatalyticResidueDeclaration,
  maxDistanceAngstrom = DEFAULT_CAMPAIGN_CRITERIA.sitio.distancia_maxima_catalitico
): {
  catalyticResidueLabel: string;
  atomFound: boolean;
  distanceAngstrom: number | null;
  exceeds15A: boolean;
  reason: string;
} {
  const atoms = parsePdbOrPdbqtAtoms(pdbText);
  const catAtoms = atoms.filter(
    (a) =>
      !a.isHet &&
      a.resSeq === catalytic.resSeq &&
      (!catalytic.chain || a.chain.toUpperCase() === catalytic.chain.toUpperCase())
  );

  const specificCatAtom =
    (catalytic.atomName
      ? catAtoms.find((a) => a.name.toUpperCase() === catalytic.atomName!.toUpperCase())
      : undefined) ??
    catAtoms.find((a) => ['SG', 'OG', 'OG1', 'NE2', 'ND1', 'OD1', 'OE1'].includes(a.name.toUpperCase())) ??
    catAtoms.find((a) => a.name.toUpperCase() === 'CA') ??
    catAtoms[0];

  const catLabel = `${catalytic.resName || specificCatAtom?.resName || 'RES'}${catalytic.resSeq}${
    catalytic.chain ? `:${catalytic.chain}` : specificCatAtom?.chain ? `:${specificCatAtom.chain}` : ''
  }${specificCatAtom ? `.${specificCatAtom.name}` : catalytic.atomName ? `.${catalytic.atomName}` : ''}`;

  if (!specificCatAtom) {
    return {
      catalyticResidueLabel: catLabel,
      atomFound: false,
      distanceAngstrom: null,
      exceeds15A: false,
      reason: `Residuo catalítico ${catLabel} no encontrado en el receptor.`,
    };
  }

  const dist = Number(
    euclideanDistance(boxCenter, [specificCatAtom.x, specificCatAtom.y, specificCatAtom.z]).toFixed(1)
  );
  const exceeds15A = dist > maxDistanceAngstrom;

  return {
    catalyticResidueLabel: catLabel,
    atomFound: true,
    distanceAngstrom: dist,
    exceeds15A,
    reason: exceeds15A
      ? `la caja no cubre el sitio catalítico (centro de caja a ${dist.toFixed(1)} Å de ${catLabel}, > ${maxDistanceAngstrom.toFixed(1)} Å)`
      : `Caja cubre el sitio catalítico (centro a ${dist.toFixed(1)} Å de ${catLabel}, ≤ ${maxDistanceAngstrom.toFixed(1)} Å).`,
  };
}

// ============================================================================
// INTERLOCK #4: COHERENCIA DEL CONTROL POSITIVO (K_i = exp(ΔG / (R·T)), > 2 órdenes de magnitud)
// ============================================================================

export function activityToMolar(value: number, unit: 'nM' | 'uM' | 'mM' | 'M'): number {
  if (unit === 'nM') return value * 1e-9;
  if (unit === 'uM') return value * 1e-6;
  if (unit === 'mM') return value * 1e-3;
  return value;
}

export function formatMolarConcentration(molar: number): string {
  if (!Number.isFinite(molar) || molar <= 0) return 'N/D';
  if (molar < 1e-9) return `${(molar * 1e12).toFixed(1)} pM`;
  if (molar < 1e-6) {
    const nm = molar * 1e9;
    return `${nm < 10 ? nm.toFixed(1) : Math.round(nm)} nM`;
  }
  if (molar < 1e-3) {
    const um = molar * 1e6;
    return `${um < 10 ? um.toFixed(2) : um.toFixed(1)} µM`;
  }
  return `${(molar * 1e3).toFixed(2)} mM`;
}

export function evaluatePositiveControl(params: {
  observedDeltaG: number;
  activityType: 'IC50' | 'Ki' | 'Kd';
  activityValue: number;
  activityUnit: 'nM' | 'uM' | 'mM' | 'M';
  rmsdCrystalAngstrom: number;
  temperatureK?: number;
  maxOrdersOfMagnitude?: number;
}): PositiveControlEvaluation {
  const T = params.temperatureK ?? DEFAULT_CAMPAIGN_CRITERIA.scoring.temperatura_K;
  const maxOrders = params.maxOrdersOfMagnitude ?? DEFAULT_CAMPAIGN_CRITERIA.scoring.ordenes_dG_actividad;
  const maxFactor = Math.pow(10, maxOrders);
  const RT = R_KCAL_MOL_K * T; // 0.5925 kcal/mol at 298.15 K
  const declaredMolar = Math.max(1e-15, activityToMolar(params.activityValue, params.activityUnit));
  const expectedDeltaG = Number((RT * Math.log(declaredMolar)).toFixed(2));
  const observedDeltaG = Number(params.observedDeltaG.toFixed(2));
  const absErrorKcal = Number(Math.abs(observedDeltaG - expectedDeltaG).toFixed(2));

  // Spec I4: K_i = exp(ΔG / (R·T)); compare against declared activity (> ordenes_dG_actividad orders of magnitude)
  const estimatedKiMolar = Math.exp(observedDeltaG / RT);
  const estimatedKiFormatted = formatMolarConcentration(estimatedKiMolar);
  const rawFactor = Math.max(estimatedKiMolar / declaredMolar, declaredMolar / estimatedKiMolar);
  const foldFactor = Number(rawFactor.toFixed(1));
  const valid = rawFactor <= maxFactor;

  const unitDisplay = params.activityUnit === 'uM' ? 'µM' : params.activityUnit;
  const factorStr = foldFactor >= 100 ? `~${Math.round(foldFactor)}×` : `~${foldFactor.toFixed(1)}×`;

  const reason = valid
    ? `Control positivo coherente: K_i estimado = ${estimatedKiFormatted} (${factorStr} contra ${params.activityType} ${params.activityValue} ${unitDisplay}, dentro de ${maxOrders} órdenes de magnitud a ${T.toFixed(2)} K; ΔG obs ${observedDeltaG.toFixed(2)} vs. esp ${expectedDeltaG.toFixed(2)} kcal/mol; RMSD cristal = ${params.rmsdCrystalAngstrom.toFixed(2)} Å).`
    : `ΔG incoherente con la actividad conocida (Control positivo NO UTILIZABLE aunque el RMSD sea ${params.rmsdCrystalAngstrom.toFixed(2)} Å): ΔG observado (${observedDeltaG.toFixed(2)} kcal/mol) equivale a K_i = ${estimatedKiFormatted}, que difiere ${factorStr} (> ${maxOrders} órdenes de magnitud / ${Math.round(maxFactor)}×) respecto a ${params.activityType} = ${params.activityValue} ${unitDisplay} (ΔG esp ${expectedDeltaG.toFixed(2)} kcal/mol a ${T.toFixed(2)} K). Revisá cargas parciales, protonación, hidrógenos faltantes o tipado de átomos.`;

  return {
    isPositiveControl: true,
    activityType: params.activityType,
    activityValue: params.activityValue,
    activityUnit: params.activityUnit,
    rmsdCrystalAngstrom: Number(params.rmsdCrystalAngstrom.toFixed(2)),
    temperatureK: T,
    expectedDeltaG,
    observedDeltaG,
    absErrorKcal,
    estimatedKiMolar,
    estimatedKiFormatted,
    foldFactor,
    valid,
    reason,
    evaluatedAt: new Date().toISOString(),
  };
}

// ============================================================================
// INTERLOCKS #6 y #7: RANKING (Spearman ρ, LE = ΔG / HA, caja nula ausente/no convergente)
// ============================================================================

function computeAverageRanks(values: number[]): number[] {
  const indexed = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1].v === indexed[i].v) {
      j++;
    }
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) {
      ranks[indexed[k].i] = avgRank;
    }
    i = j + 1;
  }
  return ranks;
}

export function computeSpearmanRho(xs: number[], ys: number[]): number | null {
  if (xs.length !== ys.length || xs.length < 3) return null;
  const rx = computeAverageRanks(xs);
  const ry = computeAverageRanks(ys);
  const n = xs.length;
  const meanX = rx.reduce((s, v) => s + v, 0) / n;
  const meanY = ry.reduce((s, v) => s + v, 0) / n;

  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = rx[i] - meanX;
    const dy = ry[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  if (denX === 0 || denY === 0) return 0;
  return Number((num / Math.sqrt(denX * denY)).toFixed(3));
}

export interface RankingRow {
  fileId: string;
  fileName: string;
  sha256: string;
  deltaG: number;
  heavyAtoms: number;
  ligandEfficiency: number | null; // LE = ΔG / HA (more negative = better)
  clusterRank: number;
  clusterSize: number;
  totalPoses: number;
  populationPct: number;
  meetsMinPopulation: boolean;
  boxRole: 'sitio_activo' | 'control_nulo' | 'indeterminado';
  verdict: WorkspaceFile['audit']['verdict'];
  lineNumber: number;
  positiveControlInvalid?: boolean;
}

export interface RankingInterlockReport {
  rows: RankingRow[];
  activeCount: number;
  nullCount: number;
  convergentNullCount: number;
  nonConvergentNullFiles: string[];
  missingNullControl: boolean; // Interlock #7(a)/(b)
  spearmanRhoSize: number | null; // Interlock #6 (computed when >= 3 rows)
  sizeBiasAlert: boolean; // |ρ| > 0.5
  generatedAt: string;
}

export function buildRankingInterlockReport(files: WorkspaceFile[]): RankingInterlockReport {
  const resolvedCriteria = resolveCampaignCriteria(files);
  const c = resolvedCriteria.criteria;
  const dlgOpts = {
    rmsdCutoff: c.pose.rmstol,
    minPopulationPct: c.pose.poblacion_minima * 100,
  };

  const dlgFiles = files.filter((f) => f.kind === 'dlg');
  const rows: RankingRow[] = [];
  let activeCount = 0;
  let nullCount = 0;
  let convergentNullCount = 0;
  const nonConvergentNullFiles: string[] = [];

  for (const f of dlgFiles) {
    const parsed = parseDlgFile(bytesToText(f.bytes), dlgOpts);
    if (parsed.parseStatus !== 'ok' || !parsed.chosenPose) continue;

    const role = f.audit.detectedBoxRole ?? 'indeterminado';
    const isRejectedNull = f.audit.verdict === 'rechaza' && role === 'sitio_activo';
    const effectiveRole: 'sitio_activo' | 'control_nulo' | 'indeterminado' =
      role === 'control_nulo' && f.audit.verdict !== 'rechaza'
        ? 'control_nulo'
        : role === 'sitio_activo' || isRejectedNull
        ? 'sitio_activo'
        : 'indeterminado';

    if (effectiveRole === 'control_nulo') {
      nullCount++;
      if (parsed.chosenClusterMeetsMinPopulation) {
        convergentNullCount++;
      } else {
        nonConvergentNullFiles.push(f.name);
      }
      continue; // Ranking orders active-site / candidate dockings; null controls are counted separately
    }

    if (effectiveRole === 'sitio_activo' || effectiveRole === 'indeterminado') {
      activeCount++;
    }

    const heavyAtoms = parsed.chosenPose.atoms.filter((a) => a.element !== 'H').length;
    const deltaG = Number(parsed.chosenPose.energy.toFixed(2));
    // Spec col 5: LE = ΔG / HA (more negative = better efficiency)
    const le = heavyAtoms > 0 ? Number((deltaG / heavyAtoms).toFixed(3)) : null;

    rows.push({
      fileId: f.id,
      fileName: f.name,
      sha256: f.sha256,
      deltaG,
      heavyAtoms,
      ligandEfficiency: le,
      clusterRank: parsed.chosenCluster?.rank ?? 1,
      clusterSize: parsed.chosenCluster?.size ?? 1,
      totalPoses: parsed.poses.length,
      populationPct: parsed.chosenCluster?.populationPct ?? 0,
      meetsMinPopulation: parsed.chosenClusterMeetsMinPopulation,
      boxRole: effectiveRole,
      verdict: f.audit.verdict,
      lineNumber: parsed.chosenPose.lineNumber,
      positiveControlInvalid: f.interlockMetadata?.positiveControl?.valid === false,
    });
  }

  rows.sort((a, b) => a.deltaG - b.deltaG);

  const rowsWithHa = rows.filter((r) => r.heavyAtoms > 0);
  const spearmanRhoSize =
    rowsWithHa.length >= 3
      ? computeSpearmanRho(
          rowsWithHa.map((r) => r.deltaG),
          rowsWithHa.map((r) => r.heavyAtoms)
        )
      : null;

  // Spec I6: |ρ| > rho_tamano_alerta triggers "el ranking está dominado por el tamaño; ordenar por LE"
  const sizeBiasAlert =
    spearmanRhoSize !== null && Math.abs(spearmanRhoSize) > c.scoring.rho_tamano_alerta;
  // Spec I7(b): A null control that does not converge does NOT count as approved
  const missingNullControl = activeCount > 0 && convergentNullCount === 0;

  return {
    rows,
    activeCount,
    nullCount,
    convergentNullCount,
    nonConvergentNullFiles,
    missingNullControl,
    spearmanRhoSize,
    sizeBiasAlert,
    generatedAt: new Date().toISOString(),
  };
}

// ============================================================================
// INTERLOCK #8: ESTADÍSTICO SOBRE RÉPLICAS + ASIMETRÍA > 20%
// ============================================================================

export function buildExternalReplicateDeclaration(params: {
  nReplicates: number;
  statistic: ExternalStatisticType;
  lengthNs: number;
  role?: 'sitio_activo' | 'control_nulo' | 'otro';
}): ExternalReplicateDeclaration {
  const n = Math.floor(params.nReplicates);
  const len = Number(params.lengthNs);
  const complete = Number.isFinite(n) && n >= 1 && Boolean(params.statistic) && Number.isFinite(len) && len > 0;
  const singleReplicateWarning = n === 1 || params.statistic === 'unica_replica';
  return {
    nReplicates: n,
    statistic: singleReplicateWarning && n === 1 ? 'unica_replica' : params.statistic,
    lengthNs: len,
    role: params.role ?? 'sitio_activo',
    complete,
    singleReplicateWarning,
    declaredAt: new Date().toISOString(),
  };
}

export interface ExternalAsymmetryAlert {
  fileA: string;
  lengthANs: number;
  fileB: string;
  lengthBNs: number;
  diffPct: number;
  message: string;
}

export function detectExternalLengthAsymmetries(files: WorkspaceFile[]): ExternalAsymmetryAlert[] {
  const declared = files.filter(
    (f) => f.interlockMetadata?.externalReplicates?.complete
  );
  const alerts: ExternalAsymmetryAlert[] = [];
  for (let i = 0; i < declared.length; i++) {
    for (let j = i + 1; j < declared.length; j++) {
      const a = declared[i];
      const b = declared[j];
      const la = a.interlockMetadata!.externalReplicates!.lengthNs;
      const lb = b.interlockMetadata!.externalReplicates!.lengthNs;
      const maxLen = Math.max(la, lb);
      if (maxLen <= 0) continue;
      const diffPct = Math.round((Math.abs(la - lb) / maxLen) * 100);
      if (diffPct > 20) {
        alerts.push({
          fileA: a.name,
          lengthANs: la,
          fileB: b.name,
          lengthBNs: lb,
          diffPct,
          message: `Comparación asimétrica (Interlock #8): «${a.name}» (${la} ns) y «${b.name}» (${lb} ns) difieren en ${diffPct}% (> 20%). Simetrizá la duración antes de comparar.`,
        });
      }
    }
  }
  return alerts;
}

// ============================================================================
// VISTA «SELECCIÓN PARA MD» (9 COLUMNAS, 9 INTERLOCKS, EXPORTACIÓN CON HASHES)
// ============================================================================

export type MdControlStatus = 'pasa' | 'falla' | 'no_evaluable';

export interface MdControlCheck {
  id: 'I1' | 'I2' | 'I3' | 'I4' | 'I5' | 'I7' | 'I9' | 'DELTA' | 'Orden';
  name: string;
  status: MdControlStatus;
  shortReason: string;
  detail: string;
}

export interface MdSelectionRow {
  fileId: string;
  ligandName: string;
  activeDlgSha256: string;
  activeDlgLineNumber: number;
  dataIngestedAt: string;
  criteriaUpdatedAt: string | null;
  criteriaEditedAfterData: boolean;
  deltaG: number;
  clusterRank: number;
  clusterSize: number;
  totalPoses: number;
  clusterPopPct: number;
  meetsMinPopulation: boolean;
  heavyAtoms: number;
  le: number | null; // col 5: ΔG / HA
  nullDlgFileId?: string;
  nullDlgName?: string;
  nullDlgSha256?: string;
  nullDeltaG: number | null; // col 6
  nullClusterPopPct: number | null;
  nullConverged: boolean | null;
  deltaRealMinusNull: number | null; // col 7: col 2 - col 6
  protonationStatus: 'declarada' | 'no declarada' | 'no evaluable'; // col 8
  protonationQTotal: number | null;
  protonationDetail: string;
  pdbqtFileName?: string;
  pdbqtSha256?: string;
  stericClash: StericClashCheck | null;
  catalyticDistanceAngstrom: number | null;
  controls: MdControlCheck[];
  verdictStatus: 'listo_para_md' | 'frenado' | 'no_evaluable';
  verdictText: string; // col 9: exact named failures or missing controls
}

export interface MdSelectionReport {
  campaignId: string;
  campaignName: string;
  generatedAt: string;
  criteriaFileId?: string;
  criteriaFileName: string;
  criteriaSha256: string | null;
  criteriaUpdatedAt: string | null;
  criteriaVersion: number;
  criteriaEditedAfterData: boolean;
  postHocAffectedFiles: string[];
  criteriaValid: boolean;
  criteriaErrors: string[];
  criteria: CampaignCriteria;
  mdDeltaThreshold: number;
  catalyticResidueLabel: string | null;
  receptorFileName: string | null;
  receptorSha256: string | null;
  positiveControlStatus: MdControlStatus;
  positiveControlSummary: string;
  positiveControlFileName: string | null;
  positiveControlSha256: string | null;
  positiveControlEval: PositiveControlEvaluation | null;
  spearmanRhoSize: number | null; // I6 over full set
  sizeBiasAlert: boolean; // |ρ| > criteria.scoring.rho_tamano_alerta
  sizeBiasMessage: string | null;
  rows: MdSelectionRow[];
  readyCount: number;
  blockedCount: number;
  nonEvaluableCount: number;
  provenanceFiles: Array<{
    role: string;
    fileId: string;
    fileName: string;
    sha256: string;
    verdict: WorkspaceFile['audit']['verdict'];
  }>;
}

function normalizeLigandStem(fileName: string): string {
  return fileName
    .toLowerCase()
    .replace(/\.(dlg|pdbqt|smi|smiles|mol|sdf|json)$/i, '')
    .replace(/^docking_/, '')
    .replace(/_v\d+$/, '')
    .replace(/_?(sitio_activo|activo|active|control_nulo|nulo|null|decoy|senuelo|gasteiger|mulliken|cm5)+/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function isNullCandidateDlg(f: WorkspaceFile): boolean {
  if (f.audit.detectedBoxRole === 'control_nulo' && f.audit.verdict !== 'rechaza') return true;
  if (/(?:^|[_-])(null|nulo|decoy|senuelo)(?:[_.-]|$)/i.test(f.name)) return true;
  return false;
}

export function buildMdSelectionReport(campaign: Campaign): MdSelectionReport {
  const files = campaign.files;
  const resolvedCriteria = resolveCampaignCriteria(files);
  const crit = resolvedCriteria.criteria;
  const minPopPct = crit.pose.poblacion_minima * 100;
  const dlgOpts = {
    rmsdCutoff: crit.pose.rmstol,
    minPopulationPct: minPopPct,
  };
  const mdDeltaThreshold = resolvedCriteria.file
    ? -Math.abs(crit.control_nulo.delta_minimo)
    : typeof campaign.mdDeltaThreshold === 'number' && Number.isFinite(campaign.mdDeltaThreshold)
    ? campaign.mdDeltaThreshold
    : -Math.abs(crit.control_nulo.delta_minimo);

  const receptorFile = files.find((f) => f.kind === 'pdb') ?? null;
  const receptorText = receptorFile ? bytesToText(receptorFile.bytes) : '';
  const receptorAtoms = receptorFile ? parsePdbOrPdbqtAtoms(receptorText) : [];

  const catDecl = campaign.catalyticResidue;
  const catLabel = catDecl
    ? `${catDecl.resName || 'RES'}${catDecl.resSeq}${catDecl.chain ? `:${catDecl.chain}` : ''}${
        catDecl.atomName ? `.${catDecl.atomName}` : ''
      }`
    : null;

  // Evaluate campaign-level I4 (Positive Control)
  let positiveControlEval: PositiveControlEvaluation | null = null;
  let positiveControlFile: WorkspaceFile | null = null;

  const pcCfg = campaign.positiveControlConfig;
  if (pcCfg && pcCfg.activityValue > 0) {
    const targetDlg =
      (pcCfg.dlgFileId ? files.find((f) => f.id === pcCfg.dlgFileId && f.kind === 'dlg') : undefined) ??
      files.find((f) => f.kind === 'dlg' && f.interlockMetadata?.positiveControl);
    if (targetDlg) {
      const parsedPc = parseDlgFile(bytesToText(targetDlg.bytes), dlgOpts);
      if (parsedPc.parseStatus === 'ok' && parsedPc.chosenPose) {
        positiveControlFile = targetDlg;
        positiveControlEval = evaluatePositiveControl({
          observedDeltaG: parsedPc.chosenPose.energy,
          activityType: pcCfg.activityType,
          activityValue: pcCfg.activityValue,
          activityUnit: pcCfg.activityUnit,
          rmsdCrystalAngstrom: pcCfg.rmsdCrystalAngstrom ?? 0,
          temperatureK: crit.scoring.temperatura_K,
          maxOrdersOfMagnitude: crit.scoring.ordenes_dG_actividad,
        });
      }
    }
  }
  if (!positiveControlEval) {
    const fileWithPc = files.find((f) => f.kind === 'dlg' && f.interlockMetadata?.positiveControl);
    if (fileWithPc && fileWithPc.interlockMetadata?.positiveControl) {
      positiveControlFile = fileWithPc;
      const stored = fileWithPc.interlockMetadata.positiveControl;
      positiveControlEval = evaluatePositiveControl({
        observedDeltaG: stored.observedDeltaG,
        activityType: stored.activityType,
        activityValue: stored.activityValue,
        activityUnit: stored.activityUnit,
        rmsdCrystalAngstrom: stored.rmsdCrystalAngstrom,
        temperatureK: crit.scoring.temperatura_K,
        maxOrdersOfMagnitude: crit.scoring.ordenes_dG_actividad,
      });
    }
  }

  const positiveControlStatus: MdControlStatus = !positiveControlEval
    ? 'no_evaluable'
    : positiveControlEval.valid
    ? 'pasa'
    : 'falla';

  const maxPcFactor = Math.round(Math.pow(10, crit.scoring.ordenes_dG_actividad));
  const positiveControlSummary = !positiveControlEval
    ? 'Sin control positivo declarado (falta actividad experimental IC50/Ki del redocking).'
    : positiveControlEval.valid
    ? `Coherente (${positiveControlFile?.name ?? 'control'}): K_i est. ${positiveControlEval.estimatedKiFormatted} (~${positiveControlEval.foldFactor}× vs. ${positiveControlEval.activityValue} ${positiveControlEval.activityUnit === 'uM' ? 'µM' : positiveControlEval.activityUnit}).`
    : `ΔG incoherente con la actividad conocida (${positiveControlFile?.name ?? 'control'}): K_i est. ${positiveControlEval.estimatedKiFormatted} (~${Math.round(positiveControlEval.foldFactor ?? 0)}× > ${maxPcFactor}×).`;

  const allDlgs = files.filter((f) => f.kind === 'dlg');
  const nullDlgs = allDlgs.filter((f) => isNullCandidateDlg(f));
  const activeDlgs = allDlgs.filter((f) => !isNullCandidateDlg(f));
  const pdbqts = files.filter((f) => f.kind === 'pdbqt');
  const smilesFiles = files.filter((f) => f.kind === 'smiles');

  const provenanceMap = new Map<
    string,
    { role: string; fileId: string; fileName: string; sha256: string; verdict: WorkspaceFile['audit']['verdict'] }
  >();

  if (resolvedCriteria.file) {
    provenanceMap.set(resolvedCriteria.file.id, {
      role: 'Criterios de campaña (.toml)',
      fileId: resolvedCriteria.file.id,
      fileName: resolvedCriteria.file.name,
      sha256: resolvedCriteria.file.sha256,
      verdict: resolvedCriteria.file.audit.verdict,
    });
  }

  if (receptorFile) {
    provenanceMap.set(receptorFile.id, {
      role: 'Receptor (.pdb)',
      fileId: receptorFile.id,
      fileName: receptorFile.name,
      sha256: receptorFile.sha256,
      verdict: receptorFile.audit.verdict,
    });
  }
  if (positiveControlFile) {
    provenanceMap.set(positiveControlFile.id, {
      role: 'Control positivo (.dlg)',
      fileId: positiveControlFile.id,
      fileName: positiveControlFile.name,
      sha256: positiveControlFile.sha256,
      verdict: positiveControlFile.audit.verdict,
    });
  }

  const criteriaUpdatedAt = resolvedCriteria.file?.createdAt ?? null;
  const criteriaVersion = resolvedCriteria.file?.version ?? 1;
  const criteriaTs = criteriaUpdatedAt ? Date.parse(criteriaUpdatedAt) : NaN;
  const postHocAffectedFiles: string[] = [];

  const rows: MdSelectionRow[] = [];

  for (const activeDlg of activeDlgs) {
    const activeText = bytesToText(activeDlg.bytes);
    const parsed = parseDlgFile(activeText, dlgOpts);
    if (parsed.parseStatus !== 'ok' || !parsed.chosenPose) continue;

    provenanceMap.set(activeDlg.id, {
      role: 'Docking sitio activo (.dlg)',
      fileId: activeDlg.id,
      fileName: activeDlg.name,
      sha256: activeDlg.sha256,
      verdict: activeDlg.audit.verdict,
    });

    const activeStem = normalizeLigandStem(activeDlg.name);

    // Match associated PDBQT & SMILES
    const parentPdbqt =
      pdbqts.find((p) => activeDlg.origin.parentFileIds?.includes(p.id)) ??
      pdbqts.find((p) => normalizeLigandStem(p.name) === activeStem && activeStem.length > 0) ??
      (activeDlgs.length === 1 && pdbqts.length === 1 ? pdbqts[0] : undefined);

    const parentSmiles =
      smilesFiles.find(
        (s) =>
          activeDlg.origin.parentFileIds?.includes(s.id) ||
          (parentPdbqt && parentPdbqt.origin.parentFileIds?.includes(s.id))
      ) ??
      smilesFiles.find((s) => normalizeLigandStem(s.name) === activeStem && activeStem.length > 0) ??
      (activeDlgs.length === 1 && smilesFiles.length === 1 ? smilesFiles[0] : undefined);

    if (parentPdbqt) {
      provenanceMap.set(parentPdbqt.id, {
        role: 'Ligando preparado (.pdbqt)',
        fileId: parentPdbqt.id,
        fileName: parentPdbqt.name,
        sha256: parentPdbqt.sha256,
        verdict: parentPdbqt.audit.verdict,
      });
    }

    // Match paired null .dlg
    const pairedNull =
      nullDlgs.find(
        (n) =>
          parentPdbqt &&
          n.origin.parentFileIds?.includes(parentPdbqt.id)
      ) ??
      nullDlgs.find((n) => normalizeLigandStem(n.name) === activeStem && activeStem.length > 0) ??
      (activeDlgs.length === 1 && nullDlgs.length === 1 ? nullDlgs[0] : undefined);

    let nullDeltaG: number | null = null;
    let nullClusterPopPct: number | null = null;
    let nullConverged: boolean | null = null;

    if (pairedNull) {
      provenanceMap.set(pairedNull.id, {
        role: 'Control nulo (.dlg)',
        fileId: pairedNull.id,
        fileName: pairedNull.name,
        sha256: pairedNull.sha256,
        verdict: pairedNull.audit.verdict,
      });
      const nullParsed = parseDlgFile(bytesToText(pairedNull.bytes), dlgOpts);
      if (nullParsed.parseStatus === 'ok' && nullParsed.chosenPose) {
        nullDeltaG = Number(nullParsed.chosenPose.energy.toFixed(2));
        nullClusterPopPct = nullParsed.chosenCluster?.populationPct ?? 0;
        nullConverged = nullParsed.chosenClusterMeetsMinPopulation;
      }
    }

    const deltaG = Number(parsed.chosenPose.energy.toFixed(2));
    const poseHa = parsed.chosenPose.atoms.filter((a) => a.element !== 'H').length;
    const pdbqtText = parentPdbqt ? bytesToText(parentPdbqt.bytes) : undefined;
    const pdbqtHa = pdbqtText ? computePdbqtTotalCharge(pdbqtText).heavyAtomCount : 0;

    let smilesStr = '';
    const dlgSmiMatch = activeText.match(/REMARK\s+SMILES\s*=\s*(\S+)/i);
    if (dlgSmiMatch) smilesStr = dlgSmiMatch[1];
    else if (parentSmiles) {
      const firstLine = bytesToText(parentSmiles.bytes)
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith('#'));
      if (firstLine) smilesStr = firstLine.split(/\s+/)[0] ?? '';
    }

    let smilesHa = 0;
    if (smilesStr) {
      try {
        smilesHa = Molecule.fromSmiles(smilesStr).getAllAtoms();
      } catch {
        smilesHa = 0;
      }
    }

    const heavyAtoms = poseHa || pdbqtHa || smilesHa;
    const le = heavyAtoms > 0 ? Number((deltaG / heavyAtoms).toFixed(3)) : null;
    const deltaRealMinusNull =
      nullDeltaG !== null ? Number((deltaG - nullDeltaG).toFixed(2)) : null;

    // --- Evaluate all individual controls for this row ---
    const controls: MdControlCheck[] = [];

    // I1: Protonación (SMILES ionizable groups in [pka_min, pka_max] at pH + PDBQT q_total)
    const i1 = evaluateLigandProtonationI1({
      smiles: smilesStr || undefined,
      pdbqtText,
      metadataDeclared: parentPdbqt?.interlockMetadata?.protonation?.declared,
      metadataBypassed: parentPdbqt?.interlockMetadata?.protonation?.bypassed,
      ph: crit.protonacion.pH,
      pkaMin: crit.protonacion.pka_min,
      pkaMax: crit.protonacion.pka_max,
    });
    controls.push({
      id: 'I1',
      name: 'Protonación',
      status: i1.status === 'declarada' ? 'pasa' : i1.status === 'no declarada' ? 'falla' : 'no_evaluable',
      shortReason:
        i1.status === 'no declarada'
          ? 'protonación no declarada'
          : i1.status === 'no evaluable'
          ? 'falta verificación de protonación (I1)'
          : 'ok',
      detail: i1.reason,
    });

    // I2: Label vs content
    const i2Fails =
      activeDlg.audit.verdict === 'rechaza' ||
      Boolean(parentPdbqt && parentPdbqt.audit.verdict === 'rechaza') ||
      Boolean(pairedNull && pairedNull.audit.verdict === 'rechaza');
    controls.push({
      id: 'I2',
      name: 'Etiqueta contra contenido',
      status: i2Fails ? 'falla' : 'pasa',
      shortReason: i2Fails ? 'etiqueta no coincide con contenido (I2)' : 'ok',
      detail: i2Fails
        ? [
            ...activeDlg.audit.discrepancies,
            ...(parentPdbqt?.audit.discrepancies ?? []),
            ...(pairedNull?.audit.discrepancies ?? []),
          ].join(' ') || 'Discrepancia entre etiqueta y contenido del archivo.'
        : 'Contenido coherente con el nombre del archivo.',
    });

    // I3: Box covers catalytic site d = ||c - r|| <= distancia_maxima_catalitico
    let catDist: number | null = null;
    if (!catDecl || !receptorFile || !parsed.boxCenter) {
      const missingParts = [
        !catDecl ? 'residuo catalítico' : '',
        !receptorFile ? 'receptor .pdb' : '',
        !parsed.boxCenter ? 'centro de caja en .dlg' : '',
      ].filter(Boolean);
      controls.push({
        id: 'I3',
        name: 'Cobertura del sitio catalítico',
        status: 'no_evaluable',
        shortReason: `falta ${missingParts.join(' y ')} (I3)`,
        detail: `No evaluable: se requiere ${missingParts.join(', ')} para medir d = ‖c − r‖.`,
      });
    } else {
      const i3 = checkBoxCoversCatalyticSite(
        receptorText,
        parsed.boxCenter,
        catDecl,
        crit.sitio.distancia_maxima_catalitico
      );
      catDist = i3.distanceAngstrom;
      if (!i3.atomFound) {
        controls.push({
          id: 'I3',
          name: 'Cobertura del sitio catalítico',
          status: 'no_evaluable',
          shortReason: `residuo catalítico ${i3.catalyticResidueLabel} no hallado (I3)`,
          detail: i3.reason,
        });
      } else if (i3.exceeds15A) {
        controls.push({
          id: 'I3',
          name: 'Cobertura del sitio catalítico',
          status: 'falla',
          shortReason: 'la caja no cubre el sitio catalítico',
          detail: i3.reason,
        });
      } else {
        controls.push({
          id: 'I3',
          name: 'Cobertura del sitio catalítico',
          status: 'pasa',
          shortReason: 'ok',
          detail: i3.reason,
        });
      }
    }

    // I4: Positive control coherence
    controls.push({
      id: 'I4',
      name: 'Coherencia del control positivo',
      status: positiveControlStatus,
      shortReason:
        positiveControlStatus === 'falla'
          ? 'ΔG incoherente con la actividad conocida'
          : positiveControlStatus === 'no_evaluable'
          ? 'falta control positivo (I4)'
          : 'ok',
      detail: positiveControlSummary,
    });

    // I5: Pose criterion (>= poblacion_minima)
    controls.push({
      id: 'I5',
      name: `Criterio de pose (≥ ${minPopPct.toFixed(0)} % · rmstol ${crit.pose.rmstol} Å)`,
      status: parsed.chosenClusterMeetsMinPopulation ? 'pasa' : 'falla',
      shortReason: parsed.chosenClusterMeetsMinPopulation ? 'ok' : 'sin población suficiente',
      detail: parsed.chosenClusterMeetsMinPopulation
        ? `Cluster #${parsed.chosenCluster?.rank ?? 1} con ${parsed.chosenCluster?.size ?? 1}/${parsed.poses.length} corridas (${(parsed.chosenCluster?.populationPct ?? 0).toFixed(1)}% ≥ ${minPopPct.toFixed(0)} %).`
        : `sin población suficiente: ningún cluster alcanza el ${minPopPct.toFixed(0)} % (elegido mejor ΔG global, cluster #${parsed.chosenCluster?.rank ?? 1} con ${parsed.chosenCluster?.size ?? 1}/${parsed.poses.length} = ${(parsed.chosenCluster?.populationPct ?? 0).toFixed(1)}%).`,
    });

    // I7(a) & I7(b): Null site control & convergence
    if (!pairedNull || nullDeltaG === null) {
      controls.push({
        id: 'I7',
        name: 'Control de sitio nulo',
        status: 'no_evaluable',
        shortReason: 'sin control de sitio',
        detail: 'No existe un archivo .dlg de caja nula pareado a este ligando; no se emite aprobación.',
      });
    } else if (pairedNull.audit.verdict === 'rechaza') {
      controls.push({
        id: 'I7',
        name: 'Control de sitio nulo',
        status: 'falla',
        shortReason: 'control nulo rechazado (caja inválida)',
        detail: pairedNull.audit.discrepancies.join(' ') || 'El control nulo falló auditoría de contenido.',
      });
    } else if (nullConverged === false) {
      controls.push({
        id: 'I7',
        name: 'Control de sitio nulo',
        status: 'no_evaluable',
        shortReason: 'control nulo no evaluable: el docking no converge ahí',
        detail: `En ${pairedNull.name} ningún cluster alcanza el ${minPopPct.toFixed(0)} % de las corridas (población ${(nullClusterPopPct ?? 0).toFixed(1)}%). NO cuenta como aprobado.`,
      });
    } else {
      controls.push({
        id: 'I7',
        name: 'Control de sitio nulo',
        status: 'pasa',
        shortReason: 'ok',
        detail: `Control nulo convergente (${pairedNull.name}: ΔG = ${nullDeltaG.toFixed(2)} kcal/mol, población ${(nullClusterPopPct ?? 0).toFixed(1)}%).`,
      });

      // Discrimination threshold Δ (real - nulo) <= mdDeltaThreshold
      if (deltaRealMinusNull !== null) {
        const passesDelta = deltaRealMinusNull <= mdDeltaThreshold;
        controls.push({
          id: 'DELTA',
          name: `Discriminación Δ ≤ ${mdDeltaThreshold.toFixed(2)} kcal/mol`,
          status: passesDelta ? 'pasa' : 'falla',
          shortReason: passesDelta
            ? 'ok'
            : `Δ (real − nulo) insuficiente (${deltaRealMinusNull.toFixed(2)} > ${mdDeltaThreshold.toFixed(2)} kcal/mol)`,
          detail: passesDelta
            ? `Δ = ${deltaRealMinusNull.toFixed(2)} kcal/mol supera el umbral ≤ ${mdDeltaThreshold.toFixed(2)} kcal/mol.`
            : `Δ = ${deltaRealMinusNull.toFixed(2)} kcal/mol no alcanza el umbral declarado de ≤ ${mdDeltaThreshold.toFixed(2)} kcal/mol.`,
        });
      }
    }

    // I9: Physically possible heavy-atom distances (>= distancia_minima_pesados)
    const minHeavyDist = crit.geometria.distancia_minima_pesados;
    let stericClash: StericClashCheck | null = null;
    if (!receptorFile || receptorAtoms.length === 0 || parsed.chosenPose.atoms.length === 0) {
      controls.push({
        id: 'I9',
        name: `Distancias físicamente posibles (≥ ${minHeavyDist.toFixed(1)} Å pesados)`,
        status: 'no_evaluable',
        shortReason: 'falta receptor .pdb o coordenadas (I9)',
        detail: 'No evaluable: falta receptor .pdb o coordenadas de pose para verificar interpenetración.',
      });
    } else {
      stericClash = checkPoseStericClashes(parsed.chosenPose.atoms, receptorAtoms, minHeavyDist);
      if (stericClash.hasClash) {
        controls.push({
          id: 'I9',
          name: `Distancias físicamente posibles (≥ ${minHeavyDist.toFixed(1)} Å pesados)`,
          status: 'falla',
          shortReason: 'pose no física: interpenetra el receptor',
          detail: `pose no física: interpenetra el receptor (distancia mínima entre átomos pesados ${stericClash.minDistanceAngstrom?.toFixed(2)} Å < ${minHeavyDist.toFixed(2)} Å; ${stericClash.clashCount} choque(s) estérico(s)).`,
        });
      } else {
        controls.push({
          id: 'I9',
          name: `Distancias físicamente posibles (≥ ${minHeavyDist.toFixed(1)} Å pesados)`,
          status: 'pasa',
          shortReason: 'ok',
          detail: `Sin choques estéricos entre átomos pesados (distancia mínima ligando–receptor ${stericClash.minDistanceAngstrom?.toFixed(2) ?? 'N/D'} Å ≥ ${minHeavyDist.toFixed(2)} Å).`,
        });
      }
    }

    // Orden temporal: verificar que criterios_campana.toml haya sido declarado ANTES del ingreso de los datos
    const activeTs = Date.parse(activeDlg.createdAt);
    const nullTs = pairedNull ? Date.parse(pairedNull.createdAt) : Infinity;
    const earliestDataTs = Math.min(
      Number.isFinite(activeTs) ? activeTs : Infinity,
      Number.isFinite(nullTs) ? nullTs : Infinity
    );
    const dataIngestedAt = Number.isFinite(earliestDataTs)
      ? new Date(earliestDataTs).toISOString()
      : activeDlg.createdAt;
    const criteriaEditedAfterData =
      Number.isFinite(criteriaTs) &&
      Number.isFinite(earliestDataTs) &&
      criteriaTs > earliestDataTs;

    if (criteriaEditedAfterData) {
      postHocAffectedFiles.push(activeDlg.name);
    }

    controls.push({
      id: 'Orden',
      name: 'Orden temporal · criterios predeclarados',
      status: criteriaEditedAfterData ? 'falla' : 'pasa',
      shortReason: criteriaEditedAfterData
        ? 'criterio editado después de los datos (post-hoc)'
        : 'ok',
      detail: criteriaEditedAfterData
        ? `criterio editado después de los datos (post-hoc): ${resolvedCriteria.fileName} (v${criteriaVersion}, ${criteriaUpdatedAt}, SHA ${resolvedCriteria.sha256?.slice(0, 12) ?? 'N/D'}) es posterior al ingreso de los datos (${dataIngestedAt}).`
        : criteriaUpdatedAt
        ? `Predeclarado: ${resolvedCriteria.fileName} (v${criteriaVersion}, ${criteriaUpdatedAt}) es anterior o simultáneo al ingreso de los datos (${dataIngestedAt}).`
        : 'Criterios predeterminados sin modificaciones posteriores a los datos.',
    });

    // --- Assemble strict row verdict (§3) ---
    // Rule 1: If any control failed -> name EVERY failed control in exact words (never generic "no apto").
    // Rule 2: If data is missing for any control -> "no evaluable", NEVER "apto" / "Listo para MD".
    const failed = controls.filter((c) => c.status === 'falla');
    const nonEval = controls.filter((c) => c.status === 'no_evaluable');

    let verdictStatus: 'listo_para_md' | 'frenado' | 'no_evaluable';
    let verdictText: string;

    if (!resolvedCriteria.valid) {
      verdictStatus = 'frenado';
      const parts = [
        `${resolvedCriteria.fileName} inválido (${resolvedCriteria.errors[0] ?? 'error TOML'})`,
        ...failed.map((c) => c.shortReason),
      ];
      verdictText = parts.join(' · ');
    } else if (failed.length > 0) {
      verdictStatus = 'frenado';
      const parts = failed.map((c) => c.shortReason);
      // Surface critical I7(a)/(b) non-evaluable messages alongside failures if present
      const nullNonEval = nonEval.filter((c) => c.id === 'I7');
      if (nullNonEval.length > 0) {
        parts.push(...nullNonEval.map((c) => c.shortReason));
      }
      verdictText = parts.join(' · ');
    } else if (nonEval.length > 0) {
      verdictStatus = 'no_evaluable';
      // Preserve exact spec phrases for I7(a) / I7(b) without wrapping awkwardly
      const i7Msg = nonEval.find((c) => c.id === 'I7');
      const others = nonEval.filter((c) => c.id !== 'I7').map((c) => c.shortReason);
      if (i7Msg && others.length === 0) {
        verdictText = i7Msg.shortReason;
      } else if (i7Msg) {
        verdictText = `${i7Msg.shortReason} · no evaluable: ${others.join('; ')}`;
      } else {
        verdictText = `no evaluable: ${others.join('; ')}`;
      }
    } else {
      verdictStatus = 'listo_para_md';
      verdictText = 'Listo para MD';
    }

    rows.push({
      fileId: activeDlg.id,
      ligandName: activeDlg.name,
      activeDlgSha256: activeDlg.sha256,
      activeDlgLineNumber: parsed.chosenPose.lineNumber,
      dataIngestedAt,
      criteriaUpdatedAt,
      criteriaEditedAfterData,
      deltaG,
      clusterRank: parsed.chosenCluster?.rank ?? 1,
      clusterSize: parsed.chosenCluster?.size ?? 1,
      totalPoses: parsed.poses.length,
      clusterPopPct: parsed.chosenCluster?.populationPct ?? 0,
      meetsMinPopulation: parsed.chosenClusterMeetsMinPopulation,
      heavyAtoms,
      le,
      nullDlgFileId: pairedNull?.id,
      nullDlgName: pairedNull?.name,
      nullDlgSha256: pairedNull?.sha256,
      nullDeltaG,
      nullClusterPopPct,
      nullConverged,
      deltaRealMinusNull,
      protonationStatus: i1.status,
      protonationQTotal: i1.qTotal,
      protonationDetail: i1.reason,
      pdbqtFileName: parentPdbqt?.name,
      pdbqtSha256: parentPdbqt?.sha256,
      stericClash,
      catalyticDistanceAngstrom: catDist,
      controls,
      verdictStatus,
      verdictText,
    });
  }

  rows.sort((a, b) => a.deltaG - b.deltaG);

  // I6: Spearman ρ between ΔG and HA over full set; alert when |ρ| > rho_tamano_alerta
  const rhoLimit = crit.scoring.rho_tamano_alerta;
  const rowsWithHa = rows.filter((r) => r.heavyAtoms > 0);
  const spearmanRhoSize =
    rowsWithHa.length >= 3
      ? computeSpearmanRho(
          rowsWithHa.map((r) => r.deltaG),
          rowsWithHa.map((r) => r.heavyAtoms)
        )
      : null;
  const sizeBiasAlert = spearmanRhoSize !== null && Math.abs(spearmanRhoSize) > rhoLimit;
  const sizeBiasMessage = sizeBiasAlert
    ? `el ranking está dominado por el tamaño; ordenar por LE (Spearman ρ = ${spearmanRhoSize!.toFixed(3)}, |ρ| > ${rhoLimit})`
    : null;

  return {
    campaignId: campaign.id,
    campaignName: campaign.name,
    generatedAt: new Date().toISOString(),
    criteriaFileId: resolvedCriteria.file?.id,
    criteriaFileName: resolvedCriteria.fileName,
    criteriaSha256: resolvedCriteria.sha256,
    criteriaUpdatedAt,
    criteriaVersion,
    criteriaEditedAfterData: postHocAffectedFiles.length > 0,
    postHocAffectedFiles,
    criteriaValid: resolvedCriteria.valid,
    criteriaErrors: resolvedCriteria.errors,
    criteria: crit,
    mdDeltaThreshold,
    catalyticResidueLabel: catLabel,
    receptorFileName: receptorFile?.name ?? null,
    receptorSha256: receptorFile?.sha256 ?? null,
    positiveControlStatus,
    positiveControlSummary,
    positiveControlFileName: positiveControlFile?.name ?? null,
    positiveControlSha256: positiveControlFile?.sha256 ?? null,
    positiveControlEval,
    spearmanRhoSize,
    sizeBiasAlert,
    sizeBiasMessage,
    rows,
    readyCount: rows.filter((r) => r.verdictStatus === 'listo_para_md').length,
    blockedCount: rows.filter((r) => r.verdictStatus === 'frenado').length,
    nonEvaluableCount: rows.filter((r) => r.verdictStatus === 'no_evaluable').length,
    provenanceFiles: Array.from(provenanceMap.values()),
  };
}

export function exportMdSelectionMarkdown(report: MdSelectionReport): string {
  const c = report.criteria;
  const lines: string[] = [];
  lines.push(`# Selección para MD — ${report.campaignName}`);
  lines.push('');
  lines.push(`- **Fecha de emisión (UTC):** ${report.generatedAt}`);
  lines.push(
    `- **Archivo de criterios (TOML):** \`${report.criteriaFileName}\` (v${report.criteriaVersion})${
      report.criteriaSha256 ? ` · SHA-256: \`${report.criteriaSha256}\`` : ' (valores por omisión)'
    }${report.criteriaUpdatedAt ? ` · Modificado: ${report.criteriaUpdatedAt}` : ''}${
      !report.criteriaValid ? ` — INVÁLIDO: ${report.criteriaErrors.join('; ')}` : ''
    }`
  );
  lines.push(
    `- **Orden temporal de criterios:** ${
      report.criteriaEditedAfterData
        ? `ALERTA POST-HOC — \`${report.criteriaFileName}\` fue editado después del ingreso de ${report.postHocAffectedFiles.length} archivo(s) de datos (${report.postHocAffectedFiles.join(', ')}).`
        : 'Predeclarados antes del ingreso de los datos evaluados.'
    }`
  );
  lines.push(
    `- **Umbrales activos (${report.criteriaFileName}):** rmstol=${c.pose.rmstol} Å · pob_mín=${(
      c.pose.poblacion_minima * 100
    ).toFixed(0)}% · d_pesados≥${c.geometria.distancia_minima_pesados} Å · |ρ|≤${c.scoring.rho_tamano_alerta} · I4≤${
      c.scoring.ordenes_dG_actividad
    } órdenes (${c.scoring.temperatura_K} K) · pH=${c.protonacion.pH} (pKₐ ${c.protonacion.pka_min}–${
      c.protonacion.pka_max
    }) · sitio≤${c.sitio.distancia_maxima_catalitico} Å · réplicas="${c.replicas.estadistico}" · Δ≤${report.mdDeltaThreshold.toFixed(
      2
    )} kcal/mol`
  );
  lines.push(`- **Receptor:** ${report.receptorFileName ?? 'No cargado'}${report.receptorSha256 ? ` (SHA-256: \`${report.receptorSha256}\`)` : ''}`);
  lines.push(`- **Residuo catalítico (I3):** ${report.catalyticResidueLabel ?? 'No declarado'}`);
  lines.push(`- **Control positivo (I4):** ${report.positiveControlSummary}`);
  lines.push(`- **Umbral Δ (real − nulo):** ≤ ${report.mdDeltaThreshold.toFixed(2)} kcal/mol`);
  lines.push(
    `- **Sesgo de tamaño (I6 · Spearman ρ entre ΔG y HA):** ${
      report.spearmanRhoSize !== null
        ? `${report.spearmanRhoSize.toFixed(3)}${
            report.sizeBiasAlert
              ? ' — ALERTA: el ranking está dominado por el tamaño; ordenar por LE'
              : ` (|ρ| ≤ ${c.scoring.rho_tamano_alerta})`
          }`
        : `No calculable (N = ${report.rows.length} < 3)`
    }`
  );
  lines.push(
    `- **Resumen de veredictos:** ${report.readyCount} listo(s) para MD · ${report.blockedCount} frenado(s) · ${report.nonEvaluableCount} no evaluable(s)`
  );
  lines.push('');
  lines.push('## Tabla de decisión');
  lines.push('');
  lines.push('| Ligando | ΔG cluster (kcal/mol) | % del cluster | HA | LE (ΔG/HA) | ΔG nulo (kcal/mol) | Δ (real − nulo) | Protonación | Veredicto |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---|---|');
  for (const r of report.rows) {
    lines.push(
      `| \`${r.ligandName}\` | ${r.deltaG.toFixed(2)} | ${r.clusterPopPct.toFixed(1)}% (${r.clusterSize}/${r.totalPoses}) | ${r.heavyAtoms || '—'} | ${r.le !== null ? r.le.toFixed(3) : '—'} | ${r.nullDeltaG !== null ? r.nullDeltaG.toFixed(2) : '—'} | ${r.deltaRealMinusNull !== null ? r.deltaRealMinusNull.toFixed(2) : '—'} | ${r.protonationStatus}${r.protonationQTotal !== null ? ` (q=${r.protonationQTotal.toFixed(2)})` : ''} | ${r.verdictText} |`
    );
  }
  lines.push('');
  lines.push('## Controles evaluados por ligando (I1–I9)');
  lines.push('');
  for (const r of report.rows) {
    lines.push(`### ${r.ligandName} — ${r.verdictText}`);
    lines.push(
      `- **Archivo activo SHA-256:** \`${r.activeDlgSha256}\` (línea L${r.activeDlgLineNumber}) · Ingreso: ${r.dataIngestedAt}`
    );
    if (r.nullDlgName && r.nullDlgSha256) {
      lines.push(`- **Control nulo pareado:** \`${r.nullDlgName}\` (SHA-256: \`${r.nullDlgSha256}\`)`);
    }
    if (r.pdbqtFileName && r.pdbqtSha256) {
      lines.push(`- **PDBQT asociado:** \`${r.pdbqtFileName}\` (SHA-256: \`${r.pdbqtSha256}\`)`);
    }
    for (const c of r.controls) {
      lines.push(`- **${c.id} · ${c.name} [${c.status.toUpperCase()}]:** ${c.detail}`);
    }
    lines.push('');
  }
  lines.push('## Manifiesto de procedencia (hashes SHA-256)');
  lines.push('');
  lines.push('| Rol | Archivo | Veredicto auditoría | SHA-256 completo |');
  lines.push('|---|---|---|---|');
  for (const pf of report.provenanceFiles) {
    lines.push(`| ${pf.role} | \`${pf.fileName}\` | ${pf.verdict} | \`${pf.sha256}\` |`);
  }
  lines.push('');
  return lines.join('\n');
}

export function exportMdSelectionJson(report: MdSelectionReport): string {
  return JSON.stringify(
    {
      schema: 'seleccion_para_md_v1',
      ...report,
    },
    null,
    2
  ) + '\n';
}

// ============================================================================
// HARNESS DEL MODELO: ESTADO LEGIBLE DE LOS 9 INTERLOCKS + BLOQUEO DE CITAS
// ============================================================================

export interface FileCitationPolicy {
  fileId: string;
  fileName: string;
  citable: boolean;
  mustDeclareDiscrepancy: boolean;
  blockedReason?: string;
  warnings: string[];
}

export interface CampaignInterlockSnapshot {
  catalyticResidueDeclared: boolean;
  catalyticResidueLabel?: string;
  coCrystalWarnings: string[];
  rankingHasNullControl: boolean;
  rankingActiveCount: number;
  rankingNullCount: number;
  rankingConvergentNullCount: number;
  nonConvergentNullFiles: string[];
  rankingSpearmanRhoSize: number | null;
  rankingSizeBiasAlert: boolean;
  invalidPositiveControls: Array<{ fileName: string; reason: string }>;
  incompleteProtonationFiles: string[];
  nonPhysicalPoseFiles: Array<{ fileName: string; minDistance: number; clashCount: number }>;
  externalMissingReplicates: string[];
  externalSingleReplicateFiles: string[];
  externalAsymmetries: ExternalAsymmetryAlert[];
  rejectedFiles: Array<{ fileName: string; discrepancies: string[] }>;
  criteriaUpdatedAt: string | null;
  criteriaEditedAfterData: boolean;
  postHocAffectedFiles: string[];
  filePolicies: Record<string, FileCitationPolicy>;
}

export function isExternalResultFile(f: WorkspaceFile): boolean {
  return (
    f.origin.toolLabel === 'Resultado externo importado' ||
    Boolean(f.interlockMetadata?.externalSourceJobId) ||
    Boolean(f.interlockMetadata?.externalReplicates)
  );
}

export function evaluateCampaignInterlocks(campaign: Campaign): CampaignInterlockSnapshot {
  const files = campaign.files;
  const resolvedCriteria = resolveCampaignCriteria(files);
  const crit = resolvedCriteria.criteria;
  const minPopPct = crit.pose.poblacion_minima * 100;
  const dlgOpts = { rmsdCutoff: crit.pose.rmstol, minPopulationPct: minPopPct };
  const ranking = buildRankingInterlockReport(files);
  const asymmetries = detectExternalLengthAsymmetries(files);
  const receptorFile = files.find((f) => f.kind === 'pdb');
  const receptorAtoms = receptorFile ? parsePdbOrPdbqtAtoms(bytesToText(receptorFile.bytes)) : [];

  const coCrystalWarnings: string[] = [];
  const invalidPositiveControls: Array<{ fileName: string; reason: string }> = [];
  const incompleteProtonationFiles: string[] = [];
  const nonPhysicalPoseFiles: Array<{ fileName: string; minDistance: number; clashCount: number }> = [];
  const externalMissingReplicates: string[] = [];
  const externalSingleReplicateFiles: string[] = [];
  const rejectedFiles: Array<{ fileName: string; discrepancies: string[] }> = [];
  const postHocAffectedFiles: string[] = [];
  const criteriaUpdatedAt = resolvedCriteria.file?.createdAt ?? null;
  const criteriaTs = criteriaUpdatedAt ? Date.parse(criteriaUpdatedAt) : NaN;
  const filePolicies: Record<string, FileCitationPolicy> = {};

  const catDecl = campaign.catalyticResidue;
  const catLabel = catDecl
    ? `${catDecl.resName || 'RES'}${catDecl.resSeq}${catDecl.chain ? `:${catDecl.chain}` : ''}`
    : undefined;

  for (const f of files) {
    const warnings: string[] = [];
    let citable = true;
    let mustDeclareDiscrepancy = false;
    let blockedReason: string | undefined;

    // Interlock #2 (and #9 via audit): Rejected files
    if (f.audit.verdict === 'rechaza' && f.audit.discrepancies.length > 0) {
      mustDeclareDiscrepancy = true;
      rejectedFiles.push({ fileName: f.name, discrepancies: f.audit.discrepancies });
      warnings.push(...f.audit.discrepancies);
    }

    // Interlock #1: Incomplete PDBQT protonation (ionizable groups + q_total ≈ 0)
    if (f.kind === 'pdbqt') {
      const i1 = evaluateLigandProtonationI1({
        pdbqtText: bytesToText(f.bytes),
        metadataDeclared: f.interlockMetadata?.protonation?.declared,
        metadataBypassed: f.interlockMetadata?.protonation?.bypassed,
        ph: crit.protonacion.pH,
        pkaMin: crit.protonacion.pka_min,
        pkaMax: crit.protonacion.pka_max,
      });
      if (i1.status === 'no declarada') {
        incompleteProtonationFiles.push(f.name);
        warnings.push(`Interlock #1: ${i1.reason}`);
      }
    }

    // Interlock #3: Co-crystallized HETATM > distancia_maxima_catalitico OR box center > distancia_maxima_catalitico
    if (f.kind === 'pdb' && catDecl) {
      const check = analyzeReceptorCoCrystalDistance(bytesToText(f.bytes), catDecl);
      if (check.exceeds15A && check.warning) {
        coCrystalWarnings.push(`${f.name}: ${check.warning}`);
        warnings.push(check.warning);
      }
    } else if (f.kind === 'box' && f.interlockMetadata?.bindingSiteCheck?.exceeds15A && f.interlockMetadata.bindingSiteCheck.warning) {
      coCrystalWarnings.push(`${f.name}: ${f.interlockMetadata.bindingSiteCheck.warning}`);
      warnings.push(f.interlockMetadata.bindingSiteCheck.warning);
    }

    // Interlock #4: Invalid positive control
    if (f.interlockMetadata?.positiveControl && !f.interlockMetadata.positiveControl.valid) {
      mustDeclareDiscrepancy = true;
      invalidPositiveControls.push({
        fileName: f.name,
        reason: f.interlockMetadata.positiveControl.reason,
      });
      warnings.push(f.interlockMetadata.positiveControl.reason);
    }

    // Interlock #7(b) & #9 on .dlg poses
    if (f.kind === 'dlg') {
      const parsed = parseDlgFile(bytesToText(f.bytes), dlgOpts);
      if (parsed.parseStatus === 'ok' && parsed.chosenPose) {
        if (f.audit.detectedBoxRole === 'control_nulo' && !parsed.chosenClusterMeetsMinPopulation) {
          mustDeclareDiscrepancy = true;
          warnings.push(
            `Interlock #7(b): control nulo no evaluable: el docking no converge ahí (población ${(parsed.chosenCluster?.populationPct ?? 0).toFixed(1)}% < ${minPopPct.toFixed(0)}%). NO cuenta como aprobado.`
          );
        }
        if (receptorAtoms.length > 0 && parsed.chosenPose.atoms.length > 0) {
          const minHeavyDist = crit.geometria.distancia_minima_pesados;
          const clash = checkPoseStericClashes(parsed.chosenPose.atoms, receptorAtoms, minHeavyDist);
          if (clash.hasClash) {
            mustDeclareDiscrepancy = true;
            nonPhysicalPoseFiles.push({
              fileName: f.name,
              minDistance: clash.minDistanceAngstrom ?? 0,
              clashCount: clash.clashCount,
            });
            warnings.push(
              `Interlock #9: pose no física: interpenetra el receptor (distancia mínima ${clash.minDistanceAngstrom?.toFixed(2)} Å < ${minHeavyDist.toFixed(2)} Å; ${clash.clashCount} choques).`
            );
          }
        }
        if (Number.isFinite(criteriaTs)) {
          const dlgTs = Date.parse(f.createdAt);
          if (Number.isFinite(dlgTs) && criteriaTs > dlgTs) {
            mustDeclareDiscrepancy = true;
            postHocAffectedFiles.push(f.name);
            warnings.push(
              `Orden temporal (post-hoc): ${resolvedCriteria.fileName} fue editado (${criteriaUpdatedAt}) después del ingreso de ${f.name} (${f.createdAt}).`
            );
          }
        }
      }
    }

    // Interlock #8: External results missing replicates -> STRICTLY NON-CITABLE
    if (isExternalResultFile(f)) {
      const rep = f.interlockMetadata?.externalReplicates;
      if (!rep || !rep.complete) {
        citable = false;
        blockedReason =
          'Bloqueado por Interlock #8: resultado externo sin declaración obligatoria de número de réplicas (n), estadístico y longitud (ns). No puede citarse ni compararse hasta completar esos campos.';
        externalMissingReplicates.push(f.name);
        warnings.push(blockedReason);
      } else if (rep.singleReplicateWarning) {
        externalSingleReplicateFiles.push(f.name);
        warnings.push(
          `Interlock #8: n = 1 (${rep.lengthNs} ns) — esto es una muestra de tamaño uno, no un resultado estadístico.`
        );
      }
    }

    filePolicies[f.id] = {
      fileId: f.id,
      fileName: f.name,
      citable,
      mustDeclareDiscrepancy,
      blockedReason,
      warnings,
    };
  }

  return {
    catalyticResidueDeclared: Boolean(catDecl),
    catalyticResidueLabel: catLabel,
    coCrystalWarnings,
    rankingHasNullControl: !ranking.missingNullControl,
    rankingActiveCount: ranking.activeCount,
    rankingNullCount: ranking.nullCount,
    rankingConvergentNullCount: ranking.convergentNullCount,
    nonConvergentNullFiles: ranking.nonConvergentNullFiles,
    rankingSpearmanRhoSize: ranking.spearmanRhoSize,
    rankingSizeBiasAlert: ranking.sizeBiasAlert,
    invalidPositiveControls,
    incompleteProtonationFiles,
    nonPhysicalPoseFiles,
    externalMissingReplicates,
    externalSingleReplicateFiles,
    externalAsymmetries: asymmetries,
    rejectedFiles,
    criteriaUpdatedAt,
    criteriaEditedAfterData: postHocAffectedFiles.length > 0,
    postHocAffectedFiles,
    filePolicies,
  };
}
