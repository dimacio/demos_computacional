import { Molecule } from 'openchemlib';
import {
  IonizableGroupHit,
  IonizableGroupType,
  ProtonationDeclaration,
  ProtonationStateChoice,
  WorkspaceFile,
} from '../types/workspace';
import type { ResolvedCampaignCriteria } from './criteria';
import type { ReglaActiva, RegistroIonizacion, VeredictoInterlock } from './harnessContenido';

// Interlocks del harness (restaurado de 2939505 por el incidente I-019; diseño
// docs/superpowers/specs/2026-12-31-harness-solubilidad-design.md). Un interlock
// es un control que BLOQUEA: si no se cumple, el cálculo no corre y el motivo
// sale nombrando la regla. Activos: S1, S2, S3 y R1 y, con la solvatación, S4–S9
// (las aplican el paso `solvation`, el ordenamiento `solvent_order`, el lector de
// los datos de referencia y el formato del experimento; ver `reglasActivas.ts`).

export { INTERLOCKS_ACTIVOS, type InterlockActivo } from './reglasActivas';

/** Un interlock que no se cumple. El mensaje empieza por la regla y dice qué hacer. */
export class InterlockError extends Error {
  readonly regla: ReglaActiva;
  readonly veredicto: VeredictoInterlock;

  constructor(veredicto: VeredictoInterlock) {
    super(veredicto.motivo);
    this.name = 'InterlockError';
    this.regla = veredicto.regla;
    this.veredicto = veredicto;
  }
}

/** Veredicto con el archivo de criterios y su hash, tal como estaban al evaluarlo. */
export function veredicto(
  regla: ReglaActiva,
  estado: VeredictoInterlock['estado'],
  motivo: string,
  criterios: Pick<ResolvedCampaignCriteria, 'fileName' | 'sha256'> | null,
  ahora = new Date().toISOString()
): VeredictoInterlock {
  return {
    regla,
    estado,
    motivo,
    criteriosArchivo: criterios?.fileName ?? null,
    criteriosSha256: criterios?.sha256 ?? null,
    evaluadoEn: ahora,
  };
}

// ============================================================================
// S1: IONIZACIÓN DECLARADA POR COMPUESTO (grafo molecular de OpenChemLib)
// ============================================================================

/**
 * Lo que S1 compara entre la estructura dibujada y la declaración, en este
 * orden: (1) que todos los grupos tengan decisión; (2) GRUPO POR GRUPO, el
 * estado dibujado de cada instancia (carga formal en los átomos del grupo)
 * contra el estado declarado para ese tipo; (3) la carga total de la estructura
 * contra la que implica la declaración (atrapa cargas fuera de los grupos y
 * fosfatos dibujados con −2). Devuelve el motivo del primer desacuerdo, o null.
 * La usan el interlock y la ventana de declaración.
 */
export function discrepanciaDeDeclaracion(params: {
  grupos: IonizableGroupHit[];
  cargaEstructura: number;
  declaracion: ProtonationDeclaration;
}): string | null {
  const { grupos, cargaEstructura, declaracion } = params;
  const implicada = cargaImplicadaPorProtonacion(declaracion);
  if (implicada === null) return 'la declaración no decide el estado de todos los grupos detectados.';
  const desacuerdos: string[] = [];
  for (const g of grupos) {
    const declarado = declaracion.decisions[g.type];
    // Ácido declarado «protonado» es su forma neutra (y base «desprotonado», la neutra).
    const esperado: ProtonationStateChoice =
      declarado === 'protonado' && !TIPOS_BASE.has(g.type)
        ? 'neutro'
        : declarado === 'desprotonado' && TIPOS_BASE.has(g.type)
          ? 'neutro'
          : (declarado as ProtonationStateChoice);
    const dibujados = g.estadosDibujados ?? [];
    const distinto = dibujados.find((d) => d !== esperado);
    if (distinto) desacuerdos.push(`${g.label} está dibujado ${distinto} y se declaró ${declarado}`);
  }
  if (desacuerdos.length > 0) {
    return `${desacuerdos.join('; ')}. Dibujá la especie declarada (por ejemplo el carboxilato como C(=O)[O-] o la amina protonada como [NH3+]) o cambiá la declaración.`;
  }
  if (implicada !== cargaEstructura) {
    return `la estructura de entrada tiene carga formal ${cargaEstructura} y la ionización declarada implica ${implicada}. Dibujá la especie declarada o cambiá la declaración: a los motores no se les pasa una carga que no corresponde a los átomos.`;
  }
  return null;
}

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

