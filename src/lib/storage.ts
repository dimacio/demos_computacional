import { Campaign, FileKind, WorkspaceFile } from '../types/workspace';
import { auditFileContent, base64ToBytes, bytesToBase64, computeSha256 } from './provenance';
import { NOMBRE_CRITERIOS_ETAPA_ANTERIOR } from './criteria';
import { normalizarPropuestas } from './propuestas';

/**
 * Tipos de archivo que la app de hoy sabe mostrar (lista blanca). Una campaña
 * guardada antes del recorte del issue #19 trae tipos que esta versión ya no abre.
 *
 * Esos archivos NO se descartan: se apartan en `campaign.archivosRetirados`, que
 * se guarda y se exporta igual que el resto. La app no los muestra, no los manda
 * al chat, no los audita y ninguna herramienta los toca, pero tampoco los borra:
 * el autoguardado (cualquier gesto del usuario dispara `saveCampaign`) los
 * conserva byte a byte, así que abrir la campaña en esta versión no pierde nada.
 */
export const KINDS_VIGENTES: ReadonlySet<FileKind> = new Set<FileKind>([
  'smiles',
  'mol3d',
  'descriptors',
  'electronic',
  'notebook_doc',
  'mindmap',
  'help_manual',
  'criteria',
  'experiment',
  'method',
  'solvation',
  'solvent_order',
  'raw',
]);

/**
 * Un archivo está retirado si su tipo ya no es vigente o si es el archivo de
 * criterios de la etapa anterior (`criterios_campana.toml`): el tipo de archivo
 * de criterios volvió (harness, I-019), pero aquellos umbrales no los lee ningún
 * control de hoy. Se distingue por el nombre fijo con que la versión anterior lo
 * creaba; cualquier otro `.toml` del usuario es vigente.
 */
export function esArchivoRetirado(f: Pick<WorkspaceFile, 'kind' | 'name'>): boolean {
  if (!KINDS_VIGENTES.has(f.kind)) return true;
  return f.kind === 'criteria' && f.name.toLowerCase() === NOMBRE_CRITERIOS_ETAPA_ANTERIOR;
}

export interface ArchivoOmitido {
  name: string;
  kind: string;
  /**
   * Por qué se apartó: su tipo ya no existe, o es el archivo de criterios de la
   * etapa anterior (apartado por su nombre). El aviso se redacta según el caso.
   */
  motivo: 'tipo_retirado' | 'criterios_etapa_anterior';
}

function motivoDeApartado(f: Pick<WorkspaceFile, 'kind' | 'name'>): ArchivoOmitido['motivo'] {
  return KINDS_VIGENTES.has(f.kind) ? 'criterios_etapa_anterior' : 'tipo_retirado';
}

function omitido(f: WorkspaceFile): ArchivoOmitido {
  return { name: f.name, kind: String(f.kind), motivo: motivoDeApartado(f) };
}

/**
 * Aparta los archivos de tipos retirados de los que la app sigue entendiendo.
 * `yaApartados` son los que la campaña ya traía apartados de una apertura
 * anterior: vuelven tal cual, no se duplican y no se informan de nuevo (sólo es
 * novedad lo que esta pasada acaba de apartar).
 */
export function apartarArchivosRetirados(
  files: WorkspaceFile[],
  yaApartados: WorkspaceFile[] = []
): { files: WorkspaceFile[]; retirados: WorkspaceFile[]; omitidos: ArchivoOmitido[] } {
  const vigentes: WorkspaceFile[] = [];
  const nuevosRetirados: WorkspaceFile[] = [];
  const vistos = new Set(yaApartados.map((f) => f.id));
  for (const f of files) {
    if (!esArchivoRetirado(f)) {
      // Un id que ya está apartado no vuelve a `files` (nunca en los dos lados).
      if (!vistos.has(f.id)) vigentes.push(f);
    } else if (!vistos.has(f.id)) {
      vistos.add(f.id);
      nuevosRetirados.push(f);
    }
  }
  return {
    files: vigentes,
    retirados: [...yaApartados, ...nuevosRetirados],
    omitidos: nuevosRetirados.map(omitido),
  };
}

/** La lista de huellas de experimentos escritos por la app: sólo textos, sin repetidos; lo que no es lista queda vacío. */
function normalizarHuellas(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === 'string'))];
}

/**
 * Deja una campaña lista para usar en esta versión: con los archivos retirados
 * apartados en su propio campo. Es idempotente: pasarla dos veces no duplica ni
 * anida nada, y la segunda pasada no reporta omitidos.
 */
