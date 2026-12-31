import { WorkspaceFile } from '../types/workspace';

const utf8Decoder = new TextDecoder('utf-8');
function decodeBytes(bytes: Uint8Array): string {
  return utf8Decoder.decode(bytes);
}

export const DEFAULT_CRITERIA_FILENAME = 'criterios_campana.toml';

export const DEFAULT_CRITERIA_TOML = `# Criterios de go/no-go — campaña cisteín-proteasas
# Editable. El veredicto registra el hash de este archivo.

[pose]
rmstol = 1.0            # el .dlg viene a 2,0 y junta poses distinguibles
poblacion_minima = 0.10 # bajo esto el cluster no está muestreado

[geometria]
distancia_minima_pesados = 2.2  # átomos pesados; un contacto de
                                # van der Waals empieza cerca de 3

[scoring]
rho_tamano_alerta = 0.5   # |rho| mayor: el ranking mide tamaño
ordenes_dG_actividad = 2  # tolerancia entre Ki estimado y medido
temperatura_K = 298.15    # para RT en Ki = exp(dG/RT)

[protonacion]
pH = 7.4
pka_min = 6.0   # fuera de este rango la especie no cambia a pH 7,4
pka_max = 10.0

[sitio]
distancia_maxima_catalitico = 15.0  # caja al residuo catalítico

[replicas]
estadistico = "media"   # nunca "primera"

[control_nulo]
delta_minimo = 1.0      # el del proyecto
`;

export interface CampaignCriteria {
  pose: {
    rmstol: number;
    poblacion_minima: number;
  };
  geometria: {
    distancia_minima_pesados: number;
  };
  scoring: {
    rho_tamano_alerta: number;
    ordenes_dG_actividad: number;
    temperatura_K: number;
  };
  protonacion: {
    pH: number;
    pka_min: number;
    pka_max: number;
  };
  sitio: {
    distancia_maxima_catalitico: number;
  };
  replicas: {
    estadistico: string;
  };
  control_nulo: {
    delta_minimo: number;
  };
}