export const TIPOS_BASE: ReadonlySet<IonizableGroupType> = new Set<IonizableGroupType>([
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

/**
 * Catálogo de grupos ionizables. Los `approxPka` son heredados de 2939505, sin
 * fuente verificada: sólo sirven para sugerir un estado en la ventana de
 * declaración. Las notas no mencionan ningún pH: el pH de trabajo sale del
 * archivo de criterios.
 */
export const CATALOGO_GRUPOS: Record<IonizableGroupType, { label: string; approxPka: number; note: string }> = {
  amina_primaria: {
    label: 'Amina primaria alifática (-NH₂)',
    approxPka: 9.8,
    note: 'Protonada: -NH₃⁺ (+1). Neutra: -NH₂.',
  },
  amina_secundaria: {
    label: 'Amina secundaria alifática (-NH-)',
    approxPka: 8.6,
    note: 'Protonada: -NH₂⁺- (+1). Neutra: -NH-.',
  },
  amina_terciaria: {
    label: 'Amina terciaria alifática (-NR₂)',
    approxPka: 8.8,
    note: 'Protonada: -NHR₂⁺ (+1). Neutra: -NR₂.',
  },
  amidina: {
    label: 'Amidina (-C(=NH)NH₂)',
    approxPka: 11.5,
    note: 'Protonada: amidinio (+1). Neutra: amidina.',
  },
  guanidina: {
    label: 'Guanidina (-NH-C(=NH)NH₂)',
    approxPka: 12.5,
    note: 'Protonada: guanidinio (+1). Neutra: guanidina.',
  },
  acido_carboxilico: {
    label: 'Ácido carboxílico (-COOH)',
    approxPka: 4.2,
    note: 'Desprotonado: carboxilato -COO⁻ (−1). Neutro: -COOH.',
  },
  fosfato: {
    label: 'Fosfato / fosfonato (-PO₃H₂)',
    approxPka: 6.5,
    note: 'Desprotonado cuenta −1 por grupo; neutro, 0.',
  },
  sulfonamida_acida: {
    label: 'Sulfonamida ácida (-SO₂NH-)',
    approxPka: 7.4,
    note: 'Desprotonada: -SO₂N⁻- (−1). Neutra: -SO₂NH-.',
  },
  tetrazol: {
    label: 'Tetrazol ácido',
    approxPka: 4.8,
    note: 'Desprotonado: tetrazolato (−1). Neutro: N-H.',
  },
  fenol_ewg: {
    label: 'Fenol con sustituyentes atractores (EWG)',
    approxPka: 7.2,
    note: 'Desprotonado: fenolato -O⁻ (−1). Neutro: -OH.',
  },
};

/**
 * Grupos ionizables por grafo molecular (OpenChemLib). Restaurado de 2939505.
 * Los pKa del catálogo son heredados, sin fuente verificada (ver README).
 */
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
  // Adaptación: un SMILES con hidrógenos explícitos ([H]) los trae como vecinos y
  // la regla de aminas (sólo vecinos de carbono) no las reconocería.
  mol.removeExplicitHydrogens();

  const nAtoms = mol.getAllAtoms();
  const counts = new Map<IonizableGroupType, number>();
  // Corrección C1: además de contar, se registra el estado DIBUJADO de cada
  // instancia del grupo, leído de la carga formal de sus átomos (base con N
  // positivo = protonado; ácido con O/N negativo = desprotonado; si no, neutro).
  const estados = new Map<IonizableGroupType, ProtonationStateChoice[]>();
  const bump = (t: IonizableGroupType, estado: ProtonationStateChoice) => {
    counts.set(t, (counts.get(t) ?? 0) + 1);
    estados.set(t, [...(estados.get(t) ?? []), estado]);
  };
  const base = (atomos: number[]): ProtonationStateChoice =>
    atomos.some((a) => mol.getAtomCharge(a) > 0) ? 'protonado' : 'neutro';
  const acido = (atomos: number[]): ProtonationStateChoice =>
    atomos.some((a) => mol.getAtomCharge(a) < 0) ? 'desprotonado' : 'neutro';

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
      const hasNH = rAtoms.some(
        (aIdx) => mol.getAtomicNo(aIdx) === 7 && (mol.getAllHydrogens(aIdx) >= 1 || mol.getAtomCharge(aIdx) < 0)
      );
      if (hasNH) {
        bump('tetrazol', acido(rAtoms.filter((a) => mol.getAtomicNo(a) === 7)));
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
      bump('guanidina', base([...doubleN, ...singleN].map((x) => x.idx)));
      doubleN.forEach((x) => classifiedN.add(x.idx));
      singleN.forEach((x) => classifiedN.add(x.idx));
    } else if (doubleN.length === 1 && singleN.length === 1) {
      // Exclude urea/thiourea/carbamate/amide (only if no =O or =S)
      const hasOorS = nbs.some((nb) => nb.atomicNo === 8 || nb.atomicNo === 16);
      if (!hasOorS) {
        bump('amidina', base([...doubleN, ...singleN].map((x) => x.idx)));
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
    const acidicOs = nbs.filter(
      (nb) =>
        nb.atomicNo === 8 &&
        nb.bondOrder === 1 &&
        mol.getConnAtoms(nb.idx) === 1 &&
        (mol.getAllHydrogens(nb.idx) >= 1 || mol.getAtomCharge(nb.idx) < 0)
    );
    if (hasDoubleO && acidicOs.length > 0) {
      bump('acido_carboxilico', acido(acidicOs.map((x) => x.idx)));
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
      bump('fosfato', acido(acidicOs.map((x) => x.idx)));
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
          bump('sulfonamida_acida', acido([nb.idx]));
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
      bump('fenol_ewg', acido([i]));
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
      bump('amina_primaria', base([i]));
    } else if (carbonNbs.length === 2 && (hCount >= 1 || (charge > 0 && hCount >= 2))) {
      bump('amina_secundaria', base([i]));
    } else if (carbonNbs.length === 3) {
      bump('amina_terciaria', base([i]));
    }
  }

  const catalog = CATALOGO_GRUPOS;

  // Adaptación (I-019): en 2939505 la ventana [pka_min, pka_max] FILTRABA los
  // grupos, porque la preparación de la etapa anterior protonaba la estructura
  // a pH con un programa externo. Ese paso ya no existe: la estructura se calcula tal como está dibujada, así que
  // todo grupo detectado pide declaración. La ventana sólo marca los grupos cuyo
  // estado no se puede sugerir con confianza (`ambiguo`).
  const hits: IonizableGroupHit[] = [];
  for (const [type, count] of counts.entries()) {
    const meta = catalog[type];
    const ambiguo = pkaWindow
      ? meta.approxPka >= pkaWindow.pkaMin && meta.approxPka <= pkaWindow.pkaMax
      : false;
    hits.push({
      type,
      label: meta.label,
      count,
      approxPka: meta.approxPka,
      suggestedState: suggestStateAtPh(type, meta.approxPka, ph),
      ambiguo,
      estadosDibujados: estados.get(type) ?? [],
      note: meta.note,
    });
  }
  return hits;
}


function firmaGrupos(grupos: IonizableGroupHit[]): string {
  return grupos
    .map((g) => `${g.type}:${g.count}`)
    .sort()
    .join(',');
}

function describirGrupos(grupos: IonizableGroupHit[]): string {
  return grupos.map((g) => (g.count > 1 ? `${g.label} ×${g.count}` : g.label)).join(', ');
}

/** Declaración completa: una decisión por cada grupo detectado. Falta una: error que la nombra. */
export function construirDeclaracion(params: {
  ph: number;
  grupos: IonizableGroupHit[];
  decisiones: Partial<Record<IonizableGroupType, ProtonationStateChoice>>;
  ahora?: string;
}): ProtonationDeclaration {
  const faltan = params.grupos.filter((g) => !params.decisiones[g.type]);
  if (faltan.length > 0) {
    throw new Error(`Falta decidir el estado de: ${faltan.map((g) => `${g.label} (${g.type})`).join(', ')}.`);
  }
  const decisions: Partial<Record<IonizableGroupType, ProtonationStateChoice>> = {};
  for (const g of params.grupos) decisions[g.type] = params.decisiones[g.type];
  return {
    ph: params.ph,
    groupsDetected: params.grupos,
    decisions,
    declared: true,
    declaredAt: params.ahora ?? new Date().toISOString(),
  };
}

/** Constancia de que el usuario omite la declaración. Sin motivo no se acepta. */
export function construirOmision(params: {
  ph: number;
  grupos: IonizableGroupHit[];
  motivo: string;
  ahora?: string;
}): ProtonationDeclaration {
  const motivo = params.motivo.trim();
  if (!motivo) throw new Error('Para omitir la declaración hay que escribir el motivo: queda registrado en el resultado.');
  return {
    ph: params.ph,
    groupsDetected: params.grupos,
    decisions: {},
    declared: false,
    bypassed: true,
    bypassReason: motivo,
    declaredAt: params.ahora ?? new Date().toISOString(),
  };
}

/**
 * Estructura sobre la que se evalúa S1: el SMILES (sin hidrógenos explícitos)
 * y la suma de cargas formales de los átomos tal como están dibujados.
 */
export function estructuraParaIonizacion(
  entrada: { smiles: string } | { molfile: string }
): { smiles: string; cargaFormal: number; atomosConCarga: number; fragmentos: number } {
  let mol: Molecule;
  if ('molfile' in entrada) {
    mol = Molecule.fromMolfile(entrada.molfile);
  } else {
    const t = entrada.smiles.trim();
    if (!t) throw new Error('No se pudo leer una estructura: el SMILES está vacío.');
    mol = Molecule.fromSmiles(t);
  }
  if (mol.getAllAtoms() === 0) throw new Error('No se pudo leer una estructura (cero átomos).');
  let cargaFormal = 0;
  let atomosConCarga = 0;
  for (let i = 0; i < mol.getAllAtoms(); i++) {
    const c = mol.getAtomCharge(i);
    cargaFormal += c;
    if (c !== 0) atomosConCarga++;
  }
  const fragmentos = mol.getFragments().length;
  mol.removeExplicitHydrogens();
  return { smiles: mol.toIsomericSmiles(), cargaFormal, atomosConCarga, fragmentos };
}

/** Carga con signo explícito para los motivos: +1, −1 se escribe -1, 0. */
function cargaConSigno(q: number): string {
  return q > 0 ? `+${q}` : String(q);
}

/**
 * Constancia de carga: el usuario confirma que la especie dibujada, con su carga
 * total, es la que quiere calcular. Sólo corresponde cuando la estructura tiene
 * carga formal y el catálogo no detecta ningún grupo ionizable (piridinio,
 * amonio cuaternario, N-óxido). Queda guardada como una declaración sin grupos.
 */
export function construirConstanciaCarga(params: {
  ph: number;
  carga: number;
  ahora?: string;
}): ProtonationDeclaration {
  if (!Number.isInteger(params.carga)) throw new Error('La carga total confirmada tiene que ser un número entero.');
  return {
    ph: params.ph,
    groupsDetected: [],
    decisions: {},
    declared: true,
    cargaConfirmada: params.carga,
    declaredAt: params.ahora ?? new Date().toISOString(),
  };
}

/**
 * ¿La estructura tiene carga formal en algún átomo? (aunque la suma sea 0, como
 * un N-óxido). Si el llamador no cuenta los átomos, se usa la carga total.
 */
export function esSalOMezclaCargada(e: { atomosConCarga?: number; fragmentos?: number }): boolean {
  return (e.fragmentos ?? 1) > 1 && (e.atomosConCarga ?? 0) > 0;
}

export function tieneCargaFormal(e: { cargaFormal: number; atomosConCarga?: number }): boolean {
  return (e.atomosConCarga ?? (e.cargaFormal !== 0 ? 1 : 0)) > 0;
}

/**
 * Tolerancia para comparar el pH de la declaración con el del archivo de
 * criterios: 0,005. Los pH se escriben con dos decimales como mucho; dos valores
 * que coinciden al redondear al segundo decimal son el mismo pH declarado.
 */
const TOLERANCIA_PH = 0.005;

export interface ResultadoS1 {
  veredicto: VeredictoInterlock;
  grupos: IonizableGroupHit[];
  /** Sólo si el veredicto no bloquea. */
  registro?: RegistroIonizacion;
}

/**
 * Interlock S1. Bloquea si: falta o es inválido el archivo de criterios; hay
 * grupos ionizables y no hay declaración (ni constancia de omisión); la
 * declaración es de otros grupos o de otro pH; o la carga que implica la
 * declaración no es la carga formal de la estructura. En ese último caso NO se
 * pasa a los motores un número de carga distinto del de los átomos: la carga
 * sale de la estructura, así que la especie declarada tiene que estar dibujada.
 */
export function evaluarIonizacion(params: {
  estructura: { smiles: string; cargaFormal: number; atomosConCarga?: number; fragmentos?: number };
  declaracion?: ProtonationDeclaration;
  criterios: ResolvedCampaignCriteria;
  ahora?: string;
}): ResultadoS1 {
  const { estructura, declaracion, criterios } = params;
  const ahora = params.ahora ?? new Date().toISOString();
  const v = (estado: VeredictoInterlock['estado'], motivo: string) =>
    veredicto('S1', estado, motivo, criterios, ahora);

  if (!criterios.valid) {
    const nombre = criterios.fileName ?? 'archivo de criterios';
    return {
      veredicto: v(
        'bloquea',
        criterios.file
          ? `S1: el archivo de criterios ${nombre} no es válido: ${criterios.errors.join(' ')} Corregilo antes de calcular.`
          : `S1: ${criterios.errors.join(' ')} Sin archivo de criterios no se calcula.`
      ),
      grupos: [],
    };
  }

  // Sales y mezclas con especies cargadas: esta versión no las calcula; no hay constancia que lo destrabe.
  if (esSalOMezclaCargada(estructura)) {
    return {
      veredicto: v(
        'bloquea',
        `S1: la estructura tiene ${estructura.fragmentos} fragmentos y átomos con carga formal: es una sal o mezcla con especies cargadas y esta versión no la calcula. Dibujá sólo el ion de interés (sin el contraión) y volvé a calcular.`
      ),
      grupos: [],
    };
  }

  // Consumidores de [ionizacion] del archivo de criterios.
  const ph = criterios.criteria.ionizacion.pH;
  const grupos = detectIonizableGroups(estructura.smiles, ph, {
    pkaMin: criterios.criteria.ionizacion.pka_min,
    pkaMax: criterios.criteria.ionizacion.pka_max,
  });
  const q = estructura.cargaFormal;

  const pideConstancia = grupos.length === 0 && tieneCargaFormal(estructura);

  if (grupos.length === 0 && !pideConstancia) {
    return {
      veredicto: v('pasa', `S1: sin grupos ionizables detectados; carga de la estructura ${q}.`),
      grupos,
      registro: { estado: 'sin_grupos', ph, cargaEstructura: q, cargaDeclarada: null, cargaUsada: q },
    };
  }

  if (!declaracion || (!declaracion.declared && !declaracion.bypassed)) {
    if (pideConstancia) {
      return {
        veredicto: v(
          'bloquea',
          `S1: la estructura tiene carga formal y ningún grupo ionizable detectado; carga total ${cargaConSigno(q)}. Confirmá que la especie dibujada, con esa carga total, es la que querés calcular (o dejá constancia de que lo omitís) antes de calcular.`
        ),
        grupos,
      };
    }
    return {
      veredicto: v(
        'bloquea',
        `S1: ${describirGrupos(grupos)} detectado(s) y sin estado de ionización declarado a pH ${ph}. Declaralo (o dejá constancia de que lo omitís) antes de calcular.`
      ),
      grupos,
    };
  }

  if (firmaGrupos(declaracion.groupsDetected) !== firmaGrupos(grupos)) {
    return {
      veredicto: v(
        'bloquea',
        `S1: la declaración de ionización es de otros grupos (${describirGrupos(declaracion.groupsDetected) || 'ninguno'}) y esta estructura tiene ${describirGrupos(grupos) || 'ninguno'}. Declarala de nuevo para esta estructura.`
      ),
      grupos,
    };
  }

  if (Math.abs(declaracion.ph - ph) > TOLERANCIA_PH) {
    return {
      veredicto: v(
        'bloquea',
        `S1: la declaración de ionización se hizo a pH ${declaracion.ph} y el archivo de criterios ${criterios.fileName} fija pH ${ph}. Declarala de nuevo a pH ${ph}.`
      ),
      grupos,
    };
  }

  if (declaracion.bypassed) {
    return {
      veredicto: v(
        'omitida',
        `S1: ionización no declarada (omitida por el usuario: «${declaracion.bypassReason ?? ''}»). La carga usada (${q}) es la de la estructura dibujada, no una declarada.`
      ),
      grupos,
      registro: { estado: 'omitida', ph, cargaEstructura: q, cargaDeclarada: null, cargaUsada: q, declaracion },
    };
  }

  if (pideConstancia) {
    if (declaracion.cargaConfirmada !== q) {
      return {
        veredicto: v(
          'bloquea',
          declaracion.cargaConfirmada === undefined
            ? `S1: la estructura tiene carga formal, carga total ${cargaConSigno(q)}, y no hay constancia de carga. Confirmá la especie dibujada o dejá constancia de que la omitís.`
            : `S1: la constancia confirma carga total ${cargaConSigno(declaracion.cargaConfirmada)} y la estructura dibujada tiene ${cargaConSigno(q)}. Confirmala de nuevo para esta estructura.`
        ),
        grupos,
      };
    }
    return {
      veredicto: v(
        'pasa',
        `S1: sin grupos detectados; carga confirmada por el usuario (carga ${cargaConSigno(q)}) a pH ${declaracion.ph}.`
      ),
      grupos,
      registro: { estado: 'carga_confirmada', ph, cargaEstructura: q, cargaDeclarada: q, cargaUsada: q, declaracion },
    };
  }

  const discrepancia = discrepanciaDeDeclaracion({ grupos, cargaEstructura: q, declaracion });
  if (discrepancia) return { veredicto: v('bloquea', `S1: ${discrepancia}`), grupos };
  const implicada = cargaImplicadaPorProtonacion(declaracion) as number;

  const decisiones = Object.entries(declaracion.decisions)
    .map(([t, d]) => `${t}=${d}`)
    .join(', ');
  return {
    veredicto: v('pasa', `S1: ionización declarada a pH ${declaracion.ph} (${decisiones}); carga usada ${q}.`),
    grupos,
    registro: { estado: 'declarada', ph, cargaEstructura: q, cargaDeclarada: implicada, cargaUsada: q, declaracion },
  };
}
