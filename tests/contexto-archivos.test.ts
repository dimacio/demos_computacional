import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  armarArchivoParaModelo,
  bloqueDeArchivoParaPrompt,
} from '../src/lib/contextoArchivos';
import type { WorkspaceFile } from '../src/types/workspace';
import { textToBytes } from '../src/lib/provenance';

// Hallazgo I1 de la revisión: la regla 4 del prompt de sistema exige declarar la
// discrepancia antes de citar un archivo rechazado, pero el modelo nunca recibía
// las discrepancias del auditor: el payload del chat y el bloque «=== ARCHIVO»
// sólo mandaban `auditVerdict` y `auditFindings`.

function archivo(parcial: Partial<WorkspaceFile> = {}): WorkspaceFile {
  const bytes = textToBytes('CCO\tetanol\n');
  return {
    id: 'f_1',
    name: 'ligando.smi',
    kind: 'smiles',
    bytes,
    byteLength: bytes.byteLength,
    sha256: 'a'.repeat(64),
    createdAt: '2026-12-31T16:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: ['Almacenado byte a byte (11 bytes).'], discrepancies: [] },
    selectedForContext: true,
    ...parcial,
  };
}

describe('contexto de archivos para el modelo', () => {
  test('el payload incluye las discrepancias del auditor', () => {
    const f = archivo({
      audit: {
        verdict: 'rechaza',
        findings: ['Almacenado byte a byte (11 bytes).'],
        discrepancies: ['El nombre dice una cosa y el contenido declara otra.'],
      },
    });
    const payload = armarArchivoParaModelo(f, 'L1: CCO');
    expect(payload.auditDiscrepancies).toEqual(['El nombre dice una cosa y el contenido declara otra.']);
    expect(payload.auditVerdict).toBe('rechaza');
    expect(payload.numberedPreview).toBe('L1: CCO');
  });

  test('sin discrepancias el campo va vacío, no indefinido', () => {
    expect(armarArchivoParaModelo(archivo(), 'L1: CCO').auditDiscrepancies).toEqual([]);
  });

  test('el bloque del prompt nombra las discrepancias y las marca como bloqueantes para citar', () => {
    const bloque = bloqueDeArchivoParaPrompt(
      armarArchivoParaModelo(
        archivo({
          audit: {
            verdict: 'rechaza',
            findings: ['Almacenado byte a byte (11 bytes).'],
            discrepancies: ['JSON de criterios inválido.'],
          },
        }),
        'L1: CCO'
      )
    );
    expect(bloque).toContain('=== ARCHIVO: ligando.smi');
    expect(bloque).toContain('JSON de criterios inválido.');
    expect(bloque).toMatch(/discrepancia/i);
    expect(bloque).toContain('L1: CCO');
  });

  test('un archivo sin discrepancias no agrega la línea de discrepancias', () => {
    const bloque = bloqueDeArchivoParaPrompt(armarArchivoParaModelo(archivo(), 'L1: CCO'));
    expect(bloque).not.toMatch(/discrepancia/i);
    expect(bloque).toContain('Hallazgos de auditoría:');
  });
});

describe('contexto de archivos: quién lo usa', () => {
  const RAIZ = join(import.meta.dirname, '..');

  test('App.tsx arma los dos payloads (chat y cuaderno) con la misma función', () => {
    const app = readFileSync(join(RAIZ, 'src', 'App.tsx'), 'utf8');
    const usos = app.match(/armarArchivoParaModelo\(/g) ?? [];
    expect(usos.length, 'chat y herramientas de cuaderno').toBeGreaterThanOrEqual(2);
    expect(app).not.toContain('auditFindings: f.audit.findings,'); // ya no se arma a mano
  });

  test('server.ts arma el bloque de archivo con la misma función', () => {
    const servidor = readFileSync(join(RAIZ, 'server.ts'), 'utf8');
    expect(servidor).toContain('bloqueDeArchivoParaPrompt');
  });
});
