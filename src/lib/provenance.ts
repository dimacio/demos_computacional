import { AuditReport, DockingBox, FileKind, ProvenanceNumber, Verdict, WorkspaceFile } from '../types/workspace';
import { parseCriteriaToml } from './criteria';
import { buildHelpPlainTextForRag } from '../data/helpManual';
import { detectIonizableGroups, extractProtonationFromPdbqt } from './interlocks';

const textDecoder = new TextDecoder('utf-8', { fatal: false });
const textEncoder = new TextEncoder();

export function bytesToText(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}

export function textToBytes(text: string): Uint8Array {
  return textEncoder.encode(text);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// Pure-JS SHA-256 fallback so hashing works even if crypto.subtle is unavailable
function sha256Fallback(data: Uint8Array): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);

  const W = new Uint32Array(64);
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      W[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(7, W[i - 15]) ^ rotr(18, W[i - 15]) ^ (W[i - 15] >>> 3);
      const s1 = rotr(17, W[i - 2]) ^ rotr(19, W[i - 2]) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H)
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeSha256(bytes: Uint8Array): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below
  }
  return sha256Fallback(bytes);
}

/**
 * Strict constructor enforcing §5:
 * No numerical result can be emitted without value, expression, source file, and SHA-256 hash.
 */
export function createProvenanceNumber(params: {
  value: number;
  decimals?: number;
  unit: string;
  expression: string;
  fileId: string;
  fileName: string;
  sha256: string;
  lineNumber: number;
  verdict?: Verdict;
}): ProvenanceNumber {
  if (!params.fileId || !params.fileName || !params.sha256 || !params.expression) {
    throw new Error('Violación de contrato de procedencia: toda cifra exige valor, expresión, archivo y hash SHA-256.');
  }
  const decimals = params.decimals ?? 2;
  const formatted = Number.isFinite(params.value) ? params.value.toFixed(decimals) : 'N/D';
  return {
    value: params.value,
    formatted,
    unit: params.unit,
    expression: params.expression,
    fileId: params.fileId,
    fileName: params.fileName,
    sha256: params.sha256,
    lineNumber: Math.max(1, params.lineNumber),
    verdict: params.verdict ?? 'acepta',
  };
}

