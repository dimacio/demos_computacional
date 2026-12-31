import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { avisoDeBloqueoNoGrabado, crearColaRegistro, grabarBloqueo, type Aplicar } from '../src/lib/experimentos/colaRegistro';
import { leerExperimento, type PasoRegistrado } from '../src/lib/experimentos/formato';
import { registrarPaso } from '../src/lib/experimentos/registro';
import { bytesToText, textToBytes } from '../src/lib/provenance';
import type { Campaign, FileKind, WorkspaceFile } from '../src/types/workspace';

// La cola es lo que evita que dos pasos que terminan casi a la vez partan del
// mismo estado. Estructuras esperadas escritas a mano; hashes con node:crypto.

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const AHORA = '2026-12-31T12:00:00.000Z';

function archivo(id: string, nombre: string, kind: FileKind, texto: string, padre?: WorkspaceFile): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id, name: nombre, kind, bytes, byteLength: bytes.byteLength, sha256: sha(bytes), createdAt: AHORA, version: 1,
    origin: padre ? { type: 'generated', parentFileIds: [padre.id] } : { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: false,
  };
}
const smi = archivo('f_smi', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
const conf = archivo('f_conf', 'etanol_conf3d.mol', 'mol3d', 'conf\n', smi);
const desc = archivo('f_desc', 'etanol_descriptores.json', 'descriptors', '{}\n', smi);

function paso(herramienta: 'geometry_3d' | 'descriptors', entrada: WorkspaceFile, salida: WorkspaceFile): PasoRegistrado {
  const p: PasoRegistrado = {
    herramienta, entrada: { tipo: 'muestra' }, parametros: herramienta === 'descriptors' ? {} : { semilla: 42, max_iteraciones: 4000 },
    estado: 'ok', fecha: AHORA, entradaArchivo: { nombre: entrada.name, sha256: entrada.sha256 },
    motores: [{ nombre: 'openchemlib', version: '9.9.9' }], criterios: { nombre: 'criterios.toml', sha256: 'c'.repeat(64) },
    veredictos: [], salida: { nombre: salida.name, sha256: salida.sha256, valores: { x: 1 } },
  };
  if (herramienta !== 'descriptors') p.ionizacion = { estado: 'sin_grupos', ph: 7.4, cargaEstructura: 0, cargaDeclarada: null, cargaUsada: 0 };
  return p;
}

/** Una campaña viva con la misma forma que `campaignsRef` + estado de React: la copia vigente y el estado aplicado. */
function entorno(files: WorkspaceFile[]) {
  const vivo: { campana: Campaign } = {
    campana: { id: 'c1', name: 'c', description: '', createdAt: AHORA, updatedAt: AHORA, messages: [], files },
  };
  const estado: { campana: Campaign } = { campana: vivo.campana };
  const vigente = {
    leer: (id: string) => (id === 'c1' ? vivo.campana : undefined),
    escribir: (_id: string, aplicar: Aplicar) => {
      vivo.campana = aplicar(vivo.campana);
    },
  };
  // El estado de React aplica los actualizadores con retraso: se acumulan y se aplican después.
  const pendientes: Aplicar[] = [];
  const alEstado = (aplicar: Aplicar) => pendientes.push(aplicar);
  const vaciar = () => {
    while (pendientes.length) estado.campana = pendientes.shift()!(estado.campana);
  };
  return { vigente, alEstado, vaciar, vivo, estado };
}
const experimentos = (c: Campaign) => c.files.filter((f) => f.kind === 'experiment');

describe('cola de registro', () => {
  test('dos grabaciones lanzadas sin esperar: un solo experimento con los dos pasos, las dos salidas y las dos huellas', async () => {
    const e = entorno([smi]);
    const cola = crearColaRegistro(e.vigente, { ahora: () => AHORA });
    const p1 = cola.grabar('c1', smi, paso('geometry_3d', smi, conf), conf, e.alEstado);
    const p2 = cola.grabar('c1', smi, paso('descriptors', smi, desc), desc, e.alEstado);
    await Promise.all([p1, p2]);
    e.vaciar();

    for (const c of [e.vivo.campana, e.estado.campana]) {
      const exps = experimentos(c);
      expect(exps).toHaveLength(1);
      expect(exps[0].version).toBe(2);
      expect(leerExperimento(bytesToText(exps[0].bytes), exps[0].name).pasos.map((p) => p.herramienta)).toEqual(['geometry_3d', 'descriptors']);
      expect(c.files.map((f) => f.name)).toEqual(['etanol.smi', 'etanol.experimento.toml', 'etanol_conf3d.mol', 'etanol_descriptores.json']);
      expect(c.experimentosEscritos).toHaveLength(2);
      expect(c.experimentosEscritos).toContain(exps[0].sha256);
    }
  });

  test('la primera grabación rechaza: su promesa rechaza y la segunda igual se aplica', async () => {
    const e = entorno([smi]);
    let llamadas = 0;
    const registrar: typeof registrarPaso = async (...args) => {
      if (++llamadas === 1) throw new Error('falló la primera');
      return registrarPaso(...args);
    };
    const cola = crearColaRegistro(e.vigente, { registrar, ahora: () => AHORA });
    const p1 = cola.grabar('c1', smi, paso('geometry_3d', smi, conf), conf, e.alEstado);
    const p2 = cola.grabar('c1', smi, paso('descriptors', smi, desc), desc, e.alEstado);
    await expect(p1).rejects.toThrow('falló la primera');
    await p2;
    e.vaciar();
    const exps = experimentos(e.estado.campana);
    expect(exps).toHaveLength(1);
    expect(leerExperimento(bytesToText(exps[0].bytes), exps[0].name).pasos.map((p) => p.herramienta)).toEqual(['descriptors']);
    expect(e.estado.campana.files.some((f) => f.id === 'f_conf')).toBe(false);
  });

  test('la copia vigente ya trae el experimento cuando se llama a aplicarAlEstado, antes de que el estado lo aplique', async () => {
    const e = entorno([smi]);
    const cola = crearColaRegistro(e.vigente, { ahora: () => AHORA });
    let vistoAlAplicar = 0;
    await cola.grabar('c1', smi, paso('geometry_3d', smi, conf), conf, (a) => {
      vistoAlAplicar = experimentos(e.vivo.campana).length;
      e.alEstado(a);
    });
    expect(vistoAlAplicar).toBe(1);
    expect(e.estado.campana.files).toHaveLength(1); // el estado de React todavía no aplicó nada
  });

  test('campaña inexistente: rechaza con un error y la cola sigue', async () => {
    const e = entorno([smi]);
    const cola = crearColaRegistro(e.vigente, { ahora: () => AHORA });
    await expect(cola.grabar('otra', smi, paso('geometry_3d', smi, conf), conf, e.alEstado)).rejects.toThrow(/campaña/);
    await cola.grabar('c1', smi, paso('geometry_3d', smi, conf), conf, e.alEstado);
    e.vaciar();
    expect(experimentos(e.estado.campana)).toHaveLength(1);
  });
});

describe('grabarBloqueo', () => {
  const bloqueado: PasoRegistrado = {
    herramienta: 'geometry_3d', entrada: { tipo: 'muestra' }, parametros: { semilla: 42, max_iteraciones: 4000 }, estado: 'bloqueado',
    fecha: AHORA, entradaArchivo: { nombre: smi.name, sha256: smi.sha256 }, motores: [{ nombre: 'openchemlib', version: '9.9.9' }],
    criterios: { nombre: 'criterios.toml', sha256: 'c'.repeat(64) },
    veredictos: [{ regla: 'S1', estado: 'bloquea', motivo: 'falta declarar', criteriosArchivo: null, criteriosSha256: null, evaluadoEn: AHORA }],
  };

  test('si registrarPaso rechaza, devuelve grabado: false con un aviso que nombra el motivo, y no aplica nada', async () => {
    const e = entorno([smi]);
    const cola = crearColaRegistro(e.vigente, { registrar: async () => { throw new Error('disco lleno'); }, ahora: () => AHORA });
    const r = await grabarBloqueo(cola, 'c1', smi, bloqueado, e.alEstado);
    expect(r).toEqual({ grabado: false, aviso: avisoDeBloqueoNoGrabado(new Error('disco lleno')) });
    expect((r as { aviso: string }).aviso).toContain('disco lleno');
    expect((r as { aviso: string }).aviso).toContain('NO quedó grabado');
    e.vaciar();
    expect(e.estado.campana.files).toHaveLength(1);
  });

  test('si graba, devuelve grabado: true y aplica el experimento con el bloqueo', async () => {
    const e = entorno([smi]);
    const cola = crearColaRegistro(e.vigente, { ahora: () => AHORA });
    expect(await grabarBloqueo(cola, 'c1', smi, bloqueado, e.alEstado)).toEqual({ grabado: true });
    e.vaciar();
    const exp = experimentos(e.estado.campana)[0];
    expect(leerExperimento(bytesToText(exp.bytes), exp.name).pasos[0].estado).toBe('bloqueado');
  });
});
