import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { crearColaRegistro, type Aplicar } from '../src/lib/experimentos/colaRegistro';
import { leerExperimento, type PasoRegistrado } from '../src/lib/experimentos/formato';
import { bytesToText, textToBytes } from '../src/lib/provenance';
import type { Campaign, FileKind, WorkspaceFile } from '../src/types/workspace';

// La repetición se calcula fuera de la cola (puede tardar) y se aplica por la cola,
// en un solo cambio de estado, sin pisar lo que otro paso registró mientras tanto.

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const AHORA = '2026-12-31T12:00:00.000Z';
function archivo(id: string, nombre: string, kind: FileKind, texto: string): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id, name: nombre, kind, bytes, byteLength: bytes.byteLength, sha256: sha(bytes), createdAt: AHORA, version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] }, selectedForContext: false,
  };
}
const smi = archivo('f_smi', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
const desc = archivo('f_desc', 'etanol_descriptores.json', 'descriptors', '{}\n');
const rep1 = archivo('f_rep', 'etanol_descriptores_rep1.json', 'descriptors', '{ }\n');
const expRep = archivo('f_exprep', 'etanol.experimento_rep1.toml', 'experiment', '# repetición\n');
const paso: PasoRegistrado = {
  herramienta: 'descriptors', entrada: { tipo: 'muestra' }, parametros: {}, estado: 'ok', fecha: AHORA,
  entradaArchivo: { nombre: smi.name, sha256: smi.sha256 }, motores: [{ nombre: 'openchemlib', version: '9.9.9' }],
  criterios: { nombre: 'criterios.toml', sha256: 'c'.repeat(64) }, veredictos: [],
  salida: { nombre: desc.name, sha256: desc.sha256, valores: { x: 1 } },
};

function entorno(files: WorkspaceFile[]) {
  const vivo: { campana: Campaign } = {
    campana: { id: 'c1', name: 'c', description: '', createdAt: AHORA, updatedAt: AHORA, messages: [], files, experimentosEscritos: ['h0'] },
  };
  const estado = { campana: vivo.campana };
  const pendientes: Aplicar[] = [];
  return {
    vigente: {
      leer: (id: string) => (id === 'c1' ? vivo.campana : undefined),
      escribir: (_: string, a: Aplicar) => { vivo.campana = a(vivo.campana); },
    },
    alEstado: (a: Aplicar) => pendientes.push(a),
    vaciar: () => { while (pendientes.length) estado.campana = pendientes.shift()!(estado.campana); },
    vivo, estado, pendientes,
  };
}

describe('cola: aplicar el resultado de una repetición', () => {
  test('salidas, experimento nuevo y huella entran en UN solo cambio de estado', async () => {
    const e = entorno([smi, desc]);
    const cola = crearColaRegistro(e.vigente, { ahora: () => AHORA });
    const antes = { files: e.vivo.campana.files, experimentosEscritos: e.vivo.campana.experimentosEscritos };
    const despues = { files: [...antes.files, rep1, expRep], experimentosEscritos: ['h0', 'h_rep'] };
    await cola.aplicar('c1', antes, despues, e.alEstado);
    expect(e.pendientes).toHaveLength(1);
    e.vaciar();
    for (const c of [e.vivo.campana, e.estado.campana]) {
      expect(c.files.map((f) => f.name)).toEqual(['etanol.smi', 'etanol_descriptores.json', 'etanol_descriptores_rep1.json', 'etanol.experimento_rep1.toml']);
      expect(c.experimentosEscritos).toEqual(['h0', 'h_rep']);
    }
  });

  test('un paso registrado mientras la repetición calculaba no se pierde, y la repetición tampoco', async () => {
    const e = entorno([smi]);
    const cola = crearColaRegistro(e.vigente, { ahora: () => AHORA });
    const antes = { files: e.vivo.campana.files, experimentosEscritos: e.vivo.campana.experimentosEscritos };
    // la repetición parte de `antes`; mientras «calcula», el chat/panel registra un paso
    await cola.grabar('c1', smi, paso, desc, e.alEstado);
    const despues = { files: [...antes.files, rep1, expRep], experimentosEscritos: ['h0', 'h_rep'] };
    await cola.aplicar('c1', antes, despues, e.alEstado);
    e.vaciar();
    for (const c of [e.vivo.campana, e.estado.campana]) {
      const nombres = c.files.map((f) => f.name);
      expect(nombres).toContain('etanol.experimento.toml');
      expect(nombres).toContain('etanol_descriptores.json');
      expect(nombres).toContain('etanol.experimento_rep1.toml');
      expect(nombres).toContain('etanol_descriptores_rep1.json');
      const suelto = c.files.find((f) => f.name === 'etanol.experimento.toml')!;
      expect(leerExperimento(bytesToText(suelto.bytes), suelto.name).pasos).toHaveLength(1);
      expect(c.experimentosEscritos).toContain(suelto.sha256);
      expect(c.experimentosEscritos).toContain('h_rep');
      expect(c.experimentosEscritos).toContain('h0');
    }
  });

  test('un archivo que el usuario borró mientras tanto no se resucita; sin campaña, rechaza', async () => {
    const e = entorno([smi, desc]);
    const cola = crearColaRegistro(e.vigente, { ahora: () => AHORA });
    const antes = { files: e.vivo.campana.files, experimentosEscritos: e.vivo.campana.experimentosEscritos };
    e.vivo.campana = { ...e.vivo.campana, files: [smi] }; // borró la salida del paso 1
    const despues = { files: [smi, { ...desc, version: 2 }, rep1], experimentosEscritos: ['h0'] };
    await cola.aplicar('c1', antes, despues, e.alEstado);
    expect(e.vivo.campana.files.map((f) => f.id)).toEqual(['f_smi', 'f_rep']);
    await expect(cola.aplicar('otra', antes, despues, e.alEstado)).rejects.toThrow('campaña');
    // una tarea que falla no frena las siguientes
    await cola.aplicar('c1', antes, { files: [...antes.files, expRep], experimentosEscritos: ['h0'] }, e.alEstado);
    expect(e.vivo.campana.files.map((f) => f.id)).toContain('f_exprep');
  });
});
