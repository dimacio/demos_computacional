import { DOCKING_DESHABILITADO_MOTIVO } from '../lib/herramientas';
import {
  Campaign,
  DockingBox,
  ToolDefinition,
  WorkspaceFile,
} from '../types/workspace';
import {
  auditFileContent,
  computeSha256,
  extractReferenceBoxes,
  textToBytes,
} from '../lib/provenance';
import {
  preparePdbqtFromLigand,
  runLocalDocking,
} from '../lib/chemistry';
import { PDBQT_CHARGE_MODEL } from '../engines/obabel';
import { HELP_MANUAL_FILENAME, buildStandaloneHelpHtml } from './helpManual';
import { DEFAULT_CRITERIA_FILENAME, DEFAULT_CRITERIA_TOML } from '../lib/criteria';

type Vec3 = [number, number, number];

function vAdd(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function vSub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function vScale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}
function vLen(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}
function vNorm(a: Vec3): Vec3 {
  const l = vLen(a);
  return l > 1e-6 ? [a[0] / l, a[1] / l, a[2] / l] : [1, 0, 0];
}
function vCross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function vDot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

// 306-residue SARS-CoV-2 Mpro sequence (3 domains: I 1-99, II 100-199, III 200-306)
const MPRO_SEQ_1L =
  'SGFRKMAFPSGKVEGCMVQVTCGTTTLNGLWLDDVVYCPRHVICTSEDMLNPNYEDLLIRKSNHNFLVQAGNVQLRVIGHSMQNCVLKLKVDTANPKTPK' +
  'YKFVRIQPGQTFSVLACYNGSPSGVYQCAMRPNFTIKGSFLNGSCGSVGFNIDYDCVSFCYMHHMELPTGVHAGTDLEGNFYGPFVDRQTAQAAGTDTTI' +
  'TVNVLAWLYAAVINGDRWFLNRFTTTLNDFNLVAMKYNYEPLTQDHVDILGPLSAQTGIAVLDMCASLKELLQNGMNGRTILGSALLEDEFTPFDVVRQCSGVTFQ';

const AA1_TO_3: Record<string, string> = {
  A: 'ALA', C: 'CYS', D: 'ASP', E: 'GLU', F: 'PHE',
  G: 'GLY', H: 'HIS', I: 'ILE', K: 'LYS', L: 'LEU',
  M: 'MET', N: 'ASN', P: 'PRO', Q: 'GLN', R: 'ARG',
  S: 'SER', T: 'THR', V: 'VAL', W: 'TRP', Y: 'TYR',
};

interface SegmentSpec {
  start: number;
  end: number;
  kind: 'helix' | 'sheet' | 'loop';
  from: Vec3;
  to: Vec3;
  bulge?: Vec3;
}

// 3-domain protease fold with open active-site cleft around [10.4, 12.2, 13.8]
// and Domain III helical bundle containing the distant null site near [32.0, 14.0, 30.2]
const MPRO_SEGMENTS: SegmentSpec[] = [
  // === DOMAIN I (res 1–99, β-barrel on the −X / +Y / +Z flank of the cleft) ===
  { start: 1, end: 10, kind: 'loop', from: [-8.0, 8.0, 26.0], to: [-2.0, 14.5, 22.0] },
  { start: 11, end: 22, kind: 'sheet', from: [-1.5, 16.0, 20.5], to: [4.2, 17.6, 12.0] },
  { start: 23, end: 30, kind: 'loop', from: [5.0, 17.2, 11.2], to: [2.2, 18.8, 17.5], bulge: [6.8, 17.0, 11.2] },
  { start: 31, end: 39, kind: 'sheet', from: [1.5, 18.5, 18.8], to: [4.8, 15.6, 18.6] },
  { start: 40, end: 52, kind: 'helix', from: [5.8, 15.4, 17.6], to: [9.6, 20.2, 20.2], bulge: [8.0, 18.5, 21.0] },
  { start: 53, end: 64, kind: 'helix', from: [8.0, 22.5, 19.0], to: [-3.5, 24.5, 15.0], bulge: [2.5, 26.0, 18.5] },
  { start: 65, end: 76, kind: 'sheet', from: [-5.5, 23.0, 13.5], to: [-6.5, 12.5, 11.5] },
  { start: 77, end: 88, kind: 'sheet', from: [-5.0, 11.0, 10.5], to: [-1.8, 19.8, 6.2] },
  { start: 89, end: 99, kind: 'loop', from: [-1.0, 19.0, 5.2], to: [2.0, 9.0, 4.5], bulge: [-3.2, 13.5, 4.2] },

  // === DOMAIN II (res 100–199, catalytic β-barrel around Cys145 & strand 162–167) ===
  { start: 100, end: 112, kind: 'sheet', from: [3.2, 7.6, 4.8], to: [12.8, 4.8, 6.2] },
  { start: 113, end: 124, kind: 'sheet', from: [14.2, 4.4, 7.5], to: [16.8, 3.6, 16.8] },
  { start: 125, end: 138, kind: 'loop', from: [16.2, 3.2, 18.2], to: [12.8, 6.4, 10.6], bulge: [17.5, 1.5, 13.5] },
  // Oxyanion loop & catalytic Cys145 (139–147)
  { start: 139, end: 147, kind: 'loop', from: [13.2, 7.2, 10.8], to: [4.2, 10.8, 14.2], bulge: [8.4, 9.8, 10.2] },
  { start: 148, end: 160, kind: 'sheet', from: [3.4, 9.2, 15.6], to: [12.4, 7.8, 11.8], bulge: [6.0, 4.5, 14.8] },
  // Beta-strand Met162–Leu167 bordering the S1–S4 pocket wall
  { start: 161, end: 169, kind: 'sheet', from: [14.4, 9.2, 11.2], to: [20.6, 17.8, 17.8] },
  { start: 170, end: 181, kind: 'sheet', from: [21.6, 16.4, 16.0], to: [20.8, 8.2, 8.4], bulge: [24.2, 12.0, 12.0] },
  { start: 182, end: 199, kind: 'loop', from: [19.4, 9.8, 9.6], to: [21.0, 16.5, 22.8], bulge: [14.6, 18.8, 17.2] },

  // === DOMAIN III (res 200–306, five-helix globular bundle & distant null site) ===
  { start: 200, end: 215, kind: 'helix', from: [22.2, 16.2, 24.0], to: [29.5, 8.0, 21.5], bulge: [26.8, 11.5, 20.5] },
  { start: 216, end: 224, kind: 'loop', from: [30.2, 7.2, 22.5], to: [31.5, 11.5, 27.0] },
  { start: 225, end: 242, kind: 'helix', from: [31.8, 12.2, 28.0], to: [35.5, 19.5, 36.2], bulge: [33.5, 15.0, 32.0] },
  { start: 243, end: 256, kind: 'helix', from: [34.2, 19.8, 37.5], to: [28.0, 10.2, 34.5], bulge: [31.0, 15.8, 37.8] },
  { start: 257, end: 274, kind: 'helix', from: [27.2, 9.5, 33.2], to: [22.5, 4.2, 24.8], bulge: [24.2, 5.8, 30.0] },
  { start: 275, end: 288, kind: 'loop', from: [22.0, 5.5, 23.4], to: [27.5, 20.2, 26.5], bulge: [22.5, 13.5, 22.5] },
  { start: 289, end: 306, kind: 'helix', from: [28.2, 20.8, 27.5], to: [39.5, 11.5, 25.5], bulge: [35.0, 17.5, 25.2] },
];