export const DEFAULT_CAMPAIGN_CRITERIA: CampaignCriteria = {
  pose: {
    rmstol: 1.0,
    poblacion_minima: 0.10,
  },
  geometria: {
    distancia_minima_pesados: 2.2,
  },
  scoring: {
    rho_tamano_alerta: 0.5,
    ordenes_dG_actividad: 2,
    temperatura_K: 298.15,
  },
  protonacion: {
    pH: 7.4,
    pka_min: 6.0,
    pka_max: 10.0,
  },
  sitio: {
    distancia_maxima_catalitico: 15.0,
  },
  replicas: {
    estadistico: 'media',
  },
  control_nulo: {
    delta_minimo: 1.0,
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
  fileName: string;
  sha256: string | null;
}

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
    pose: { ...DEFAULT_CAMPAIGN_CRITERIA.pose },
    geometria: { ...DEFAULT_CAMPAIGN_CRITERIA.geometria },
    scoring: { ...DEFAULT_CAMPAIGN_CRITERIA.scoring },
    protonacion: { ...DEFAULT_CAMPAIGN_CRITERIA.protonacion },
    sitio: { ...DEFAULT_CAMPAIGN_CRITERIA.sitio },
    replicas: { ...DEFAULT_CAMPAIGN_CRITERIA.replicas },
    control_nulo: { ...DEFAULT_CAMPAIGN_CRITERIA.control_nulo },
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

    // Section header [section]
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
      case 'pose.rmstol':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.pose.rmstol = n;
        });
        break;
      case 'pose.poblacion_minima':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.pose.poblacion_minima = n;
        });
        break;
      case 'geometria.distancia_minima_pesados':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.geometria.distancia_minima_pesados = n;
        });
        break;
      case 'scoring.rho_tamano_alerta':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.scoring.rho_tamano_alerta = n;
        });
        break;
      case 'scoring.ordenes_dG_actividad':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.scoring.ordenes_dG_actividad = n;
        });
        break;
      case 'scoring.temperatura_K':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.scoring.temperatura_K = n;
        });
        break;
      case 'protonacion.pH':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.protonacion.pH = n;
        });
        break;
      case 'protonacion.pka_min':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.protonacion.pka_min = n;
        });
        break;
      case 'protonacion.pka_max':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.protonacion.pka_max = n;
        });
        break;
      case 'sitio.distancia_maxima_catalitico':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.sitio.distancia_maxima_catalitico = n;
        });
        break;
      case 'replicas.estadistico':
        if (typeof v !== 'string') {
          errors.push(`Línea ${lineNo}: replicas.estadistico debe ser texto ("media" o "mediana").`);
        } else {
          criteria.replicas.estadistico = v.trim().toLowerCase();
          parsedKeys.push(fullKey);
        }
        break;
      case 'control_nulo.delta_minimo':
        assignNumber(fullKey, v, lineNo, (n) => {
          criteria.control_nulo.delta_minimo = n;
        });
        break;
      default:
        warnings.push(`Línea ${lineNo}: clave «${fullKey}» no reconocida en el esquema de criterios (se conserva intacta).`);
        break;
    }
  }

  // Semantic checks on parsed criteria
  if (criteria.pose.rmstol <= 0) {
    errors.push('pose.rmstol debe ser > 0 Å.');
  }
  if (criteria.pose.poblacion_minima <= 0 || criteria.pose.poblacion_minima > 1) {
    errors.push('pose.poblacion_minima debe estar en el rango (0, 1] (ej. 0.10 = 10%).');
  }
  if (criteria.geometria.distancia_minima_pesados <= 0) {
    errors.push('geometria.distancia_minima_pesados debe ser > 0 Å.');
  }
  if (criteria.scoring.rho_tamano_alerta <= 0 || criteria.scoring.rho_tamano_alerta >= 1) {
    errors.push('scoring.rho_tamano_alerta debe estar en (0, 1).');
  }
  if (criteria.scoring.ordenes_dG_actividad <= 0) {
    errors.push('scoring.ordenes_dG_actividad debe ser > 0.');
  }
  if (criteria.scoring.temperatura_K <= 0) {
    errors.push('scoring.temperatura_K debe ser > 0 K.');
  }
  if (criteria.protonacion.pka_min >= criteria.protonacion.pka_max) {
    errors.push('protonacion.pka_min debe ser menor que protonacion.pka_max.');
  }
  if (criteria.sitio.distancia_maxima_catalitico <= 0) {
    errors.push('sitio.distancia_maxima_catalitico debe ser > 0 Å.');
  }
  if (criteria.replicas.estadistico === 'primera' || criteria.replicas.estadistico === 'unica_replica') {
    errors.push(
      'replicas.estadistico = "primera" está prohibido por Interlock #8: nunca usar una única réplica; usar "media" o "mediana".'
    );
  } else if (
    criteria.replicas.estadistico !== 'media' &&
    criteria.replicas.estadistico !== 'promedio' &&
    criteria.replicas.estadistico !== 'mediana' &&
    criteria.replicas.estadistico !== 'peor_caso'
  ) {
    warnings.push(
      `replicas.estadistico = "${criteria.replicas.estadistico}" no es estándar (recomendado: "media" o "mediana").`
    );
  }
  if (criteria.control_nulo.delta_minimo < 0) {
    errors.push('control_nulo.delta_minimo debe ser ≥ 0 kcal/mol (magnitud mínima de ventaja del sitio activo).');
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
  const candidates = files.filter(
    (f) =>
      f.kind === 'criteria' ||
      f.name.toLowerCase() === DEFAULT_CRITERIA_FILENAME ||
      f.name.toLowerCase().endsWith('.toml')
  );
  if (candidates.length === 0) return undefined;
  // Prefer exact filename match or highest version / most recent
  const exact = candidates.filter((f) => f.name.toLowerCase().includes('criterios'));
  const pool = exact.length > 0 ? exact : candidates;
  return [...pool].sort((a, b) => {
    if (b.version !== a.version) return b.version - a.version;
    return b.createdAt.localeCompare(a.createdAt);
  })[0];
}

export function resolveCampaignCriteria(files: WorkspaceFile[]): ResolvedCampaignCriteria {
  const file = findCampaignCriteriaFile(files);
  if (!file) {
    const fallback = parseCriteriaToml(DEFAULT_CRITERIA_TOML);
    return {
      ...fallback,
      file: undefined,
      fileName: DEFAULT_CRITERIA_FILENAME,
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