export function extractBoxCenterFromText(text: string): {
  center?: [number, number, number];
  size?: [number, number, number];
} {
  const lines = text.split(/\r?\n/);
  let center: [number, number, number] | undefined;
  let size: [number, number, number] | undefined;

  const extractThreeNums = (s: string): [number, number, number] | undefined => {
    const nums = s.match(/[+-]?\d+(?:\.\d+)?/g);
    if (nums && nums.length >= 3) {
      const a = parseFloat(nums[0]);
      const b = parseFloat(nums[1]);
      const c = parseFloat(nums[2]);
      if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c)) {
        return [a, b, c];
      }
    }
    return undefined;
  };

  // Pass 1: Look line-by-line for explicit box center declarations in headers
  // Supports AutoDock-GPU ("Grid center : (x, y, z)", "Grid center (x,y,z): x, y, z", "DPF> gridcenter x y z"),
  // Vina ("REMARK BOX_CENTER: x, y, z"), and AutoDock .fld echo ("center x y z")
  for (const line of lines) {
    if (/BOX_CENTER/i.test(line)) {
      const after = line.replace(/^.*BOX_CENTER\s*[:=]?\s*/i, '');
      const parsed = extractThreeNums(after);
      if (parsed) {
        center = parsed;
        break;
      }
    }
    if (/grid\s*center/i.test(line)) {
      // Strip everything up to and including "Grid center", optional "(xyz)"/"(x, y, z)", optional "x, y, z", and ":" / "="
      const after = line.replace(/^.*grid\s*center(?:\s*\([^)]*\))?(?:\s*[xyzXYZ,\s]+)?\s*[:=]?\s*/i, '');
      const parsed = extractThreeNums(after);
      if (parsed) {
        center = parsed;
        break;
      }
    }
  }

  // Pass 2: Fallback for .fld "center x y z" or Vina "center_x / center_y / center_z"
  if (!center) {
    for (const line of lines) {
      const fldCenter = line.match(
        /^\s*(?:DPF>\s*)?center\s+([+-]?\d+(?:\.\d+)?)[\s,]+([+-]?\d+(?:\.\d+)?)[\s,]+([+-]?\d+(?:\.\d+)?)/i
      );
      if (fldCenter) {
        center = [parseFloat(fldCenter[1]), parseFloat(fldCenter[2]), parseFloat(fldCenter[3])];
        break;
      }
    }
  }

  if (!center) {
    const cx = text.match(/center_x\s*[:=]\s*([+-]?\d+(?:\.\d+)?)/i);
    const cy = text.match(/center_y\s*[:=]\s*([+-]?\d+(?:\.\d+)?)/i);
    const cz = text.match(/center_z\s*[:=]\s*([+-]?\d+(?:\.\d+)?)/i);
    if (cx && cy && cz) {
      center = [parseFloat(cx[1]), parseFloat(cy[1]), parseFloat(cz[1])];
    }
  }

  // Extract box size (BOX_SIZE, Grid points * Grid spacing, npts * spacing, or size_x/y/z)
  const remarkSize = text.match(
    /BOX_SIZE\s*[:=]\s*([+-]?\d+(?:\.\d+)?)[\s,]+([+-]?\d+(?:\.\d+)?)[\s,]+([+-]?\d+(?:\.\d+)?)/i
  );
  if (remarkSize) {
    size = [parseFloat(remarkSize[1]), parseFloat(remarkSize[2]), parseFloat(remarkSize[3])];
  } else {
    let nptsTuple: [number, number, number] | undefined;
    let spacingVal = 0.375;

    for (const line of lines) {
      if (/(?:^|\s)(?:DPF>\s*)?npts\b|grid\s+points/i.test(line)) {
        const after = line.replace(/^.*(?:npts|grid\s+points)(?:\s*[^:=]*[:=])?\s*/i, '');
        const parsed = extractThreeNums(after);
        if (parsed && parsed[0] > 0 && parsed[1] > 0 && parsed[2] > 0) {
          nptsTuple = parsed;
        }
      }
      const spMatch = line.match(/(?:grid\s+spacing|(?:DPF>\s*)?spacing)\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
      if (spMatch) {
        const sp = parseFloat(spMatch[1]);
        if (Number.isFinite(sp) && sp > 0) spacingVal = sp;
      }
    }

    if (nptsTuple) {
      size = [
        Number((nptsTuple[0] * spacingVal).toFixed(2)),
        Number((nptsTuple[1] * spacingVal).toFixed(2)),
        Number((nptsTuple[2] * spacingVal).toFixed(2)),
      ];
    } else {
      const sx = text.match(/size_x\s*[:=]\s*([+-]?\d+(?:\.\d+)?)/i);
      const sy = text.match(/size_y\s*[:=]\s*([+-]?\d+(?:\.\d+)?)/i);
      const sz = text.match(/size_z\s*[:=]\s*([+-]?\d+(?:\.\d+)?)/i);
      if (sx && sy && sz) {
        size = [parseFloat(sx[1]), parseFloat(sy[1]), parseFloat(sz[1])];
      }
    }
  }

  return { center, size };
}

export function detectDlgFormatFromText(text: string): 'autodock_gpu' | 'vina' | 'unknown' {
  const hasDockedEnergy = /DOCKED:\s*USER\s+Estimated\s+Free\s+Energy\s+of\s+Binding\s*=/i.test(text);
  const hasDockedAtom = /^DOCKED:\s*(?:ATOM|HETATM)\s+/m.test(text);
  const hasRmsdTable = /RMSD\s+TABLE/i.test(text);
  if (hasDockedEnergy || hasDockedAtom || (hasRmsdTable && /DOCKED:/i.test(text))) {
    return 'autodock_gpu';
  }

  const hasVinaResult = /VINA\s+RESULT:/i.test(text);
  const hasVinaModel = /^MODEL\s+\d+/m.test(text) && /^(?:ATOM|HETATM)\s+/m.test(text);
  if (hasVinaResult || hasVinaModel) {
    return 'vina';
  }

  return 'unknown';
}

function comaDecimal(n: number): string {
  const t = Math.abs(n).toFixed(3).replace('.', ',').replace(/0+$/, '').replace(/,$/, '');
  return n < 0 ? `−${t}` : t;
}