// Exact anchor Cα overrides for key functional pocket / catalytic / null-control residues
const ANCHOR_CA: Record<number, Vec3> = {
  25: [6.2, 16.4, 11.1],
  41: [7.1, 14.8, 16.9],
  49: [8.4, 17.2, 18.8],
  140: [13.2, 7.6, 11.4],
  142: [11.6, 9.8, 9.2],
  143: [8.8, 10.6, 10.4],
  144: [7.6, 9.9, 12.1],
  145: [6.5, 11.4, 13.7],
  162: [14.9, 10.1, 12.4],
  163: [14.2, 11.3, 13.6],
  164: [15.4, 12.6, 15.1],
  165: [16.5, 13.9, 16.4],
  166: [17.8, 15.1, 17.6],
  167: [19.2, 16.3, 18.8],
  168: [20.1, 17.4, 17.3],
  189: [12.9, 17.8, 17.1],
  236: [31.2, 13.4, 29.1],
  237: [33.8, 14.5, 31.4],
  247: [30.5, 15.9, 32.1],
  252: [33.1, 12.1, 28.4],
};

// Detailed heavy-atom sidechain templates along local (u = outward CB axis, v = tangent, w = binormal)
function buildSidechainAtoms(
  resName: string,
  ca: Vec3,
  u: Vec3,
  v: Vec3,
  w: Vec3
): Array<{ name: string; element: string; pos: Vec3 }> {
  if (resName === 'GLY') return [];
  const pt = (du: number, dv: number, dw: number): Vec3 => [
    ca[0] + u[0] * du + v[0] * dv + w[0] * dw,
    ca[1] + u[1] * du + v[1] * dv + w[1] * dw,
    ca[2] + u[2] * du + v[2] * dv + w[2] * dw,
  ];
  const atoms: Array<{ name: string; element: string; pos: Vec3 }> = [
    { name: 'CB', element: 'C', pos: pt(1.52, 0, 0) },
  ];
  switch (resName) {
    case 'ALA':
      break;
    case 'SER':
      atoms.push({ name: 'OG', element: 'O', pos: pt(2.42, 0.72, 0.45) });
      break;
    case 'CYS':
      atoms.push({ name: 'SG', element: 'S', pos: pt(2.68, 0.85, 0.45) });
      break;
    case 'THR':
      atoms.push({ name: 'OG1', element: 'O', pos: pt(2.38, 0.78, 0.42) });
      atoms.push({ name: 'CG2', element: 'C', pos: pt(2.38, -0.78, 0.42) });
      break;
    case 'VAL':
      atoms.push({ name: 'CG1', element: 'C', pos: pt(2.42, 0.82, 0.40) });
      atoms.push({ name: 'CG2', element: 'C', pos: pt(2.42, -0.82, 0.40) });
      break;
    case 'ILE':
      atoms.push({ name: 'CG1', element: 'C', pos: pt(2.42, 0.80, 0.35) });
      atoms.push({ name: 'CG2', element: 'C', pos: pt(2.42, -0.82, 0.35) });
      atoms.push({ name: 'CD1', element: 'C', pos: pt(3.55, 1.12, 0.78) });
      break;
    case 'LEU':
      atoms.push({ name: 'CG', element: 'C', pos: pt(2.62, 0.45, 0.30) });
      atoms.push({ name: 'CD1', element: 'C', pos: pt(3.45, 1.25, 0.75) });
      atoms.push({ name: 'CD2', element: 'C', pos: pt(3.45, -0.35, 0.75) });
      break;
    case 'PRO':
      atoms.push({ name: 'CG', element: 'C', pos: pt(2.15, -0.85, 0.25) });
      atoms.push({ name: 'CD', element: 'C', pos: pt(1.25, -1.45, 0.15) });
      break;
    case 'MET':
      atoms.push({ name: 'CG', element: 'C', pos: pt(2.58, 0.45, 0.25) });
      atoms.push({ name: 'SD', element: 'S', pos: pt(3.75, 0.20, 0.85) });
      atoms.push({ name: 'CE', element: 'C', pos: pt(4.65, 0.92, 0.30) });
      break;
    case 'ASP':
      atoms.push({ name: 'CG', element: 'C', pos: pt(2.60, 0.42, 0.22) });
      atoms.push({ name: 'OD1', element: 'O', pos: pt(3.35, 1.10, 0.55) });
      atoms.push({ name: 'OD2', element: 'O', pos: pt(3.25, -0.35, 0.55) });
      break;
    case 'ASN':
      atoms.push({ name: 'CG', element: 'C', pos: pt(2.60, 0.42, 0.22) });
      atoms.push({ name: 'OD1', element: 'O', pos: pt(3.35, 1.10, 0.55) });
      atoms.push({ name: 'ND2', element: 'N', pos: pt(3.25, -0.35, 0.55) });
      break;
    case 'GLU':
      atoms.push({ name: 'CG', element: 'C', pos: pt(2.58, 0.40, 0.22) });
      atoms.push({ name: 'CD', element: 'C', pos: pt(3.68, 0.15, 0.62) });
      atoms.push({ name: 'OE1', element: 'O', pos: pt(4.40, 0.88, 0.85) });
      atoms.push({ name: 'OE2', element: 'O', pos: pt(4.30, -0.68, 0.85) });
      break;
    case 'GLN':
      atoms.push({ name: 'CG', element: 'C', pos: pt(2.58, 0.40, 0.22) });
      atoms.push({ name: 'CD', element: 'C', pos: pt(3.68, 0.15, 0.62) });
      atoms.push({ name: 'OE1', element: 'O', pos: pt(4.40, 0.88, 0.85) });
      atoms.push({ name: 'NE2', element: 'N', pos: pt(4.30, -0.68, 0.85) });
      break;
    case 'LYS':
      atoms.push({ name: 'CG', element: 'C', pos: pt(2.58, 0.35, 0.20) });
      atoms.push({ name: 'CD', element: 'C', pos: pt(3.65, 0.10, 0.55) });
      atoms.push({ name: 'CE', element: 'C', pos: pt(4.72, 0.40, 0.82) });
      atoms.push({ name: 'NZ', element: 'N', pos: pt(5.72, 0.15, 1.10) });
      break;
    case 'ARG':
      atoms.push({ name: 'CG', element: 'C', pos: pt(2.58, 0.35, 0.20) });
      atoms.push({ name: 'CD', element: 'C', pos: pt(3.65, 0.10, 0.52) });
      atoms.push({ name: 'NE', element: 'N', pos: pt(4.65, 0.35, 0.78) });
      atoms.push({ name: 'CZ', element: 'C', pos: pt(5.65, 0.10, 1.05) });
      atoms.push({ name: 'NH1', element: 'N', pos: pt(6.35, 0.85, 1.25) });
      atoms.push({ name: 'NH2', element: 'N', pos: pt(6.25, -0.75, 1.25) });
      break;
    case 'HIS':
      atoms.push({ name: 'CG', element: 'C', pos: pt(2.58, 0.32, 0.18) });
      atoms.push({ name: 'ND1', element: 'N', pos: pt(3.38, 1.05, 0.35) });
      atoms.push({ name: 'CE1', element: 'C', pos: pt(4.42, 0.65, 0.52) });
      atoms.push({ name: 'NE2', element: 'N', pos: pt(4.32, -0.58, 0.48) });
      atoms.push({ name: 'CD2', element: 'C', pos: pt(3.22, -0.78, 0.28) });
      break;
    case 'PHE':
      atoms.push({ name: 'CG', element: 'C', pos: pt(2.58, 0.22, 0.15) });
      atoms.push({ name: 'CD1', element: 'C', pos: pt(3.35, 1.15, 0.32) });
      atoms.push({ name: 'CE1', element: 'C', pos: pt(4.65, 1.15, 0.50) });
      atoms.push({ name: 'CZ', element: 'C', pos: pt(5.28, 0.20, 0.55) });
      atoms.push({ name: 'CE2', element: 'C', pos: pt(4.62, -0.75, 0.42) });
      atoms.push({ name: 'CD2', element: 'C', pos: pt(3.32, -0.75, 0.24) });
      break;
    case 'TYR':
      atoms.push({ name: 'CG', element: 'C', pos: pt(2.58, 0.22, 0.15) });
      atoms.push({ name: 'CD1', element: 'C', pos: pt(3.35, 1.15, 0.32) });
      atoms.push({ name: 'CE1', element: 'C', pos: pt(4.65, 1.15, 0.50) });
      atoms.push({ name: 'CZ', element: 'C', pos: pt(5.28, 0.20, 0.55) });
      atoms.push({ name: 'OH', element: 'O', pos: pt(6.58, 0.20, 0.72) });
      atoms.push({ name: 'CE2', element: 'C', pos: pt(4.62, -0.75, 0.42) });
      atoms.push({ name: 'CD2', element: 'C', pos: pt(3.32, -0.75, 0.24) });
      break;
    case 'TRP':
      atoms.push({ name: 'CG', element: 'C', pos: pt(2.58, 0.25, 0.15) });
      atoms.push({ name: 'CD1', element: 'C', pos: pt(3.35, 1.12, 0.30) });
      atoms.push({ name: 'NE1', element: 'N', pos: pt(4.52, 0.78, 0.48) });
      atoms.push({ name: 'CE2', element: 'C', pos: pt(4.58, -0.45, 0.46) });
      atoms.push({ name: 'CD2', element: 'C', pos: pt(3.38, -0.82, 0.26) });
      atoms.push({ name: 'CZ2', element: 'C', pos: pt(5.65, -1.18, 0.62) });
      atoms.push({ name: 'CH2', element: 'C', pos: pt(5.52, -2.42, 0.58) });
      atoms.push({ name: 'CZ3', element: 'C', pos: pt(4.32, -2.80, 0.40) });
      atoms.push({ name: 'CE3', element: 'C', pos: pt(3.25, -2.02, 0.24) });
      break;
  }
  return atoms;
}

