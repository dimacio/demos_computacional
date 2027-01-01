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
  pedirConVentana,
  preguntarUnaVezPorTanda,
  seleccionarParaOrdenar,
  type EntornoDelPanel,
  type EstadoCola,
} from '../src/lib/solvatacion/cola';
import type { ResultadoDeReferencia } from '../src/lib/solvatacion/referenciaCalculada';
import { magnitudDe, parDe } from './fixtures/paresDeReferencia';
import type { Campaign, FileKind, ProtonationDeclaration, WorkspaceFile } from '../src/types/workspace';
import type { PedidoDeclaracionIonizacion } from '../src/components/InterlockModals';
import { leerArchivoOrdenamiento } from '../src/lib/solvatacion/archivoOrdenamiento';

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
 * están las cuentas a mano y con SciPy de cada número), contra la fracción molar
 * (tests/fixtures/paresDeReferencia.ts).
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
      ...magnitudDe('paracetamol-granberg1999'),
      n: 5,
      spearman: 0.4,
      kendall: 0.4,
      peoresCasos: [
        { solvente: 'acetone', smiles: 'CC(C)=O', puestoExperimental: 4, puestoCalculado: 1 },
        { solvente: 'methanol', smiles: 'CO', puestoExperimental: 1, puestoCalculado: 2 },
        { solvente: 'ethanol', smiles: 'CCO', puestoExperimental: 2, puestoCalculado: 3 },
      ],
      pares: [
        parDe('paracetamol-granberg1999', 'water', 'O', 17.39, 22),
        parDe('paracetamol-granberg1999', 'methanol', 'CO', 371.61, 10.75),
        parDe('paracetamol-granberg1999', 'ethanol', 'CCO', 232.75, 11.25),
        parDe('paracetamol-granberg1999', '1,2-ethanediol', 'OCCO', 144.3, 15),
        parDe('paracetamol-granberg1999', 'acetone', 'CC(C)=O', 111.65, 9.5),
      ],
    },
    {
      ...comun,
      conjunto: 'antraceno-acree2013',
      temperaturaK: 298.15,
      ...magnitudDe('antraceno-acree2013'),
      n: 4,
      spearman: -0.8,
      kendall: -0.667,
      peoresCasos: [
        { solvente: 'decane', smiles: 'CCCCCCCCCC', puestoExperimental: 1, puestoCalculado: 4 },
        { solvente: 'methanol', smiles: 'CO', puestoExperimental: 4, puestoCalculado: 1 },
      ],
      pares: [
        { solvente: 'decane', smiles: 'CCCCCCCCCC', publicado: 0.002345, valorDeValidacion: 0.002345, rt_ln_gamma: 8.5 },
        { solvente: '1-pentanol', smiles: 'CCCCCO', publicado: 0.001097, valorDeValidacion: 0.001097, rt_ln_gamma: 6.25 },
        { solvente: 'ethanol', smiles: 'CCO', publicado: 0.00046, valorDeValidacion: 0.00046, rt_ln_gamma: 7 },
        { solvente: 'methanol', smiles: 'CO', publicado: 0.000243, valorDeValidacion: 0.000243, rt_ln_gamma: 5 },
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

  test('bloqueado por S6 (sin ningún resultado de referencia: fixture vacío explícito): queda como paso 3, con la lista de pasos y su veredicto, sin salida', async () => {
    referencia.actual = [];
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
function entorno(inicial: WorkspaceFile[], pedir: EntornoDelPanel['pedirDeclaracionS1'] = async () => null) {
  // `camp` es la copia vigente (la que lee y escribe la cola de registro); `ui`, el estado de la interfaz (al que van los cambios de `aplicar`).
  const c0 = { id: 'c1', name: 'c', description: '', createdAt: AHORA, updatedAt: AHORA, files: inicial, messages: [], experimentosEscritos: [] } as Campaign;
  const estado = { camp: c0, ui: c0 };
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
    agregarArchivo: (_id, f) => {
      estado.camp = { ...estado.camp, files: [...estado.camp.files, f] };
      estado.ui = { ...estado.ui, files: [...estado.ui.files, f] };
    },
    agregarSalida: (f, abrir, aplicar) => {
      if (abrir) abiertos.push(f.name);
      // Como la app: la copia vigente ya tiene lo que escribió la cola; el estado recibe lo que aplica el registro y la salida.
      if (aplicar) estado.ui = aplicar(estado.ui);
      else if (!estado.camp.files.some((g) => g.id === f.id)) estado.camp = { ...estado.camp, files: [...estado.camp.files, f] };
      if (!estado.ui.files.some((g) => g.id === f.id)) estado.ui = { ...estado.ui, files: [...estado.ui.files, f] };
    },
    aplicar: (a) => { estado.ui = a(estado.ui); },
    actualizarArchivo: (_id, fileId, cambio) => {
      const en = (c: Campaign): Campaign => ({ ...c, files: c.files.map((g) => (g.id === fileId ? cambio(g) : g)) });
      estado.camp = en(estado.camp);
      estado.ui = en(estado.ui);
    },
    pedirDeclaracionS1: pedir,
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
    expect(r.detalle).toMatch(/^S1: el solvente/);
    expect(estado.camp.files.some((f) => f.kind === 'solvation')).toBe(false);
    const p = leer(estado.camp.files.find((f) => f.kind === 'experiment')!).pasos[0];
    expect([p.estado, p.veredictos[0]?.regla]).toEqual(['bloqueado', 'S1']);
  });

  test('«Ordenar» con menos de dos pasos solvation no corre ni graba; con dos y sin ningún resultado de referencia (fixture vacío explícito), el paso queda bloqueado por S6', async () => {
    referencia.actual = [];
    motor.falso = porSolvente;
    const { u, estado, abiertos } = entorno([...base, etanol()]);
    expect(await ordenarDesdeElPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 303.15 })).toMatch(/^Comprobación previa del panel \(regla S4\): .*al menos dos solventes distintos.*hay 0 solventes distintos en 0 pasos ok.*No se corrió el ordenamiento y no se grabó ningún paso en el experimento\./);
    for (const solvente of [{ nombre: 'methanol', smiles: 'CO' }, { nombre: 'ethanol', smiles: 'CCO' }]) {
      await correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 303.15, solvente, signal: senal() });
    }
    const texto = await ordenarDesdeElPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 303.15 });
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
    const texto = await ordenarDesdeElPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 298.15 });
    expect(texto).toMatch(/^Ordenamiento de 2 solventes/);
    expect(abiertos).toEqual(['etanol_ordenamiento.json']);
    const orden = estado.camp.files.find((f) => f.kind === 'solvent_order')!;
    expect(orden.origin.parentFileIds).toEqual(estado.camp.files.filter((f) => f.kind === 'solvation').map((f) => f.id));
    const p = leer(estado.camp.files.find((f) => f.kind === 'experiment')!).pasos[2];
    expect([p.herramienta, p.estado, p.salida?.sha256]).toEqual(['solvent_order', 'ok', orden.sha256]);
  });
});

