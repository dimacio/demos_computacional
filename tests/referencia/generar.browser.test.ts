/**
 * Generador del caso de referencia calculado con el motor de la app (Tarea 7).
 * NO es parte de las suites normales: sólo lo recoge el proyecto `referencia` de
 * `vitest.config.ts`, que existe únicamente con `REFERENCIA=1` (`npm run referencia`).
 *
 * Qué corre: para cada conjunto de `CONJUNTOS` (paracetamol primero, después
 * antraceno, como están en `CONJUNTOS`) y cada fila de su tabla, en el orden de
 * la tabla, el par (soluto del conjunto en el solvente de esa fila) a la
 * temperatura del conjunto, con los parámetros por defecto (la app pasa sólo la
 * temperatura), en Chromium, por el MISMO camino que el panel de solvatación de
 * la app (`correrSolventeDelPanel` en `src/lib/solvatacion/cola.ts`): campaña
 * nueva (`crearCampanaVacia`: criterios por omisión y manual), el .smi del
 * solvente armado por `destinoDelSolvente` como lo arma la lista de la app, y
 * `ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, { files, solvente,
 * nombreSolvente, parametros: { temperatura } })` → `calcularSolvatacion` →
 * `cosmoRs` en un worker nuevo. Los números se leen de vuelta del archivo de
 * salida de la app con su lector estricto (`leerSalidaSolvatacion`). Lo único que
 * no se hace es lo de la interfaz: grabar el paso en un experimento y mostrarlo.
 *
 * Un test por par: así cada par tiene su propio tope de tiempo, el reporte dice
 * qué par corre y cuánto tardó, y retomar es saltear (`skip`) los tests de los
 * pares que ya tienen línea. Después de CADA par, terminado bien o no, se agrega
 * una línea al archivo de avance por un comando del lado de Node (con fsync):
 * si la corrida se corta, se pierde a lo sumo el par en curso. Los pares corren
 * de a uno (los tests de un archivo corren en serie). Un par bloqueado o con
 * error queda con su causa y no se reintenta ni se reemplaza por otro cálculo.
 *
 * Al final, dos tests fallan (y el comando sale con código distinto de cero) si
 * falta algún par pedido o si alguno no terminó, y los nombran.
 *
 * Subconjunto para probar: `REFERENCIA_SOLO="paracetamol-granberg1999:water,paracetamol-granberg1999:methanol"`
 * (nombres exactos de la tabla); escribe en el mismo archivo y con el mismo formato.
 */
import { beforeAll, expect, test } from 'vitest';
import { commands } from 'vitest/browser';
import { EngineError } from '../../src/engines/errors';
import { parametrosEfectivos, parametrosUsados } from '../../src/engines/parametros';
import { registerOclResources } from '../../src/engines/ocl3d';
import { crearCampanaVacia } from '../../src/lib/campanaBase';
import { ejecutarPaso, MOTORES_POR_HERRAMIENTA, PasoBloqueado, PasoCancelado } from '../../src/lib/experimentos/ejecutor';
import { auditFileContent, bytesToText, computeSha256, textToBytes } from '../../src/lib/provenance';
import { destinoDelSolvente } from '../../src/lib/solvatacion/cola';
import { smilesCanonico } from '../../src/lib/solvatacion/referencia';
import { leerSalidaSolvatacion, type GeometriaRegistrada } from '../../src/lib/solvatacion/salida';
import type { FileKind, FileOrigin, WorkspaceFile } from '../../src/types/workspace';
import { clavePar, FORMATO_AVANCE, leerAvance, paresPedidos, todosLosPares, type LineaAvance, type ParPedido } from './avance';

declare module 'vitest/browser' {
  interface BrowserCommands {
    referenciaLeerAvance: () => Promise<string | null>;
    referenciaAgregarPar: (linea: string) => Promise<number>;
    referenciaContexto: () => Promise<{ commit: string; cambios: string; archivo: string; solo: string | null }>;
  }
}

/**
 * Tope por par: 4 h. Lo más largo medido en línea de comandos fue 1206 s
 * (antraceno, issue #18); 4 h es un tope contra un cálculo colgado, no una
 * estimación. Al llegar se cancela el worker y el par queda `error` con ese
 * motivo (no se reintenta). El test de Vitest tiene 10 min más, para que sea
 * siempre este tope el que corta y el par quede registrado.
 */
const TOPE_PAR_S = 4 * 3600;
const TIMEOUT_TEST_MS = (TOPE_PAR_S + 600) * 1000;

let contexto: { commit: string; cambios: string; archivo: string; solo: string | null };
let pedidos: Set<string>;
let hechos: Map<string, LineaAvance>;

