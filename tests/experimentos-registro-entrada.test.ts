import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, test } from 'vitest';
import { registerOclResources } from '../src/engines/ocl3d';
import { crearCampanaVacia } from '../src/lib/campanaBase';
import { ejecutarPaso } from '../src/lib/experimentos/ejecutor';
import { leerExperimento, type PasoRegistrado } from '../src/lib/experimentos/formato';
import { registrarPaso } from '../src/lib/experimentos/registro';
import { metodoDesdeExperimento, repetirExperimento } from '../src/lib/experimentos/repeticion';
import { auditFileContent, bytesToText, textToBytes } from '../src/lib/provenance';
import type { FileKind, WorkspaceFile } from '../src/types/workspace';

// F2: un archivo que ningún paso grabado produjo es la muestra de su propio
// experimento suelto; el registro dice de dónde salió de verdad la entrada.
// Nombres, números de paso y estructuras esperadas escritos a mano; hashes con node:crypto.

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const AHORA = '2026-12-31T11:00:00.000Z';
const CRITERIOS = { nombre: 'criterios.toml', sha256: 'c'.repeat(64) };
const IONIZACION = { estado: 'sin_grupos' as const, ph: 7.4, cargaEstructura: 0, cargaDeclarada: null, cargaUsada: 0 };

function archivo(id: string, nombre: string, kind: FileKind, texto: string, padre?: WorkspaceFile): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id, name: nombre, kind, bytes, byteLength: bytes.byteLength, sha256: sha(bytes), createdAt: AHORA, version: 1,
    origin: padre ? { type: 'generated', toolId: 'x', parentFileIds: [padre.id] } : { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: false,
  };
}

function pasoOk(herramienta: PasoRegistrado['herramienta'], entrada: WorkspaceFile, salida: WorkspaceFile, parametros: PasoRegistrado['parametros']): PasoRegistrado {
  return {
    herramienta, entrada: { tipo: 'muestra' }, parametros, estado: 'ok', fecha: AHORA,
    entradaArchivo: { nombre: entrada.name, sha256: entrada.sha256 },
    motores: [{ nombre: 'openchemlib', version: '9.9.9' }], criterios: CRITERIOS, veredictos: [], ionizacion: IONIZACION,
    salida: { nombre: salida.name, sha256: salida.sha256, valores: { energia: -1 } },
  };
}