/** Texto de la discrepancia del Interlock #1 (protonación declarada vs. carga de Open Babel). */
export function mensajeDiscrepanciaProtonacion(ph: number, cargaImplicada: number, cargaOpenBabel: number): string {
  return (
    `Discrepancia de protonación (Interlock #1): el estado declarado a pH ${ph.toFixed(1)} implica carga total ${comaDecimal(cargaImplicada)}, ` +
    `pero Open Babel produjo ${comaDecimal(cargaOpenBabel)} a ese pH. No se corrigió ninguno de los dos valores.`
  );
}

/**
 * Lee `REMARK PROTONATION_CHARGE_CHECK` (lo escribe el Interlock #1 al crear el
 * PDBQT) para que el resultado del chequeo se derive del contenido y sobreviva a
 * cualquier re-auditoría.
 */
export function extractProtonationChargeCheck(
  text: string
):
  | { estado: 'discrepancia'; ph: number; cargaImplicada: number; cargaOpenBabel: number }
  | { estado: 'no_comparable'; motivo: string }
  | undefined {
  const m = text.match(/^REMARK\s+PROTONATION_CHARGE_CHECK\s*[:=]\s*(.+)$/m);
  if (!m) return undefined;
  const linea = m[1].trim();
  const d = linea.match(/^discrepancia\s+ph=(\S+)\s+carga_implicada=(\S+)\s+carga_openbabel=(\S+)/);
  if (d) {
    const [ph, imp, ob] = [Number(d[1]), Number(d[2]), Number(d[3])];
    if ([ph, imp, ob].every(Number.isFinite)) return { estado: 'discrepancia', ph, cargaImplicada: imp, cargaOpenBabel: ob };
  }
  const n = linea.match(/^no_comparable\s+motivo=(.+)$/);
  if (n) return { estado: 'no_comparable', motivo: n[1] };
  return undefined;
}

export function extractChargeModelFromText(text: string): string | undefined {
  const explicit = text.match(/REMARK\s+CHARGE_MODEL\s*[:=]\s*([A-Za-z0-9_-]+)/i);
  if (explicit) return explicit[1];
  const generic = text.match(/(?:charges|cargas|method)\s*[:=]\s*(Gasteiger|Mulliken|CM5|AM1-BCC|RESP|ESP)/i);
  if (generic) return generic[1];
  if (/mulliken/i.test(text)) return 'Mulliken';
  if (/gasteiger/i.test(text)) return 'Gasteiger';
  if (/\bcm5\b/i.test(text)) return 'CM5';
  return undefined;
}

export function euclideanDistance(a: [number, number, number], b: [number, number, number]): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Origin-from-content auditor (§5):
 * Inspects file contents rather than trusting filenames.
 * Emits one of three verdicts: 'acepta' | 'rechaza' | 'no_verificable'.
 */