beforeAll(async () => {
  contexto = await commands.referenciaContexto();
  if (contexto.cambios !== '') {
    throw new Error(`El árbol de git tiene cambios sin commitear; el commit no diría con qué código se calculó. Commiteá o apartá esto antes de correr:\n${contexto.cambios}`);
  }
  pedidos = new Set(paresPedidos(contexto.solo ?? undefined).map((p) => clavePar(p.conjunto, p.smiles_solvente)));
  const lineas = leerAvance(await commands.referenciaLeerAvance());
  const otroCommit = lineas.filter((l) => l.commit !== contexto.commit);
  if (otroCommit.length > 0) {
    throw new Error(
      `${contexto.archivo} tiene pares calculados en otro commit (${otroCommit.map((l) => `${l.conjunto}:${l.solvente} @ ${l.commit.slice(0, 7)}`).join(', ')}) y HEAD es ${contexto.commit.slice(0, 7)}: no se retoma mezclando código. Apartá el archivo o volvé a ese commit.`,
    );
  }
  hechos = new Map(lineas.map((l) => [clavePar(l.conjunto, l.smiles_solvente), l]));
  await registerOclResources();
}, 120_000);

async function archivo(nombre: string, kind: FileKind, texto: string, origin: FileOrigin): Promise<WorkspaceFile> {
  // Como `createWorkspaceFile` de App.tsx: hash, auditoría y versión 1 (campaña nueva, sin homónimos).
  const bytes = textToBytes(texto);
  return {
    id: `f_${nombre}`, name: nombre, kind, bytes, byteLength: bytes.byteLength, sha256: await computeSha256(bytes),
    createdAt: new Date().toISOString(), version: 1, origin, audit: auditFileContent(nombre, kind, bytes), selectedForContext: false,
  };
}

const huellaGeometria = async (g: GeometriaRegistrada) =>
  computeSha256(textToBytes(JSON.stringify({ numeros_atomicos: g.numeros_atomicos, xyz_angstrom: g.xyz_angstrom })));

async function calcularPar(par: ParPedido): Promise<LineaAvance> {
  const base = {
    formato: FORMATO_AVANCE,
    conjunto: par.conjunto,
    solvente: par.solvente,
    smiles_solvente: par.smiles_solvente,
    smiles_canonico_solvente: smilesCanonico(par.smiles_solvente),
    soluto: par.soluto.nombre,
    smiles_canonico_soluto: smilesCanonico(par.soluto.smiles),
    temperaturaK: par.temperaturaK,
  } as const;
  const camp = await crearCampanaVacia(`Caso de referencia ${par.conjunto}`, 'generado por tests/referencia/generar.browser.test.ts');
  const soluto = await archivo(`${par.soluto.nombre}.smi`, 'smiles', `${par.soluto.smiles}\t${par.soluto.nombre}\n`, { type: 'uploaded', parentFileIds: [] });
  let files = [...camp.files, soluto];
  const elegido = { nombre: par.solvente, smiles: par.smiles_solvente, conjuntos: [par.conjunto] };
  const destino = destinoDelSolvente(elegido, files, soluto);
  if (!('crear' in destino)) throw new Error(`En una campaña nueva el solvente ${par.solvente} tendría que crearse y se resolvió a «${destino.archivo.name}».`);
  const solvente = await archivo(destino.crear.nombre, 'smiles', destino.crear.texto, {
    type: 'generated', toolId: 'solvation', toolLabel: 'Lista de solventes de la app', parentFileIds: [],
  });
  files = [...files, solvente];

  const control = new AbortController();
  const tope = setTimeout(() => control.abort(), TOPE_PAR_S * 1000);
  const t0 = performance.now();
  const cierre = (estado: LineaAvance['estado']) => ({
    segundos: Math.round((performance.now() - t0) / 100) / 10,
    fecha: new Date().toISOString(),
    commit: contexto.commit,
    navegador: navigator.userAgent,
    estado,
  });
  try {
    // La misma llamada que `correrUnaVez` (cola.ts) hace para un solvente del panel.
    const paso = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, {
      files, solvente, nombreSolvente: par.solvente, parametros: { temperatura: par.temperaturaK }, signal: control.signal,
    });
    const fin = cierre('ok');
    const s = leerSalidaSolvatacion(bytesToText(paso.archivo.bytes), paso.archivo.nombre);
    if (!paso.registro.salida) throw new Error('El paso terminó ok sin salida registrada.');
    return {
      ...base,
      estado: 'ok',
      rt_ln_gamma: s.rt_ln_gamma,
      terminos: { ...s.terminos },
      anillos: { soluto: s.soluto.anillos, solvente: s.solvente.anillos },
      geometria: {
        soluto: { atomos: s.soluto.geometria.numeros_atomicos.length, sha256: await huellaGeometria(s.soluto.geometria) },
        solvente: { atomos: s.solvente.geometria.numeros_atomicos.length, sha256: await huellaGeometria(s.solvente.geometria) },
      },
      salida: { nombre: paso.archivo.nombre, sha256: paso.registro.salida.sha256 },
      motor_cosmors: { ...s.motor },
      configuracion: { ...s.configuracion },
      metodo: s.metodo,
      conformeros: s.confórmeros,
      motores: paso.registro.motores.map((m) => ({ ...m })),
      parametros: { ...paso.registro.parametros } as Record<string, number>,
      segundos: fin.segundos, fecha: fin.fecha, commit: fin.commit, navegador: fin.navegador,
    };
  } catch (e) {
    const fin = cierre(e instanceof PasoBloqueado ? 'bloqueado' : 'error');
    const esperados = {
      motores: MOTORES_POR_HERRAMIENTA.solvation.map((m) => ({ ...m })),
      parametros: parametrosUsados('solvation', 'smiles', parametrosEfectivos({ temperatura: par.temperaturaK }, 'solvation')) as Record<string, number>,
    };
    const comun = { ...base, segundos: fin.segundos, fecha: fin.fecha, commit: fin.commit, navegador: fin.navegador };
    if (e instanceof PasoBloqueado) {
      return { ...comun, estado: 'bloqueado', motivo: e.causa.message, regla: e.causa.regla, motores: e.registro.motores, parametros: e.registro.parametros as Record<string, number> };
    }
    if (e instanceof PasoCancelado) {
      return {
        ...comun, estado: 'error',
        motivo: `Cancelado por el tope de tiempo de la corrida de referencia (${TOPE_PAR_S} s): no dejó ningún número. ${e.message}`,
        error: { nombre: 'PasoCancelado' }, motores: e.registro.motores, parametros: e.registro.parametros as Record<string, number>,
      };
    }
    return {
      ...comun, estado: 'error',
      motivo: e instanceof Error ? e.message : String(e),
      error: { nombre: e instanceof Error ? e.name : typeof e, ...(e instanceof EngineError ? { motor: e.engine } : {}) },
      ...esperados,
    };
  } finally {
    clearTimeout(tope);
  }
}