const smi = archivo('f_smi', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
const conf = archivo('f_conf', 'etanol_conf3d.mol', 'mol3d', 'conf3d\n', smi);
const min = archivo('f_min', 'etanol_conf3d_minimizado.mol', 'mol3d', 'minimizado\n', conf);
const rep1 = archivo('f_rep1', 'etanol_conf3d_rep1.mol', 'mol3d', 'conf3d de la repeticion 1\n', smi);
const rep1Min = archivo('f_rep1min', 'etanol_conf3d_rep1_minimizado.mol', 'mol3d', 'minimizado de rep1\n', rep1);
const rep1El = archivo('f_rep1el', 'etanol_conf3d_rep1_minimizado_electronica.json', 'electronic', '{}\n', rep1Min);

const experimentos = (files: WorkspaceFile[]) => files.filter((f) => f.kind === 'experiment');
const leido = (files: WorkspaceFile[], nombre: string) => {
  const f = files.find((x) => x.name === nombre);
  if (!f) throw new Error(`no está ${nombre}; hay: ${files.map((x) => x.name).join(', ')}`);
  return { archivo: f, exp: leerExperimento(bytesToText(f.bytes), f.name) };
};

describe('F2: de dónde tomó su entrada el paso', () => {
  test('cadena normal (muestra → conf3d → minimizado): un solo experimento, la entrada del segundo paso es el paso 1', async () => {
    let c: { files: WorkspaceFile[]; experimentosEscritos?: string[] } = { files: [smi, conf, min] };
    c = await registrarPaso(c, smi, pasoOk('geometry_3d', smi, conf, { semilla: 42, max_iteraciones: 4000 }), AHORA);
    c = await registrarPaso(c, conf, pasoOk('minimize', conf, min, { max_iteraciones: 4000 }), AHORA);
    expect(experimentos(c.files).map((f) => f.name)).toEqual(['etanol.experimento.toml']);
    const { exp } = leido(c.files, 'etanol.experimento.toml');
    expect(exp.pasos.map((p) => p.entrada)).toEqual([{ tipo: 'muestra' }, { tipo: 'paso', numero: 1 }]);
    expect(exp.muestra).toEqual({ nombre: 'etanol.smi', sha256: sha(smi.bytes), tipo: 'smiles' });
  });

  test('minimizar la salida de una repetición (…_rep1.mol): experimento propio con esa muestra; el de la raíz no cambia', async () => {
    let c: { files: WorkspaceFile[]; experimentosEscritos?: string[] } = { files: [smi, conf, rep1, rep1Min] };
    c = await registrarPaso(c, smi, pasoOk('geometry_3d', smi, conf, { semilla: 42, max_iteraciones: 4000 }), AHORA);
    const raiz = leido(c.files, 'etanol.experimento.toml').archivo;
    c = await registrarPaso(c, rep1, pasoOk('minimize', rep1, rep1Min, { max_iteraciones: 4000 }), AHORA);

    expect(experimentos(c.files).map((f) => f.name).sort()).toEqual(['etanol.experimento.toml', 'etanol_conf3d_rep1.experimento.toml']);
    expect(c.files.find((f) => f.name === 'etanol.experimento.toml')).toBe(raiz);
    const { archivo: a, exp } = leido(c.files, 'etanol_conf3d_rep1.experimento.toml');
    expect(exp.muestra).toEqual({ nombre: 'etanol_conf3d_rep1.mol', sha256: sha(rep1.bytes), tipo: 'mol3d' });
    expect(exp.origen).toEqual({ tipo: 'suelto' });
    expect(exp.pasos).toHaveLength(1);
    expect(exp.pasos[0]).toMatchObject({ herramienta: 'minimize', entrada: { tipo: 'muestra' }, parametros: { max_iteraciones: 4000 } });
    expect(exp.pasos[0].entradaArchivo).toEqual({ nombre: 'etanol_conf3d_rep1.mol', sha256: sha(rep1.bytes) });
    expect(a.origin.parentFileIds).toEqual(['f_rep1']);
    expect(c.experimentosEscritos).toContain(sha(a.bytes));

    // Un paso sobre la salida de ese paso sigue en el mismo experimento.
    c = await registrarPaso(c, rep1Min, pasoOk('electronic', rep1Min, rep1El, { semilla: 42, max_iteraciones: 4000 }), AHORA);
    expect(experimentos(c.files).map((f) => f.name).sort()).toEqual(['etanol.experimento.toml', 'etanol_conf3d_rep1.experimento.toml']);
    const siguiente = leido(c.files, 'etanol_conf3d_rep1.experimento.toml');
    expect(siguiente.archivo.version).toBe(2);
    expect(siguiente.exp.pasos.map((p) => p.entrada)).toEqual([{ tipo: 'muestra' }, { tipo: 'paso', numero: 1 }]);
    expect(leido(c.files, 'etanol.experimento.toml').exp.pasos).toHaveLength(1);
  });

  test('un paso sobre una salida anterior al registro (ningún experimento la produjo): su propio experimento; la raíz no recibe nada', async () => {
    const c = await registrarPaso({ files: [smi, conf, min] }, conf, pasoOk('minimize', conf, min, { max_iteraciones: 4000 }), AHORA);
    expect(experimentos(c.files).map((f) => f.name)).toEqual(['etanol_conf3d.experimento.toml']);
    const { exp } = leido(c.files, 'etanol_conf3d.experimento.toml');
    expect(exp.muestra).toEqual({ nombre: 'etanol_conf3d.mol', sha256: sha(conf.bytes), tipo: 'mol3d' });
    expect(exp.pasos[0].entrada).toEqual({ tipo: 'muestra' });
  });

  test('geometry_3d sobre un .mol derivado así: la muestra registrada es el .mol, no el .smi', async () => {
    const salida = archivo('f_g', 'etanol_conf3d_rep1_conf3d.mol', 'mol3d', 'otra geometria\n', rep1);
    const c = await registrarPaso({ files: [smi, rep1, salida] }, rep1, pasoOk('geometry_3d', rep1, salida, { semilla: 42, max_iteraciones: 4000 }), AHORA);
    const { exp } = leido(c.files, 'etanol_conf3d_rep1.experimento.toml');
    expect(exp.muestra).toEqual({ nombre: 'etanol_conf3d_rep1.mol', sha256: sha(rep1.bytes), tipo: 'mol3d' });
    expect(exp.pasos[0]).toMatchObject({ herramienta: 'geometry_3d', entrada: { tipo: 'muestra' } });
    expect(c.files.some((f) => f.name === 'etanol.experimento.toml')).toBe(false);
  });
});

describe('F2 con los motores reales: el experimento se puede repetir y guardar como método', () => {
  let base: WorkspaceFile[];
  beforeAll(async () => {
    await registerOclResources();
    base = (await crearCampanaVacia('F2', 'desc', '2026-12-31T10:00:00.000Z')).files;
  });

  /** Archivo de la campaña a partir de una salida del ejecutor. */
  function deSalida(id: string, r: Awaited<ReturnType<typeof ejecutarPaso>>, padre: WorkspaceFile): WorkspaceFile {
    const bytes = r.archivo.bytes;
    return {
      id, name: r.archivo.nombre, kind: r.archivo.kind, bytes, byteLength: bytes.byteLength, sha256: sha(bytes), createdAt: AHORA, version: 1,
      origin: { type: 'generated', toolId: r.registro.herramienta, parentFileIds: [padre.id] },
      audit: auditFileContent(r.archivo.nombre, r.archivo.kind, bytes), selectedForContext: true,
    };
  }

  test('minimizar …_rep1.mol, después repetir ese experimento y el de la muestra: los dos corren', async () => {
    const et = archivo('f_et', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
    let files = [...base, et];
    // El experimento de la muestra: geometría 3D sobre el .smi.
    const g = await ejecutarPaso('geometry_3d', et, { tipo: 'muestra' }, { files, ahora: AHORA });
    const confReal = deSalida('f_confreal', g, et);
    files = [...files, confReal];
    let c = await registrarPaso({ files }, et, g.registro, AHORA);
    // Una salida «de repetición» (otra geometría con sufijo), hija del .smi, que ningún paso del experimento suelto produjo.
    const gr = await ejecutarPaso('geometry_3d', et, { tipo: 'muestra' }, { files: c.files, ahora: AHORA, sufijo: '_rep1', parametros: { semilla: 7 } });
    const repReal = deSalida('f_repreal', gr, et);
    expect(repReal.name).toBe('etanol_conf3d_rep1.mol');
    c = { ...c, files: [...c.files, repReal] };
    const m = await ejecutarPaso('minimize', repReal, { tipo: 'muestra' }, { files: c.files, ahora: AHORA });
    c = await registrarPaso({ ...c, files: [...c.files, deSalida('f_minreal', m, repReal)] }, repReal, m.registro, AHORA);

    const propio = leido(c.files, 'etanol_conf3d_rep1.experimento.toml');
    expect(propio.exp.muestra.nombre).toBe('etanol_conf3d_rep1.mol');
    expect(propio.exp.pasos[0].parametros).toEqual({ max_iteraciones: 4000 });

    const r = await repetirExperimento(propio.archivo, c, { ahora: AHORA });
    const rep = leerExperimento(bytesToText(r.experimento.bytes), r.experimento.name);
    expect(r.experimento.name).toBe('etanol_conf3d_rep1.experimento_rep2.toml');
    expect(rep.pasos.map((p) => p.estado)).toEqual(['ok']);
    expect(rep.pasos[0].entradaArchivo).toEqual({ nombre: 'etanol_conf3d_rep1.mol', sha256: sha(repReal.bytes) });
    expect(rep.pasos[0].comparacion!.every((x) => x.identico)).toBe(true);
    // F8: la salida de la repetición está en la campaña con el nombre y el hash que registra el paso.
    const enArbol = r.campana.files.filter((f) => f.name === rep.pasos[0].salida!.nombre);
    expect(enArbol.map((f) => f.sha256)).toEqual([rep.pasos[0].salida!.sha256]);
    expect(rep.pasos[0].salida!.nombre).toBe('etanol_conf3d_rep1_minimizado_rep2.mol');

    // El experimento de la muestra no quedó sin poder repetirse.
    const raiz = leido(c.files, 'etanol.experimento.toml');
    expect(raiz.exp.pasos).toHaveLength(1);
    const rr = await repetirExperimento(raiz.archivo, c, { ahora: AHORA });
    expect(leerExperimento(bytesToText(rr.experimento.bytes), rr.experimento.name).pasos.map((p) => p.estado)).toEqual(['ok']);

    // «Guardar como método» describe lo que corrió: minimizar una muestra mol3d con max_iteraciones.
    const metodo = metodoDesdeExperimento(propio.exp, propio.archivo, AHORA);
    expect(metodo.tipoMuestra).toEqual(['mol3d']);
    expect(metodo.pasos).toEqual([{ herramienta: 'minimize', entrada: { tipo: 'muestra' }, parametros: { max_iteraciones: 4000 } }]);
  }, 120_000);

  test('geometry_3d sobre …_rep1.mol: la repetición corre desde el .mol, no desde el .smi', async () => {
    const et = archivo('f_et2', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
    let files = [...base, et];
    const gr = await ejecutarPaso('geometry_3d', et, { tipo: 'muestra' }, { files, ahora: AHORA, sufijo: '_rep1' });
    const repReal = deSalida('f_rep2', gr, et);
    files = [...files, repReal];
    const g = await ejecutarPaso('geometry_3d', repReal, { tipo: 'muestra' }, { files, ahora: AHORA });
    const c = await registrarPaso({ files: [...files, deSalida('f_g2', g, repReal)] }, repReal, g.registro, AHORA);
    const propio = leido(c.files, 'etanol_conf3d_rep1.experimento.toml');
    expect(propio.exp.muestra).toEqual({ nombre: 'etanol_conf3d_rep1.mol', sha256: sha(repReal.bytes), tipo: 'mol3d' });
    const r = await repetirExperimento(propio.archivo, c, { ahora: AHORA });
    const rep = leerExperimento(bytesToText(r.experimento.bytes), r.experimento.name);
    expect(rep.pasos[0].estado).toBe('ok');
    expect(rep.pasos[0].entradaArchivo).toEqual({ nombre: 'etanol_conf3d_rep1.mol', sha256: sha(repReal.bytes) });
  }, 120_000);
});
