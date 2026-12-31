import type { WorkspaceFile } from '../types/workspace';

/**
 * Lo que el modelo ve de un archivo de la campaña. Es el único contrato entre la
 * app (que lo arma) y el servidor (que lo pega en el prompt): si se agrega un
 * campo acá, hay que mostrarlo en `bloqueDeArchivoParaPrompt`.
 */
export interface ArchivoParaModelo {
  id: string;
  name: string;
  kind: string;
  sha256: string;
  origin: string;
  auditVerdict: string;
  auditFindings: string[];
  /** Contradicciones entre el nombre y el contenido. El prompt exige declararlas antes de citar. */
  auditDiscrepancies: string[];
  numberedPreview: string;
}

/** Arma lo que el modelo ve de un archivo, con su vista previa ya numerada. */
export function armarArchivoParaModelo(file: WorkspaceFile, numberedPreview: string): ArchivoParaModelo {
  return {
    id: file.id,
    name: file.name,
    kind: file.kind,
    sha256: file.sha256,
    origin: file.origin.type,
    auditVerdict: file.audit.verdict,
    auditFindings: file.audit.findings,
    auditDiscrepancies: file.audit.discrepancies ?? [],
    numberedPreview,
  };
}

/** Bloque de texto que el servidor pega en el prompt de sistema por cada archivo. */
export function bloqueDeArchivoParaPrompt(a: ArchivoParaModelo): string {
  const lineas = [
    `=== ARCHIVO: ${a.name} (id=${a.id}, tipo=${a.kind}, sha256=${a.sha256.slice(0, 12)}, origen=${a.origin}, auditoría=${a.auditVerdict}) ===`,
  ];
  // Interlock S2: el archivo rechazado no se cita sin declarar antes sus discrepancias.
  if (a.auditDiscrepancies.length > 0) {
    lineas.push(
      `INTERLOCK S2 · DISCREPANCIAS DEL AUDITOR (PROHIBIDO CITAR CIFRAS DE ESTE ARCHIVO SIN DECLARARLAS PRIMERO): ${a.auditDiscrepancies.join(' | ')}`
    );
  }
  if (a.auditFindings.length > 0) {
    lineas.push(`Hallazgos de auditoría: ${a.auditFindings.join(' | ')}`);
  }
  lineas.push(a.numberedPreview);
  return lineas.join('\n');
}