let cachedPreloadedReceptorPdb: string | null = null;

export function buildPreloadedReceptorPdb(): string {
  if (cachedPreloadedReceptorPdb) return cachedPreloadedReceptorPdb;

  const totalRes = MPRO_SEQ_1L.length; // 306
  const caList: Vec3[] = new Array(totalRes);
  const segKind: Array<'helix' | 'sheet' | 'loop'> = new Array(totalRes).fill('loop');

  // 1. Place Cα trace along the 3-domain secondary-structure segments
  for (const seg of MPRO_SEGMENTS) {
    const count = seg.end - seg.start + 1;
    const axis = vNorm(vSub(seg.to, seg.from));
    const refUp: Vec3 = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const perp1 = vNorm(vCross(axis, refUp));
    const perp2 = vNorm(vCross(axis, perp1));

    for (let k = 0; k < count; k++) {
      const resSeq = seg.start + k;
      const t = count > 1 ? k / (count - 1) : 0;
      let base: Vec3;
      if (seg.bulge) {
        const omt = 1 - t;
        base = [
          omt * omt * seg.from[0] + 2 * omt * t * seg.bulge[0] + t * t * seg.to[0],
          omt * omt * seg.from[1] + 2 * omt * t * seg.bulge[1] + t * t * seg.to[1],
          omt * omt * seg.from[2] + 2 * omt * t * seg.bulge[2] + t * t * seg.to[2],
        ];
      } else {
        base = vAdd(seg.from, vScale(vSub(seg.to, seg.from), t));
      }

      let offset: Vec3 = [0, 0, 0];
      if (seg.kind === 'helix') {
        // Right-handed α-helix: 100°/residue, radius 2.25 Å
        const ang = k * ((100 * Math.PI) / 180);
        offset = vAdd(vScale(perp1, Math.cos(ang) * 2.25), vScale(perp2, Math.sin(ang) * 2.25));
      } else if (seg.kind === 'sheet') {
        // Pleated β-strand zig-zag
        const zig = k % 2 === 0 ? 0.65 : -0.65;
        offset = vScale(perp1, zig);
      } else {
        const ang = k * 0.9;
        offset = vAdd(vScale(perp1, Math.sin(ang) * 0.8), vScale(perp2, Math.cos(ang) * 0.6));
      }

      caList[resSeq - 1] = ANCHOR_CA[resSeq] ?? vAdd(base, offset);
      segKind[resSeq - 1] = seg.kind;
    }
  }

  // Keep clear binding cavities around active cleft [10.4, 12.2, 13.8] and null surface site [32.0, 14.0, 30.2]
  const cavityCenter: Vec3 = [10.4, 12.2, 13.8];
  const nullCenter: Vec3 = [32.0, 14.0, 30.2];
  for (let i = 0; i < totalRes; i++) {
    const resSeq = i + 1;
    const isAnchor = Boolean(ANCHOR_CA[resSeq]);
    const minActiveR = isAnchor ? 6.2 : 9.6;
    const deltaAct = vSub(caList[i], cavityCenter);
    const dAct = vLen(deltaAct);
    if (dAct < minActiveR) {
      const pushDir = vNorm(dAct > 0.2 ? deltaAct : [0, -1, 0]);
      caList[i] = vAdd(cavityCenter, vScale(pushDir, minActiveR));
    }

    const minNullR = isAnchor ? 6.6 : 9.4;
    const deltaNull = vSub(caList[i], nullCenter);
    const dNull = vLen(deltaNull);
    if (dNull < minNullR) {
      const pushDir = vNorm(dNull > 0.2 ? deltaNull : [0, -1, 0]);
      caList[i] = vAdd(nullCenter, vScale(pushDir, minNullR));
    }
  }

  const lines: string[] = [];
  lines.push('HEADER    HIDROLASA / PROTEASA PRINCIPAL (TP CATEDRA QUIMICA MEDICINAL FFyB-UBA)');
  lines.push('TITLE     PROTEASA CISTEINICA COMPLETA (306 RES., DOMINIOS I-III) - BOLSILLO CYS145/HIS41');
  lines.push('REMARK  1 MODELO PROTEICO COMPLETO DE 3 DOMINIOS INSPIRADO EN MPRO (6LU7)');
  lines.push('REMARK  2 SITIO CATALITICO: HIS41 / CYS145 · BRAZO OBJETIVO: MET162-HIS163-HIS164-MET165-GLU166-LEU167');
  lines.push('REMARK  3 SITIO CONTROL NULO SUPERFICIAL (DOMINIO III): LYS236-TYR237-VAL247-PRO252');

  // PDB HELIX and SHEET records so 3Dmol renders proper α-helices and β-sheet arrows
  let helixId = 1;
  let sheetId = 1;
  for (const seg of MPRO_SEGMENTS) {
    const sRes = AA1_TO_3[MPRO_SEQ_1L[seg.start - 1]] ?? 'ALA';
    const eRes = AA1_TO_3[MPRO_SEQ_1L[seg.end - 1]] ?? 'ALA';
    const len = seg.end - seg.start + 1;
    if (seg.kind === 'helix') {
      const hNum = String(helixId).padStart(3, ' ');
      const hTag = `H${helixId}`.padStart(3, ' ');
      lines.push(
        `HELIX  ${hNum} ${hTag} ${sRes} A ${String(seg.start).padStart(4, ' ')}  ${eRes} A ${String(
          seg.end
        ).padStart(4, ' ')}  1                                  ${String(len).padStart(5, ' ')}`
      );
      helixId++;
    } else if (seg.kind === 'sheet') {
      const sTag = `S${sheetId}`.padStart(3, ' ');
      lines.push(
        `SHEET  ${String(1).padStart(3, ' ')} ${sTag} 1 ${sRes} A${String(seg.start).padStart(4, ' ')}  ${eRes} A${String(
          seg.end
        ).padStart(4, ' ')}  0`
      );
      sheetId++;
    }
  }

  // 2. Emit full peptide backbone (N, CA, C, O) + sidechains for all 306 residues
  let serial = 1;
  const emitAtom = (name: string, resName: string, resSeq: number, pos: Vec3, elem: string, bFactor: number) => {
    const aName = name.length >= 4 ? name.slice(0, 4) : ` ${name}`.padEnd(4, ' ');
    lines.push(
      `ATOM  ${String(serial++).padStart(5, ' ')} ${aName} ${resName} A${String(resSeq).padStart(4, ' ')}    ${pos[0]
        .toFixed(3)
        .padStart(8, ' ')}${pos[1].toFixed(3).padStart(8, ' ')}${pos[2]
        .toFixed(3)
        .padStart(8, ' ')}  1.00 ${bFactor.toFixed(2).padStart(5, ' ')}          ${elem.padStart(2, ' ')}`
    );
  };

  for (let i = 0; i < totalRes; i++) {
    const resSeq = i + 1;
    const resName = AA1_TO_3[MPRO_SEQ_1L[i]] ?? 'ALA';
    const ca = caList[i];
    const prevCa = i > 0 ? caList[i - 1] : vSub(ca, vSub(caList[1], ca));
    const nextCa = i < totalRes - 1 ? caList[i + 1] : vAdd(ca, vSub(ca, caList[i - 1]));

    const dirPrev = vNorm(vSub(prevCa, ca));
    const dirNext = vNorm(vSub(nextCa, ca));
    const tangent = vNorm(vSub(dirNext, dirPrev));
    let normal = vCross(dirPrev, dirNext);
    if (vLen(normal) < 1e-4) {
      normal = vCross(tangent, Math.abs(tangent[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
    }
    normal = vNorm(normal);
    const binormal = vNorm(vCross(tangent, normal));

    // Peptide plane geometry: N (1.38 Å toward prev), C (1.44 Å toward next), O (1.18 Å perpendicular)
    const posN = vAdd(ca, vAdd(vScale(dirPrev, 1.38), vScale(binormal, 0.45)));
    const posC = vAdd(ca, vAdd(vScale(dirNext, 1.44), vScale(binormal, -0.45)));
    const oSign = segKind[i] === 'sheet' && i % 2 === 1 ? -1 : 1;
    const posO = vAdd(posC, vAdd(vScale(normal, 1.18 * oSign), vScale(binormal, -0.35)));

    emitAtom('N', resName, resSeq, posN, 'N', 21.0);
    emitAtom('CA', resName, resSeq, ca, 'C', 20.0);
    emitAtom('C', resName, resSeq, posC, 'C', 21.0);
    emitAtom('O', resName, resSeq, posO, 'O', 22.5);

    // Sidechain direction: keep cleft & null-site core free of steric clashes while lining the walls
    let scU = vNorm(vSub(vScale(vAdd(dirPrev, dirNext), -1), vScale(normal, 0.35)));
    if (vLen(scU) < 0.2) scU = normal;

    const dToAct = vLen(vSub(ca, cavityCenter));
    const dToNull = vLen(vSub(ca, nullCenter));
    if (dToAct < 12.5) {
      const awayAct = vNorm(vSub(ca, cavityCenter));
      // Line the pocket rim tangentially for key catalytic/arm residues; point non-pocket residues away
      if (resSeq === 145 || resSeq === 41 || (resSeq >= 162 && resSeq <= 167)) {
        const tang = vNorm(vSub(tangent, vScale(awayAct, vDot(tangent, awayAct))));
        scU = vNorm(vAdd(vScale(tang, 0.78), vScale(awayAct, 0.62)));
      } else if (vDot(scU, awayAct) < 0.35) {
        scU = awayAct;
      }
    } else if (dToNull < 12.5) {
      const awayNull = vNorm(vSub(ca, nullCenter));
      if (vDot(scU, awayNull) < 0.45) {
        scU = awayNull;
      }
    }

    // Orthonormalize (scU, scV, scW)
    let scV = vSub(tangent, vScale(scU, vDot(tangent, scU)));
    if (vLen(scV) < 1e-3) {
      const fallback: Vec3 = Math.abs(scU[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      scV = vSub(fallback, vScale(scU, vDot(fallback, scU)));
    }
    scV = vNorm(scV);
    const scW = vNorm(vCross(scU, scV));

    const scAtoms = buildSidechainAtoms(resName, ca, scU, scV, scW);
    for (const sa of scAtoms) {
      emitAtom(sa.name, resName, resSeq, sa.pos, sa.element, 24.5);
    }
  }

  lines.push('TER');
  lines.push('END');
  cachedPreloadedReceptorPdb = lines.join('\n') + '\n';
  return cachedPreloadedReceptorPdb;
}

export const ACTIVE_BOX_PRELOAD: DockingBox = {
  name: 'Sitio activo catalítico + S1/S2',
  role: 'sitio_activo',
  center: [10.4, 12.2, 13.8],
  size: [14.0, 14.0, 14.0],
  description: 'Caja centrada en Cys145/His41/His163 con margen hacia el brazo 162–167 (Met165–Glu166–Leu167).',
};

export const NULL_BOX_PRELOAD: DockingBox = {
  name: 'Sitio señuelo superficial (control nulo)',
  role: 'control_nulo',
  center: [32.0, 14.0, 30.2],
  size: [14.0, 14.0, 14.0],
  description: 'Caja de control nulo sobre superficie expuesta (Lys236–Pro252), separada >26 Å del sitio activo.',
};

export const BASE_LIGAND_SMILES = 'O=C(Nc1ccc(F)cc1)c1ccnc2ccccc12';

export async function createHelpManualFile(now = new Date().toISOString()): Promise<WorkspaceFile> {
  const htmlText = buildStandaloneHelpHtml();
  const bytes = textToBytes(htmlText);
  const sha256 = await computeSha256(bytes);
  const audit = auditFileContent(HELP_MANUAL_FILENAME, 'help_manual', bytes, []);
  return {
    id: 'f_manual_ayuda_chm',
    name: HELP_MANUAL_FILENAME,
    kind: 'help_manual',
    bytes,
    byteLength: bytes.byteLength,
    sha256,
    createdAt: now,
    version: 1,
    origin: { type: 'preloaded', parentFileIds: [] },
    audit,
    selectedForContext: true,
  };
}

export async function createCriteriaTomlFile(
  tomlText = DEFAULT_CRITERIA_TOML,
  now = new Date().toISOString()
): Promise<WorkspaceFile> {
  const bytes = textToBytes(tomlText);
  const sha256 = await computeSha256(bytes);
  const audit = auditFileContent(DEFAULT_CRITERIA_FILENAME, 'criteria', bytes, []);
  return {
    id: 'f_criterios_campana_toml',
    name: DEFAULT_CRITERIA_FILENAME,
    kind: 'criteria',
    bytes,
    byteLength: bytes.byteLength,
    sha256,
    createdAt: now,
    version: 1,
    origin: { type: 'preloaded', parentFileIds: [] },
    audit,
    selectedForContext: true,
  };
}

export async function createPreloadedTpCampaign(): Promise<Campaign> {
  const now = new Date().toISOString();
  const refBoxes: DockingBox[] = [ACTIVE_BOX_PRELOAD, NULL_BOX_PRELOAD];

  const makeFile = async (
    id: string,
    name: string,
    kind: WorkspaceFile['kind'],
    text: string,
    origin: WorkspaceFile['origin'],
    selectedForContext: boolean
  ): Promise<WorkspaceFile> => {
    const bytes = textToBytes(text);
    const sha256 = await computeSha256(bytes);
    const audit = auditFileContent(name, kind, bytes, refBoxes);
    return {
      id,
      name,
      kind,
      bytes,
      byteLength: bytes.byteLength,
      sha256,
      createdAt: now,
      version: 1,
      origin,
      audit,
      selectedForContext,
    };
  };

  const receptorText = buildPreloadedReceptorPdb();
  const receptorFile = await makeFile(
    'f_receptor_mpro',
    'receptor_mpro_sitio.pdb',
    'pdb',
    receptorText,
    { type: 'preloaded', parentFileIds: [] },
    true
  );

  const smiText = `${BASE_LIGAND_SMILES}\tquinolina_carboxamida_base\n# Ligando de partida TP Cátedra Química Medicinal (FFyB-UBA)\n# Objetivo: evaluar afinidad catalítica y alcance hacia el brazo 162-167 (Met165-Glu166-Leu167)\n`;
  const smiFile = await makeFile(
    'f_ligando_base_smi',
    'ligando_base_tp.smi',
    'smiles',
    smiText,
    { type: 'preloaded', parentFileIds: [] },
    true
  );

  const activeBoxFile = await makeFile(
    'f_caja_activo',
    'caja_sitio_activo.json',
    'box',
    JSON.stringify(ACTIVE_BOX_PRELOAD, null, 2) + '\n',
    { type: 'preloaded', parentFileIds: ['f_receptor_mpro'] },
    true
  );

  const nullBoxFile = await makeFile(
    'f_caja_nulo',
    'caja_control_nulo.json',
    'box',
    JSON.stringify(NULL_BOX_PRELOAD, null, 2) + '\n',
    { type: 'preloaded', parentFileIds: ['f_receptor_mpro'] },
    true
  );

  const baseProtonation = {
    ph: 7.4,
    groupsDetected: [],
    decisions: {},
    appliedToSeries: false,
    declared: true,
    declaredAt: now,
  };
  const prepBase = await preparePdbqtFromLigand(BASE_LIGAND_SMILES, 'ligando_base_tp', baseProtonation);
  const pdbqtFile = await makeFile(
    'f_ligando_pdbqt',
    'ligando_base.pdbqt',
    'pdbqt',
    prepBase.pdbqtText,
    {
      type: 'generated',
      toolId: 'prepare_pdbqt',
      toolLabel: 'Preparar para docking',
      parentFileIds: ['f_ligando_base_smi'],
      promptUsed: 'Preparar ligando_base_tp.smi en formato PDBQT con las cargas parciales que percibe Open Babel y árbol de torsiones.',
    },
    true
  );
  pdbqtFile.interlockMetadata = { protonation: baseProtonation };
  pdbqtFile.lineageNotes = ['Interlock #1: pH 7,4 verificado — sin grupos ionizables detectados en quinolina-carboxamida.'];

  const activeDock = runLocalDocking({
    ligandName: 'ligando_base.pdbqt',
    ligandText: prepBase.pdbqtText,
    ligandKind: 'pdbqt',
    receptorText,
    box: ACTIVE_BOX_PRELOAD,
    exhaustiveness: 8,
  });

  const activeDlgFile = await makeFile(
    'f_dock_activo',
    'docking_sitio_activo.dlg',
    'dlg',
    activeDock.dlgText,
    {
      type: 'generated',
      toolId: 'docking',
      toolLabel: 'Dockear',
      parentFileIds: ['f_ligando_pdbqt', 'f_receptor_mpro', 'f_caja_activo'],
      promptUsed: 'Correr docking de ligando_base.pdbqt en receptor_mpro_sitio.pdb dentro de caja_sitio_activo.json.',
    },
    true
  );

  const nullDock = runLocalDocking({
    ligandName: 'ligando_base.pdbqt',
    ligandText: prepBase.pdbqtText,
    ligandKind: 'pdbqt',
    receptorText,
    box: NULL_BOX_PRELOAD,
    exhaustiveness: 8,
  });

  const nullDlgFile = await makeFile(
    'f_dock_nulo',
    'docking_control_nulo.dlg',
    'dlg',
    nullDock.dlgText,
    {
      type: 'generated',
      toolId: 'docking',
      toolLabel: 'Dockear',
      parentFileIds: ['f_ligando_pdbqt', 'f_receptor_mpro', 'f_caja_nulo'],
      promptUsed: 'Correr docking control nulo en caja_control_nulo.json para medir margen real contra fondo inespecífico.',
    },
    true
  );

  // Ejemplo del auditor (§5): el nombre dice Gasteiger y la cabecera declara Mulliken (la cabecera real
  // del archivo base dice Gasteiger, con la salvedad de iones de `PDBQT_CHARGE_MODEL_DESCRIPCION`).
  // DATO DE DEMOSTRACIÓN con la etiqueta deliberadamente MAL puesta: se parte del PDBQT
  // real del ligando base y sólo se reescribe la línea REMARK CHARGE_MODEL. Las cargas
  // del cuerpo NO son Mulliken; el archivo existe para mostrar que el auditor lee el
  // contenido y no se fía del nombre. Ya no hay un motor «Mulliken» en la app.
  const LINEA_CARGAS_REAL = `REMARK  CHARGE_MODEL: ${PDBQT_CHARGE_MODEL}`;
  if (!prepBase.pdbqtText.includes(LINEA_CARGAS_REAL)) {
    throw new Error('El PDBQT del ligando base no trae la línea CHARGE_MODEL esperada: no se puede armar el ejemplo de etiqueta errónea.');
  }
  const bogusMulliken = {
    pdbqtText: prepBase.pdbqtText.replace(LINEA_CARGAS_REAL, 'REMARK  CHARGE_MODEL: Mulliken'),
  };
  const auditDemoFile = await makeFile(
    'f_audit_discrepancia',
    'ejemplo_gasteiger_etiqueta_erronea.pdbqt',
    'pdbqt',
    bogusMulliken.pdbqtText,
    { type: 'uploaded', parentFileIds: [] },
    false
  );

  const helpManualFile = await createHelpManualFile(now);
  const criteriaCreatedAt = new Date(Date.parse(now) - 1000).toISOString();
  const criteriaTomlFile = await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, criteriaCreatedAt);

  const files = [
    criteriaTomlFile,
    receptorFile,
    smiFile,
    activeBoxFile,
    nullBoxFile,
    pdbqtFile,
    activeDlgFile,
    nullDlgFile,
    auditDemoFile,
    helpManualFile,
  ];

  // Re-audit with all boxes available
  const boxes = extractReferenceBoxes(files);
  for (const f of files) {
    f.audit = auditFileContent(f.name, f.kind, f.bytes, boxes);
  }

  return {
    id: 'camp_tp_ffyb_mpro',
    name: 'TP Cátedra — Mpro y brazo 162–167',
    description:
      'Campaña precargada del Trabajo Práctico de Química Medicinal (FFyB-UBA): bolsillo catalítico Cys145/His41, brazo 162–167 (Met165–Glu166–Leu167), ligando quinolina-carboxamida y control nulo.',
    createdAt: now,
    updatedAt: now,
    catalyticResidue: {
      resName: 'CYS',
      resSeq: 145,
      chain: 'A',
      atomName: 'SG',
      declaredAt: now,
    },
    mdDeltaThreshold: -1.0,
    files,
    messages: [
      {
        id: 'msg_welcome_1',
        role: 'assistant',
        content:
          `Campaña del Trabajo Práctico cargada con trazabilidad SHA-256 activa. Tenés seleccionadas **7 fuentes** (receptor, ligando SMILES, cajas de sitio activo y control nulo, PDBQT y ambos \`.dlg\`).\n\n` +
          `Probá preguntarme cosas concretas como:\n` +
          `• **«¿Cuál es el clogP y TPSA de ligando_base_tp.smi?»** (corro la herramienta local antes de responder)\n` +
          `• **«¿Qué le falta a esta molécula para llegar al brazo 162–167?»** (analizo pose, interacciones y mapa de contactos)\n` +
          `• **«Compará el docking del sitio activo contra el control nulo»**\n\n` +
          `Además dejé desmarcado \`ejemplo_gasteiger_etiqueta_erronea.pdbqt\` para que puedas inspeccionar cómo el auditor por contenido detecta cargas Mulliken dentro de un archivo etiquetado como Gasteiger.`,
        createdAt: now,
        contextFileIds: files.filter((f) => f.selectedForContext).map((f) => f.id),
        contextFileNames: files.filter((f) => f.selectedForContext).map((f) => f.name),
      },
    ],
  };
}

export const TOOL_CATALOG: ToolDefinition[] = [
  // === QUÍMICA COMPUTACIONAL (§4.2 + §4.3 + externos §7) ===
  {
    id: 'draw_smiles',
    name: 'Dibujar / pegar SMILES',
    shortDesc: 'Estructura 2D interactiva y archivo .smi trazado',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Construir o pegar un SMILES válido para el ligando de estudio, verificar valencias con OpenChemLib, generar la representación 2D y guardarlo como archivo .smi en el árbol.',
    outputHint: 'nuevo_ligando.smi',
  },
  {
    id: 'geometry_3d',
    name: 'Geometría 3D',
    shortDesc: 'Confórmero relajado (MMFF94) en formato .mol',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Generar un confórmero 3D relajado con campo de fuerzas MMFF94 a partir del ligando seleccionado, verificando longitudes de enlace y choques estéricos.',
    outputHint: '*_conf3d.mol',
  },
  {
    id: 'minimize',
    name: 'Minimizar',
    shortDesc: 'Geometría optimizada con registro de ΔE y RMSD',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Optimizar la geometría 3D del ligando seleccionado con MMFF94 (OpenChemLib) y registrar energía inicial, final, ΔE y desplazamiento RMSD.',
    outputHint: '*_minimizado.mol',
  },
  {
    id: 'electronic',
    name: 'Energías electrónicas',
    shortDesc: 'HOMO, LUMO, gap y momento dipolar',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Calcular niveles de orbitales frontera (HOMO, LUMO, gap HOMO-LUMO), dureza química y momento dipolar 3D para evaluar reactividad y polaridad del ligando.',
    outputHint: '*_electronica.json',
  },
  {
    id: 'descriptors',
    name: 'Descriptores',
    shortDesc: 'Masa, clogP, TPSA, refractividad y Lipinski',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Calcular descriptores fisicoquímicos exactos (masa molecular, cLogP, TPSA, refractividad molar, HBD, HBA, enlaces rotables y criterio de Lipinski) sin estimaciones de memoria.',
    outputHint: '*_descriptores.json',
  },
  {
    id: 'prepare_pdbqt',
    name: 'Preparar para docking',
    shortDesc: 'PDBQT con protonación verificada, cargas y torsiones',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Convertir el ligando a formato PDBQT verificando grupos ionizables al pH de trabajo (Interlock #1), asignando cargas parciales declaradas en cabecera REMARK CHARGE_MODEL y árbol de torsiones activas.',
    outputHint: '*_gasteiger.pdbqt',
  },
  {
    id: 'define_box',
    name: 'Definir caja',
    shortDesc: 'Caja sobre receptor con chequeo de sitio catalítico',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Definir una caja de docking (sitio activo o control nulo) sobre el receptor seleccionado, declarando el residuo catalítico y midiendo distancia a cualquier ligando HETATM co-cristalizado (Interlock #3).',
    outputHint: 'caja_*.json',
  },
  {
    id: 'docking',
    name: 'Dockear',
    shortDesc: 'Poses y energías (scoring Vina local) → .dlg',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Ejecutar docking molecular del ligando preparado contra el receptor dentro de la caja seleccionada, registrando centro y dimensiones de caja en la cabecera del archivo .dlg resultante.',
    outputHint: 'docking_*.dlg',
    disabledReason: DOCKING_DESHABILITADO_MOTIVO,
  },
  {
    id: 'rank_ligands',
    name: 'Rankear ligandos',
    shortDesc: 'Tabla ΔG + LE, Spearman ρ por tamaño y control nulo',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Generar el ranking de todos los archivos .dlg del sitio activo con eficiencia de ligando (LE = ΔG / HA), correlación de Spearman ρ(ΔG, HA) (Interlock #6) y verificación de caja nula (Interlock #7).',
    outputHint: 'ranking_ligandos.json',
  },
  {
    id: 'read_results',
    name: 'Leer resultados',
    shortDesc: 'Clusters por RMSD, poblaciones y pose elegida',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Analizar el archivo .dlg seleccionado: agrupar poses por RMSD ≤ 1.0 Å (usando RMSD TABLE si ya está a ≤ 1.0 Å, o reagrupando a 1.0 Å si el .dlg usó 2.0 Å), calcular poblaciones de cada cluster y elegir el cluster de menor energía con población ≥ 10%.',
    outputHint: '*_clusters.json',
  },
  {
    id: 'interactions',
    name: 'Ver interacciones',
    shortDesc: 'Puentes de H, hidrofóbicos, π–π, halógenos y salinos',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Detectar todas las interacciones no covalentes (puentes de hidrógeno, contactos hidrofóbicos, apilamientos π–π, enlaces de halógeno y puentes salinos) entre la pose elegida y el receptor, resaltando el brazo 162–167.',
    outputHint: '*_interacciones.json',
  },
  {
    id: 'contact_map',
    name: 'Mapa de contactos',
    shortDesc: 'Matriz átomo del ligando × residuo del receptor',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Construir la matriz de contactos ligando × residuo con distancias mínimas en Å y medir explícitamente la distancia faltante hasta el brazo 162–167 (Met162–Leu167).',
    outputHint: '*_mapa_contactos.json',
  },
  {
    id: 'view_site',
    name: 'Ver el sitio',
    shortDesc: 'Visor 3D interactivo con receptor y poses superpuestas',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Abrir la vista 3D del sitio activo mostrando los residuos del bolsillo, el brazo 162–167 destacado, la pose elegida del ligando y las líneas de interacción geométrica.',
    outputHint: 'Vista 3D interactiva',
  },
  {
    id: 'view_boxes',
    name: 'Ver las cajas',
    shortDesc: 'Dónde cae cada caja (activo y nulo) sobre el receptor',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Superponer en el visor 3D las cajas de docking del sitio activo y del control nulo sobre la estructura del receptor para verificar separación espacial.',
    outputHint: 'Vista 3D de cajas',
  },
  {
    id: 'compare_null',
    name: 'Comparar con el control nulo',
    shortDesc: 'Auditoría por contenido y margen real ΔΔG',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Auditar los centros de caja internos de ambos archivos .dlg (sin confiar en sus nombres), calcular ΔΔG frente al sitio señuelo y emitir veredicto triestado (Acepta / Rechaza / No verificable acá).',
    outputHint: 'comparacion_control_nulo.json',
  },
  {
    id: 'propose_modifications',
    name: 'Proponer modificaciones',
    shortDesc: 'Análogos con justificación estructural y riesgo de pérdida',
    category: 'chemistry',
    executionMode: 'hybrid_design',
    defaultPrompt:
      'A partir del ligando base, su pose elegida, las interacciones detectadas y el mapa de contactos, proponer 3 análogos sintéticamente accesibles orientados a ganar contactos productivos con el brazo 162–167 (especialmente Glu166 / Met165 / Leu167). Para cada análogo especificar SMILES válido, vector de modificación, residuo y contacto buscado, y qué contacto o propiedad fisicoquímica se arriesga a perder.',
    outputHint: 'propuesta_analogos.json',
  },
  {
    id: 'external_md',
    name: 'Dinámica molecular (externo)',
    shortDesc: 'Orquestar encargo externo — no corre en navegador',
    category: 'chemistry',
    executionMode: 'external_orchestration',
    defaultPrompt:
      'Preparar paquete reproducible de entrada para dinámica molecular (GROMACS / OpenMM, 100 ns en agua explícita TIP3P) a partir del complejo receptor + pose elegida, con hashes SHA-256 de las entradas para reimportar la trayectoria con procedencia intacta.',
    outputHint: 'encargo_dm_externo.json',
  },
  {
    id: 'external_mmgbsa',
    name: 'MM-GBSA (externo)',
    shortDesc: 'Orquestar cálculo externo — no corre en navegador',
    category: 'chemistry',
    executionMode: 'external_orchestration',
    defaultPrompt:
      'Generar especificación de encargo externo para cálculo de energía libre de unión por MM-GBSA sobre frames de trayectoria, marcando la verificación local como «No verificable acá» hasta importar el archivo de resultados externo.',
    outputHint: 'encargo_mmgbsa_externo.json',
  },

  // === HERRAMIENTAS DE CUADERNO (§4.1 — sin resumen en audio) ===
  {
    id: 'notebook_summary',
    name: 'Resumen',
    shortDesc: 'Síntesis ejecutiva con citas clicables de las fuentes',
    category: 'notebook',
    executionMode: 'ai_agent',
    defaultPrompt:
      'Elaborar una síntesis ejecutiva de las fuentes seleccionadas en el árbol: estado del ligando, afinidad y población de clusters, interacciones confirmadas, margen contra control nulo y próximos pasos experimentales/computacionales. Citar cada cifra con la sintaxis de procedencia.',
    outputHint: 'resumen_campana.md',
  },
  {
    id: 'notebook_report',
    name: 'Informe',
    shortDesc: 'Documento técnico largo del TP con trazabilidad completa',
    category: 'notebook',
    executionMode: 'ai_agent',
    defaultPrompt:
      'Redactar un informe completo de trabajo práctico de Química Medicinal (Introducción estructural, Metodología reproducible, Resultados de descriptores/docking/clusters, Análisis de interacciones y brazo 162–167, Validación con control nulo y Conclusiones). Cada número debe citar su archivo y línea exacta.',
    outputHint: 'informe_tp_completo.md',
  },
  {
    id: 'notebook_study_guide',
    name: 'Guía de estudio',
    shortDesc: 'Preguntas y respuestas para la cátedra basadas en tus datos',
    category: 'notebook',
    executionMode: 'ai_agent',
    defaultPrompt:
      'Crear una guía de estudio para alumnos de la Cátedra de Química Medicinal (FFyB-UBA) con 8 preguntas conceptuales y prácticas directamente ancladas en los archivos seleccionados (importancia de población de cluster, por qué se requiere control nulo, cómo detectar discrepancias de carga/caja y qué dicta la geometría hacia el brazo 162–167), incluyendo respuestas modelo con citas.',
    outputHint: 'guia_estudio_catedra.md',
  },
  {
    id: 'notebook_timeline',
    name: 'Línea de tiempo',
    shortDesc: 'Cronología auditable de pasos, versiones y hashes',
    category: 'notebook',
    executionMode: 'ai_agent',
    defaultPrompt:
      'Construir la línea de tiempo cronológica de todo lo hecho en esta campaña a partir de los archivos seleccionados, detallando para cada hito el archivo de entrada, la herramienta aplicada, el artefacto generado, su veredicto de auditoría y qué decisión habilitó.',
    outputHint: 'linea_de_tiempo.md',
  },
  {
    id: 'notebook_mindmap',
    name: 'Mapa mental',
    shortDesc: 'Relaciones visuales interactivas entre conceptos y archivos',
    category: 'notebook',
    executionMode: 'ai_agent',
    defaultPrompt:
      'Extraer las relaciones clave entre receptor, bolsillo/brazo 162–167, ligando, descriptores, poses de docking, interacciones, auditoría de control nulo y modificaciones propuestas en un mapa mental estructurado con referencia a cada archivo fuente.',
    outputHint: 'mapa_mental.json',
  },
  {
    id: 'notebook_faq',
    name: 'Preguntas frecuentes',
    shortDesc: 'Dudas críticas que los archivos de la campaña contestan',
    category: 'notebook',
    executionMode: 'ai_agent',
    defaultPrompt:
      'Compilar las preguntas frecuentes críticas que un revisor o docente haría sobre esta campaña (validez del control nulo, convergencia de clusters, discrepancias de archivos, propiedades tipo fármaco y viabilidad de análogos) respondiendo estrictamente con evidencia citada de las fuentes seleccionadas o indicando «No verificable acá» si falta un dato.',
    outputHint: 'preguntas_frecuentes.md',
  },
];
