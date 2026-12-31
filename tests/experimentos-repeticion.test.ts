import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { registerOclResources } from '../src/engines/ocl3d';
import { MOTORES } from '../src/engines/versiones';
import { crearCampanaVacia } from '../src/lib/campanaBase';
import { declaracionDeArchivo } from '../src/lib/calculos';
import { detectIonizableGroups } from '../src/lib/interlocks';
import { construirDeclaracion, InterlockError } from '../src/lib/interlocks';
import * as ejecutor from '../src/lib/experimentos/ejecutor';
import {
  leerExperimento,
  serializarExperimento,
  type DiferenciaR1,
  type Experimento,
  type PasoRegistrado,
} from '../src/lib/experimentos/formato';
import { escritoPorLaApp, registrarPaso } from '../src/lib/experimentos/registro';
import {
  compararValores,
  diferenciasR1,
  MuestraAusente,
  repetirExperimento,
  registrarRepeticionCancelada,
} from '../src/lib/experimentos/repeticion';
import { bytesToText, textToBytes } from '../src/lib/provenance';
import type { Campaign, FileKind, WorkspaceFile } from '../src/types/workspace';

// Los valores esperados no salen del módulo que se prueba: los hashes se calculan
// acá con node:crypto, las versiones salen de MOTORES (que lee node_modules) y los
// experimentos «escritos a mano» y las estructuras esperadas están escritos en el test.

vi.mock('../src/lib/experimentos/ejecutor', async (original) => {
  const m = await original<typeof import('../src/lib/experimentos/ejecutor')>();
  return { ...m, ejecutarPaso: vi.fn(m.ejecutarPaso) };
});

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const AHORA = '2026-12-31T12:00:00.000Z';
const REP = '2026-12-31T13:00:00.000Z';
type Camp = Pick<Campaign, 'files' | 'experimentosEscritos'>;

function archivo(id: string, nombre: string, kind: FileKind, texto: string, padre?: WorkspaceFile, origen: 'generated' | 'uploaded' = 'uploaded'): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id, name: nombre, kind, bytes, byteLength: bytes.byteLength, sha256: sha(bytes), createdAt: AHORA, version: 1,
    origin: padre ? { type: 'generated', parentFileIds: [padre.id] } : { type: origen, parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: false,
  } as WorkspaceFile;
}
const conBytes = (f: WorkspaceFile, texto: string): WorkspaceFile => {
  const bytes = textToBytes(texto);
  return { ...f, bytes, byteLength: bytes.byteLength, sha256: sha(bytes) };
};

let base: WorkspaceFile[];
let criterios: WorkspaceFile;
beforeAll(async () => {
  await registerOclResources();
  base = (await crearCampanaVacia('Repetición', 'desc', AHORA)).files;
  criterios = base.find((f) => f.kind === 'criteria')!;
});

