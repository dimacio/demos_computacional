import { createHash } from 'node:crypto';
import { parse } from 'smol-toml';
import { beforeAll, describe, expect, test } from 'vitest';
import { registerOclResources } from '../src/engines/ocl3d';
import { crearCampanaVacia } from '../src/lib/campanaBase';
import { ejecutarPaso, PasoBloqueado } from '../src/lib/experimentos/ejecutor';
import { leerExperimento, type PasoRegistrado } from '../src/lib/experimentos/formato';
import {
  escritoPorLaApp,
  fusionarRegistro,
  muestraDe,
  nombreExperimentoSuelto,
  registrarPaso,
} from '../src/lib/experimentos/registro';
import { auditFileContent, bytesToText, inferFileKind, textToBytes } from '../src/lib/provenance';
import {
  exportCampaignToJson,
  importCampaignFromJson,
  normalizarCampanaCargada,
} from '../src/lib/storage';
import type { Campaign, FileKind, WorkspaceFile } from '../src/types/workspace';

// Los valores esperados no salen del módulo que se prueba: los hashes se
// calculan acá con node:crypto y las estructuras (números de paso, versiones,
// nombres) están escritas a mano. `smol-toml` se usa para leer el archivo
// escrito con un intérprete independiente del lector estricto de la app.

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const AHORA = '2026-12-31T11:00:00.000Z';
const CRITERIOS = { nombre: 'criterios.toml', sha256: 'c'.repeat(64) };
const OPENCHEMLIB = { nombre: 'openchemlib', version: '9.9.9' };

function archivo(id: string, nombre: string, kind: FileKind, texto: string, extra: Partial<WorkspaceFile> = {}): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id,
    name: nombre,
    kind,
    bytes,
    byteLength: bytes.byteLength,
    sha256: sha(bytes),
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: false,
    ...extra,
  };
}
const derivado = (id: string, nombre: string, kind: FileKind, texto: string, padre: WorkspaceFile) =>
  archivo(id, nombre, kind, texto, { origin: { type: 'generated', toolId: 'x', parentFileIds: [padre.id] } });