export function normalizarCampanaCargada(campaign: Campaign): {
  campaign: Campaign;
  omitidos: ArchivoOmitido[];
  /** Propuestas de la IA mal formadas que se descartaron al normalizar. */
  propuestasDescartadas: number;
} {
  const { propuestas, descartadas } = normalizarPropuestas(campaign.propuestas);
  const { files, retirados, omitidos } = apartarArchivosRetirados(
    campaign.files ?? [],
    campaign.archivosRetirados ?? []
  );
  const normalizada: Campaign = { ...campaign, files, propuestas, experimentosEscritos: normalizarHuellas(campaign.experimentosEscritos) };
  if (retirados.length > 0) normalizada.archivosRetirados = retirados;
  else delete normalizada.archivosRetirados;
  return { campaign: normalizada, omitidos, propuestasDescartadas: descartadas };
}

/**
 * Corrección I4: al cargar o importar se vuelve a auditar cada archivo vigente
 * por su contenido, en vez de confiar en la auditoría que traía serializada.
 * Lo único que se conserva de la auditoría anterior son las discrepancias de
 * integridad detectadas al importar (no se pueden volver a derivar del
 * contenido, porque el hash original ya no está).
 */
export async function reauditarCampana(campaign: Campaign): Promise<Campaign> {
  const files = campaign.files.map((f) => {
    const nueva = auditFileContent(f.name, f.kind, f.bytes);
    const integridad = (f.audit?.discrepancies ?? []).filter((d) => d.startsWith('Integridad alterada'));
    if (integridad.length === 0) return { ...f, audit: nueva };
    return {
      ...f,
      audit: { ...nueva, verdict: 'rechaza' as const, discrepancies: [...integridad, ...nueva.discrepancies] },
    };
  });
  return { ...campaign, files };
}

/** Tras un structured clone de IndexedDB los bytes pueden volver como ArrayBuffer. */
function normalizarBytes(f: WorkspaceFile): WorkspaceFile {
  return {
    ...f,
    bytes: f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes as unknown as ArrayBuffer),
  };
}

const DB_NAME = 'entorno_diseno_ligandos_db';
const DB_VERSION = 1;
const STORE_NAME = 'campaigns';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Campañas guardadas, más los archivos que se dejaron fuera por tener un tipo retirado. */
export interface CampanasCargadas {
  campaigns: Campaign[];
  omittedFiles: ArchivoOmitido[];
  /** Propuestas de la IA mal formadas que se descartaron al abrir las campañas. */
  propuestasDescartadas: number;
}

export async function loadAllCampaigns(): Promise<CampanasCargadas> {
  try {
    const db = await openDb();
    return await new Promise<CampanasCargadas>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = async () => {
        const list = (req.result as Campaign[]) || [];
        const omittedFiles: ArchivoOmitido[] = [];
        let propuestasDescartadas = 0;
        // Ensure bytes are proper Uint8Array instances after structured clone
        const normalized = list.map((c) => {
          const conBytes = {
            ...c,
            files: (c.files || []).map(normalizarBytes),
            archivosRetirados: (c.archivosRetirados || []).map(normalizarBytes),
          };
          const { campaign, omitidos, propuestasDescartadas: malas } = normalizarCampanaCargada(conBytes);
          omittedFiles.push(...omitidos);
          propuestasDescartadas += malas;
          return campaign;
        });
        normalized.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        try {
          resolve({ campaigns: await Promise.all(normalized.map(reauditarCampana)), omittedFiles, propuestasDescartadas });
        } catch (e) {
          reject(e);
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[storage] IndexedDB fallback:', err);
    return { campaigns: [], omittedFiles: [], propuestasDescartadas: 0 };
  }
}

export async function saveCampaign(campaign: Campaign): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      // Red de seguridad: la app no tiene ninguna forma de borrar un archivo
      // apartado, así que guardar una campaña que no los trae nunca puede
      // significar «borralos». Si el registro guardado tiene apartados y el objeto
      // que llega no, se conservan los guardados.
      const previo = store.get(campaign.id);
      previo.onsuccess = () => {
        const guardado = previo.result as Campaign | undefined;
        // Lo apartado en el registro guardado puede estar en su propio campo (ya
        // normalizado) o todavía dentro de `files` (registro de la versión
        // anterior): las dos formas se conservan.
        const yaGuardados = guardado
          ? apartarArchivosRetirados(guardado.files ?? [], guardado.archivosRetirados ?? []).retirados
          : [];
        const delObjeto = campaign.archivosRetirados ?? [];
        const porId = new Map<string, WorkspaceFile>();
        for (const f of [...yaGuardados, ...delObjeto]) porId.set(f.id, f);
        // Corrección M1: lo que llega en `files` y ya está apartado no se guarda
        // en los dos lados: queda sólo entre los apartados. (Lo que todavía no
        // está apartado se guarda como llega; se aparta, con aviso, al cargar.)
        const conservados = [...porId.values()];
        const idsApartados = new Set(conservados.map((f) => f.id));
        const registro: Campaign = { ...campaign, files: (campaign.files ?? []).filter((f) => !idsApartados.has(f.id)) };
        if (conservados.length > 0) registro.archivosRetirados = conservados;
        else delete registro.archivosRetirados;
        store.put(registro);
      };
      previo.onerror = () => reject(previo.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[storage] Failed to persist campaign:', err);
  }
}

/** Borra todas las campañas guardadas. Sólo la usan los tests del navegador. */
export async function borrarTodasLasCampanas(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[storage] Failed to clear campaigns:', err);
  }
}

