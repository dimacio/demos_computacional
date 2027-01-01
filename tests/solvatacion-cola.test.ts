import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { EntradaCosmoRs, TerminosCosmoRs } from '../src/engines/cosmors';
import { registerOclResources } from '../src/engines/ocl3d';
import { crearCampanaVacia } from '../src/lib/campanaBase';
import { ejecutarPaso, PasoBloqueado } from '../src/lib/experimentos/ejecutor';
import { leerExperimento, type PasoRegistrado } from '../src/lib/experimentos/formato';
import { experimentoSueltoDe, registrarPaso } from '../src/lib/experimentos/registro';
import { bytesToText, textToBytes } from '../src/lib/provenance';
import { EngineError } from '../src/engines/errors';
import { crearColaRegistro } from '../src/lib/experimentos/colaRegistro';
import {
  correrSolventeDelPanel,
  crearColaDeSolvatacion,
  destinoDelSolvente,
  ordenarDesdeElPanel,
  pasosSolvationDe,
  type EntornoDelPanel,
  type EstadoCola,
} from '../src/lib/solvatacion/cola';
import type { ResultadoDeReferencia } from '../src/lib/solvatacion/referenciaCalculada';
import type { Campaign, FileKind, WorkspaceFile } from '../src/types/workspace';

// Cola de solventes de la interfaz (pura, sin React), qué archivo usa cada solvente
// elegido, nombres de salida de dos solventes, y `registrarPaso` de un
// `solvent_order` (ok y bloqueado). Valores esperados: relojes y resultados
// escritos a mano; hashes con node:crypto; versiones de node_modules/*/package.json;
// el resultado de referencia, escrito a mano (pares y estadística resueltos a mano
// y con SciPy en tests/solvatacion-ordenamiento.test.ts, de donde se copian).

const motor = vi.hoisted(() => ({ falso: null as null | ((e: EntradaCosmoRs, o: { signal?: AbortSignal }) => Promise<TerminosCosmoRs>) }));
vi.mock('../src/engines/cosmors', async (original) => {
  const m = await original<typeof import('../src/engines/cosmors')>();
  return { ...m, cosmoRs: async (e: EntradaCosmoRs, o: { signal?: AbortSignal } = {}) => (motor.falso ? motor.falso(e, o) : m.cosmoRs(e, o)) };
});
const referencia = vi.hoisted(() => ({ actual: null as null | ResultadoDeReferencia[] }));
vi.mock('../src/lib/solvatacion/referenciaCalculada', async (original) => {
  const m = await original<typeof import('../src/lib/solvatacion/referenciaCalculada')>();
  return { ...m, resultadosDeReferencia: () => referencia.actual ?? m.resultadosDeReferencia() };
});

const RAIZ = join(__dirname, '..');
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const paquete = (ruta: string) => JSON.parse(readFileSync(join(RAIZ, 'node_modules', ruta, 'package.json'), 'utf8')) as { name: string; version: string };
const OCL = { nombre: paquete('openchemlib').name, version: paquete('openchemlib').version };
const OCC = { nombre: paquete('@peterspackman/occjs').name, version: paquete('@peterspackman/occjs').version };
const AHORA = '2026-12-31T12:00:00.000Z';
type Camp = Pick<Campaign, 'files' | 'experimentosEscritos'>;

/** Una promesa que el test resuelve a mano. */
function diferida<T>() {
  let resolver!: (v: T) => void;
  let rechazar!: (e: unknown) => void;
  const promesa = new Promise<T>((res, rej) => {
    resolver = res;
    rechazar = rej;
  });
  return { promesa, resolver, rechazar };
}
const tic = () => new Promise((r) => setTimeout(r, 0));

const S = (nombre: string, smiles: string) => ({ nombre, smiles });

