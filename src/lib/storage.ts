import { Campaign, FileKind, WorkspaceFile } from '../types/workspace';
import { base64ToBytes, bytesToBase64, computeSha256 } from './provenance';

/**
 * Tipos de archivo que la app de hoy sabe mostrar. Una campaña guardada antes del
 * recorte del issue #19 puede traer `dlg`, `pdbqt`, `box`, `pdb` o `criteria`: no
 * hay vista ni etiqueta para ellos, así que se dejan fuera al abrirla o importarla
 * y se le informa al usuario cuántos y cuáles fueron.
 */
export const KINDS_VIGENTES: ReadonlySet<FileKind> = new Set<FileKind>([
  'smiles',
  'mol3d',
  'descriptors',
  'electronic',
  'notebook_doc',
  'mindmap',
  'help_manual',
  'raw',
]);

export interface ArchivoOmitido {
  name: string;
  kind: string;
}

/** Separa los archivos de tipos retirados de los que la app sigue entendiendo. */
export function filtrarArchivosDeTiposRetirados(files: WorkspaceFile[]): {
  files: WorkspaceFile[];
  omitidos: ArchivoOmitido[];
} {
  const vigentes: WorkspaceFile[] = [];
  const omitidos: ArchivoOmitido[] = [];
  for (const f of files) {
    if (KINDS_VIGENTES.has(f.kind)) vigentes.push(f);
    else omitidos.push({ name: f.name, kind: String(f.kind) });
  }
  return { files: vigentes, omitidos };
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
}

export async function loadAllCampaigns(): Promise<CampanasCargadas> {
  try {
    const db = await openDb();
    return await new Promise<CampanasCargadas>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = (req.result as Campaign[]) || [];
        const omittedFiles: ArchivoOmitido[] = [];
        // Ensure bytes are proper Uint8Array instances after structured clone
        const normalized = list.map((c) => {
          const conBytes = (c.files || []).map((f) => ({
            ...f,
            bytes: f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes as unknown as ArrayBuffer),
          }));
          const { files, omitidos } = filtrarArchivosDeTiposRetirados(conBytes);
          omittedFiles.push(...omitidos);
          return { ...c, files };
        });
        normalized.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        resolve({ campaigns: normalized, omittedFiles });
      };
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[storage] IndexedDB fallback:', err);
    return { campaigns: [], omittedFiles: [] };
  }
}

export async function saveCampaign(campaign: Campaign): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(campaign);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[storage] Failed to persist campaign:', err);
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

interface SerializedCampaign extends Omit<Campaign, 'files'> {
  formatVersion: string;
  files: SerializedFile[];
}

export function exportCampaignToJson(campaign: Campaign): string {
  const payload: SerializedCampaign = {
    ...campaign,
    formatVersion: 'entorno-ligandos-v2-byte-exact',
    files: campaign.files.map((f) => {
      const { bytes, ...rest } = f;
      return {
        ...rest,
        bytesBase64: bytesToBase64(bytes),
      };
    }),
  };
  return JSON.stringify(payload, null, 2);
}

export async function importCampaignFromJson(jsonText: string): Promise<{
  campaign: Campaign;
  verifiedCount: number;
  mismatchCount: number;
  omittedFiles: ArchivoOmitido[];
}> {
  const parsed = JSON.parse(jsonText) as SerializedCampaign;
  if (!parsed || !Array.isArray(parsed.files)) {
    throw new Error('El archivo no corresponde a una campaña válida del Entorno de Diseño de Ligandos.');
  }

  let verifiedCount = 0;
  let mismatchCount = 0;

  const { files: vigentes, omitidos } = filtrarArchivosDeTiposRetirados(
    parsed.files as unknown as WorkspaceFile[]
  );

  const files: WorkspaceFile[] = [];
  for (const sf of vigentes as unknown as SerializedFile[]) {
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

  const campaign: Campaign = {
    id: `camp_${Date.now()}`,
    name: parsed.name || 'Campaña importada',
    description: parsed.description || 'Campaña restaurada byte a byte.',
    createdAt: parsed.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    files,
    messages: Array.isArray(parsed.messages) ? parsed.messages : [],
  };

  return { campaign, verifiedCount, mismatchCount, omittedFiles: omitidos };
}
