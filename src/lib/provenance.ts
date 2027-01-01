import { leerExperimento, leerMetodo, ErrorDeFormato } from './experimentos/formato';
import { AuditReport, FileKind, ProvenanceNumber, Verdict, WorkspaceFile } from '../types/workspace';
import { buildHelpPlainTextForRag } from '../data/helpManual';
import { parseCriteriaToml } from './criteria';
import { discrepanciasDelHarness, leerHarnessDeJson, leerHarnessDeMol } from './harnessContenido';
import { leerArchivoOrdenamiento } from './solvatacion/archivoOrdenamiento';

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

/**
 * Origin-from-content auditor (§5):
 * Inspects file contents rather than trusting filenames.
 * Emits one of three verdicts: 'acepta' | 'rechaza' | 'no_verificable'.
 */
export function auditFileContent(name: string, kind: FileKind, bytes: Uint8Array): AuditReport {
  const text = bytesToText(bytes);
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

  if (kind === 'help_manual') {
    findings.push('Manual de ayuda HTML (CHM) con capturas anotadas, descarga offline y texto indexado para RAG.');
    return {
      verdict: 'acepta',
      findings,
      discrepancies,
    };
  }

  // Experimento o método: se leen con el lector estricto; un error de formato
  // lo rechaza y su mensaje (archivo, clave, qué se esperaba) viaja como discrepancia.
  if (kind === 'experiment' || kind === 'method') {
    try {
      if (kind === 'experiment') {
        const e = leerExperimento(text, name);
        findings.push(`Experimento TOML (formato ${e.formato}): ${e.pasos.length} paso(s) sobre ${e.muestra.nombre}.`);
      } else {
        const m = leerMetodo(text, name);
        findings.push(`Método TOML (formato ${m.formato}): ${m.pasos.length} paso(s) para muestras ${m.tipoMuestra.join(' o ')}.`);
      }
    } catch (e) {
      if (!(e instanceof ErrorDeFormato)) throw e;
      discrepancies.push(e.message);
      return { verdict: 'rechaza', findings, discrepancies };
    }
    return { verdict: 'acepta', findings, discrepancies };
  }

  // Archivo de criterios de la campaña (harness): se valida con el mismo parser
  // que usan los interlocks; un error lo rechaza y bloquea los cálculos.
  if (kind === 'criteria') {
    const parsed = parseCriteriaToml(text);
    const c = parsed.criteria.ionizacion;
    findings.push(
      `Criterios de campaña TOML (${parsed.parsedKeys.length} claves): ionizacion.pH=${c.pH} · ionizacion.pka_min=${c.pka_min} · ionizacion.pka_max=${c.pka_max}.`
    );
    for (const w of parsed.warnings) findings.push(`Aviso TOML: ${w}`);
    if (!parsed.valid) {
      discrepancies.push(...parsed.errors);
      return { verdict: 'rechaza', findings, discrepancies };
    }
    return { verdict: 'acepta', findings, discrepancies };
  }

  // Salidas de cálculos gobernados: los veredictos del harness viajan en el
  // contenido. Si falta el hash de los criterios o la ionización se omitió, se
  // rechaza (y por S2 sus discrepancias llegan al modelo).
  if (kind === 'mol3d' || kind === 'electronic' || kind === 'solvation' || kind === 'solvent_order') {
    const h = kind === 'mol3d' ? leerHarnessDeMol(text) : leerHarnessDeJson(text);
    if (h) {
      findings.push(
        `Harness: criterios ${h.criterios?.archivo || 'sin nombre'} (SHA-256 ${h.criterios?.sha256 ? h.criterios.sha256.slice(0, 12) : 'ausente'}); ${
          (h.veredictos ?? []).map((v) => `${v.regla} ${v.estado}`).join(', ') || 'sin veredictos'
        }${h.ionizacion ? `; carga usada ${h.ionizacion.cargaUsada}` : ''}.`
      );
      const d = discrepanciasDelHarness(h);
      if (d.length > 0) {
        discrepancies.push(...d);
        return { verdict: 'rechaza', findings, discrepancies };
      }
      // Un ordenamiento no se acepta sólo por traer un bloque del harness: se lee entero con su lector estricto.
      if (kind === 'solvent_order') {
        try {
          const o = leerArchivoOrdenamiento(text, name);
          findings.push(`Ordenamiento de ${o.ordenamiento.length} solventes a ${o.temperaturaK} K, de ${o.entradas.length} paso(s) solvation con su huella.`);
        } catch (e) {
          if (!(e instanceof ErrorDeFormato)) throw e;
          discrepancies.push(e.message);
          return { verdict: 'rechaza', findings, discrepancies };
        }
      }
    } else if (esSalidaDeHerramientaGobernada(kind, text)) {
      // Corrección I4: una salida de geometría o electrónica sin bloque de
      // harness no se acepta: no se sabe qué criterios ni qué ionización la
      // gobernaron (p. ej. de una versión anterior o editada a mano).
      findings.push('Salida de una herramienta gobernada por el harness, sin bloque de harness.');
      discrepancies.push(
        'Salida no gobernada: no registra los veredictos de los interlocks ni el SHA-256 del archivo de criterios (versión anterior o archivo editado). No se sabe con qué ionización ni con qué criterios se calculó.'
      );
      return { verdict: 'no_verificable', findings, discrepancies };
    }
  }

  return {
    verdict: 'acepta',
    findings,
    discrepancies,
  };
}