describe('cola: cada terminado guarda su propio motivo', () => {
  test('dos bloqueados: cada uno con su detalle (correrUno puede devolver estado y detalle)', async () => {
    const cola = crearColaDeSolvatacion({
      correrUno: async (s) => (s.nombre === 'agua' ? { estado: 'bloqueado' as const, detalle: 'S1: motivo del agua' } : { estado: 'bloqueado' as const, detalle: 'S1: motivo del metanol' }),
      alCambiar: () => {},
    });
    cola.encolar([S('agua', 'O'), S('metanol', 'CO')]);
    await vi.waitFor(() => expect(cola.estado().terminados).toHaveLength(2));
    expect(cola.estado().terminados.map((t) => [t.solvente, t.estado, t.detalle])).toEqual([
      ['agua', 'bloqueado', 'S1: motivo del agua'],
      ['metanol', 'bloqueado', 'S1: motivo del metanol'],
    ]);
  });
});

describe('S1 desde el panel: la ventana de declaración, como en las demás herramientas', () => {
  const acetico = () => archivo('f_acetico', 'acetico.smi', 'smiles', 'CC(=O)O\tacetico\n');
  const senal = () => new AbortController().signal;
  /** Lo que haría el usuario en la ventana: declarar neutro cada grupo detectado. */
  const declararNeutro = (p: PedidoDeclaracionIonizacion): ProtonationDeclaration => ({
    ph: p.ph,
    groupsDetected: p.grupos,
    decisions: Object.fromEntries(p.grupos.map((g) => [g.type, 'neutro'])),
    declared: true,
    declaredAt: AHORA,
  });

  test('soluto ionizable sin declarar: se graba el intento bloqueado, se abre la ventana una vez, la declaración queda en el archivo y el solvente corre', async () => {
    motor.falso = porSolvente;
    const pedir = vi.fn(async (p: PedidoDeclaracionIonizacion) => declararNeutro(p));
    const { u, estado } = entorno([...base, acetico()], pedir);
    const r = await correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_acetico', temperaturaK: 298.15, solvente: { nombre: 'methanol', smiles: 'CO' }, signal: senal() });
    expect(r.estado).toBe('ok');
    expect(pedir).toHaveBeenCalledTimes(1);
    const pedido = pedir.mock.calls[0][0];
    expect(pedido.fileName).toBe('acetico.smi');
    expect(pedido.grupos.map((g) => g.type)).toContain('acido_carboxilico');
    expect(pedido.motivo).toMatch(/^S1/);
    // En el estado de la interfaz el soluto tiene las dos cosas: la nota del intento bloqueado y la declaración.
    const soluto = estado.ui.files.find((f) => f.id === 'f_acetico')!;
    expect(estado.camp.files.find((f) => f.id === 'f_acetico')!.declaracionIonizacion?.declared).toBe(true);
    expect(soluto.declaracionIonizacion?.declared).toBe(true);
    expect((soluto.lineageNotes ?? []).join('\n')).toMatch(/S1: ionización declarada/);
    expect((soluto.lineageNotes ?? []).join('\n')).toMatch(/Intento bloqueado · solvation · S1/);
    const pasos = leer(estado.camp.files.find((f) => f.kind === 'experiment')!).pasos;
    expect(pasos.map((p) => p.estado)).toEqual(['bloqueado', 'ok']);
    expect(pasos[1].ionizacion?.estado).toBe('declarada');
    expect(estado.camp.files.filter((f) => f.kind === 'solvation')).toHaveLength(1);
  });

  test('si se cierra la ventana: el paso queda bloqueado con su motivo, sin salida', async () => {
    motor.falso = porSolvente;
    const pedir = vi.fn(async () => null);
    const { u, estado } = entorno([...base, acetico()], pedir);
    const r = await correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_acetico', temperaturaK: 298.15, solvente: { nombre: 'methanol', smiles: 'CO' }, signal: senal() });
    expect(r.estado).toBe('bloqueado');
    expect(r.detalle).toMatch(/^S1/);
    expect(pedir).toHaveBeenCalledTimes(1);
    expect(leer(estado.camp.files.find((f) => f.kind === 'experiment')!).pasos.map((p) => p.estado)).toEqual(['bloqueado']);
    expect(estado.camp.files.some((f) => f.kind === 'solvation')).toBe(false);
  });

  test('mientras la ventana está abierta la cola espera en ese solvente: no arranca ningún otro', async () => {
    motor.falso = porSolvente;
    const respuesta = diferida<ProtonationDeclaration | null>();
    let pedidoVisto: PedidoDeclaracionIonizacion | null = null;
    const { u } = entorno([...base, acetico()], (p) => {
      pedidoVisto = p;
      return respuesta.promesa;
    });
    const cola = crearColaDeSolvatacion({
      correrUno: (solvente, signal) => correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_acetico', temperaturaK: 298.15, solvente, signal }),
      alCambiar: () => {},
    });
    cola.encolar([S('methanol', 'CO'), S('ethanol', 'CCO')]);
    await vi.waitFor(() => expect(pedidoVisto).not.toBeNull());
    await tic();
    expect(cola.estado().enCurso?.solvente).toBe('methanol');
    expect(cola.estado().pendientes).toEqual(['ethanol']);
    respuesta.resolver(declararNeutro(pedidoVisto!));
    await vi.waitFor(() => expect(cola.estado().terminados).toHaveLength(2));
    expect(cola.estado().terminados.map((t) => [t.solvente, t.estado])).toEqual([['methanol', 'ok'], ['ethanol', 'ok']]);
  });

  test('un soluto dibujado con carga no abre la ventana: queda bloqueado por especie no neutra', async () => {
    motor.falso = porSolvente;
    const pedir = vi.fn(async () => null);
    const acetato = archivo('f_acetato', 'acetato.smi', 'smiles', 'CC(=O)[O-]\tacetato\n');
    const { u } = entorno([...base, acetato], pedir);
    const r = await correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_acetato', temperaturaK: 298.15, solvente: { nombre: 'methanol', smiles: 'CO' }, signal: senal() });
    expect(r.estado).toBe('bloqueado');
    expect(r.detalle).toMatch(/especies neutras/);
    expect(pedir).not.toHaveBeenCalled();
  });

  test('una sola ventana por intento: si después de declarar vuelve a bloquear, no se abre otra', async () => {
    motor.falso = porSolvente;
    // Omitir dejando constancia no destraba nada en esta prueba: se devuelve una declaración que no decide los grupos.
    const pedir = vi.fn(async (p: PedidoDeclaracionIonizacion): Promise<ProtonationDeclaration> => ({ ph: p.ph, groupsDetected: p.grupos, decisions: {}, declared: true, declaredAt: AHORA }));
    const { u, estado } = entorno([...base, acetico()], pedir);
    const r = await correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_acetico', temperaturaK: 298.15, solvente: { nombre: 'methanol', smiles: 'CO' }, signal: senal() });
    expect(r.estado).toBe('bloqueado');
    expect(pedir).toHaveBeenCalledTimes(1);
    expect(leer(estado.camp.files.find((f) => f.kind === 'experiment')!).pasos.map((p) => p.estado)).toEqual(['bloqueado', 'bloqueado']);
  });

  test('preguntarUnaVezPorTanda: si el usuario cerró la ventana una vez, en esa tanda no se vuelve a abrir', async () => {
    const interna = vi.fn(async () => null);
    const pedir = preguntarUnaVezPorTanda(interna);
    const p = {} as PedidoDeclaracionIonizacion;
    expect(await pedir(p, 'f', senal())).toBeNull();
    expect(await pedir(p, 'f', senal())).toBeNull();
    expect(interna).toHaveBeenCalledTimes(1);
  });
});

