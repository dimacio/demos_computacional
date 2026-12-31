import { WorkspaceFile } from '../types/workspace';
import { auditFileContent, computeSha256, textToBytes } from './provenance';

// Archivo de criterios de la campaña (restaurado de 2939505 por el incidente
// I-019; diseño docs/superpowers/specs/2026-12-31-harness-solubilidad-design.md).
// Es un TOML editable que vive DENTRO de la campaña como un archivo más: se audita,
// se versiona y cada veredicto de interlock registra su SHA-256. Sólo trae claves
// que algún control lee hoy (test: tests/harness.test.ts recorre las claves y
// busca su consumidor).

const utf8Decoder = new TextDecoder('utf-8');
function decodeBytes(bytes: Uint8Array): string {
  return utf8Decoder.decode(bytes);
}

export const DEFAULT_CRITERIA_FILENAME = 'criterios.toml';

/**
 * Nombre del archivo de criterios de la etapa anterior (umbrales de otra
 * herramienta, sin ningún control que los lea hoy). Una campaña vieja que lo
 * trae lo conserva apartado en `archivosRetirados` y recibe el nuevo.
 */
export const NOMBRE_CRITERIOS_ETAPA_ANTERIOR = 'criterios_campana.toml';

export const DEFAULT_CRITERIA_TOML = `# Criterios de la campaña (harness)
# Editable. Cada veredicto de interlock registra el SHA-256 de este archivo.
# Sólo figuran claves que algún control lee hoy.

[ionizacion]
# Interlock S1: antes de calcular geometría 3D o propiedades electrónicas se
# declara el estado de ionización de cada grupo ionizable, a este pH.
pH = 7.4        # pH de trabajo de la declaración
pka_min = 6.0   # grupos con pKa aproximado dentro de [pka_min, pka_max]:
pka_max = 10.0  # la sugerencia no alcanza y el estado no se preselecciona
`;

export interface CampaignCriteria {
  ionizacion: {
    pH: number;
    pka_min: number;
    pka_max: number;
  };
}

export const DEFAULT_CAMPAIGN_CRITERIA: CampaignCriteria = {
  ionizacion: {
    pH: 7.4,
    pka_min: 6.0,
    pka_max: 10.0,
  },
};

export interface ParsedCriteriaResult {
  criteria: CampaignCriteria;
  valid: boolean;
  errors: string[];
  warnings: string[];
  parsedKeys: string[];
  rawText: string;
}

export interface ResolvedCampaignCriteria extends ParsedCriteriaResult {
  file?: WorkspaceFile;
  fileName: string | null;
  sha256: string | null;
}

/** Claves que el esquema reconoce; cada una tiene su consumidor en un interlock. */
const CLAVES_REQUERIDAS = ['ionizacion.pH', 'ionizacion.pka_min', 'ionizacion.pka_max'] as const;

function stripTomlComment(line: string): string {
  let inDouble = false;
  let inSingle = false;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
    } else if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      }
    } else {
      if (ch === '"') inDouble = true;
      else if (ch === "'") inSingle = true;
      else if (ch === '#') return line.slice(0, i);
    }
  }
  return line;
}

function parseTomlScalar(raw: string): { ok: true; value: number | string | boolean } | { ok: false; error: string } {
  const s = raw.trim();
  if (!s) return { ok: false, error: 'valor vacío' };

  if (s.startsWith('"')) {
    if (!s.endsWith('"') || s.length < 2) {
      return { ok: false, error: `comilla doble sin cerrar en ${s}` };
    }
    try {
      return { ok: true, value: JSON.parse(s) as string };
    } catch {
      return { ok: true, value: s.slice(1, -1) };
    }
  }

  if (s.startsWith("'")) {
    if (!s.endsWith("'") || s.length < 2) {
      return { ok: false, error: `comilla simple sin cerrar en ${s}` };
    }
    return { ok: true, value: s.slice(1, -1) };
  }

  if (s === 'true') return { ok: true, value: true };
  if (s === 'false') return { ok: true, value: false };

  const numClean = s.replace(/_/g, '');
  if (/^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(numClean)) {
    const n = Number(numClean);
    if (Number.isFinite(n)) return { ok: true, value: n };
  }

  return { ok: false, error: `valor TOML no válido: «${s}»` };
}

export function cloneDefaultCriteria(): CampaignCriteria {
  return {
    ionizacion: { ...DEFAULT_CAMPAIGN_CRITERIA.ionizacion },
  };
}

