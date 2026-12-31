import type { Campaign, WorkspaceFile } from '../types/workspace';
import { createHelpManualFile } from '../data/herramientas-catalogo';
import {
  createCriteriaTomlFile,
  DEFAULT_CRITERIA_FILENAME,
  esArchivoCriteriosGobernante,
  findCampaignCriteriaFile,
} from './criteria';
import type { InterlockError } from './interlocks';
import { auditFileContent, computeSha256, textToBytes } from './provenance';

// Archivos que toda campaña tiene que tener: el archivo de criterios (harness,
// I-019) y el manual de ayuda.

/** Campaña nueva: archivo de criterios y manual de ayuda precargados. */
export async function crearCampanaVacia(
  name: string,
  description: string,
  now = new Date().toISOString()
): Promise<Campaign> {
  const criteriaFile = await createCriteriaTomlFile(undefined, now);
  const manualFile = await createHelpManualFile(now);
  return {
    id: `camp_${Date.now()}`,
    name,
    description,
    createdAt: now,
    updatedAt: now,
    files: [criteriaFile, manualFile],
    messages: [
      {
        id: `msg_${Date.now()}`,
        role: 'assistant',
        content: `Campaña nueva creada con \`${DEFAULT_CRITERIA_FILENAME}\` (criterios editables; cada veredicto registra su SHA-256) y \`manual_ayuda.html\` listos en Fuentes. Podés subir tus archivos (\`.smi\`, \`.mol\`), descargar un compuesto de **PubChem** o usar **Dibujar / pegar SMILES** en el panel derecho.`,
        createdAt: now,
        contextFileIds: [criteriaFile.id, manualFile.id],
        contextFileNames: [criteriaFile.name, manualFile.name],
      },
    ],
  };
}

/**
 * Completa una campaña guardada con lo que le falte: archivo de criterios y
 * manual de ayuda. Idempotente. Si el archivo de criterios que gobierna falta
 * (campaña importada, base tocada a mano, o campaña vieja con el de la etapa
 * anterior apartado), se recrea con los valores por omisión y queda constancia
 * persistente en su linaje: qué pasó, cuándo y el hash del recreado.
 */
export async function asegurarArchivosBase(
  campaign: Campaign,
  now = new Date().toISOString()
): Promise<{ campaign: Campaign; cambiada: boolean }> {
  let files = campaign.files;
  let cambiada = false;
  if (!findCampaignCriteriaFile(files)) {
    const nuevo = await createCriteriaTomlFile(undefined, now);
    nuevo.lineageNotes = [
      `Recreado el ${now}: la campaña no tenía ${DEFAULT_CRITERIA_FILENAME} al cargarse; se creó con los valores por omisión (SHA-256 ${nuevo.sha256.slice(0, 12)}). Los resultados anteriores registran en su contenido el hash de los criterios que los gobernaron.`,
    ];
    files = [nuevo, ...files];
    cambiada = true;
  }
  if (!files.some((f) => f.kind === 'help_manual')) {
    files = [...files, await createHelpManualFile()];
    cambiada = true;
  }
  return { campaign: cambiada ? { ...campaign, files } : campaign, cambiada };
}

/**
 * Corrección I2: el archivo de criterios que gobierna no se borra desde la app.
 */
export function puedeBorrarse(file: Pick<WorkspaceFile, 'kind' | 'name'>): { ok: true } | { ok: false; motivo: string } {
  if (esArchivoCriteriosGobernante(file)) {
    return {
      ok: false,
      motivo: `${DEFAULT_CRITERIA_FILENAME} gobierna los veredictos de los interlocks y no se puede borrar. Para cambiar un valor, editalo en el inspector.`,
    };
  }
  return { ok: true };
}

/**
 * Guarda una edición de un archivo de criterios: el archivo `fileId` (el que se
 * está viendo, nunca otro), versión + 1, hash nuevo, auditoría nueva y nota de
 * linaje con el hash anterior y el nuevo (control de cambios).
 */
export async function reemplazarArchivoCriterios(
  files: WorkspaceFile[],
  fileId: string,
  texto: string,
  now = new Date().toISOString()
): Promise<WorkspaceFile[]> {
  const existente = files.find((f) => f.id === fileId && f.kind === 'criteria');
  if (!existente) throw new Error('No se encontró el archivo de criterios que se estaba editando.');
  const bytes = textToBytes(texto);
  const sha256 = await computeSha256(bytes);
  const audit = auditFileContent(existente.name, 'criteria', bytes);
  const nota = `v${existente.version} → v${existente.version + 1} (${now}): SHA-256 ${existente.sha256.slice(0, 12)} → ${sha256.slice(0, 12)}.`;
  return files.map((f) =>
    f.id !== existente.id
      ? f
      : {
          ...f,
          bytes,
          byteLength: bytes.byteLength,
          sha256,
          version: f.version + 1,
          createdAt: now,
          audit,
          lineageNotes: [...(f.lineageNotes ?? []), nota],
        }
  );
}

/**
 * Corrección I3: un intento bloqueado por un interlock (S1 o S3) deja rastro en
 * el linaje del archivo de entrada, sin ningún resultado numérico: herramienta,
 * regla, motivo, fecha y hash de los criterios. Se guarda y se exporta con la
 * campaña.
 */
export function registrarIntentoBloqueado(
  files: WorkspaceFile[],
  fileId: string,
  toolId: string,
  error: InterlockError,
  now = new Date().toISOString()
): WorkspaceFile[] {
  const v = error.veredicto;
  const nota = `Intento bloqueado · ${toolId} · ${v.regla} · ${now} · criterios ${v.criteriosArchivo ?? 'ausente'} (SHA-256 ${
    v.criteriosSha256 ? v.criteriosSha256.slice(0, 12) : 'ausente'
  }) · ${v.motivo}`;
  return files.map((f) => (f.id !== fileId ? f : { ...f, lineageNotes: [...(f.lineageNotes ?? []), nota] }));
}