/** Un paso solvation registrado escrito a mano, para la selección. */
function pasoSolv(o: { estado?: PasoRegistrado['estado']; temperatura: number; solvente: string; smiles: string; motores?: Array<{ nombre: string; version: string }>; semilla?: number; soluto?: string }): PasoRegistrado {
  return {
    herramienta: 'solvation',
    entrada: { tipo: 'muestra' },
    parametros: { temperatura: o.temperatura, semilla: o.semilla ?? 42, max_iteraciones: 4000 },
    solvente: { nombre: o.solvente, smiles: o.smiles, archivo: { nombre: `${o.solvente}.smi`, sha256: sha(o.solvente) } },
    estado: o.estado ?? 'ok',
    fecha: AHORA,
    entradaArchivo: { nombre: 'acetona.smi', sha256: o.soluto ?? acetona().sha256 },
    motores: o.motores ?? [{ ...OCL }, { ...OCC }],
    criterios: { nombre: 'criterios.toml', sha256: sha('c') },
    veredictos: [],
  } as PasoRegistrado;
}

describe('qué pasos pasa «Ordenar» desde el panel', () => {
  const vigente = {
    motoresVigentes: [{ ...OCL }, { ...OCC }],
    parametrosVigentes: { semilla: 42, max_iteraciones: 4000 },
    configuracionVigente: { metodo: 'b3lyp', base: 'def2-svp', puntos_angulares: 590, radio_sonda: 0, volumen_liquido: 0 },
    files: [] as WorkspaceFile[],
  };
  const muestra = { nombre: 'acetona.smi', sha256: acetona().sha256, tipo: 'smiles' as const };
  const pasos = [
    pasoSolv({ temperatura: 298.15, solvente: 'metanol', smiles: 'CO' }),
    pasoSolv({ temperatura: 298.15, solvente: 'etanol', smiles: 'CCO' }),
    pasoSolv({ temperatura: 310, solvente: 'metanol', smiles: 'CO' }),
    pasoSolv({ temperatura: 310, solvente: 'agua', smiles: 'O' }),
    pasoSolv({ temperatura: 298.15, solvente: 'agua', smiles: 'O', estado: 'cancelado' }),
    pasoSolv({ temperatura: 298.15, solvente: 'acetona', smiles: 'CC(C)=O', motores: [{ ...OCL }, { nombre: OCC.nombre, version: '0.0.1' }] }),
    pasoSolv({ temperatura: 298.15, solvente: 'tolueno', smiles: 'Cc1ccccc1', semilla: 7 }),
  ];

  test('a 298.15 K: los ok de esa temperatura con el motor instalado; los demás, nombrados con su motivo', () => {
    const r = seleccionarParaOrdenar({ ...vigente, experimento: { muestra, pasos }, temperaturaK: 298.15 });
    expect(r.numeros).toEqual([1, 2]);
    expect(r.fuera.map((f) => f.paso)).toEqual([3, 4, 5, 6, 7]);
    expect(r.fuera[0]).toMatchObject({ paso: 3, solvente: 'metanol' });
    expect(r.fuera[0].motivo).toMatch(/otra temperatura: 310 K/);
    expect(r.fuera[2].motivo).toMatch(/cancelado/);
    expect(r.fuera[3].motivo).toMatch(new RegExp(`otro motor: ${OCC.nombre}@0\\.0\\.1.*instalado.*${OCC.version.replace(/\./g, '\\.')}`));
    expect(r.fuera[4].motivo).toMatch(/semilla 7/);
  });

  test('a 310 K: cada temperatura se ordena por separado', () => {
    expect(seleccionarParaOrdenar({ ...vigente, experimento: { muestra, pasos }, temperaturaK: 310 }).numeros).toEqual([3, 4]);
  });

  test('un paso de otro soluto queda afuera', () => {
    const otro = [...pasos.slice(0, 2), pasoSolv({ temperatura: 298.15, solvente: 'agua', smiles: 'O', soluto: sha('otro') })];
    const r = seleccionarParaOrdenar({ ...vigente, experimento: { muestra, pasos: otro }, temperaturaK: 298.15 });
    expect(r.numeros).toEqual([1, 2]);
    expect(r.fuera[0].motivo).toMatch(/otro soluto/);
  });
});