/** Corre una cadena por el ejecutor y la graba como lo hace la app (registrarPaso + la salida en el árbol). */
async function correrOriginal(
  files: WorkspaceFile[],
  muestra: WorkspaceFile,
  pasos: Array<{ h: 'descriptors' | 'geometry_3d' | 'minimize'; de?: number }>
): Promise<{ campana: Camp; experimento: WorkspaceFile; salidas: WorkspaceFile[] }> {
  let campana: Camp = { files: [...files, muestra], experimentosEscritos: [] };
  const salidas: WorkspaceFile[] = [];
  for (const [i, p] of pasos.entries()) {
    const entrada = p.de ? salidas[p.de - 1] : muestra;
    const r = await ejecutor.ejecutarPaso(p.h, entrada, { tipo: 'muestra' }, { files: campana.files, ahora: AHORA });
    const salida = archivo(`f_orig_${i}`, r.archivo.nombre, r.archivo.kind, bytesToText(r.archivo.bytes), entrada, 'generated');
    campana = await registrarPaso(campana, entrada, r.registro, AHORA);
    campana = { ...campana, files: [...campana.files, salida] };
    salidas.push(salida);
  }
  return { campana, experimento: campana.files.find((f) => f.kind === 'experiment')!, salidas };
}
const etanol = () => archivo('f_etanol', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
const CADENA = [{ h: 'descriptors' as const }, { h: 'geometry_3d' as const }, { h: 'minimize' as const, de: 2 }];

const ejecutarPasoMock = vi.mocked(ejecutor.ejecutarPaso);
const sinPasos = () => ejecutarPasoMock.mockClear();
const hojas = (c: Camp) => c.files.map((f) => f.name);

/** Cambia el archivo de criterios por otro con el pH cambiado (7.4 → 6.0). */
function conCriteriosEditados(c: Camp): Camp {
  const texto = bytesToText(criterios.bytes);
  expect(texto).toContain('pH = 7.4');
  const nuevo = conBytes(criterios, texto.replace('pH = 7.4', 'pH = 6.0'));
  return { ...c, files: c.files.map((f) => (f.id === criterios.id ? nuevo : f)) };
}

describe('R1: repetir sin diferencias', () => {
  test('sin cambios: diferenciasR1 es [] y repite sin confirmación, comparando contra el original', async () => {
    const { campana, experimento, salidas } = await correrOriginal(base, etanol(), CADENA);
    expect(diferenciasR1(leerExperimento(bytesToText(experimento.bytes), experimento.name), experimento, campana)).toEqual([]);
    const antes = campana.files.length;
    sinPasos();
    const r = await repetirExperimento(experimento, campana, { ahora: REP });
    expect(ejecutarPasoMock).toHaveBeenCalledTimes(3);
    expect(r.detenidoEn).toBeUndefined();
    expect(r.experimento.name).toBe('etanol.experimento_rep1.toml');
    const nuevo = leerExperimento(bytesToText(r.experimento.bytes), r.experimento.name);
    expect(nuevo.constanciaR1).toBeUndefined();
    expect(nuevo.origen).toEqual({ tipo: 'repeticion', de: { nombre: 'etanol.experimento.toml', sha256: sha(experimento.bytes) } });
    expect(nuevo.pasos.map((p) => p.estado)).toEqual(['ok', 'ok', 'ok']);
    expect(nuevo.pasos.map((p) => p.salida?.nombre)).toEqual(['etanol_descriptores_rep1.json', 'etanol_conf3d_rep1.mol', 'etanol_conf3d_rep1_minimizado_rep1.mol']);
    // el paso 3 toma la salida NUEVA del paso 2, no la original
    expect(nuevo.pasos[2].entrada).toEqual({ tipo: 'paso', numero: 2 });
    expect(nuevo.pasos[2].entradaArchivo?.nombre).toBe('etanol_conf3d_rep1.mol');
    // salidas nuevas: archivos nuevos en el árbol; los originales intactos
    expect(r.campana.files.length).toBe(antes + 4);
    for (const f of campana.files) expect(r.campana.files.find((g) => g.id === f.id)).toBe(f);
    for (const o of salidas) expect(r.campana.files.find((g) => g.id === o.id)!.sha256).toBe(o.sha256);
    expect(r.campana.experimentosEscritos).toContain(r.experimento.sha256);
    expect(r.experimento.sha256).toBe(sha(r.experimento.bytes));
    expect(escritoPorLaApp(r.experimento, r.campana)).toBe(true);
    // comparación contra los valores del original (determinista: misma semilla y tope)
    for (const [i, p] of nuevo.pasos.entries()) {
      const orig = leerExperimento(bytesToText(experimento.bytes), experimento.name).pasos[i].salida!.valores;
      expect(p.comparacion!.map((c) => c.clave)).toEqual(Object.keys(orig));
      for (const c of p.comparacion!) {
        expect(c.original).toBe(orig[c.clave]);
        expect(c.nuevo).toBe(p.salida!.valores[c.clave]);
        expect(c.identico).toBe(c.original === c.nuevo);
      }
      expect(p.comparacion!.every((c) => c.identico)).toBe(true);
    }
    // una segunda repetición toma el número libre siguiente
    const r2 = await repetirExperimento(experimento, r.campana, { ahora: REP });
    expect(r2.experimento.name).toBe('etanol.experimento_rep2.toml');
    expect(hojas(r2.campana).filter((n) => n.includes('_rep1.'))).toHaveLength(4);
  });

  test('un paso sin salida en el original no lleva comparación', async () => {
    const { campana } = await correrOriginal(base, etanol(), [{ h: 'descriptors' }]);
    const muestra = campana.files.find((f) => f.id === 'f_etanol')!;
    const exp: Experimento = {
      formato: 1, creado: AHORA, muestra: { nombre: muestra.name, sha256: muestra.sha256, tipo: 'smiles' }, origen: { tipo: 'suelto' },
      pasos: [{
        herramienta: 'descriptors', entrada: { tipo: 'muestra' }, parametros: {}, estado: 'bloqueado', fecha: AHORA,
        entradaArchivo: { nombre: muestra.name, sha256: muestra.sha256 }, motores: [MOTORES.openchemlib],
        criterios: { nombre: criterios.name, sha256: criterios.sha256 }, veredictos: [],
      }],
    };
    const f = archivo('f_exp_sin', 'etanol.experimento-2.toml', 'experiment', serializarExperimento(exp), muestra, 'generated');
    const c: Camp = { files: [...campana.files, f], experimentosEscritos: [...(campana.experimentosEscritos ?? []), f.sha256] };
    const r = await repetirExperimento(f, c, { ahora: REP });
    const nuevo = leerExperimento(bytesToText(r.experimento.bytes), r.experimento.name);
    expect(nuevo.pasos[0].estado).toBe('ok');
    expect(nuevo.pasos[0].comparacion).toBeUndefined();
  });
});

describe('R1: una diferencia por causa', () => {
  async function original() {
    return correrOriginal(base, etanol(), [{ h: 'descriptors' }, { h: 'geometry_3d' }]);
  }
  const leer = (f: WorkspaceFile) => leerExperimento(bytesToText(f.bytes), f.name);

  /** Lo que tiene que cumplir cada causa: bloquea sin confirmación, corre con la lista exacta, y bloquea con otra lista. */
  async function verificarCausa(exp: WorkspaceFile, c: Camp, esperadas: DiferenciaR1[]) {
    const dif = diferenciasR1(leer(exp), exp, c);
    expect(dif).toEqual(esperadas);
    sinPasos();
    const antes = c.files.length;
    const err = (await repetirExperimento(exp, c, { ahora: REP }).catch((e: unknown) => e)) as InterlockError;
    expect(err).toBeInstanceOf(InterlockError);
    expect(err.regla).toBe('R1');
    expect(err.veredicto.estado).toBe('bloquea');
    expect(err.veredicto.criteriosSha256).toBe(sha(c.files.find((f) => f.kind === 'criteria')!.bytes));
    for (const d of esperadas) {
      expect(err.veredicto.motivo).toContain('registrado');
      expect(err.veredicto.motivo).toContain('vigente');
      expect(err.veredicto.motivo).toContain(d.registrado);
      expect(err.veredicto.motivo).toContain(d.vigente);
    }
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
    expect(c.files.length).toBe(antes);
    // confirmación de otra lista (una diferencia de menos, o una inventada) → R1 bloquea de nuevo
    const otra = esperadas.length > 1 ? esperadas.slice(1) : [{ que: 'motor' as const, registrado: 'a', vigente: 'b' }];
    const err2 = (await repetirExperimento(exp, c, { confirmacion: { diferencias: otra }, ahora: REP }).catch((e: unknown) => e)) as InterlockError;
    expect(err2).toBeInstanceOf(InterlockError);
    expect(err2.regla).toBe('R1');
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
    // con la lista exacta corre y deja la constancia
    const r = await repetirExperimento(exp, c, { confirmacion: { diferencias: dif }, ahora: REP });
    expect(ejecutarPasoMock).toHaveBeenCalled();
    const nuevo = leer(r.experimento);
    expect(nuevo.constanciaR1).toEqual({ fecha: REP, diferencias: dif });
    expect(r.campana.files.length).toBeGreaterThan(antes);
    return nuevo;
  }

  test('criterios editados (pH 7.4 → 6.0): una sola diferencia aunque haya dos pasos', async () => {
    const { campana, experimento } = await original();
    const c = conCriteriosEditados(campana);
    const nuevaSha = sha(c.files.find((f) => f.kind === 'criteria')!.bytes);
    await verificarCausa(experimento, c, [
      { que: 'criterios', registrado: `${criterios.name} (SHA-256 ${sha(criterios.bytes)})`, vigente: `${criterios.name} (SHA-256 ${nuevaSha})` },
    ]);
  });

  test('motores del paso alterados en un experimento escrito a mano (y un paso con motor sin registrar)', async () => {
    const m = etanol();
    const paso = (h: 'descriptors' | 'geometry_3d', motores: PasoRegistrado['motores']): PasoRegistrado => ({
      herramienta: h, entrada: { tipo: 'muestra' }, parametros: h === 'descriptors' ? {} : { semilla: 42, max_iteraciones: 4000 },
      estado: 'ok', fecha: AHORA, entradaArchivo: { nombre: m.name, sha256: m.sha256 }, motores,
      criterios: { nombre: criterios.name, sha256: criterios.sha256 }, veredictos: [],
      ...(h === 'descriptors' ? {} : { ionizacion: { estado: 'sin_grupos' as const, ph: 7.4, cargaEstructura: 0, cargaDeclarada: null, cargaUsada: 0 } }),
      salida: { nombre: `x_${h}`, sha256: 'a'.repeat(64), valores: { v: 1 } },
    });
    const exp: Experimento = {
      formato: 1, creado: AHORA, muestra: { nombre: m.name, sha256: m.sha256, tipo: 'smiles' }, origen: { tipo: 'suelto' },
      pasos: [paso('descriptors', [{ nombre: 'openchemlib', version: '0.0.1' }]), paso('geometry_3d', [])],
    };
    const f = archivo('f_exp_motor', 'etanol.experimento.toml', 'experiment', serializarExperimento(exp), m, 'generated');
    // la huella figura en la lista para que la causa sea sólo el motor
    const c: Camp = { files: [...base, m, f], experimentosEscritos: [f.sha256] };
    await verificarCausa(f, c, [
      { que: 'motor', paso: 1, registrado: 'openchemlib@0.0.1', vigente: `openchemlib@${MOTORES.openchemlib.version}` },
      { que: 'motor', paso: 2, registrado: 'motor sin registrar', vigente: `openchemlib@${MOTORES.openchemlib.version}` },
    ]);
  });

  test('muestra con el contenido cambiado', async () => {
    const { campana, experimento } = await original();
    const nueva = conBytes(campana.files.find((f) => f.id === 'f_etanol')!, 'CCCO\tpropanol\n');
    const c = { ...campana, files: campana.files.map((f) => (f.id === 'f_etanol' ? nueva : f)) };
    const viejaSha = sha(textToBytes('CCO\tetanol\n'));
    await verificarCausa(experimento, c, [
      { que: 'muestra', registrado: `etanol.smi (SHA-256 ${viejaSha})`, vigente: `etanol.smi (SHA-256 ${sha(nueva.bytes)})` },
    ]);
  });

  test('declaración de ionización: sin declaración registrada, con declaración vigente', async () => {
    const { campana, experimento } = await original();
    const decl = construirDeclaracion({ ph: 7.4, grupos: [], decisiones: {}, ahora: '2026-12-31T11:00:00.000Z' });
    const m = campana.files.find((f) => f.id === 'f_etanol')!;
    const c = { ...campana, files: campana.files.map((f) => (f.id === 'f_etanol' ? { ...m, declaracionIonizacion: decl } : f)) };
    const nuevo = await verificarCausa(experimento, c, [
      {
        que: 'ionizacion', registrado: 'sin declaración',
        // claves en orden alfabético, sin la fecha `declaredAt`, como las compara R1
        vigente: '{"decisions":{},"declared":true,"groupsDetected":[],"ph":7.4}',
      },
    ]);
    expect(nuevo.pasos).toHaveLength(2);
  });

  test('declaración de ionización: la misma declaración sin cambios no es diferencia; una nueva fecha tampoco; una nueva decisión sí', async () => {
    const acetico = archivo('f_ac', 'acetico.smi', 'smiles', 'CC(=O)O\tacetico\n');
    const grupos = detectIonizableGroups('CC(=O)O', 7.4, { pkaMin: 3, pkaMax: 11 });
    expect(grupos.map((g) => g.type)).toEqual(['acido_carboxilico']);
    const declarar = (estado: 'neutro' | 'desprotonado', ahora: string) =>
      construirDeclaracion({ ph: 7.4, grupos, decisiones: { acido_carboxilico: estado }, ahora });
    const d1 = declarar('neutro', '2026-12-31T11:00:00.000Z');
    const muestra = { ...acetico, declaracionIonizacion: d1 };
    const { campana, experimento } = await correrOriginal(base, muestra, [{ h: 'geometry_3d' }]);
    const exp = leerExperimento(bytesToText(experimento.bytes), experimento.name);
    expect(exp.pasos[0].ionizacion?.estado).toBe('declarada');
    expect(diferenciasR1(exp, experimento, campana)).toEqual([]);
    // lo registrado sobrevivió al viaje por TOML tal cual (misma declaración, comparada por valor)
    expect(declaracionDeArchivo(campana.files.find((f) => f.id === 'f_ac')!)).toEqual(exp.pasos[0].ionizacion!.declaracion);

    const con = (d: typeof d1): Camp => ({ ...campana, files: campana.files.map((f) => (f.id === 'f_ac' ? { ...f, declaracionIonizacion: d } : f)) });
    // misma decisión, otra fecha (`declaredAt`): no es diferencia, el usuario no tendría nada que juzgar
    expect(diferenciasR1(exp, experimento, con(declarar('neutro', '2026-12-31T11:30:00.000Z')))).toEqual([]);
    // otra decisión
    const otraDecision = diferenciasR1(exp, experimento, con(declarar('desprotonado', '2026-12-31T11:00:00.000Z')));
    expect(otraDecision.map((d) => d.que)).toEqual(['ionizacion']);
    expect(otraDecision[0].registrado).toContain('"acido_carboxilico":"neutro"');
    expect(otraDecision[0].registrado).not.toContain('declaredAt');
    expect(otraDecision[0].vigente).not.toContain('declaredAt');
    expect(otraDecision[0].vigente).toContain('"acido_carboxilico":"desprotonado"');
    // declaración vigente borrada: «ninguna» frente a «alguna»
    const sinDecl = diferenciasR1(exp, experimento, { ...campana, files: campana.files.map((f) => (f.id === 'f_ac' ? { ...f, declaracionIonizacion: undefined } : f)) });
    expect(sinDecl).toEqual([{ que: 'ionizacion', registrado: otraDecision[0].registrado, vigente: 'sin declaración' }]);
  });

  test('un experimento de sólo descriptores no compara ionización (no la usa)', async () => {
    const { campana, experimento } = await correrOriginal(base, etanol(), [{ h: 'descriptors' }]);
    const decl = construirDeclaracion({ ph: 7.4, grupos: [], decisiones: {} });
    const c = { ...campana, files: campana.files.map((f) => (f.id === 'f_etanol' ? { ...f, declaracionIonizacion: decl } : f)) };
    expect(diferenciasR1(leer(experimento), experimento, c)).toEqual([]);
  });

  test('experimento editado a mano: origen no verificable', async () => {
    const { campana, experimento } = await original();
    const editado = conBytes(experimento, '# editado a mano\n' + bytesToText(experimento.bytes));
    const c = { ...campana, files: campana.files.map((f) => (f.id === experimento.id ? editado : f)) };
    await verificarCausa(editado, c, [{ que: 'origen', registrado: 'escrito por esta app', vigente: 'origen no verificable' }]);
  });

  test('experimento traído de otra campaña (sin su huella en la lista): origen no verificable', async () => {
    const { campana, experimento } = await original();
    const c = { ...campana, experimentosEscritos: [] };
    const dif = diferenciasR1(leer(experimento), experimento, c);
    expect(dif).toEqual([{ que: 'origen', registrado: 'escrito por esta app', vigente: 'origen no verificable' }]);
  });

  test('varias causas juntas: la lista las trae todas, en el orden criterios, motor, muestra, ionización, origen', async () => {
    const { campana, experimento } = await original();
    const nueva = conBytes(campana.files.find((f) => f.id === 'f_etanol')!, 'CCCO\tpropanol\n');
    const c0 = conCriteriosEditados({ ...campana, files: campana.files.map((f) => (f.id === 'f_etanol' ? nueva : f)), experimentosEscritos: [] });
    expect(diferenciasR1(leer(experimento), experimento, c0).map((d) => d.que)).toEqual(['criterios', 'muestra', 'origen']);
  });

  test('sin archivo de criterios en la campaña: R1 lo lista y, aun confirmado, falla nombrando los criterios antes de calcular', async () => {
    const { campana, experimento } = await original();
    const c = { ...campana, files: campana.files.filter((f) => f.kind !== 'criteria') };
    const dif = diferenciasR1(leer(experimento), experimento, c);
    expect(dif).toEqual([{ que: 'criterios', registrado: `${criterios.name} (SHA-256 ${sha(criterios.bytes)})`, vigente: 'sin archivo de criterios' }]);
    const e = await repetirExperimento(experimento, c, { confirmacion: { diferencias: dif }, ahora: REP }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(InterlockError);
    expect((e as Error).message).toContain('criterios');
    expect(c.files.length).toBe(campana.files.length - 1);
  });
});

describe('R1: muestra borrada', () => {
  test('MuestraAusente con el nombre, con o sin confirmación; no corre ningún paso', async () => {
    const { campana, experimento } = await correrOriginal(base, etanol(), [{ h: 'descriptors' }]);
    const c = { ...campana, files: campana.files.filter((f) => f.id !== 'f_etanol') };
    const exp = leerExperimento(bytesToText(experimento.bytes), experimento.name);
    expect(() => diferenciasR1(exp, experimento, c)).toThrow(MuestraAusente);
    sinPasos();
    for (const confirmacion of [undefined, { diferencias: [] as DiferenciaR1[] }]) {
      const e = (await repetirExperimento(experimento, c, { confirmacion, ahora: REP }).catch((x: unknown) => x)) as MuestraAusente;
      expect(e).toBeInstanceOf(MuestraAusente);
      expect(e).not.toBeInstanceOf(InterlockError);
      expect(e.message).toContain('etanol.smi');
      expect(e.muestra).toEqual({ nombre: 'etanol.smi', sha256: sha(textToBytes('CCO\tetanol\n')) });
    }
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
  });
});

describe('repetición con bloqueo a mitad', () => {
  test('S1 en el paso 2: paso 1 ok, paso 2 bloqueado sin números, paso 3 no_corrido; detenidoEn 2', async () => {
    const m = archivo('f_ac', 'acetico.smi', 'smiles', 'CC(=O)O\tacetico\n');
    const ion = { estado: 'sin_grupos' as const, ph: 7.4, cargaEstructura: 0, cargaDeclarada: null, cargaUsada: 0 };
    const paso = (h: PasoRegistrado['herramienta'], entrada: PasoRegistrado['entrada']): PasoRegistrado => ({
      herramienta: h, entrada, parametros: h === 'descriptors' ? {} : h === 'minimize' ? { max_iteraciones: 4000 } : { semilla: 42, max_iteraciones: 4000 },
      estado: 'ok', fecha: AHORA, entradaArchivo: { nombre: m.name, sha256: m.sha256 },
      motores: [MOTORES.openchemlib], criterios: { nombre: criterios.name, sha256: criterios.sha256 }, veredictos: [],
      ...(h === 'descriptors' ? {} : { ionizacion: ion }),
      salida: { nombre: `salida_${h}`, sha256: 'b'.repeat(64), valores: { v: 1 } },
    });
    const exp: Experimento = {
      formato: 1, creado: AHORA, muestra: { nombre: m.name, sha256: m.sha256, tipo: 'smiles' }, origen: { tipo: 'suelto' },
      pasos: [paso('descriptors', { tipo: 'muestra' }), paso('geometry_3d', { tipo: 'muestra' }), paso('minimize', { tipo: 'paso', numero: 2 })],
    };
    const f = archivo('f_exp_ac', 'acetico.experimento.toml', 'experiment', serializarExperimento(exp), m, 'generated');
    const c: Camp = { files: [...base, m, f], experimentosEscritos: [] };
    const dif = diferenciasR1(exp, f, c);
    expect(dif.map((d) => d.que)).toEqual(['origen']); // escrito a mano
    sinPasos();
    const r = await repetirExperimento(f, c, { confirmacion: { diferencias: dif }, ahora: REP });
    expect(r.detenidoEn).toBe(2);
    expect(ejecutarPasoMock).toHaveBeenCalledTimes(2); // el paso 3 no se intentó
    const nuevo = leerExperimento(bytesToText(r.experimento.bytes), r.experimento.name);
    expect(nuevo.pasos.map((p) => p.estado)).toEqual(['ok', 'bloqueado', 'no_corrido']);
    expect(nuevo.pasos[1].veredictos.map((v) => [v.regla, v.estado])).toEqual([['S1', 'bloquea']]);
    expect(nuevo.pasos[1].salida).toBeUndefined();
    expect(nuevo.pasos[2].salida).toBeUndefined();
    expect(nuevo.pasos[2].comparacion).toBeUndefined();
    expect(nuevo.pasos[1].comparacion).toBeUndefined();
    expect(nuevo.pasos[2].entrada).toEqual({ tipo: 'paso', numero: 2 });
    expect(nuevo.pasos[2].parametros).toEqual({ max_iteraciones: 4000 });
    // la única salida nueva es la del paso 1
    expect(r.campana.files.map((x) => x.name).filter((n) => !c.files.some((g) => g.name === n))).toEqual(['acetico_descriptores_rep1.json', 'acetico.experimento_rep1.toml']);
    // el original no se tocó
    expect(r.campana.files.find((x) => x.id === f.id)).toBe(f);
  });
});

describe('comparación', () => {
  test('compararValores: clave por clave, idéntico es igualdad estricta, con los dos valores', () => {
    expect(compararValores({ a: 1.5, b: 2 }, { a: 1.5, b: 2.0001 })).toEqual([
      { clave: 'a', original: 1.5, nuevo: 1.5, identico: true },
      { clave: 'b', original: 2, nuevo: 2.0001, identico: false },
    ]);
  });

  test('una clave de un solo lado queda con el valor que hay e identico false (nunca se omite)', () => {
    expect(compararValores({ a: 1, solo_original: 3 }, { a: 1, solo_nuevo: 4 })).toEqual([
      { clave: 'a', original: 1, nuevo: 1, identico: true },
      { clave: 'solo_original', original: 3, identico: false },
      { clave: 'solo_nuevo', nuevo: 4, identico: false },
    ]);
  });

  test('un valor del original que la repetición no produce viaja en el TOML del experimento nuevo', async () => {
    const m = etanol();
    const exp: Experimento = {
      formato: 1, creado: AHORA, muestra: { nombre: m.name, sha256: m.sha256, tipo: 'smiles' }, origen: { tipo: 'suelto' },
      pasos: [{
        herramienta: 'descriptors', entrada: { tipo: 'muestra' }, parametros: {}, estado: 'ok', fecha: AHORA,
        entradaArchivo: { nombre: m.name, sha256: m.sha256 }, motores: [MOTORES.openchemlib],
        criterios: { nombre: criterios.name, sha256: criterios.sha256 }, veredictos: [],
        salida: { nombre: 'x.json', sha256: 'a'.repeat(64), valores: { valor_que_desaparece: 3 } },
      }],
    };
    const f = archivo('f_exp_aus', 'etanol.experimento.toml', 'experiment', serializarExperimento(exp), m, 'generated');
    const c: Camp = { files: [...base, m, f], experimentosEscritos: [f.sha256] };
    const r = await repetirExperimento(f, c, { ahora: REP });
    const texto = bytesToText(r.experimento.bytes);
    const nuevo = leerExperimento(texto, r.experimento.name);
    const cmp = nuevo.pasos[0].comparacion!;
    expect(cmp.find((x) => x.clave === 'valor_que_desaparece')).toEqual({ clave: 'valor_que_desaparece', original: 3, identico: false });
    // una clave que sólo existe en la repetición también queda registrada
    const soloNueva = cmp.filter((x) => x.original === undefined);
    expect(soloNueva.length).toBeGreaterThan(0);
    for (const x of soloNueva) expect(x.identico).toBe(false);
    expect(cmp.filter((x) => !x.identico).length).toBeGreaterThanOrEqual(1);
    // viaja en el archivo, no en notas de linaje
    expect(texto).toContain('valor_que_desaparece');
    expect(r.experimento.lineageNotes!.join(' ')).not.toContain('sin contraparte');
  });
});

describe('confirmación que no es la lista exacta', () => {
  test('lista vacía, reordenada o con una diferencia de más: R1 bloquea y no corre ningún paso', async () => {
    const { campana, experimento } = await correrOriginal(base, etanol(), [{ h: 'descriptors' }]);
    const c = conCriteriosEditados({ ...campana, experimentosEscritos: [] });
    const dif = diferenciasR1(leerExperimento(bytesToText(experimento.bytes), experimento.name), experimento, c);
    expect(dif.map((d) => d.que)).toEqual(['criterios', 'origen']);
    const extra: DiferenciaR1 = { que: 'motor', paso: 1, registrado: 'a', vigente: 'b' };
    for (const lista of [[], [dif[1], dif[0]], [...dif, extra]]) {
      sinPasos();
      const e = await repetirExperimento(experimento, c, { confirmacion: { diferencias: lista }, ahora: REP }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(InterlockError);
      expect((e as InterlockError).regla).toBe('R1');
      expect(ejecutarPasoMock).not.toHaveBeenCalled();
    }
  });
});

describe('motores registrados = motores que R1 compara', () => {
  test.each(['descriptors', 'geometry_3d', 'minimize', 'electronic'] as const)('%s: ejecutarPaso sobre etanol registra MOTORES_POR_HERRAMIENTA', async (h) => {
    let m = etanol();
    if (h === 'minimize') {
      const g = await ejecutor.ejecutarPaso('geometry_3d', m, { tipo: 'muestra' }, { files: base, ahora: AHORA });
      m = archivo('f_mol', g.archivo.nombre, 'mol3d', bytesToText(g.archivo.bytes));
    }
    const r = await ejecutor.ejecutarPaso(h, m, { tipo: 'muestra' }, { files: base, ahora: AHORA });
    expect(r.registro.motores).toEqual(ejecutor.MOTORES_POR_HERRAMIENTA[h]);
  }, 60000);
});

describe('repetición cancelada', () => {
  test('agrega una nota de linaje al original sin cambiar su hash ni sus bytes; el resto del árbol queda igual', async () => {
    const { campana, experimento } = await correrOriginal(base, etanol(), [{ h: 'descriptors' }]);
    const dif: DiferenciaR1[] = [{ que: 'criterios', registrado: 'a', vigente: 'b' }];
    const files = registrarRepeticionCancelada(campana.files, experimento.id, dif, REP);
    const o = files.find((f) => f.id === experimento.id)!;
    expect(o.sha256).toBe(experimento.sha256);
    expect(o.bytes).toBe(experimento.bytes);
    expect(o.version).toBe(experimento.version);
    const nota = o.lineageNotes!.at(-1)!;
    expect(nota).toContain('cancelada');
    expect(nota).toContain(REP);
    expect(nota).toContain('no corrió ningún paso');
    expect(nota).toContain('registrado «a»');
    expect(nota).toContain('vigente «b»');
    expect(o.lineageNotes!.slice(0, -1)).toEqual(experimento.lineageNotes ?? []);
    for (const f of campana.files) if (f.id !== experimento.id) expect(files.find((g) => g.id === f.id)).toBe(f);
    expect(files).toHaveLength(campana.files.length);
  });
});