export function auditFileContent(
  name: string,
  kind: FileKind,
  bytes: Uint8Array,
  referenceBoxes: DockingBox[] = []
): AuditReport {
  const text = bytesToText(bytes);
  const lowerName = name.toLowerCase();
  const findings: string[] = [];
  const discrepancies: string[] = [];

  if (bytes.byteLength === 0) {
    return {
      verdict: 'rechaza',
      findings: ['Archivo vacío (0 bytes).'],
      discrepancies: ['No contiene datos verificables.'],
    };
  }

  const crlfCount = (text.match(/\r\n/g) || []).length;
  const lfOnlyCount = (text.match(/(?<!\r)\n/g) || []).length;
  findings.push(
    `Almacenado byte a byte (${bytes.byteLength.toLocaleString('es-AR')} bytes${
      crlfCount > 0 ? `, CRLF preservado (${crlfCount})` : lfOnlyCount > 0 ? `, LF preservado (${lfOnlyCount})` : ''
    }).`
  );

  // External orchestration jobs (MD / MM-GBSA) cannot be verified locally in browser
  if (kind === 'external_job') {
    findings.push('Cálculo externo (dinámica molecular / MM-GBSA): no se ejecuta en el navegador.');
    return {
      verdict: 'no_verificable',
      findings,
      discrepancies,
    };
  }

  // Charge model content vs filename check (PDBQT / DLG)
  if (kind === 'pdbqt' || kind === 'dlg') {
    const detectedChargeModel = extractChargeModelFromText(text);
    const filenameClaimsGasteiger = lowerName.includes('gasteiger');
    const filenameClaimsMulliken = lowerName.includes('mulliken');
    const filenameClaimsCm5 = lowerName.includes('cm5');

    if (detectedChargeModel) {
      findings.push(`Modelo de cargas detectado en el contenido: ${detectedChargeModel}.`);
      if (filenameClaimsGasteiger && detectedChargeModel.toLowerCase() !== 'gasteiger') {
        discrepancies.push(
          `Discrepancia nombre vs. contenido: el archivo se llama «${name}» (sugiere Gasteiger), pero en su interior declara cargas «${detectedChargeModel}».`
        );
      }
      if (filenameClaimsMulliken && detectedChargeModel.toLowerCase() !== 'mulliken') {
        discrepancies.push(
          `Discrepancia nombre vs. contenido: el archivo se llama «${name}» (sugiere Mulliken), pero en su interior declara cargas «${detectedChargeModel}».`
        );
      }
      if (filenameClaimsCm5 && detectedChargeModel.toLowerCase() !== 'cm5') {
        discrepancies.push(
          `Discrepancia nombre vs. contenido: el archivo se llama «${name}» (sugiere CM5), pero en su interior declara cargas «${detectedChargeModel}».`
        );
      }
    } else if (kind === 'pdbqt') {
      findings.push('No se declara método de cargas en cabecera REMARK.');
    }

    if (kind === 'dlg') {
      const detectedDlgFormat = detectDlgFormatFromText(text);
      if (detectedDlgFormat === 'unknown') {
        findings.push(
          'Formato .dlg no reconocido: no contiene bloques Vina (MODEL / VINA RESULT:) ni AutoDock-GPU (DOCKED: / Estimated Free Energy of Binding / RMSD TABLE).'
        );
        return {
          verdict: discrepancies.length > 0 ? 'rechaza' : 'no_verificable',
          detectedChargeModel,
          detectedDlgFormat,
          detectedBoxRole: 'indeterminado',
          findings,
          discrepancies,
        };
      }

      findings.push(
        `Formato .dlg detectado por contenido: ${
          detectedDlgFormat === 'autodock_gpu' ? 'AutoDock-GPU / AutoDock 4 (DOCKED: + RMSD TABLE)' : 'AutoDock Vina (MODEL / VINA RESULT)'
        }.`
      );

      const { center, size } = extractBoxCenterFromText(text);
      const filenameClaimsNull = /(?:^|[_-])(null|nulo|decoy|senuelo)(?:[_.-]|$)/i.test(lowerName);
      let detectedBoxRole: 'sitio_activo' | 'control_nulo' | 'indeterminado' = 'indeterminado';

      if (!center) {
        findings.push('El archivo .dlg no declara coordenadas de centro de caja (gridcenter / BOX_CENTER / center_x,y,z).');
        return {
          verdict: discrepancies.length > 0 ? 'rechaza' : 'no_verificable',
          detectedChargeModel,
          detectedDlgFormat,
          detectedBoxRole: 'indeterminado',
          findings,
          discrepancies,
        };
      }

      findings.push(
        `Centro de caja leído del contenido: (${center[0].toFixed(2)}, ${center[1].toFixed(2)}, ${center[2].toFixed(2)}) Å.`
      );

      const activeRef = referenceBoxes.find((b) => b.role === 'sitio_activo');
      const nullRef = referenceBoxes.find((b) => b.role === 'control_nulo');

      if (activeRef && euclideanDistance(center, activeRef.center) <= 4.0) {
        detectedBoxRole = 'sitio_activo';
        findings.push(`Coincide geométricamente con la caja de sitio activo (Δ = ${euclideanDistance(center, activeRef.center).toFixed(2)} Å).`);
      } else if (nullRef && euclideanDistance(center, nullRef.center) <= 4.0) {
        detectedBoxRole = 'control_nulo';
        findings.push(`Coincide geométricamente con la caja de control nulo (Δ = ${euclideanDistance(center, nullRef.center).toFixed(2)} Å).`);
      }

      if (filenameClaimsNull && detectedBoxRole === 'sitio_activo') {
        discrepancies.push(
          `Discrepancia crítica de caja: «${name}» está etiquetado como control nulo, pero su centro de caja interno (${center
            .map((v) => v.toFixed(1))
            .join(', ')}) cae sobre el sitio activo. Clasificación como nulo frenada.`
        );
      } else if (!filenameClaimsNull && lowerName.includes('activo') && detectedBoxRole === 'control_nulo') {
        discrepancies.push(
          `Discrepancia crítica de caja: «${name}» sugiere sitio activo, pero su centro de caja interno cae sobre el sitio señuelo de control nulo.`
        );
      }

      return {
        verdict: discrepancies.length > 0 ? 'rechaza' : 'acepta',
        detectedChargeModel,
        detectedDlgFormat,
        detectedBoxCenter: center,
        detectedBoxSize: size,
        detectedBoxRole,
        findings,
        discrepancies,
      };
    }

    // Interlock #1: carga que implica la protonación declarada vs. la de Open Babel
    const chequeoCarga = extractProtonationChargeCheck(text);
    if (chequeoCarga?.estado === 'discrepancia') {
      discrepancies.push(
        mensajeDiscrepanciaProtonacion(chequeoCarga.ph, chequeoCarga.cargaImplicada, chequeoCarga.cargaOpenBabel)
      );
    } else if (chequeoCarga?.estado === 'no_comparable') {
      findings.push(`Interlock #1: la carga no se contrastó con la protonación declarada (no se comparó): ${chequeoCarga.motivo}`);
    }

    // Interlock #1: Check protonation declaration in PDBQT
    const protInfo = extractProtonationFromPdbqt(text);
    let protonationIncomplete = false;
    if (protInfo.declared) {
      findings.push(
        `Protonación declarada (Interlock #1): pH ${protInfo.ph?.toFixed(1) ?? 'N/D'} — ${protInfo.declaredStates}.`
      );
    } else if (/REMARK\s+PROTONATION_BYPASS/i.test(text)) {
      protonationIncomplete = true;
      findings.push(
        'Archivo incompleto (Interlock #1): el usuario omitió declarar el estado de protonación; las cifras derivadas quedan marcadas como incompletas.'
      );
    } else {
      const smMatch = text.match(/REMARK\s+SMILES\s*=\s*(\S+)/i);
      if (smMatch) {
        const ionHits = detectIonizableGroups(smMatch[1]);
        if (ionHits.length > 0) {
          protonationIncomplete = true;
          findings.push(
            `Archivo incompleto (Interlock #1): posee grupos ionizables (${ionHits
              .map((h) => h.label)
              .join(', ')}) sin pH ni estado de protonación declarado.`
          );
        }
      }
    }

    return {
      verdict:
        discrepancies.length > 0
          ? 'rechaza'
          : protonationIncomplete || !detectedChargeModel
          ? 'no_verificable'
          : 'acepta',
      detectedChargeModel,
      findings,
      discrepancies,
    };
  }

  if (kind === 'box') {
    try {
      const parsed = JSON.parse(text) as DockingBox;
      if (Array.isArray(parsed.center) && parsed.center.length === 3 && Array.isArray(parsed.size) && parsed.size.length === 3) {
        findings.push(
          `Caja verificada (${parsed.role === 'control_nulo' ? 'control nulo' : 'sitio activo'}): centro (${parsed.center.join(', ')}) Å, tamaño ${parsed.size.join('×')} Å.`
        );
        return {
          verdict: 'acepta',
          detectedBoxCenter: parsed.center,
          detectedBoxSize: parsed.size,
          detectedBoxRole: parsed.role,
          findings,
          discrepancies,
        };
      }
      discrepancies.push('Estructura JSON de caja incompleta.');
      return { verdict: 'rechaza', findings, discrepancies };
    } catch {
      discrepancies.push('JSON de caja inválido.');
      return { verdict: 'rechaza', findings, discrepancies };
    }
  }

  if (kind === 'pdb') {
    const atomCount = (text.match(/^(?:ATOM|HETATM)\s+/gm) || []).length;
    if (atomCount === 0) {
      discrepancies.push('El archivo PDB no contiene registros ATOM ni HETATM.');
      return { verdict: 'rechaza', findings, discrepancies };
    }
    findings.push(`Estructura PDB válida con ${atomCount} registros atómicos.`);
    return { verdict: 'acepta', findings, discrepancies };
  }

  if (kind === 'interactions') {
    try {
      const parsed = JSON.parse(text) as {
        interactions?: Array<{ distance?: number; ligandAtom?: string; residueName?: string; residueSeq?: number; receptorAtom?: string }>;
        minNonBondedDistance?: number | null;
        stericClashCount?: number;
        isNonPhysicalPose?: boolean;
      };
      const ints = Array.isArray(parsed.interactions) ? parsed.interactions : [];
      const interactionClashes = ints.filter((i) => typeof i.distance === 'number' && i.distance < 2.2);
      const minIntDist =
        ints.length > 0
          ? Math.min(...ints.map((i) => (typeof i.distance === 'number' ? i.distance : Infinity)))
          : Infinity;
      const reportedMin =
        typeof parsed.minNonBondedDistance === 'number' && Number.isFinite(parsed.minNonBondedDistance)
          ? parsed.minNonBondedDistance
          : Infinity;
      const minDist = Math.min(minIntDist, reportedMin);
      const clashCount = Math.max(parsed.stericClashCount ?? 0, interactionClashes.length);
      const hasClash = Boolean(parsed.isNonPhysicalPose) || clashCount > 0 || (Number.isFinite(minDist) && minDist < 2.2);

      if (hasClash) {
        const minStr = Number.isFinite(minDist) ? `${minDist.toFixed(2)} Å` : '< 2,20 Å';
        const msg = `pose no física: interpenetra el receptor (distancia mínima entre átomos no enlazados ${minStr} < 2,20 Å; ${clashCount} choque(s) estérico(s)).`;
        discrepancies.push(msg);
        findings.push(`Interlock #9 fallado: ${msg}`);
        return {
          verdict: 'rechaza',
          findings,
          discrepancies,
        };
      }
      if (Number.isFinite(minDist)) {
        findings.push(
          `Interlock #9 aprobado: distancia mínima ligando–receptor ${minDist.toFixed(2)} Å (≥ 2,20 Å; sin interpenetración).`
        );
      }
      return { verdict: 'acepta', findings, discrepancies };
    } catch {
      return { verdict: 'no_verificable', findings, discrepancies };
    }
  }

  if (kind === 'null_comparison') {
    try {
      const parsed = JSON.parse(text) as { verdict?: Verdict; reason?: string; auditDiscrepancies?: string[] };
      const extraDisc = Array.isArray(parsed.auditDiscrepancies) ? parsed.auditDiscrepancies : [];
      return {
        verdict: parsed.verdict ?? 'no_verificable',
        findings: [...findings, parsed.reason ?? 'Comparación contra control nulo registrada.'],
        discrepancies:
          extraDisc.length > 0
            ? extraDisc
            : parsed.verdict === 'rechaza'
            ? [parsed.reason ?? 'Control nulo rechazado.']
            : [],
      };
    } catch {
      return { verdict: 'no_verificable', findings, discrepancies };
    }
  }

  if (kind === 'criteria') {
    const parsed = parseCriteriaToml(text);
    const c = parsed.criteria;
    findings.push(
      `Criterios de campaña TOML (${parsed.parsedKeys.length} parámetros): rmstol=${c.pose.rmstol} Å · pob_mín=${(
        c.pose.poblacion_minima * 100
      ).toFixed(0)}% · d_mín=${c.geometria.distancia_minima_pesados} Å · |ρ|>${c.scoring.rho_tamano_alerta} · Δ≥${
        c.control_nulo.delta_minimo
      } kcal/mol · est.="${c.replicas.estadistico}".`
    );
    for (const w of parsed.warnings) {
      findings.push(`Aviso TOML: ${w}`);
    }
    if (!parsed.valid) {
      discrepancies.push(...parsed.errors);
      return {
        verdict: 'rechaza',
        findings,
        discrepancies,
      };
    }
    return {
      verdict: 'acepta',
      findings,
      discrepancies,
    };
  }

  if (kind === 'help_manual') {
    findings.push('Manual de ayuda HTML (CHM) con capturas anotadas, descarga offline y texto indexado para RAG.');
    return {
      verdict: 'acepta',
      findings,
      discrepancies,
    };
  }

  return {
    verdict: 'acepta',
    findings,
    discrepancies,
  };
}