export function parseCriteriaToml(tomlText: string): ParsedCriteriaResult {
  const criteria = cloneDefaultCriteria();
  const errors: string[] = [];
  const warnings: string[] = [];
  const parsedKeys: string[] = [];

  const lines = tomlText.split(/\r?\n/);
  let currentSection = '';

  const assignNumber = (
    fullKey: string,
    val: number | string | boolean,
    lineNo: number,
    setter: (n: number) => void
  ) => {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      errors.push(`Línea ${lineNo}: ${fullKey} debe ser numérico.`);
      return;
    }
    setter(val);
    parsedKeys.push(fullKey);
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const stripped = stripTomlComment(lines[i]).trim();
    if (!stripped) continue;

    const secMatch = stripped.match(/^\[([A-Za-z0-9_.-]+)\]$/);
    if (secMatch) {
      currentSection = secMatch[1].trim();
      continue;
    }

    const eqIdx = stripped.indexOf('=');
    if (eqIdx <= 0) {
      errors.push(`Línea ${lineNo}: sintaxis TOML no reconocida («${stripped}»).`);
      continue;
    }

    const key = stripped.slice(0, eqIdx).trim();
    const rawVal = stripped.slice(eqIdx + 1).trim();
    const parsedVal = parseTomlScalar(rawVal);
    if (!parsedVal.ok) {
      errors.push(`Línea ${lineNo} (${currentSection ? `${currentSection}.` : ''}${key}): ${parsedVal.error}.`);
      continue;
    }

    const fullKey = currentSection ? `${currentSection}.${key}` : key;
    const v = parsedVal.value;

    switch (fullKey) {
      case 'ionizacion.pH':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.ionizacion.pH = n;
        });
        break;
      case 'ionizacion.pka_min':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.ionizacion.pka_min = n;
        });
        break;
      case 'ionizacion.pka_max':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.ionizacion.pka_max = n;
        });
        break;
      default:
        warnings.push(
          `Línea ${lineNo}: clave «${fullKey}» no reconocida: ningún control la lee (se conserva intacta en el archivo).`
        );
        break;
    }
  }

  // Una clave que falta no se reemplaza en silencio por el valor por omisión:
  // el archivo de la campaña es el que gobierna, y si no la trae no es válido.
  for (const k of CLAVES_REQUERIDAS) {
    if (!parsedKeys.includes(k)) errors.push(`Falta la clave ${k}.`);
  }

  const c = criteria.ionizacion;
  if (c.pH < 0 || c.pH > 14) {
    errors.push('ionizacion.pH debe estar entre 0 y 14.');
  }
  if (c.pka_min >= c.pka_max) {
    errors.push('ionizacion.pka_min debe ser menor que ionizacion.pka_max.');
  }

  return {
    criteria,
    valid: errors.length === 0,
    errors,
    warnings,
    parsedKeys,
    rawText: tomlText,
  };
}

/**
 * Updates a single TOML key inside a given [section] while preserving all comments and layout.
 */
export function updateTomlKeyPreservingComments(
  tomlText: string,
  section: string,
  key: string,
  newValue: number | string
): string {
  const formattedVal =
    typeof newValue === 'string'
      ? JSON.stringify(newValue)
      : Number.isInteger(newValue) && String(newValue).indexOf('.') === -1
      ? newValue.toFixed(1)
      : String(newValue);

  const lines = tomlText.split(/\r?\n/);
  let currentSection = '';
  let updated = false;
  let sectionLineIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const stripped = stripTomlComment(line).trim();
    const secMatch = stripped.match(/^\[([A-Za-z0-9_.-]+)\]$/);
    if (secMatch) {
      currentSection = secMatch[1].trim();
      if (currentSection === section) sectionLineIdx = i;
      continue;
    }

    if (currentSection === section) {
      const assignRegex = new RegExp(`^(\\s*${key}\\s*=\\s*)([^#\\r\\n]*?)(\\s*(?:#.*)?)$`);
      const m = line.match(assignRegex);
      if (m) {
        const prefix = m[1];
        const trailing = m[3] ?? '';
        const spacing = trailing && !trailing.startsWith(' ') ? '  ' : '';
        lines[i] = `${prefix}${formattedVal}${spacing}${trailing}`;
        updated = true;
        break;
      }
    }
  }

  if (!updated) {
    if (sectionLineIdx >= 0) {
      lines.splice(sectionLineIdx + 1, 0, `${key} = ${formattedVal}`);
    } else {
      lines.push('', `[${section}]`, `${key} = ${formattedVal}`);
    }
  }

  return lines.join('\n');
}

export function findCampaignCriteriaFile(files: WorkspaceFile[]): WorkspaceFile | undefined {
  const candidates = files.filter((f) => f.kind === 'criteria');
  if (candidates.length === 0) return undefined;
  // Preferir el nombre que contiene «criterios»; entre ellos, la versión más alta o la más reciente.
  const exact = candidates.filter((f) => f.name.toLowerCase().includes('criterios'));
  const pool = exact.length > 0 ? exact : candidates;
  return [...pool].sort((a, b) => {
    if (b.version !== a.version) return b.version - a.version;
    return b.createdAt.localeCompare(a.createdAt);
  })[0];
}

/**
 * Criterios que gobiernan la campaña. Sin archivo de criterios NO se cae a los
 * valores por omisión: el resultado es inválido y nombra la falta, para que el
 * interlock bloquee en vez de calcular con umbrales que nadie registró.
 */
export function resolveCampaignCriteria(files: WorkspaceFile[]): ResolvedCampaignCriteria {
  const file = findCampaignCriteriaFile(files);
  if (!file) {
    return {
      criteria: cloneDefaultCriteria(),
      valid: false,
      errors: [`La campaña no tiene archivo de criterios (${DEFAULT_CRITERIA_FILENAME}).`],
      warnings: [],
      parsedKeys: [],
      rawText: '',
      file: undefined,
      fileName: null,
      sha256: null,
    };
  }
  const text = decodeBytes(file.bytes);
  const parsed = parseCriteriaToml(text);
  return {
    ...parsed,
    file,
    fileName: file.name,
    sha256: file.sha256,
  };
}

/** Archivo de criterios que se precarga en cada campaña nueva (y en las viejas que no lo tienen). */
export async function createCriteriaTomlFile(
  tomlText = DEFAULT_CRITERIA_TOML,
  now = new Date().toISOString()
): Promise<WorkspaceFile> {
  const bytes = textToBytes(tomlText);
  const sha256 = await computeSha256(bytes);
  const audit = auditFileContent(DEFAULT_CRITERIA_FILENAME, 'criteria', bytes);
  return {
    id: `f_criterios_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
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