describe('«Ordenar» desde el panel, con la selección', () => {
  const etanol = () => archivo('f_etanol', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
  const senal = () => new AbortController().signal;
  const correr = (u: EntornoDelPanel, nombre: string, smiles: string, temperaturaK: number) =>
    correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK, solvente: { nombre, smiles }, signal: senal() });

  test('dos temperaturas en el mismo experimento: cada una se ordena, y el mensaje nombra los pasos que dejó afuera', async () => {
    motor.falso = porSolvente;
    referencia.actual = refDe();
    const { u, estado } = entorno([...base, etanol()]);
    await correr(u, 'methanol', 'CO', 298.15);
    await correr(u, 'ethanol', 'CCO', 298.15);
    await correr(u, 'methanol', 'CO', 310);
    await correr(u, 'ethanol', 'CCO', 310);
    const t1 = await ordenarDesdeElPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 298.15 });
    expect(t1).toMatch(/^Ordenamiento de 2 solventes/);
    expect(t1).toMatch(/Quedaron afuera: paso 3 \(methanol\): otra temperatura: 310 K; paso 4 \(ethanol\): otra temperatura: 310 K/);
    const t2 = await ordenarDesdeElPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 310 });
    expect(t2).toMatch(/^Ordenamiento de 2 solventes/);
    const pasos = leer(estado.camp.files.find((f) => f.kind === 'experiment')!).pasos;
    expect(pasos.slice(4).map((p) => [p.herramienta, p.estado, p.entrada])).toEqual([
      ['solvent_order', 'ok', { tipo: 'pasos', numeros: [1, 2] }],
      ['solvent_order', 'ok', { tipo: 'pasos', numeros: [3, 4] }],
    ]);
  });

  test('el mismo solvente dos veces a la misma temperatura: entra el más reciente (repetido), dentro del ordenamiento', async () => {
    motor.falso = porSolvente;
    referencia.actual = refDe();
    const { u, estado } = entorno([...base, etanol()]);
    await correr(u, 'methanol', 'CO', 298.15);
    await correr(u, 'ethanol', 'CCO', 298.15);
    await correr(u, 'methanol', 'CO', 298.15);
    await ordenarDesdeElPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 298.15 });
    const orden = estado.camp.files.find((f) => f.kind === 'solvent_order')!;
    const o = leerArchivoOrdenamiento(bytesToText(orden.bytes), orden.name);
    expect(o.repetidos.map((x) => [x.smiles, x.pasoUsado, x.pasosDescartados.map((d) => d.paso)])).toEqual([['CO', 3, [1]]]);
  });

  test('menos de dos pasos que califican: la negativa de S4 lo dice, nombra los que quedaron afuera y no graba nada', async () => {
    motor.falso = porSolvente;
    const { u, estado } = entorno([...base, etanol()]);
    await correr(u, 'methanol', 'CO', 298.15);
    await correr(u, 'ethanol', 'CCO', 310);
    const t = await ordenarDesdeElPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 298.15 });
    expect(t).toMatch(/^Comprobación previa del panel \(regla S4\): .*hay 1 solventes distintos en 1 pasos ok.*no se grabó ningún paso en el experimento/);
    expect(t).toMatch(/paso 2 \(ethanol\): otra temperatura: 310 K/);
    expect(leer(estado.camp.files.find((f) => f.kind === 'experiment')!).pasos).toHaveLength(2);
  });
});