export function inferFileKind(fileName: string, contentPreview?: string): FileKind {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.toml')) return 'criteria';
  if (lower.endsWith('.smi') || lower.endsWith('.smiles')) return 'smiles';
  if (lower.endsWith('.mol') || lower.endsWith('.sdf')) return 'mol3d';
  if (lower.endsWith('.pdbqt')) return 'pdbqt';
  if (lower.endsWith('.pdb')) return 'pdb';
  if (lower.endsWith('.dlg')) return 'dlg';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'help_manual';
  if (lower.endsWith('.md') || lower.endsWith('.txt')) return 'notebook_doc';
  if (lower.endsWith('.json') && contentPreview) {
    if (contentPreview.includes('"center"') && contentPreview.includes('"size"')) return 'box';
    if (contentPreview.includes('"clogP"') || contentPreview.includes('"tpsa"')) return 'descriptors';
    if (contentPreview.includes('"homoEv"') || contentPreview.includes('"lumoEv"') || contentPreview.includes('"energyHartree"')) return 'electronic';
    if (contentPreview.includes('"clusters"')) return 'clusters';
    if (contentPreview.includes('"interactions"')) return 'interactions';
    if (contentPreview.includes('"ligandAtoms"') && contentPreview.includes('"residues"')) return 'contact_map';
    if (contentPreview.includes('"deltaDeltaG"')) return 'null_comparison';
    if (contentPreview.includes('"spearmanRhoSize"') && contentPreview.includes('"missingNullControl"')) return 'ranking';
    if (contentPreview.includes('"proposals"')) return 'analog_proposal';
    if (contentPreview.includes('"centralTopic"') && contentPreview.includes('"nodes"')) return 'mindmap';
    if (contentPreview.includes('"externalEngine"')) return 'external_job';
  }
  return 'raw';
}