for (const par of todosLosPares()) {
  test(`${par.conjunto}: ${par.soluto.nombre} en ${par.solvente} a ${par.temperaturaK} K`, async (ctx) => {
    const clave = clavePar(par.conjunto, par.smiles_solvente);
    if (!pedidos.has(clave)) ctx.skip('fuera de REFERENCIA_SOLO');
    const previo = hechos.get(clave);
    if (previo) ctx.skip(`ya tiene línea (estado ${previo.estado}); no se recalcula`);
    const linea = await calcularPar(par);
    const texto = JSON.stringify(linea);
    // Se valida con el mismo lector con que se retoma antes de escribirla: una línea que no se podría retomar no se escribe.
    leerAvance(texto + '\n');
    await commands.referenciaAgregarPar(texto);
    hechos.set(clave, linea);
    expect(linea.estado, linea.motivo).toBe('ok');
  }, TIMEOUT_TEST_MS);
}

test('todos los pares pedidos tienen su línea en el archivo de avance', async () => {
  const lineas = leerAvance(await commands.referenciaLeerAvance());
  const con = new Set(lineas.map((l) => clavePar(l.conjunto, l.smiles_solvente)));
  const faltan = paresPedidos(contexto.solo ?? undefined).filter((p) => !con.has(clavePar(p.conjunto, p.smiles_solvente)));
  expect(faltan.map((p) => `${p.conjunto}:${p.solvente}`), `faltan ${faltan.length} pares en ${contexto.archivo}; relanzá el mismo comando para retomarlos`).toEqual([]);
});

test('ningún par pedido quedó bloqueado ni con error', async () => {
  const lineas = leerAvance(await commands.referenciaLeerAvance()).filter((l) => pedidos.has(clavePar(l.conjunto, l.smiles_solvente)));
  const fallidos = lineas.filter((l) => l.estado !== 'ok').map((l) => `${l.conjunto}:${l.solvente} (${l.estado}): ${l.motivo}`);
  expect(fallidos, 'pares que no terminaron: quedan registrados con su causa y no se reintentan; es una decisión del dueño').toEqual([]);
});