describe('ronda 2: cancelar con la ventana de S1 abierta, estado cargado declarado, comprobación previa de «Ordenar»', () => {
  const acetico = () => archivo('f_acetico', 'acetico.smi', 'smiles', 'CC(=O)O\tacetico\n');

  test('pedirConVentana: abre la ventana, y cancelar la tanda la cierra y responde null', async () => {
    const abiertas: PedidoDeclaracionIonizacion[] = [];
    let cerrada = 0;
    const pedir = pedirConVentana((p) => abiertas.push(p), () => cerrada++);
    const control = new AbortController();
    const espera = pedir({ fileName: 'x' } as PedidoDeclaracionIonizacion, 'f', control.signal);
    expect(abiertas).toHaveLength(1);
    control.abort();
    expect(await espera).toBeNull();
    expect(cerrada).toBe(1);
  });

  test('pedirConVentana: la respuesta del usuario llega a la cola y cancelar después ya no cierra nada', async () => {
    let responder!: (d: ProtonationDeclaration | null) => void;
    let cerrada = 0;
    const pedir = pedirConVentana((_p, r) => (responder = r), () => cerrada++);
    const control = new AbortController();
    const espera = pedir({} as PedidoDeclaracionIonizacion, 'f', control.signal);
    const d = { ph: 7.4, groupsDetected: [], decisions: {}, declared: true, declaredAt: AHORA } as ProtonationDeclaration;
    responder(d);
    expect(await espera).toBe(d);
    control.abort();
    expect(cerrada).toBe(0);
  });

  test('cancelar la tanda con la ventana abierta: el solvente termina «cancelado», la cola se vacía, nada ok ni salida; el experimento queda [bloqueado, cancelado]', async () => {
    motor.falso = porSolvente;
    let cerrada = 0;
    let abierta = false;
    const { u, estado } = entorno([...base, acetico()], pedirConVentana(() => (abierta = true), () => (cerrada++, (abierta = false))));
    const cola = crearColaDeSolvatacion({
      correrUno: (solvente, signal) => correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_acetico', temperaturaK: 298.15, solvente, signal }),
      alCambiar: () => {},
    });
    cola.encolar([S('methanol', 'CO'), S('ethanol', 'CCO')]);
    await vi.waitFor(() => expect(abierta).toBe(true));
    cola.cancelar();
    expect(cola.estado().pendientes).toEqual([]);
    await vi.waitFor(() => expect(cola.estado().terminados).toHaveLength(1));
    expect(cerrada).toBe(1);
    expect(cola.estado().terminados.map((t) => [t.solvente, t.estado])).toEqual([['methanol', 'cancelado']]);
    expect(cola.estado().enCurso).toBeUndefined();
    expect(estado.camp.files.some((f) => f.kind === 'solvation')).toBe(false);
    const exp = estado.camp.files.find((f) => f.kind === 'experiment')!;
    const pasos = leer(exp).pasos;
    expect(pasos.map((p) => [p.herramienta, p.estado, p.solvente?.nombre])).toEqual([
      ['solvation', 'bloqueado', 'methanol'],
      ['solvation', 'cancelado', 'methanol'],
    ]);
    expect(pasos[0].veredictos.map((v) => [v.regla, v.estado])).toEqual([['S1', 'bloquea']]);
    expect(pasos[1].salida).toBeUndefined();
    expect(bytesToText(exp.bytes)).not.toContain('valores');
  });

  test('un estado cargado DECLARADO en la ventana (carboxilato): bloqueado por especie no neutra, sin número ni salida', async () => {
    motor.falso = porSolvente;
    const pedir = vi.fn(async (p: PedidoDeclaracionIonizacion): Promise<ProtonationDeclaration> => ({
      ph: p.ph,
      groupsDetected: p.grupos,
      decisions: Object.fromEntries(p.grupos.map((g) => [g.type, 'desprotonado'])),
      declared: true,
      declaredAt: AHORA,
    }));
    const { u, estado } = entorno([...base, acetico()], pedir);
    const r = await correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_acetico', temperaturaK: 298.15, solvente: { nombre: 'methanol', smiles: 'CO' }, signal: new AbortController().signal });
    expect(r.estado).toBe('bloqueado');
    expect(r.detalle).toMatch(/^S1: la ionización declarada para el soluto implica carga -1.*especies neutras/);
    expect(pedir).toHaveBeenCalledTimes(1);
    expect(estado.camp.files.some((f) => f.kind === 'solvation')).toBe(false);
    const exp = estado.camp.files.find((f) => f.kind === 'experiment')!;
    expect(leer(exp).pasos.map((p) => p.estado)).toEqual(['bloqueado', 'bloqueado']);
    expect(bytesToText(exp.bytes)).not.toContain('valores');
  });

  test('«Ordenar» con dos pasos ok del mismo solvente: la comprobación previa cuenta solventes distintos, no pasos, y no graba nada', async () => {
    motor.falso = porSolvente;
    const etanol = archivo('f_etanol', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
    const { u, estado } = entorno([...base, etanol]);
    for (const smiles of ['CO', 'OC']) {
      await correrSolventeDelPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 298.15, solvente: { nombre: 'methanol', smiles }, signal: new AbortController().signal });
    }
    const t = await ordenarDesdeElPanel(u, { campaignId: 'c1', solutoId: 'f_etanol', temperaturaK: 298.15 });
    expect(t).toMatch(/^Comprobación previa del panel \(regla S4\): un ordenamiento compara al menos dos solventes distintos con resultado;/);
    expect(t).toMatch(/hay 1 solventes distintos en 2 pasos ok/);
    expect(t).toMatch(/No se corrió el ordenamiento y no se grabó ningún paso en el experimento\./);
    expect(leer(estado.camp.files.find((f) => f.kind === 'experiment')!).pasos).toHaveLength(2);
  });
});