describe('cola de solvatación: de a uno, en orden, cancelable', () => {
  test('tres solventes corren en orden y nunca dos a la vez', async () => {
    let corriendo = 0;
    let maximo = 0;
    const orden: string[] = [];
    const pendientes = new Map<string, ReturnType<typeof diferida<'ok'>>>();
    const cola = crearColaDeSolvatacion({
      correrUno: async (s) => {
        corriendo++;
        maximo = Math.max(maximo, corriendo);
        orden.push(s.nombre);
        const d = diferida<'ok'>();
        pendientes.set(s.nombre, d);
        try {
          return await d.promesa;
        } finally {
          corriendo--;
        }
      },
      alCambiar: () => {},
    });
    cola.encolar([S('agua', 'O'), S('metanol', 'CO'), S('etanol', 'CCO')]);
    await tic();
    expect(orden).toEqual(['agua']);
    expect(cola.estado().enCurso?.solvente).toBe('agua');
    expect(cola.estado().pendientes).toEqual(['metanol', 'etanol']);
    pendientes.get('agua')!.resolver('ok');
    await tic();
    expect(orden).toEqual(['agua', 'metanol']);
    pendientes.get('metanol')!.resolver('ok');
    await tic();
    pendientes.get('etanol')!.resolver('ok');
    await tic();
    expect(orden).toEqual(['agua', 'metanol', 'etanol']);
    expect(maximo).toBe(1);
    const e = cola.estado();
    expect(e.enCurso).toBeUndefined();
    expect(e.pendientes).toEqual([]);
    expect(e.terminados.map((t) => [t.solvente, t.estado])).toEqual([['agua', 'ok'], ['metanol', 'ok'], ['etanol', 'ok']]);
  });

  test('cancelar durante el segundo: el primero ok, el segundo cancelado, el tercero nunca arranca y no queda nada pendiente', async () => {
    const arrancados: string[] = [];
    const senales: AbortSignal[] = [];
    const d1 = diferida<'ok'>();
    const cola = crearColaDeSolvatacion({
      correrUno: (s, signal) => {
        arrancados.push(s.nombre);
        senales.push(signal);
        if (s.nombre === 'agua') return d1.promesa;
        // Como el paso real: abortado, el cálculo termina y el paso queda cancelado.
        return new Promise((res) => signal.addEventListener('abort', () => res('cancelado')));
      },
      alCambiar: () => {},
    });
    cola.encolar([S('agua', 'O'), S('metanol', 'CO'), S('etanol', 'CCO')]);
    await tic();
    d1.resolver('ok');
    await tic();
    expect(arrancados).toEqual(['agua', 'metanol']);
    cola.cancelar();
    expect(senales[1].aborted).toBe(true);
    expect(senales[0].aborted).toBe(false);
    expect(cola.estado().pendientes).toEqual([]);
    await tic();
    await tic();
    expect(arrancados).toEqual(['agua', 'metanol']);
    const e = cola.estado();
    expect(e.enCurso).toBeUndefined();
    expect(e.pendientes).toEqual([]);
    expect(e.terminados.map((t) => [t.solvente, t.estado])).toEqual([['agua', 'ok'], ['metanol', 'cancelado']]);
  });

  test('un error en el primero no impide el segundo; el error queda con su motivo', async () => {
    const cola = crearColaDeSolvatacion({
      correrUno: async (s) => {
        if (s.nombre === 'agua') throw new Error('[cosmors] el worker no cargó');
        return 'ok';
      },
      alCambiar: () => {},
    });
    cola.encolar([S('agua', 'O'), S('metanol', 'CO')]);
    await vi.waitFor(() => expect(cola.estado().terminados).toHaveLength(2));
    expect(cola.estado().terminados).toEqual([
      { solvente: 'agua', estado: 'error', segundos: expect.any(Number), detalle: '[cosmors] el worker no cargó' },
      { solvente: 'metanol', estado: 'ok', segundos: expect.any(Number) },
    ]);
  });

  test('un bloqueado no frena la cola (sólo cancelar la vacía)', async () => {
    const cola = crearColaDeSolvatacion({
      correrUno: async (s) => (s.nombre === 'agua' ? 'bloqueado' : 'ok'),
      alCambiar: () => {},
    });
    cola.encolar([S('agua', 'O'), S('metanol', 'CO')]);
    await vi.waitFor(() => expect(cola.estado().terminados).toHaveLength(2));
    expect(cola.estado().terminados.map((t) => t.estado)).toEqual(['bloqueado', 'ok']);
  });

  test('los segundos y el inicio salen del reloj inyectado; cada cambio se avisa con una copia del estado', async () => {
    const reloj = [1_000, 31_500, 31_500, 95_250];
    let i = 0;
    const vistos: EstadoCola[] = [];
    const d = [diferida<'ok'>(), diferida<'ok'>()];
    let k = 0;
    const cola = crearColaDeSolvatacion({
      correrUno: () => d[k++].promesa,
      alCambiar: (e) => vistos.push(e),
      ahoraMs: () => reloj[i++],
    });
    cola.encolar([S('agua', 'O'), S('metanol', 'CO')]);
    await tic();
    expect(cola.estado().enCurso).toEqual({ solvente: 'agua', inicioMs: 1_000 });
    d[0].resolver('ok');
    await tic();
    expect(cola.estado().enCurso).toEqual({ solvente: 'metanol', inicioMs: 31_500 });
    d[1].resolver('ok');
    await tic();
    // (31 500 − 1 000) / 1000 = 30,5 s; (95 250 − 31 500) / 1000 = 63,75 s.
    expect(cola.estado().terminados.map((t) => t.segundos)).toEqual([30.5, 63.75]);
    expect(vistos.length).toBeGreaterThan(0);
    // Una copia: mutar lo avisado no cambia la cola.
    vistos[vistos.length - 1].terminados.length = 0;
    expect(cola.estado().terminados).toHaveLength(2);
  });

  test('encolar mientras corre suma al final; cancelar sin nada en curso no rompe', async () => {
    const orden: string[] = [];
    const d = diferida<'ok'>();
    const cola = crearColaDeSolvatacion({
      correrUno: async (s) => {
        orden.push(s.nombre);
        return s.nombre === 'agua' ? d.promesa : 'ok';
      },
      alCambiar: () => {},
    });
    cola.cancelar();
    cola.encolar([S('agua', 'O')]);
    await tic();
    cola.encolar([S('metanol', 'CO')]);
    expect(cola.estado().pendientes).toEqual(['metanol']);
    d.resolver('ok');
    await vi.waitFor(() => expect(cola.estado().terminados).toHaveLength(2));
    expect(orden).toEqual(['agua', 'metanol']);
  });
});