export function buildNumberedPreview(file: WorkspaceFile, maxLines = 120): string {
  const rawText = bytesToText(file.bytes);
  // For the CHM HTML manual, expose dense plain text (without CSS/JS/SVG markup) to the chat RAG
  const text =
    file.kind === 'help_manual'
      ? rawText.includes('Manual CHM') || file.name.toLowerCase().includes('manual')
        ? buildHelpPlainTextForRag()
        : rawText
            .replace(/<style[\s\S]*?<\/style>/gi, '')
            .replace(/<script[\s\S]*?<\/script>/gi, '')
            .replace(/<svg[\s\S]*?<\/svg>/gi, '[Captura de pantalla]')
            .replace(/<[^>]+>/g, ' ')
            .replace(/[ \t]+/g, ' ')
            .replace(/\n{2,}/g, '\n')
            .trim()
      : rawText;
  const lines = text.split(/\r?\n/);
  if (lines.length <= maxLines) {
    return lines.map((line, i) => `L${i + 1}: ${line}`).join('\n');
  }
  const head = lines.slice(0, Math.floor(maxLines * 0.7)).map((line, i) => `L${i + 1}: ${line}`);
  const tailStart = lines.length - Math.floor(maxLines * 0.3);
  const tail = lines.slice(tailStart).map((line, i) => `L${tailStart + i + 1}: ${line}`);
  return [
    ...head,
    `... [${lines.length - maxLines} líneas omitidas para brevedad; total ${lines.length} líneas] ...`,
    ...tail,
  ].join('\n');
}

export function findLineNumber(text: string, needle: string | RegExp): number {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (typeof needle === 'string') {
      if (lines[i].includes(needle)) return i + 1;
    } else if (needle.test(lines[i])) {
      return i + 1;
    }
  }
  return 1;
}

export function extractReferenceBoxes(files: WorkspaceFile[]): DockingBox[] {
  const boxes: DockingBox[] = [];
  for (const f of files) {
    if (f.kind === 'box') {
      try {
        const parsed = JSON.parse(bytesToText(f.bytes)) as DockingBox;
        if (parsed.center && parsed.size) boxes.push(parsed);
      } catch {
        // Ignore malformed
      }
    }
  }
  return boxes;
}