export async function deleteCampaignFromDb(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[storage] Failed to delete campaign:', err);
  }
}

interface SerializedFile extends Omit<WorkspaceFile, 'bytes'> {
  bytesBase64: string;
}

interface SerializedCampaign extends Omit<Campaign, 'files' | 'archivosRetirados'> {
  formatVersion: string;
  files: SerializedFile[];
  /** Los apartados viajan en el paquete igual que el resto: exportar no pierde nada. */
  archivosRetirados?: SerializedFile[];
}

function serializar(f: WorkspaceFile): SerializedFile {
  const { bytes, ...rest } = f;
  return { ...rest, bytesBase64: bytesToBase64(bytes) };
}

export function exportCampaignToJson(campaign: Campaign): string {
  const payload: SerializedCampaign = {
    ...campaign,
    formatVersion: 'entorno-ligandos-v2-byte-exact',
    files: campaign.files.map(serializar),
    archivosRetirados:
      campaign.archivosRetirados && campaign.archivosRetirados.length > 0
        ? campaign.archivosRetirados.map(serializar)
        : undefined,
  };
  return JSON.stringify(payload, null, 2);
}

/** Rehidrata un archivo apartado sin tocarlo: ni se re-audita ni se le recalcula el hash. */
function deserializarSinVerificar(sf: SerializedFile): WorkspaceFile {
  const { bytesBase64, ...rest } = sf;
  return { ...rest, bytes: base64ToBytes(bytesBase64) };
}

export async function importCampaignFromJson(jsonText: string): Promise<{
  campaign: Campaign;
  verifiedCount: number;
  mismatchCount: number;
  omittedFiles: ArchivoOmitido[];
  propuestasDescartadas: number;
}> {
  const parsed = JSON.parse(jsonText) as SerializedCampaign;
  if (!parsed || !Array.isArray(parsed.files)) {
    throw new Error('El archivo no corresponde a una campaña válida del Entorno de Diseño de Ligandos.');
  }

  let verifiedCount = 0;
  let mismatchCount = 0;

  // Los apartados del paquete vuelven tal cual; los de tipo retirado que todavía
  // estén en `files` se apartan ahora (campaña exportada por la versión anterior).
  const yaApartados = (parsed.archivosRetirados ?? []).map(deserializarSinVerificar);
  const idsApartados = new Set(yaApartados.map((f) => f.id));
  const vigentes: SerializedFile[] = [];
  const nuevosRetirados: WorkspaceFile[] = [];
  for (const sf of parsed.files) {
    if (!esArchivoRetirado(sf)) vigentes.push(sf);
    else if (!idsApartados.has(sf.id)) {
      idsApartados.add(sf.id);
      nuevosRetirados.push(deserializarSinVerificar(sf));
    }
  }
  const retirados = [...yaApartados, ...nuevosRetirados];
  // Al importar se informan TODOS los apartados, no sólo los que se apartan ahora:
  // la campaña entra por primera vez a este navegador y el usuario tiene que saber
  // que trae archivos que esta versión no le va a mostrar.
  const omitidos: ArchivoOmitido[] = retirados.map(omitido);

  const files: WorkspaceFile[] = [];
  for (const sf of vigentes) {
    const bytes = base64ToBytes(sf.bytesBase64);
    const recomputedHash = await computeSha256(bytes);
    const { bytesBase64: _drop, ...rest } = sf;
    const hashMatches = recomputedHash === sf.sha256;
    if (hashMatches) verifiedCount++;
    else mismatchCount++;

    files.push({
      ...rest,
      bytes,
      byteLength: bytes.byteLength,
      sha256: recomputedHash,
      audit: hashMatches
        ? sf.audit
        : {
            ...sf.audit,
            verdict: 'rechaza',
            discrepancies: [
              ...(sf.audit?.discrepancies ?? []),
              `Integridad alterada al importar: hash esperado ${sf.sha256.slice(0, 12)} ≠ calculado ${recomputedHash.slice(0, 12)}.`,
            ],
          },
    });
  }

  const { propuestas, descartadas } = normalizarPropuestas(parsed.propuestas);
  const campaign: Campaign = await reauditarCampana({
    id: `camp_${Date.now()}`,
    name: parsed.name || 'Campaña importada',
    description: parsed.description || 'Campaña restaurada byte a byte.',
    createdAt: parsed.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    files,
    messages: Array.isArray(parsed.messages) ? parsed.messages : [],
    propuestas,
    experimentosEscritos: normalizarHuellas(parsed.experimentosEscritos),
    ...(retirados.length > 0 ? { archivosRetirados: retirados } : {}),
  });

  return { campaign, verifiedCount, mismatchCount, omittedFiles: omitidos, propuestasDescartadas: descartadas };
}