function archivo(id: string, nombre: string, kind: FileKind, texto: string): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id, name: nombre, kind, bytes, byteLength: bytes.byteLength, sha256: sha(bytes), createdAt: AHORA, version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: false,
  } as WorkspaceFile;
}

let base: WorkspaceFile[];
beforeAll(async () => {
  await registerOclResources();
  base = (await crearCampanaVacia('Solvatación', 'desc', AHORA)).files;
});
beforeEach(() => {
  motor.falso = null;
  referencia.actual = null;
});

describe('qué archivo usa cada solvente elegido', () => {
  const etanol = () => archivo('f_etanol', 'etanol.smi', 'smiles', 'CCO\tetanol\n');

  test('de la lista, sin archivo con su SMILES canónico: hay que crear su .smi, con nota de linaje con los conjuntos', () => {
    const d = destinoDelSolvente({ nombre: 'methanol', smiles: 'CO', conjuntos: ['paracetamol-granberg1999', 'antraceno-acree2013'] }, [...base, etanol()], etanol());
    expect('crear' in d).toBe(true);
    if (!('crear' in d)) return;
    expect(d.crear.nombre).toBe('methanol.smi');
    expect(d.crear.texto.split('\n')[0]).toBe('CO\tmethanol');
    expect(d.crear.nota).toContain('paracetamol-granberg1999');
    expect(d.crear.nota).toContain('antraceno-acree2013');
  });

  test('de la lista, con un archivo con el mismo SMILES canónico escrito de otra forma: se reutiliza', () => {
    const propio = archivo('f_met', 'mi-metanol.smi', 'smiles', 'OC\tmetanol\n');
    const d = destinoDelSolvente({ nombre: 'methanol', smiles: 'CO', conjuntos: ['paracetamol-granberg1999'] }, [...base, etanol(), propio], etanol());
    expect(d).toEqual({ archivo: propio });
  });

  test('la muestra cuenta como existente: etanol en etanol no crea otro archivo (autosolvatación)', () => {
    const d = destinoDelSolvente({ nombre: 'ethanol', smiles: 'CCO', conjuntos: ['paracetamol-granberg1999'] }, [...base, etanol()], etanol());
    expect(d).toEqual({ archivo: etanol() });
  });

  test('un archivo propio elegido se usa tal cual; uno que no es smiles es un error con su nombre', () => {
    const propio = archivo('f_tol', 'tolueno.smi', 'smiles', 'Cc1ccccc1\ttolueno\n');
    expect(destinoDelSolvente({ nombre: 'tolueno', smiles: 'Cc1ccccc1', archivoId: 'f_tol' }, [...base, etanol(), propio], etanol())).toEqual({ archivo: propio });
    const mol = archivo('f_mol', 'tolueno.mol', 'mol3d', 'x');
    expect(() => destinoDelSolvente({ nombre: 'tolueno', smiles: 'Cc1ccccc1', archivoId: 'f_mol' }, [...base, etanol(), mol], etanol())).toThrowError(/tolueno\.mol/);
  });

  test('dos archivos con el SMILES del solvente: error que nombra los dos', () => {
    const a = archivo('f_a', 'a.smi', 'smiles', 'CO\ta\n');
    const b = archivo('f_b', 'b.smi', 'smiles', 'OC\tb\n');
    expect(() => destinoDelSolvente({ nombre: 'methanol', smiles: 'CO' }, [...base, etanol(), a, b], etanol())).toThrowError(/a\.smi.*b\.smi/);
  });
});