/**
 * Salida de una herramienta gobernada, reconocida por su contenido: un .mol con
 * la propiedad METHOD que escriben geometría 3D y minimizar, o un .json de
 * propiedades electrónicas con su clave "method". Un .mol subido por el usuario
 * no trae METHOD y no entra.
 */
function esSalidaDeHerramientaGobernada(kind: FileKind, text: string): boolean {
  if (kind === 'mol3d') return /^> <METHOD>\s*$/m.test(text);
  if (kind === 'electronic') return /"method"\s*:/.test(text);
  if (kind === 'solvation') return /"rt_ln_gamma"\s*:/.test(text);
  // Todo archivo de este tipo es la salida de la herramienta de ordenamiento: sin bloque del harness no se acepta.
  if (kind === 'solvent_order') return true;
  return false;
}

export function inferFileKind(fileName: string, contentPreview?: string): FileKind {
  const lower = fileName.toLowerCase();
  // Un método o un experimento se reconocen por el nombre; cualquier otro .toml es un archivo de criterios.
  if (lower.endsWith('.metodo.toml')) return 'method';
  if (/\.experimento.*\.toml$/.test(lower)) return 'experiment';
  if (lower.endsWith('.toml')) return 'criteria';
  if (lower.endsWith('.smi') || lower.endsWith('.smiles')) return 'smiles';
  if (lower.endsWith('.mol') || lower.endsWith('.sdf')) return 'mol3d';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'help_manual';
  if (lower.endsWith('.md') || lower.endsWith('.txt')) return 'notebook_doc';
  if (lower.endsWith('.json') && contentPreview) {
    if (contentPreview.includes('"clogP"') || contentPreview.includes('"tpsa"')) return 'descriptors';
    if (contentPreview.includes('"homoEv"') || contentPreview.includes('"lumoEv"') || contentPreview.includes('"energyHartree"')) return 'electronic';
    // Salidas de solvatación: el ordenamiento se distingue primero porque también cita `rt_ln_gamma` de cada solvente.
    if (contentPreview.includes('"ordenamiento"')) return 'solvent_order';
    if (contentPreview.includes('"rt_ln_gamma"')) return 'solvation';
    if (contentPreview.includes('"centralTopic"') && contentPreview.includes('"nodes"')) return 'mindmap';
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