const smi = archivo('f_smi', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
const conf = derivado('f_conf', 'etanol_conf3d.mol', 'mol3d', 'conf3d\n', smi);
const min = derivado('f_min', 'etanol_minimizado.mol', 'mol3d', 'minimizado\n', conf);

const IONIZACION = { estado: 'sin_grupos' as const, ph: 7.4, cargaEstructura: 0, cargaDeclarada: null, cargaUsada: 0 };
const VEREDICTO = (regla: 'S1' | 'S3') => ({
  regla,
  estado: 'pasa' as const,
  motivo: `${regla}: pasa.`,
  criteriosArchivo: CRITERIOS.nombre,
  criteriosSha256: CRITERIOS.sha256,
  evaluadoEn: AHORA,
});

/** Un paso ok armado a mano; `salida` sale del archivo que se le pasa. */
function pasoOk(herramienta: PasoRegistrado['herramienta'], entrada: WorkspaceFile, salida: WorkspaceFile): PasoRegistrado {
  const p: PasoRegistrado = {
    herramienta,
    entrada: { tipo: 'muestra' },
    parametros: herramienta === 'descriptors' ? {} : { semilla: 42, max_iteraciones: 4000 },
    estado: 'ok',
    fecha: AHORA,
    entradaArchivo: { nombre: entrada.name, sha256: entrada.sha256 },
    motores: [OPENCHEMLIB],
    criterios: CRITERIOS,
    veredictos: herramienta === 'descriptors' ? [] : [VEREDICTO('S1'), VEREDICTO('S3')],
    salida: { nombre: salida.name, sha256: salida.sha256, valores: { energia: -1.5 } },
  };
  if (herramienta !== 'descriptors') p.ionizacion = IONIZACION;
  return p;
}

function pasoBloqueado(entrada: WorkspaceFile): PasoRegistrado {
  return {
    herramienta: 'geometry_3d',
    entrada: { tipo: 'muestra' },
    parametros: { semilla: 42, max_iteraciones: 4000 },
    estado: 'bloqueado',
    fecha: AHORA,
    entradaArchivo: { nombre: entrada.name, sha256: entrada.sha256 },
    motores: [OPENCHEMLIB],
    criterios: CRITERIOS,
    veredictos: [{ ...VEREDICTO('S1'), estado: 'bloquea', motivo: 'S1: falta la declaración de ionización.' }],
  };
}

const camp = (files: WorkspaceFile[], escritos?: string[]) => ({ files, ...(escritos ? { experimentosEscritos: escritos } : {}) });
const experimentos = (files: WorkspaceFile[]) => files.filter((f) => f.kind === 'experiment');
const textoDe = (f: WorkspaceFile) => bytesToText(f.bytes);

describe('muestraDe', () => {
  test('un _minimizado.mol derivado de un _conf3d.mol derivado de un .smi tiene por muestra al .smi', () => {
    expect(muestraDe(min, [smi, conf, min]).id).toBe('f_smi');
    expect(muestraDe(conf, [smi, conf, min]).id).toBe('f_smi');
    expect(muestraDe(smi, [smi, conf, min]).id).toBe('f_smi');
  });

  test('un .mol subido sin padre es su propia muestra', () => {
    const mol = archivo('f_mol', 'butanol.mol', 'mol3d', 'butanol\n');
    expect(muestraDe(mol, [smi, mol]).id).toBe('f_mol');
  });

  test('si el padre ya no está, el archivo derivado es su propia muestra', () => {
    expect(muestraDe(min, [min]).id).toBe('f_min');
    expect(muestraDe(min, [conf, min]).id).toBe('f_conf');
  });

  test('un padre que no es una estructura (p. ej. un JSON) no se sube', () => {
    const desc = derivado('f_desc', 'etanol_descriptores.json', 'descriptors', '{}\n', smi);
    const hijo = derivado('f_hijo', 'hijo.mol', 'mol3d', 'x\n', desc);
    expect(muestraDe(hijo, [smi, desc, hijo]).id).toBe('f_hijo');
  });

  test('un ciclo de padres no cuelga', () => {
    const a = archivo('f_a', 'a.mol', 'mol3d', 'a\n', { origin: { type: 'generated', parentFileIds: ['f_b'] } });
    const b = archivo('f_b', 'b.mol', 'mol3d', 'b\n', { origin: { type: 'generated', parentFileIds: ['f_a'] } });
    expect(['f_a', 'f_b']).toContain(muestraDe(a, [a, b]).id);
  });
});

describe('nombreExperimentoSuelto', () => {
  test('base sin extensión + .experimento.toml', () => {
    expect(nombreExperimentoSuelto(smi)).toBe('etanol.experimento.toml');
    expect(nombreExperimentoSuelto(archivo('f', 'Mi Ligando.v2.smi', 'smiles', 'C\n'))).toBe('Mi Ligando.v2.experimento.toml');
  });
});

describe('registrarPaso', () => {
  test('tres pasos seguidos: un solo experimento, versión 3, entrada del segundo es el paso 1, hashes intermedios escritos', async () => {
    let c = camp([smi, conf, min]);
    const hashes: string[] = [];

    c = await registrarPaso(c, smi, pasoOk('geometry_3d', smi, conf), AHORA);
    hashes.push(experimentos(c.files)[0].sha256);
    c = await registrarPaso(c, conf, pasoOk('minimize', conf, min), AHORA);
    hashes.push(experimentos(c.files)[0].sha256);
    const electr = derivado('f_el', 'etanol_electronica.json', 'electronic', '{}\n', smi);
    c = await registrarPaso(c, smi, pasoOk('electronic', smi, electr), AHORA);
    hashes.push(experimentos(c.files)[0].sha256);

    const exps = experimentos(c.files);
    expect(exps).toHaveLength(1);
    const exp = exps[0];
    expect(exp.name).toBe('etanol.experimento.toml');
    expect(exp.version).toBe(3);
    expect(exp.kind).toBe('experiment');
    expect(exp.origin).toMatchObject({ type: 'generated', parentFileIds: ['f_smi'] });
    expect(exp.sha256).toBe(sha(exp.bytes));
    expect(new Set(hashes).size).toBe(3);
    for (const h of hashes) expect(c.experimentosEscritos).toContain(h);
    expect(c.experimentosEscritos).toHaveLength(3);

    const e = leerExperimento(textoDe(exp), exp.name);
    expect(e.pasos.map((p) => p.herramienta)).toEqual(['geometry_3d', 'minimize', 'electronic']);
    expect(e.pasos[0].entrada).toEqual({ tipo: 'muestra' });
    expect(e.pasos[1].entrada).toEqual({ tipo: 'paso', numero: 1 });
    expect(e.pasos[2].entrada).toEqual({ tipo: 'muestra' });
    expect(e.muestra).toEqual({ nombre: 'etanol.smi', sha256: sha(smi.bytes), tipo: 'smiles' });
    expect(e.origen).toEqual({ tipo: 'suelto' });

    // Lectura independiente del lector de la app.
    const crudo = parse(textoDe(exp)) as { formato: number; pasos: Array<{ herramienta: string; entrada: { tipo: string; numero?: number } }> };
    expect(crudo.formato).toBe(1);
    expect(crudo.pasos[1]).toMatchObject({ herramienta: 'minimize', entrada: { tipo: 'paso', numero: 1 } });
    // El experimento que queda auditado como válido.
    expect(auditFileContent(exp.name, 'experiment', exp.bytes).verdict).toBe('acepta');
  });

  test('los archivos que no son el experimento y sus objetos no se tocan', async () => {
    const c = await registrarPaso(camp([smi, conf]), smi, pasoOk('geometry_3d', smi, conf), AHORA);
    expect(c.files[0]).toBe(smi);
    expect(c.files[1]).toBe(conf);
    expect(c.files).toHaveLength(3);
  });

  test('paso bloqueado: se agrega con estado bloqueado y sin salida ni números', async () => {
    const c = await registrarPaso(camp([smi]), smi, pasoBloqueado(smi), AHORA);
    const exp = experimentos(c.files)[0];
    const e = leerExperimento(textoDe(exp), exp.name);
    expect(e.pasos).toHaveLength(1);
    expect(e.pasos[0].estado).toBe('bloqueado');
    expect(e.pasos[0].salida).toBeUndefined();
    expect(e.pasos[0].veredictos[0]).toMatchObject({ regla: 'S1', estado: 'bloquea' });
    expect(textoDe(exp)).not.toContain('valores');
    expect(c.experimentosEscritos).toEqual([exp.sha256]);
  });

  test('un paso ok que el formato no puede leer (falta la ionización) no se graba', async () => {
    const malo = pasoOk('geometry_3d', smi, conf);
    delete malo.ionizacion;
    await expect(registrarPaso(camp([smi]), smi, malo, AHORA)).rejects.toThrow(/ionizacion/);
  });

  test('entrada que no es la muestra ni la salida de un paso ok: es la muestra de su propio experimento, con el archivo real nombrado', async () => {
    const mol = derivado('f_otro', 'otro_conf3d.mol', 'mol3d', 'otro\n', smi);
    const c = await registrarPaso(camp([smi, mol]), mol, pasoOk('minimize', mol, min), AHORA);
    const exp = experimentos(c.files)[0];
    expect(experimentos(c.files).map((f) => f.name)).toEqual(['otro_conf3d.experimento.toml']);
    const e = leerExperimento(textoDe(exp), exp.name);
    expect(e.muestra).toEqual({ nombre: 'otro_conf3d.mol', sha256: sha(mol.bytes), tipo: 'mol3d' });
    expect(e.pasos[0].entrada).toEqual({ tipo: 'muestra' });
    expect(e.pasos[0].entradaArchivo).toEqual({ nombre: 'otro_conf3d.mol', sha256: sha(mol.bytes) });
  });

  test('el paso bloqueado no cuenta como origen de una entrada: sólo los pasos ok', async () => {
    let c = await registrarPaso(camp([smi, conf]), smi, pasoBloqueado(smi), AHORA);
    c = await registrarPaso(c, conf, pasoOk('minimize', conf, min), AHORA);
    // Ningún paso ok produjo conf: es la muestra de su propio experimento (revisión final, F2).
    expect(experimentos(c.files).map((f) => f.name).sort()).toEqual(['etanol.experimento.toml', 'etanol_conf3d.experimento.toml']);
    const raiz = experimentos(c.files).find((f) => f.name === 'etanol.experimento.toml')!;
    expect(leerExperimento(textoDe(raiz), raiz.name).pasos.map((p) => p.estado)).toEqual(['bloqueado']);
    const propio = experimentos(c.files).find((f) => f.name === 'etanol_conf3d.experimento.toml')!;
    const e = leerExperimento(textoDe(propio), propio.name);
    expect(e.muestra).toEqual({ nombre: 'etanol_conf3d.mol', sha256: sha(conf.bytes), tipo: 'mol3d' });
    expect(e.pasos[0].entrada).toEqual({ tipo: 'muestra' });
  });

  test('experimento suelto ilegible: no se modifica (mismo sha256) y se crea el -2, donde se sigue', async () => {
    const roto = archivo('f_roto', 'etanol.experimento.toml', 'experiment', 'esto = no es un experimento\n', {
      origin: { type: 'generated', parentFileIds: ['f_smi'] },
    });
    let c = camp([smi, roto], [roto.sha256]);
    c = await registrarPaso(c, smi, pasoOk('geometry_3d', smi, conf), AHORA);
    expect(c.files.find((f) => f.id === 'f_roto')).toBe(roto);
    expect(roto.sha256).toBe(sha(textToBytes('esto = no es un experimento\n')));
    const nuevo = c.files.find((f) => f.name === 'etanol.experimento-2.toml')!;
    expect(nuevo).toBeDefined();
    expect(nuevo.version).toBe(1);

    c = await registrarPaso(c, conf, pasoOk('minimize', conf, min), AHORA);
    expect(c.files.filter((f) => f.name === 'etanol.experimento-2.toml')).toHaveLength(1);
    expect(c.files.find((f) => f.name === 'etanol.experimento-2.toml')!.version).toBe(2);
    expect(c.files.some((f) => f.name === 'etanol.experimento-3.toml')).toBe(false);
    expect(c.files.find((f) => f.id === 'f_roto')).toBe(roto);
  });

  test('con el -2 ocupado también, el primer número libre es el 3', async () => {
    const roto1 = archivo('f_r1', 'etanol.experimento.toml', 'experiment', 'a = 1\n');
    const roto2 = archivo('f_r2', 'etanol.experimento-2.toml', 'experiment', 'b = 2\n');
    const c = await registrarPaso(camp([smi, roto1, roto2]), smi, pasoOk('geometry_3d', smi, conf), AHORA);
    expect(c.files.some((f) => f.name === 'etanol.experimento-3.toml')).toBe(true);
    expect(c.files.find((f) => f.id === 'f_r1')).toBe(roto1);
    expect(c.files.find((f) => f.id === 'f_r2')).toBe(roto2);
  });

  test('un experimento legible que la app no escribió (subido o editado a mano) tampoco se toca ni se avala', async () => {
    // Lo escribe la app y después se le cambia un byte a mano.
    const base = await registrarPaso(camp([smi, conf]), smi, pasoOk('geometry_3d', smi, conf), AHORA);
    const original = experimentos(base.files)[0];
    const editado = { ...original, bytes: textToBytes(textoDe(original).replace('42', '43')) };
    editado.sha256 = sha(editado.bytes);
    // El segundo paso parte de la muestra (con F2, uno sobre conf iría al experimento propio de conf: el editado no avala que conf salió de él).
    const desc = derivado('f_desc2', 'etanol_descriptores.json', 'descriptors', '{}\n', smi);
    const c = await registrarPaso(camp([smi, conf, editado], base.experimentosEscritos), smi, pasoOk('descriptors', smi, desc), AHORA);
    expect(c.files.find((f) => f.id === editado.id)).toBe(editado);
    expect(c.files.some((f) => f.name === 'etanol.experimento-2.toml')).toBe(true);
    expect(c.experimentosEscritos).not.toContain(editado.sha256);
    // Un tercer paso sigue en el mismo -2: no aparece un -3.
    const electr = derivado('f_el3', 'etanol_electronica.json', 'electronic', '{}\n', smi);
    const c3 = await registrarPaso(c, smi, pasoOk('electronic', smi, electr), AHORA);
    expect(c3.files.filter((f) => f.name === 'etanol.experimento-2.toml')).toHaveLength(1);
    expect(c3.files.find((f) => f.name === 'etanol.experimento-2.toml')!.version).toBe(2);
    expect(c3.files.some((f) => f.name === 'etanol.experimento-3.toml')).toBe(false);
    expect(c3.files.find((f) => f.id === editado.id)).toBe(editado);
  });

  test('un experimento de otra muestra con el mismo nombre no se reutiliza', async () => {
    const otraMuestra = archivo('f_smi2', 'etanol.mol', 'mol3d', 'otra muestra\n');
    const c1 = await registrarPaso(camp([otraMuestra]), otraMuestra, pasoOk('minimize', otraMuestra, min), AHORA);
    expect(experimentos(c1.files)[0].name).toBe('etanol.experimento.toml');
    const c2 = await registrarPaso({ files: [...c1.files, smi], experimentosEscritos: c1.experimentosEscritos }, smi, pasoOk('geometry_3d', smi, conf), AHORA);
    expect(experimentos(c2.files).map((f) => f.name).sort()).toEqual(['etanol.experimento-2.toml', 'etanol.experimento.toml']);
  });

  test('sin experimentosEscritos en la campaña: lo trata como lista vacía', async () => {
    const c = await registrarPaso({ files: [smi] }, smi, pasoOk('geometry_3d', smi, conf), AHORA);
    expect(c.experimentosEscritos).toEqual([experimentos(c.files)[0].sha256]);
  });

  test('con pasos reales del ejecutor: ok y bloqueado se graban y se leen de vuelta', async () => {
    await registerOclResources();
    const base = await crearCampanaVacia('Registro', 'desc', '2026-12-31T10:00:00.000Z');
    const entrada = archivo('f_et', 'etanol_real.smi', 'smiles', 'CCO\tetanol\n');
    const acetico = archivo('f_ac', 'acetico.smi', 'smiles', 'CC(=O)O\tacetico\n');
    const files = [...base.files, entrada, acetico];
    const ok = await ejecutarPaso('geometry_3d', entrada, { tipo: 'muestra' }, { files, ahora: AHORA });
    const bloqueado = (await ejecutarPaso('geometry_3d', acetico, { tipo: 'muestra' }, { files, ahora: AHORA }).catch((e: unknown) => e)) as PasoBloqueado;
    expect(bloqueado).toBeInstanceOf(PasoBloqueado);
    const desc = await ejecutarPaso('descriptors', entrada, { tipo: 'muestra' }, { files, ahora: AHORA });

    let c = camp(files);
    c = await registrarPaso(c, entrada, ok.registro, AHORA);
    c = await registrarPaso(c, entrada, desc.registro, AHORA);
    c = await registrarPaso(c, acetico, bloqueado.registro, AHORA);
    const exps = experimentos(c.files);
    expect(exps.map((f) => f.name).sort()).toEqual(['acetico.experimento.toml', 'etanol_real.experimento.toml']);
    const e = leerExperimento(textoDe(exps.find((f) => f.name === 'etanol_real.experimento.toml')!), 'x');
    expect(e.pasos.map((p) => p.estado)).toEqual(['ok', 'ok']);
    expect(e.pasos[0].salida?.sha256).toBe(sha(ok.archivo.bytes));
    const b = leerExperimento(textoDe(exps.find((f) => f.name === 'acetico.experimento.toml')!), 'x');
    expect(b.pasos[0].estado).toBe('bloqueado');
    expect(b.pasos[0].salida).toBeUndefined();
  }, 60_000);
});

describe('escritoPorLaApp', () => {
  test('verdadero para el experimento que escribió la app y su hash está en la lista', async () => {
    const c = await registrarPaso(camp([smi]), smi, pasoOk('geometry_3d', smi, conf), AHORA);
    expect(escritoPorLaApp(experimentos(c.files)[0], c)).toBe(true);
  });

  test('falso para un experimento cuyo contenido se editó (su hash ya no está en la lista)', async () => {
    const c = await registrarPaso(camp([smi]), smi, pasoOk('geometry_3d', smi, conf), AHORA);
    const original = experimentos(c.files)[0];
    const bytes = textToBytes(textoDe(original) + '# editado a mano\n');
    const editado = { ...original, bytes, sha256: sha(bytes) };
    expect(editado.sha256).not.toBe(original.sha256);
    expect(escritoPorLaApp(editado, c)).toBe(false);
  });

  test('falso para uno importado como uploaded, aunque su hash esté en la lista', async () => {
    const c = await registrarPaso(camp([smi]), smi, pasoOk('geometry_3d', smi, conf), AHORA);
    const original = experimentos(c.files)[0];
    const subido = { ...original, origin: { type: 'uploaded' as const, parentFileIds: [] } };
    expect(escritoPorLaApp(subido, c)).toBe(false);
  });

  test('falso si la campaña no trae la lista, y para un archivo que no es un experimento', () => {
    const x = archivo('f_x', 'x.experimento.toml', 'experiment', 'a = 1\n', { origin: { type: 'generated', parentFileIds: [] } });
    expect(escritoPorLaApp(x, {})).toBe(false);
    expect(escritoPorLaApp(smi, { experimentosEscritos: [smi.sha256] })).toBe(false);
  });
});

describe('fusionarRegistro', () => {
  const campana = (files: WorkspaceFile[], escritos?: string[]): Campaign => ({
    id: 'c', name: 'c', description: '', createdAt: AHORA, updatedAt: AHORA, messages: [], files, ...(escritos ? { experimentosEscritos: escritos } : {}),
  });

  test('agrega el experimento nuevo y la huella sin pisar un archivo que llegó mientras tanto', async () => {
    const antes = camp([smi]);
    const despues = await registrarPaso(antes, smi, pasoOk('geometry_3d', smi, conf), AHORA);
    const llegoDespues = archivo('f_nuevo', 'otro.smi', 'smiles', 'CC\n');
    const r = fusionarRegistro(campana([smi, llegoDespues], ['h'.repeat(64)]), antes, despues);
    expect(r.files.map((f) => f.name)).toEqual(['etanol.smi', 'otro.smi', 'etanol.experimento.toml']);
    expect(r.experimentosEscritos).toEqual(['h'.repeat(64), experimentos(despues.files)[0].sha256]);
  });

  test('reemplaza por id la versión anterior del experimento, sin duplicarla', async () => {
    const a = await registrarPaso(camp([smi, conf]), smi, pasoOk('geometry_3d', smi, conf), AHORA);
    const b = await registrarPaso(a, conf, pasoOk('minimize', conf, min), AHORA);
    const r = fusionarRegistro(campana(a.files, a.experimentosEscritos), a, b);
    expect(experimentos(r.files)).toHaveLength(1);
    expect(experimentos(r.files)[0].version).toBe(2);
    expect(r.experimentosEscritos).toEqual(b.experimentosEscritos);
  });

  test('no resucita un experimento que el usuario borró mientras el paso estaba en curso', async () => {
    const a = await registrarPaso(camp([smi, conf]), smi, pasoOk('geometry_3d', smi, conf), AHORA);
    const b = await registrarPaso(a, conf, pasoOk('minimize', conf, min), AHORA);
    const sinExperimento = campana(a.files.filter((f) => f.kind !== 'experiment'), a.experimentosEscritos);
    const r = fusionarRegistro(sinExperimento, a, b);
    expect(experimentos(r.files)).toEqual([]);
    expect(r.files.map((f) => f.name)).toEqual(['etanol.smi', 'etanol_conf3d.mol']);
  });

  test('aplicarlo dos veces no duplica huellas ni archivos', async () => {
    const antes = camp([smi]);
    const despues = await registrarPaso(antes, smi, pasoOk('geometry_3d', smi, conf), AHORA);
    const una = fusionarRegistro(campana([smi]), antes, despues);
    const dos = fusionarRegistro(una, antes, despues);
    expect(dos.files).toHaveLength(2);
    expect(dos.experimentosEscritos).toHaveLength(1);
  });
});

describe('inferFileKind: .toml', () => {
  test.each([
    ['criterios.toml', 'criteria'],
    ['otro.toml', 'criteria'],
    ['x.metodo.toml', 'method'],
    ['X.METODO.TOML', 'method'],
    ['x.experimento.toml', 'experiment'],
    ['x.experimento-2.toml', 'experiment'],
    ['x.experimento_rep1.toml', 'experiment'],
    ['x.experimento_m1.toml', 'experiment'],
    ['Mi Ligando.experimento.toml', 'experiment'],
    ['experimento.toml', 'criteria'],
    ['x.experimentos.toml', 'experiment'],
    ['mi_experimento.toml', 'criteria'],
    ['x.metodo.json', 'raw'],
  ])('%s → %s', (nombre, esperado) => {
    expect(inferFileKind(nombre)).toBe(esperado);
  });
});

describe('campaña guardada: normalizar, exportar, importar', () => {
  const vieja = (): Campaign => ({
    id: 'camp_vieja',
    name: 'Vieja',
    description: 'Guardada antes de grabar experimentos',
    createdAt: '2026-12-30T10:00:00.000Z',
    updatedAt: '2026-12-30T10:00:00.000Z',
    files: [smi, conf],
    messages: [],
  });

  test('una campaña sin experimentosEscritos carga con [] y sin archivos de experimento nuevos', () => {
    const { campaign } = normalizarCampanaCargada(vieja());
    expect(campaign.experimentosEscritos).toEqual([]);
    expect(campaign.files.map((f) => f.name)).toEqual(['etanol.smi', 'etanol_conf3d.mol']);
    expect(campaign.files.filter((f) => f.kind === 'experiment')).toEqual([]);
  });

  test('normalizar es idempotente y conserva la lista que trae; descarta entradas que no son texto', () => {
    const una = normalizarCampanaCargada({ ...vieja(), experimentosEscritos: ['a'.repeat(64)] }).campaign;
    expect(una.experimentosEscritos).toEqual(['a'.repeat(64)]);
    expect(normalizarCampanaCargada(una).campaign.experimentosEscritos).toEqual(['a'.repeat(64)]);
    const sucia = normalizarCampanaCargada({ ...vieja(), experimentosEscritos: ['b'.repeat(64), 3, null] as never }).campaign;
    expect(sucia.experimentosEscritos).toEqual(['b'.repeat(64)]);
    const noLista = normalizarCampanaCargada({ ...vieja(), experimentosEscritos: 'x' as never }).campaign;
    expect(noLista.experimentosEscritos).toEqual([]);
  });

  test('exportar e importar conserva el archivo de experimento (byte a byte) y la lista de huellas', async () => {
    const r = await registrarPaso(camp([smi, conf]), smi, pasoOk('geometry_3d', smi, conf), AHORA);
    const original: Campaign = { ...vieja(), files: r.files, experimentosEscritos: r.experimentosEscritos };
    const json = exportCampaignToJson(original);
    expect(JSON.parse(json).experimentosEscritos).toEqual(r.experimentosEscritos);
    const { campaign, mismatchCount } = await importCampaignFromJson(json);
    expect(mismatchCount).toBe(0);
    expect(campaign.experimentosEscritos).toEqual(r.experimentosEscritos);
    const exp0 = experimentos(r.files)[0];
    const exp1 = experimentos(campaign.files)[0];
    expect(exp1.name).toBe(exp0.name);
    expect(exp1.sha256).toBe(exp0.sha256);
    expect(Array.from(exp1.bytes)).toEqual(Array.from(exp0.bytes));
    expect(escritoPorLaApp(exp1, campaign)).toBe(true);
  });

  test('importar un paquete sin la lista (versión anterior) deja []', async () => {
    const json = JSON.parse(exportCampaignToJson(vieja()));
    delete json.experimentosEscritos;
    const { campaign } = await importCampaignFromJson(JSON.stringify(json));
    expect(campaign.experimentosEscritos).toEqual([]);
  });
});