const TERMINOS = (residual: number): TerminosCosmoRs => ({
  dielectric: -20.5, residual, combinatorial: -0.5, vdw: -8, ring: 0, referenceState: 0, eta: 18.5, total: -7.25, cavityArea: 90.5, cavityVolume: 70.25, numRings: 0,
});
/** Metanol (2 átomos pesados + 4 H = 6 átomos): 3.25 − 0.5 = 2.75; etanol (9 átomos): −1 − 0.5 = −1.5. */
const porSolvente = async (e: EntradaCosmoRs) => TERMINOS(e.solvente.atomicNumbers.length === 6 ? 3.25 : -1);

const acetona = () => archivo('f_acetona', 'acetona.smi', 'smiles', 'CC(C)=O\tacetona\n');
const solA = () => archivo('f_s1', 'solvente-1.smi', 'smiles', 'CO\tmetanol\n');
const solB = () => archivo('f_s2', 'solvente-2.smi', 'smiles', 'CCO\tetanol\n');
const PARAM = { temperatura: 298.15, semilla: 42, max_iteraciones: 4000 };

/** Corre y graba dos `solvation` sobre la acetona (metanol y etanol) como lo hace la interfaz: paso suelto, grabado en el experimento del soluto. */
async function dosSolvation(): Promise<{ camp: Camp; salidas: WorkspaceFile[] }> {
  motor.falso = porSolvente;
  let camp: Camp = { files: [...base, acetona(), solA(), solB()], experimentosEscritos: [] };
  const salidas: WorkspaceFile[] = [];
  for (const solvente of [solA(), solB()]) {
    const r = await ejecutarPaso('solvation', acetona(), { tipo: 'muestra' }, { files: camp.files, solvente, parametros: PARAM, ahora: AHORA });
    const salida = archivo(`f_out_${solvente.id}`, r.archivo.nombre, r.archivo.kind, bytesToText(r.archivo.bytes));
    salidas.push(salida);
    const despues = await registrarPaso(camp, acetona(), r.registro, AHORA);
    camp = { files: [...despues.files, salida], experimentosEscritos: despues.experimentosEscritos };
  }
  return { camp, salidas };
}

describe('nombres de salida: dos solventes del mismo soluto no comparten nombre', () => {
  test('el nombre lleva el nombre del solvente (no el del archivo)', async () => {
    const { salidas } = await dosSolvation();
    expect(salidas.map((f) => f.name)).toEqual(['acetona_solv_metanol.json', 'acetona_solv_etanol.json']);
  });
});

/**
 * Resultado de referencia escrito a mano, con el motor instalado y la
 * configuración fija (copiado de tests/solvatacion-ordenamiento.test.ts, donde
 * están las cuentas a mano y con SciPy de cada número).
 */
