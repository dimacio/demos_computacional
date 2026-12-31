import type { Campaign, WorkspaceFile } from '../types/workspace';
import { createHelpManualFile } from '../data/herramientas-catalogo';
import { createCriteriaTomlFile, DEFAULT_CRITERIA_FILENAME, findCampaignCriteriaFile } from './criteria';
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
 * Completa una campaña guardada con lo que le falte: archivo de criterios (una
 * campaña vieja trae el de la etapa anterior apartado y recibe el nuevo) y
 * manual de ayuda. Idempotente.
 */
export async function asegurarArchivosBase(campaign: Campaign): Promise<{ campaign: Campaign; cambiada: boolean }> {
  let files = campaign.files;
  let cambiada = false;
  if (!files.some((f) => f.kind === 'criteria')) {
    files = [await createCriteriaTomlFile(), ...files];
    cambiada = true;
  }
  if (!files.some((f) => f.kind === 'help_manual')) {
    files = [...files, await createHelpManualFile()];
    cambiada = true;
  }
  return { campaign: cambiada ? { ...campaign, files } : campaign, cambiada };
}

/**
 * Guarda una edición del archivo de criterios: mismo archivo, versión + 1, hash
 * nuevo, auditoría nueva y una nota de linaje con el hash anterior y el nuevo
 * (control de cambios). Si la campaña no tenía archivo de criterios, lo crea.
 */
export async function reemplazarArchivoCriterios(
  files: WorkspaceFile[],
  texto: string,
  now = new Date().toISOString()
): Promise<WorkspaceFile[]> {
  const existente = findCampaignCriteriaFile(files);
  if (!existente) return [await createCriteriaTomlFile(texto, now), ...files];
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