function refDe(): ResultadoDeReferencia[] {
  const comun = {
    motores: [{ ...OCL }, { ...OCC }],
    configuracion: { metodo: 'b3lyp', base: 'def2-svp', puntos_angulares: 590, radio_sonda: 0, volumen_liquido: 0 },
    parametros: { semilla: 42, max_iteraciones: 4000 },
    generado: { fecha: '2026-12-31', commit: '0f67684', navegador: 'Chromium (prueba)' },
  };
  return [
    {
      ...comun,
      conjunto: 'paracetamol-granberg1999',
      temperaturaK: 303.15,
      n: 5,
      spearman: 0.4,
      kendall: 0.4,
      peoresCasos: [
        { solvente: 'acetone', smiles: 'CC(C)=O', puestoExperimental: 4, puestoCalculado: 1 },
        { solvente: 'methanol', smiles: 'CO', puestoExperimental: 1, puestoCalculado: 2 },
        { solvente: 'ethanol', smiles: 'CCO', puestoExperimental: 2, puestoCalculado: 3 },
      ],
      pares: [
        { solvente: 'water', smiles: 'O', experimental: 17.39, rt_ln_gamma: 22 },
        { solvente: 'methanol', smiles: 'CO', experimental: 371.61, rt_ln_gamma: 10.75 },
        { solvente: 'ethanol', smiles: 'CCO', experimental: 232.75, rt_ln_gamma: 11.25 },
        { solvente: '1,2-ethanediol', smiles: 'OCCO', experimental: 144.3, rt_ln_gamma: 15 },
        { solvente: 'acetone', smiles: 'CC(C)=O', experimental: 111.65, rt_ln_gamma: 9.5 },
      ],
    },
    {
      ...comun,
      conjunto: 'antraceno-acree2013',
      temperaturaK: 298.15,
      n: 4,
      spearman: -0.8,
      kendall: -0.667,
      peoresCasos: [
        { solvente: 'decane', smiles: 'CCCCCCCCCC', puestoExperimental: 1, puestoCalculado: 4 },
        { solvente: 'methanol', smiles: 'CO', puestoExperimental: 4, puestoCalculado: 1 },
      ],
      pares: [
        { solvente: 'decane', smiles: 'CCCCCCCCCC', experimental: 0.002345, rt_ln_gamma: 8.5 },
        { solvente: '1-pentanol', smiles: 'CCCCCO', experimental: 0.001097, rt_ln_gamma: 6.25 },
        { solvente: 'ethanol', smiles: 'CCO', experimental: 0.00046, rt_ln_gamma: 7 },
        { solvente: 'methanol', smiles: 'CO', experimental: 0.000243, rt_ln_gamma: 5 },
      ],
    },
  ];
}

const leer = (f: WorkspaceFile) => leerExperimento(bytesToText(f.bytes), f.name);

describe('registrarPaso graba un solvent_order desde la interfaz', () => {
  test('los pasos solvation del experimento del soluto son los que se ordenan', async () => {
    const { camp } = await dosSolvation();
    const exp = experimentoSueltoDe(camp, acetona());
    expect(exp).not.toBeNull();
    expect(pasosSolvationDe(exp!.experimento)).toEqual([1, 2]);
    expect(experimentoSueltoDe({ files: [...base, acetona()], experimentosEscritos: [] }, acetona())).toBeNull();
  });

  test('bloqueado por S6 (la app no trae resultado de referencia): queda como paso 3, con la lista de pasos y su veredicto, sin salida', async () => {
    const { camp } = await dosSolvation();
    const { experimento } = experimentoSueltoDe(camp, acetona())!;
    const e = await ejecutarPaso('solvent_order', acetona(), { tipo: 'pasos', numeros: [1, 2] }, { files: camp.files, experimento, ahora: AHORA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PasoBloqueado);
    const despues = await registrarPaso(camp, acetona(), (e as PasoBloqueado).registro, AHORA);
    const exps = despues.files.filter((f) => f.kind === 'experiment');
    expect(exps).toHaveLength(1);
    const p: PasoRegistrado = leer(exps[0]).pasos[2];
    expect(p.herramienta).toBe('solvent_order');
    expect(p.estado).toBe('bloqueado');
    expect(p.entrada).toEqual({ tipo: 'pasos', numeros: [1, 2] });
    expect(p.salida).toBeUndefined();
    expect(p.veredictos.map((v) => [v.regla, v.estado])).toEqual([['S6', 'bloquea']]);
    expect(p.veredictos[0].motivo).toMatch(/caso de referencia/);
  });

  test('ok: queda como paso 3 con la lista de pasos, los veredictos S4–S7 en «pasa» y la huella de su salida', async () => {
    referencia.actual = refDe();
    const { camp } = await dosSolvation();
    const { experimento } = experimentoSueltoDe(camp, acetona())!;
    const r = await ejecutarPaso('solvent_order', acetona(), { tipo: 'pasos', numeros: [1, 2] }, { files: camp.files, experimento, ahora: AHORA });
    const despues = await registrarPaso(camp, acetona(), r.registro, AHORA);
    const p = leer(despues.files.find((f) => f.kind === 'experiment')!).pasos[2];
    expect(p.herramienta).toBe('solvent_order');
    expect(p.estado).toBe('ok');
    expect(p.entrada).toEqual({ tipo: 'pasos', numeros: [1, 2] });
    expect(p.veredictos.map((v) => [v.regla, v.estado])).toEqual([['S4', 'pasa'], ['S5', 'pasa'], ['S6', 'pasa'], ['S7', 'pasa']]);
    expect(p.salida?.sha256).toBe(sha(r.archivo.bytes));
  });

  test('un solvent_order sin experimento de la muestra, o sobre un archivo que no es la muestra del experimento, no se graba', async () => {
    referencia.actual = refDe();
    const { camp } = await dosSolvation();
    const { experimento } = experimentoSueltoDe(camp, acetona())!;
    const r = await ejecutarPaso('solvent_order', acetona(), { tipo: 'pasos', numeros: [1, 2] }, { files: camp.files, experimento, ahora: AHORA });
    const sinExp: Camp = { files: camp.files.filter((f) => f.kind !== 'experiment'), experimentosEscritos: [] };
    await expect(registrarPaso(sinExp, acetona(), r.registro, AHORA)).rejects.toThrowError(/solvent_order.*experimento/);
    await expect(registrarPaso(camp, solA(), r.registro, AHORA)).rejects.toThrowError(/solvent_order/);
  });
});

/** Un entorno del panel sobre una campaña en memoria, con la cola de registro de siempre. */
function entorno(inicial: WorkspaceFile[]) {
  const estado = { camp: { id: 'c1', name: 'c', description: '', createdAt: AHORA, updatedAt: AHORA, files: inicial, messages: [], experimentosEscritos: [] } as Campaign };
  const avisos: string[] = [];
  const abiertos: string[] = [];
  const registro = crearColaRegistro(
    { leer: () => estado.camp, escribir: (_id, aplicar) => { estado.camp = aplicar(estado.camp); } },
    { ahora: () => AHORA }
  );
  let n = 0;
  const u: EntornoDelPanel = {
    leer: () => estado.camp,
    crearArchivo: async (nombre, kind, bytes, origen) => ({ ...archivo(`f_nuevo_${++n}`, nombre, kind, bytesToText(bytes)), origin: origen }),
    agregarArchivo: (_id, f) => { estado.camp = { ...estado.camp, files: [...estado.camp.files, f] }; },
    agregarSalida: (f, abrir, aplicar) => {
      if (abrir) abiertos.push(f.name);
      // Como la app: la copia vigente ya tiene lo que escribió la cola; el estado recibe la salida.
      if (!aplicar && !estado.camp.files.some((g) => g.id === f.id)) estado.camp = { ...estado.camp, files: [...estado.camp.files, f] };
    },
    aplicar: () => {},
    registro,
    avisar: (t) => avisos.push(t),
  };
  return { u, estado, avisos, abiertos };
}

describe('correr un solvente desde el panel (motor reemplazado)', () => {
  const etanol = () => archivo('f_etanol', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
  const senal = () => new AbortController().signal;

  test('de la lista: crea su .smi (generado, con nota), corre, graba el paso ok con el nombre de la lista y la salida', async () => {
    motor.falso = porSolvente;
    const { u, estado } = entorno([...base, etanol()]);
    const r = await correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 303.15, solvente: { nombre: 'methanol', smiles: 'CO', conjuntos: ['paracetamol-granberg1999'] }, signal: senal() });
    expect(r).toEqual({ estado: 'ok' });
    const smi = estado.camp.files.find((f) => f.name === 'methanol.smi')!;
    expect(smi.origin.type).toBe('generated');
    expect(smi.lineageNotes?.join('\n')).toContain('paracetamol-granberg1999');
    const salida = estado.camp.files.find((f) => f.kind === 'solvation')!;
    expect(salida.name).toBe('etanol_solv_methanol.json');
    expect(salida.origin.parentFileIds).toEqual(['f_etanol', smi.id]);
    const p = leer(estado.camp.files.find((f) => f.kind === 'experiment')!).pasos[0];
    expect([p.herramienta, p.estado, p.parametros.temperatura]).toEqual(['solvation', 'ok', 303.15]);
    expect(p.solvente).toEqual({ nombre: 'methanol', smiles: 'CO', archivo: { nombre: 'methanol.smi', sha256: smi.sha256 } });
    expect(p.salida?.sha256).toBe(salida.sha256);
  });

  test('cancelado durante el cálculo: el paso queda «cancelado», sin salida ni número', async () => {
    const control = new AbortController();
    const llamado = diferida<void>();
    motor.falso = (_e, o) =>
      new Promise((_res, rej) => {
        o.signal?.addEventListener('abort', () => rej(new EngineError('cosmors', 'cancelado a pedido', { cancelado: true })));
        llamado.resolver();
      });
    const { u, estado } = entorno([...base, etanol()]);
    const enCurso = correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 303.15, solvente: { nombre: 'ethanol', smiles: 'CCO' }, signal: control.signal });
    // Se cancela con el cálculo ya en el motor (como «Cancelar» a mitad de un cálculo).
    await llamado.promesa;
    control.abort();
    expect(await enCurso).toEqual({ estado: 'cancelado' });
    expect(estado.camp.files.some((f) => f.kind === 'solvation')).toBe(false);
    const texto = bytesToText(estado.camp.files.find((f) => f.kind === 'experiment')!.bytes);
    const p = leerExperimento(texto, 'x').pasos[0];
    expect([p.herramienta, p.estado]).toEqual(['solvation', 'cancelado']);
    expect(p.salida).toBeUndefined();
    expect(texto).not.toContain('valores');
  });

  test('bloqueado por S1 (solvente con carga): queda «bloqueado» con el motivo, sin salida', async () => {
    motor.falso = porSolvente;
    const { u, estado } = entorno([...base, etanol()]);
    const r = await correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 303.15, solvente: { nombre: 'acetato', smiles: 'CC(=O)[O-]' }, signal: senal() });
    expect(r.estado).toBe('bloqueado');
    expect(r.mensaje).toMatch(/^acetato: S1/);
    expect(estado.camp.files.some((f) => f.kind === 'solvation')).toBe(false);
    const p = leer(estado.camp.files.find((f) => f.kind === 'experiment')!).pasos[0];
    expect([p.estado, p.veredictos[0]?.regla]).toEqual(['bloqueado', 'S1']);
  });

  test('«Ordenar» con menos de dos pasos solvation no corre ni graba; con dos y sin referencia, el paso queda bloqueado por S6', async () => {
    motor.falso = porSolvente;
    const { u, estado, abiertos } = entorno([...base, etanol()]);
    expect(await ordenarDesdeElPanel(u, { campaignId: 'c1', solutoId: 'f_etanol' })).toMatch(/al menos dos pasos solvation.*hay 0/);
    for (const solvente of [{ nombre: 'methanol', smiles: 'CO' }, { nombre: 'ethanol', smiles: 'CCO' }]) {
      await correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 303.15, solvente, signal: senal() });
    }
    const texto = await ordenarDesdeElPanel(u, { campaignId: 'c1', solutoId: 'f_etanol' });
    expect(texto).toMatch(/^S6: no hay ningún resultado del caso de referencia calculado/);
    const pasos = leer(estado.camp.files.find((f) => f.kind === 'experiment')!).pasos;
    expect(pasos.map((p) => [p.herramienta, p.estado])).toEqual([['solvation', 'ok'], ['solvation', 'ok'], ['solvent_order', 'bloqueado']]);
    expect(estado.camp.files.some((f) => f.kind === 'solvent_order')).toBe(false);
    expect(abiertos).toEqual([]);
  });

  test('«Ordenar» con referencia: la salida entra al árbol, se abre y el paso queda ok', async () => {
    motor.falso = porSolvente;
    referencia.actual = refDe();
    const { u, estado, abiertos } = entorno([...base, etanol()]);
    for (const solvente of [{ nombre: 'methanol', smiles: 'CO' }, { nombre: 'ethanol', smiles: 'CCO' }]) {
      await correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 298.15, solvente, signal: senal() });
    }
    const texto = await ordenarDesdeElPanel(u, { campaignId: 'c1', solutoId: 'f_etanol' });
    expect(texto).toMatch(/^Ordenamiento de 2 solventes/);
    expect(abiertos).toEqual(['etanol_ordenamiento.json']);
    const orden = estado.camp.files.find((f) => f.kind === 'solvent_order')!;
    expect(orden.origin.parentFileIds).toEqual(estado.camp.files.filter((f) => f.kind === 'solvation').map((f) => f.id));
    const p = leer(estado.camp.files.find((f) => f.kind === 'experiment')!).pasos[2];
    expect([p.herramienta, p.estado, p.salida?.sha256]).toEqual(['solvent_order', 'ok', orden.sha256]);
  });
});
