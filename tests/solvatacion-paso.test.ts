import { createHash } from 'node:crypto';
import { Molecule } from 'openchemlib';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { EngineError } from '../src/engines/errors';
import type { EntradaCosmoRs, TerminosCosmoRs } from '../src/engines/cosmors';
import { registerOclResources } from '../src/engines/ocl3d';
import { crearCampanaVacia } from '../src/lib/campanaBase';
import { anillosDe } from '../src/lib/calculos';
import * as ejecutor from '../src/lib/experimentos/ejecutor';
import { ejecutarPaso, PasoBloqueado, PasoCancelado } from '../src/lib/experimentos/ejecutor';
import { ErrorDeFormato, leerExperimento, type Experimento } from '../src/lib/experimentos/formato';
import { registrarPaso } from '../src/lib/experimentos/registro';
import { aplicarMetodo, diferenciasR1, MetodoInvalido, repetirExperimento, SolventeAusente } from '../src/lib/experimentos/repeticion';
import { auditFileContent, bytesToText, inferFileKind, textToBytes } from '../src/lib/provenance';
import { leerSalidaSolvatacion } from '../src/lib/solvatacion/salida';
import type { Campaign, FileKind, WorkspaceFile } from '../src/types/workspace';
import { leerCli, leerXyz } from './fixtures/cosmors/leer';

// Paso `solvation` gobernado, grabado y repetible.
//
// De dónde salen los valores esperados (ninguno sale del módulo que se prueba):
// - Términos del cálculo real: la salida cruda de `occ cosmo-rs` (línea de
//   comandos de occjs) para la misma geometría, guardada en
//   tests/fixtures/cosmors/cli-etanol-mmff-semilla42-en-etanol-303.15K.txt con
//   el comando en su primera línea. La geometría de entrada de ese comando,
//   tests/fixtures/cosmors/etanol-mmff-semilla42.xyz, es el confórmero de
//   OpenChemLib (semilla 42) + MMFF94 (tope 4000) de «CCO» con todos sus dígitos
//   (cómo se generó: etanol-mmff-semilla42.LEEME.txt). Comparar la geometría del
//   paso con ese .xyz NO es un valor esperado independiente: es una instantánea
//   del mismo código de confórmero/MMFF94 de la app, y sólo sirve para atar las
//   dos corridas (la del paso y la del comando). Lo independiente son los ocho
//   términos que imprime la línea de comandos.
// - Términos de la lógica del paso: el fixture `TERMINOS` escrito a mano abajo;
//   el motor se reemplaza (vi.mock) para no correr cálculos cuánticos largos.
// - Hashes: node:crypto. Versiones: node_modules/<paquete>/package.json.
// - Anillos: contados a mano sobre la estructura (dicho en cada caso).
//
// Única tolerancia, declarada ANTES de correr: |diferencia| ≤ 0,0005 kJ/mol por
// término contra la línea de comandos (imprime tres decimales; 0,0005 es media
// unidad del último dígito impreso). Ninguna otra comparación usa tolerancia.
const TOL_KJ_MOL = 0.0005;
const TIMEOUT_REAL_MS = 300_000;

const motor = vi.hoisted(() => ({
  falso: null as null | ((e: EntradaCosmoRs, o: { signal?: AbortSignal }) => Promise<TerminosCosmoRs>),
  llamadas: [] as EntradaCosmoRs[],
}));
vi.mock('../src/engines/cosmors', async (original) => {
  const m = await original<typeof import('../src/engines/cosmors')>();
  return {
    ...m,
    cosmoRs: async (e: EntradaCosmoRs, o: { signal?: AbortSignal } = {}) => {
      motor.llamadas.push(e);
      return motor.falso ? motor.falso(e, o) : m.cosmoRs(e, o);
    },
  };
});
vi.mock('../src/lib/experimentos/ejecutor', async (original) => {
  const m = await original<typeof import('../src/lib/experimentos/ejecutor')>();
  return { ...m, ejecutarPaso: vi.fn(m.ejecutarPaso) };
});
const ejecutarPasoMock = vi.mocked(ejecutor.ejecutarPaso);

const FIX = join(__dirname, 'fixtures');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const paquete = (ruta: string) => JSON.parse(readFileSync(join(__dirname, '..', 'node_modules', ruta, 'package.json'), 'utf8')) as { name: string; version: string };
const AHORA = '2026-12-31T12:00:00.000Z';
type Camp = Pick<Campaign, 'files' | 'experimentosEscritos'>;

/** Términos escritos a mano (kJ/mol). residual + combinatorial = 3.25 + (−0.5) = 2.75. */
const TERMINOS: TerminosCosmoRs = {
  dielectric: -20.5,
  residual: 3.25,
  combinatorial: -0.5,
  vdw: -8,
  ring: 0,
  referenceState: 0,
  eta: 18.5,
  total: -7.25,
  cavityArea: 90.5,
  cavityVolume: 70.25,
  numRings: 0,
};
const RT_LN_GAMMA_A_MANO = 2.75;
const CONFIGURACION_A_MANO = { metodo: 'b3lyp', base: 'def2-svp', puntos_angulares: 590, radio_sonda: 0, volumen_liquido: 0 };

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
  motor.llamadas = [];
  ejecutarPasoMock.mockClear();
});

const etanol = () => archivo('f_etanol', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
const solEtanol = () => archivo('f_sol_etanol', 'solvente-etanol.smi', 'smiles', 'OCC\tetanol\n');
const solMetanol = () => archivo('f_sol_metanol', 'metanol.smi', 'smiles', 'CO\tmetanol\n');
const PARAM = { temperatura: 298.15, semilla: 42, max_iteraciones: 4000 };
const conTerminos = (t: TerminosCosmoRs) => async () => ({ ...t });

describe('la geometría sale del SMILES canónico: dos escrituras de la misma molécula dan lo mismo', () => {
  test('solvente «OCC» y «CCO», soluto «OCC» y «CCO»: la misma entrada al motor', async () => {
    motor.falso = conTerminos(TERMINOS);
    const entradas: EntradaCosmoRs[] = [];
    for (const [sol, solv] of [['CCO', 'CCO'], ['OCC', 'OCC'], ['CCO', 'OCC'], ['OCC', 'CCO']]) {
      motor.llamadas = [];
      const soluto = archivo('f_s', 'soluto.smi', 'smiles', `${sol}\tetanol\n`);
      const solvente = archivo('f_v', 'solvente.smi', 'smiles', `${solv}\tetanol\n`);
      const r = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, { files: [...base, soluto, solvente], solvente, parametros: PARAM, ahora: AHORA });
      const s = leerSalidaSolvatacion(bytesToText(r.archivo.bytes), r.archivo.nombre);
      expect(s.soluto.smiles).toBe(sol);
      expect(s.solvente.smiles).toBe(solv);
      expect(s.soluto.smiles_canonico).toBe('CCO');
      entradas.push(motor.llamadas[0]);
    }
    const numeros = (e: EntradaCosmoRs) => ({ s: [e.soluto.atomicNumbers, e.soluto.xyz], v: [e.solvente.atomicNumbers, e.solvente.xyz], t: e.temperaturaK, a: e.anillosSoluto });
    for (const e of entradas.slice(1)) expect(numeros(e)).toEqual(numeros(entradas[0]));
  });
});

describe('solvation admite sólo muestras smiles', () => {
  test('una muestra mol3d se rechaza antes de correr, diciendo que el protocolo genera su geometría del SMILES', async () => {
    motor.falso = conTerminos(TERMINOS);
    const mol = archivo('f_mol', 'etanol.mol', 'mol3d', 'etanol\n\n\n  0  0  0  0  0  0  0  0  0  0999 V2000\nM  END\n');
    const solvente = solMetanol();
    const e = await ejecutarPaso('solvation', mol, { tipo: 'muestra' }, { files: [...base, mol, solvente], solvente, parametros: PARAM, ahora: AHORA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect((e as Error).message).toMatch(/genera su propia geometría/);
    expect((e as Error).message).toMatch(/no usa una geometría 3D/);
    expect(motor.llamadas).toHaveLength(0);
  });

  test('un método con solvation aplicado a una muestra mol3d: rechazado antes de correr, con el mismo motivo', async () => {
    const met = archivo('f_met3', 's.metodo.toml', 'method', `formato = 1
creado = "2026-12-31T12:00:00.000Z"
tipoMuestra = ["smiles", "mol3d"]

[[pasos]]
herramienta = "solvation"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
temperatura = 298.15
semilla = 42
max_iteraciones = 4000
[pasos.solvente]
nombre = "metanol"
smiles = "CO"
`);
    const mol = archivo('f_mol', 'etanol.mol', 'mol3d', 'x\n');
    const e = await aplicarMetodo(met, mol, { files: [...base, mol, solMetanol(), met], experimentosEscritos: [] }, { ahora: AHORA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect((e as Error).message).toMatch(/genera su propia geometría/);
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
  });
});

describe('anillosDe: número ciclomático (enlaces − átomos + fragmentos) = tamaño del conjunto mínimo de anillos', () => {
  // Valores esperados a mano, con átomos pesados de una molécula conexa: enlaces − átomos + 1.
  test.each([
    ['paracetamol', 'CC(=O)Nc1ccc(O)cc1', 1], // 11 átomos, 11 enlaces: 11 − 11 + 1 = 1
    ['antraceno', 'c1ccc2cc3ccccc3cc2c1', 3], // 14 átomos, 16 enlaces: 16 − 14 + 1 = 3
    ['etanol', 'CCO', 0], // 3 átomos, 2 enlaces: 2 − 3 + 1 = 0
    ['benceno', 'c1ccccc1', 1], // 6 átomos, 6 enlaces: 6 − 6 + 1 = 1
    ['naftaleno', 'c1ccc2ccccc2c1', 2], // 10 átomos, 11 enlaces: 11 − 10 + 1 = 2
    ['espiro[4.4]nonano', 'C1CCC2(C1)CCCC2', 2], // 9 átomos, 10 enlaces: 10 − 9 + 1 = 2
    ['norbornano (biciclo[2.2.1]heptano)', 'C1CC2CCC1C2', 2], // 7 átomos, 8 enlaces: 8 − 7 + 1 = 2
    ['cubano', 'C12C3C4C1C5C2C3C45', 5], // 8 átomos, 12 enlaces: 12 − 8 + 1 = 5
  ] as const)('%s: %s → %i', (_n, smiles, esperado) => {
    expect(anillosDe(smiles)).toBe(esperado);
  });

  test('hidrógenos explícitos no cambian la cuenta: [H]OC([H])([H])C([H])([H])[H] → 0', () => {
    expect(anillosDe('[H]OC([H])([H])C([H])([H])[H]')).toBe(0);
  });

  test('el hallazgo: el conjunto de anillos de OpenChemLib NO es el SSSR en sistemas puenteados', () => {
    // No «simplificar» volviendo a getRingSet().getSize(): en norbornano da 3, el SSSR es 2.
    const mol = Molecule.fromSmiles('C1CC2CCC1C2');
    mol.ensureHelperArrays(Molecule.cHelperRings);
    expect(mol.getRingSet().getSize()).toBe(3);
    expect(anillosDe('C1CC2CCC1C2')).toBe(2);
  });
});

describe('etanol en etanol a 303.15 K, cálculo real, contra la línea de comandos', () => {
  test(
    'términos dentro de la tolerancia, rt_ln_gamma = residual + combinatorial, solvente y motores registrados, salida completa',
    async () => {
      // La geometría de las dos moléculas sale de su SMILES canónico de OpenChemLib («CCO» para etanol,
      // se escriba «CCO» u «OCC»), y la entrada del comando es el confórmero de ese mismo «CCO».
      const soluto = etanol();
      const solvente = archivo('f_sol_etanol', 'solvente-etanol.smi', 'smiles', 'CCO\tetanol\n');
      const r = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, {
        files: [...base, soluto, solvente],
        solvente,
        parametros: { temperatura: 303.15, semilla: 42, max_iteraciones: 4000 },
        ahora: AHORA,
      });
      const cli = leerCli(readFileSync(join(FIX, 'cosmors', 'cli-etanol-mmff-semilla42-en-etanol-303.15K.txt'), 'utf8'));
      expect(cli.temperaturaK).toBe(303.15);
      expect(cli.anillos).toBe(0);
      const v = r.registro.salida!.valores;
      for (const [k, esperado] of Object.entries(cli.terminos)) {
        expect(Math.abs(v[k] - (esperado as number)), k).toBeLessThanOrEqual(TOL_KJ_MOL);
      }
      expect(v.rt_ln_gamma).toBe(v.residual + v.combinatorial);

      expect(r.registro.estado).toBe('ok');
      expect(r.registro.parametros).toEqual({ temperatura: 303.15, semilla: 42, max_iteraciones: 4000 });
      expect(r.registro.solvente).toEqual({ nombre: 'etanol', smiles: 'CCO', archivo: { nombre: 'solvente-etanol.smi', sha256: sha(textToBytes('CCO\tetanol\n')) } });
      const ocl = paquete('openchemlib');
      const occ = paquete('@peterspackman/occjs');
      expect(r.registro.motores).toEqual([{ nombre: ocl.name, version: ocl.version }, { nombre: occ.name, version: occ.version }]);
      expect(r.registro.salida!.sha256).toBe(sha(r.archivo.bytes));

      const texto = bytesToText(r.archivo.bytes);
      expect(r.archivo.nombre).toBe('etanol_solv_solvente-etanol.json');
      expect(r.archivo.kind).toBe('solvation');
      expect(inferFileKind(r.archivo.nombre, texto)).toBe('solvation');
      expect(auditFileContent(r.archivo.nombre, 'solvation', r.archivo.bytes).verdict).toBe('acepta');
      const s = leerSalidaSolvatacion(texto, r.archivo.nombre);
      expect(s.configuracion).toEqual(CONFIGURACION_A_MANO);
      expect(s.temperatura_k).toBe(303.15);
      expect(s.soluto.anillos).toBe(0);
      expect(s.solvente.anillos).toBe(0);
      expect(s.confórmeros).toBe('un confórmero por molécula, MMFF94, semilla 42, tope 4000 iteraciones');
      expect(s.solvente).toMatchObject({ nombre: 'etanol', smiles: 'CCO', smiles_canonico: 'CCO', archivo: { nombre: 'solvente-etanol.smi', sha256: solvente.sha256 } });
      expect(s.soluto).toMatchObject({ smiles: 'CCO', archivo: { nombre: 'etanol.smi', sha256: soluto.sha256 } });
      expect(s.motor).toEqual({ nombre: occ.name, version: occ.version });
      expect(s.harness.motores).toEqual([{ nombre: ocl.name, version: ocl.version }, { nombre: occ.name, version: occ.version }]);
      // Instantánea, no valor independiente: la geometría del paso es la de la entrada del comando
      // (mismos números, sin tolerancia); ata las dos corridas.
      const xyz = leerXyz(readFileSync(join(FIX, 'cosmors', 'etanol-mmff-semilla42.xyz'), 'utf8'));
      expect(s.soluto.geometria).toEqual({ numeros_atomicos: xyz.atomicNumbers, xyz_angstrom: xyz.xyz });
      expect(s.solvente.geometria).toEqual({ numeros_atomicos: xyz.atomicNumbers, xyz_angstrom: xyz.xyz });
      expect(s.mismo_archivo).toBe(false);
      expect(s.geometria_generada_desde).toMatch(/SMILES canónico/);
    },
    TIMEOUT_REAL_MS
  );
});

describe('lógica del paso con el motor reemplazado por términos escritos a mano', () => {
  test('ok: valores = términos + rt_ln_gamma; el motor recibe temperatura y anillos explícitos', async () => {
    motor.falso = conTerminos({ ...TERMINOS, numRings: 1 });
    const soluto = archivo('f_par', 'para.smi', 'smiles', 'CC(=O)Nc1ccc(O)cc1\tparacetamol\n');
    const solvente = solMetanol();
    const r = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, { files: [...base, soluto, solvente], solvente, parametros: PARAM, ahora: AHORA });
    expect(motor.llamadas).toHaveLength(1);
    expect(motor.llamadas[0].temperaturaK).toBe(298.15);
    expect(motor.llamadas[0].anillosSoluto).toBe(1);
    expect(motor.llamadas[0].soluto.formalCharge).toBe(0);
    expect(motor.llamadas[0].solvente.formalCharge).toBe(0);
    expect(r.registro.salida!.valores).toEqual({ ...TERMINOS, numRings: 1, rt_ln_gamma: RT_LN_GAMMA_A_MANO });
    const s = leerSalidaSolvatacion(bytesToText(r.archivo.bytes), r.archivo.nombre);
    expect(s.rt_ln_gamma).toBe(RT_LN_GAMMA_A_MANO);
    expect(s.terminos).toEqual({ ...TERMINOS, numRings: 1 });
    expect(s.soluto.anillos).toBe(1);
    expect(r.archivo.nombre).toBe('para_solv_metanol.json');
    expect(r.resumen).not.toMatch(/solubilidad/i);
  });

  test('un solvente neutro con átomos cargados (nitrometano) sí se calcula', async () => {
    motor.falso = conTerminos(TERMINOS);
    const soluto = etanol();
    const solvente = archivo('f_nm', 'nitrometano.smi', 'smiles', 'C[N+](=O)[O-]\tnitrometano\n');
    const r = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, { files: [...base, soluto, solvente], solvente, parametros: PARAM, ahora: AHORA });
    expect(r.registro.estado).toBe('ok');
  });

  test('términos que no son números finitos: falla nombrando el motor, sin registro ni número', async () => {
    motor.falso = conTerminos({ ...TERMINOS, residual: Number.NaN });
    const soluto = etanol();
    const solvente = solMetanol();
    const e = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, { files: [...base, soluto, solvente], solvente, parametros: PARAM, ahora: AHORA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(EngineError);
    expect((e as Error).message).toMatch(/\[cosmors\].*residual/);
    expect(e).not.toHaveProperty('registro');
  });

  test('MMFF94 sin convergencia (tope de 1 iteración): S3 bloquea nombrando MMFF94, nada llega al motor', async () => {
    motor.falso = conTerminos(TERMINOS);
    const soluto = etanol();
    const solvente = solMetanol();
    const e = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, {
      files: [...base, soluto, solvente], solvente, parametros: { ...PARAM, max_iteraciones: 1 }, ahora: AHORA,
    }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PasoBloqueado);
    expect((e as PasoBloqueado).causa.veredicto).toMatchObject({ regla: 'S3', estado: 'bloquea' });
    expect((e as Error).message).toMatch(/MMFF94/);
    expect((e as PasoBloqueado).registro.salida).toBeUndefined();
    expect(motor.llamadas).toHaveLength(0);
  });

  test('occjs con un número de anillos distinto del pedido: error, sin número', async () => {
    motor.falso = conTerminos({ ...TERMINOS, numRings: 2 });
    const soluto = etanol();
    const solvente = solMetanol();
    const e = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, { files: [...base, soluto, solvente], solvente, parametros: PARAM, ahora: AHORA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect((e as Error).message).toMatch(/anillos/);
    expect(e).not.toHaveProperty('registro.salida');
  });
});

describe('bloqueos con nombre, antes de calcular: sin número ni archivo', () => {
  const correr = async (soluto: WorkspaceFile, solvente: WorkspaceFile | undefined, parametros: Record<string, number> = PARAM) => {
    motor.falso = conTerminos(TERMINOS);
    const files = [...base, soluto, ...(solvente ? [solvente] : [])];
    return ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, { files, solvente, parametros, ahora: AHORA }).catch((x: unknown) => x);
  };

  test.each([
    ['soluto con carga formal', archivo('f_q', 'acetato.smi', 'smiles', 'CC(=O)[O-]\n'), solMetanol(), /soluto/],
    ['soluto de dos fragmentos', archivo('f_2f', 'mezcla.smi', 'smiles', 'CCO.CO\n'), solMetanol(), /soluto/],
    ['solvente con carga formal', etanol(), archivo('f_tma', 'tma.smi', 'smiles', 'C[N+](C)(C)C\ttetrametilamonio\n'), /solvente/],
    ['solvente de dos fragmentos', etanol(), archivo('f_s2', 'mezcla-solv.smi', 'smiles', 'CCO.O\tmezcla\n'), /solvente/],
  ])('%s: S1 bloquea, nada llega al motor', async (_caso, soluto, solvente, quien) => {
    const e = await correr(soluto, solvente);
    expect(e).toBeInstanceOf(PasoBloqueado);
    const b = e as PasoBloqueado;
    expect(b.causa.veredicto).toMatchObject({ regla: 'S1', estado: 'bloquea' });
    expect(b.message).toMatch(quien);
    expect(b.registro.estado).toBe('bloqueado');
    expect(b.registro.salida).toBeUndefined();
    expect(b.registro.solvente?.archivo).toEqual({ nombre: solvente.name, sha256: solvente.sha256 });
    expect(motor.llamadas).toHaveLength(0);
  });

  test('soluto que S1 bloquea por su declaración (ácido sin declarar): bloqueado, nada llega al motor', async () => {
    const e = await correr(archivo('f_ac', 'acetico.smi', 'smiles', 'CC(=O)O\n'), solMetanol());
    expect(e).toBeInstanceOf(PasoBloqueado);
    expect((e as PasoBloqueado).causa.veredicto).toMatchObject({ regla: 'S1', estado: 'bloquea' });
    expect((e as PasoBloqueado).registro.salida).toBeUndefined();
    expect(motor.llamadas).toHaveLength(0);
  });

  test.each([
    ['falta el solvente', undefined, PARAM, /solvente/],
    ['el solvente no es un archivo smiles', archivo('f_m', 'metanol.mol', 'mol3d', 'no es smiles\n'), PARAM, /metanol\.mol/],
    ['el solvente no se puede leer', archivo('f_x', 'roto.smi', 'smiles', 'C1CC((\n'), PARAM, /roto\.smi/],
    ['falta la temperatura', solMetanol(), { semilla: 42, max_iteraciones: 4000 }, /temperatura/],
  ])('%s: error que lo nombra, sin registro ni número', async (_caso, solvente, parametros, nombra) => {
    const e = await correr(etanol(), solvente, parametros);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(PasoBloqueado);
    expect((e as Error).message).toMatch(nombra);
    expect(motor.llamadas).toHaveLength(0);
  });
});

describe('fallos del motor y cancelación', () => {
  const ctx = (signal?: AbortSignal) => {
    const soluto = etanol();
    const solvente = solMetanol();
    return { soluto, solvente, ctx: { files: [...base, soluto, solvente], solvente, parametros: PARAM, ahora: AHORA, signal } };
  };

  test('sin convergencia: bloqueado por S3 nombrando openCOSMO-RS, sin salida', async () => {
    motor.falso = async () => {
      throw new EngineError('cosmors', 'openCOSMO-RS no convergió (se descarta el resultado). SCF did not converge', { noConvergio: true });
    };
    const { soluto, ctx: c } = ctx();
    const e = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, c).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PasoBloqueado);
    const b = e as PasoBloqueado;
    expect(b.causa.veredicto).toMatchObject({ regla: 'S3', estado: 'bloquea' });
    expect(b.message).toMatch(/openCOSMO-RS/);
    expect(b.registro.estado).toBe('bloqueado');
    expect(b.registro.salida).toBeUndefined();
  });

  test('otro error del motor: falla nombrando el motor, sin registro ni número', async () => {
    motor.falso = async () => {
      throw new EngineError('cosmors', 'No se pudo cargar occjs (openCOSMO-RS en WebAssembly): sin memoria');
    };
    const { soluto, ctx: c } = ctx();
    const e = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, c).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(EngineError);
    expect(e).not.toBeInstanceOf(PasoBloqueado);
    expect((e as Error).message).toMatch(/\[cosmors\]/);
  });

  test('abortar durante el cálculo: PasoCancelado, registro cancelado sin salida; el cálculo siguiente corre bien', async () => {
    motor.falso = (_e, o) =>
      new Promise((_res, rej) => {
        o.signal?.addEventListener('abort', () => rej(new EngineError('cosmors', 'cálculo cancelado', { cancelado: true })), { once: true });
      });
    const ac = new AbortController();
    const { soluto, solvente, ctx: c } = ctx(ac.signal);
    const p = ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, c).catch((x: unknown) => x);
    await vi.waitFor(() => expect(motor.llamadas).toHaveLength(1));
    ac.abort();
    const e = await p;
    expect(e).toBeInstanceOf(PasoCancelado);
    const reg = (e as PasoCancelado).registro;
    expect(reg.estado).toBe('cancelado');
    expect(reg.salida).toBeUndefined();
    expect(reg.ionizacion).toBeUndefined();
    expect(reg.parametros).toEqual(PARAM);
    expect(reg.solvente).toEqual({ nombre: 'metanol', smiles: 'CO', archivo: { nombre: 'metanol.smi', sha256: solvente.sha256 } });
    // Se graba y se vuelve a leer.
    const camp = await registrarPaso({ files: c.files, experimentosEscritos: [] }, soluto, reg, AHORA);
    const exp = camp.files.find((f) => f.name === 'etanol.experimento.toml')!;
    expect(leerExperimento(bytesToText(exp.bytes), exp.name).pasos[0].estado).toBe('cancelado');
    expect(bytesToText(exp.bytes)).not.toMatch(/residual|rt_ln_gamma/);

    motor.falso = conTerminos(TERMINOS);
    const r = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, ctx().ctx);
    expect(r.registro.salida!.valores.rt_ln_gamma).toBe(RT_LN_GAMMA_A_MANO);
  });

  test('señal ya abortada con el motor real: PasoCancelado sin calcular', async () => {
    const ac = new AbortController();
    ac.abort();
    const { soluto, ctx: c } = ctx(ac.signal);
    const e = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, c).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PasoCancelado);
    expect((e as PasoCancelado).registro.salida).toBeUndefined();
  });
});

describe('leerSalidaSolvatacion: lector estricto', () => {
  let texto: string;
  beforeAll(async () => {
    motor.falso = conTerminos(TERMINOS);
    const soluto = etanol();
    const solvente = solMetanol();
    const r = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, { files: [...base, soluto, solvente], solvente, parametros: PARAM, ahora: AHORA });
    texto = bytesToText(r.archivo.bytes);
  });
  const cambiar = (f: (o: Record<string, any>) => void) => {
    const o = JSON.parse(texto);
    f(o);
    return JSON.stringify(o);
  };
  const fallaCon = (t: string, clave: string) => {
    const e = (() => {
      try {
        leerSalidaSolvatacion(t, 'x_solv_y.json');
      } catch (x) {
        return x;
      }
    })();
    expect(e).toBeInstanceOf(ErrorDeFormato);
    expect((e as ErrorDeFormato).archivo).toBe('x_solv_y.json');
    expect((e as ErrorDeFormato).clave).toBe(clave);
  };

  test('lee la salida tal cual', () => {
    expect(leerSalidaSolvatacion(texto, 'x.json').rt_ln_gamma).toBe(RT_LN_GAMMA_A_MANO);
  });
  test('clave desconocida, faltante o de tipo equivocado: error con archivo y clave', () => {
    fallaCon(cambiar((o) => (o.extra = 1)), 'extra');
    fallaCon(cambiar((o) => delete o.rt_ln_gamma), 'rt_ln_gamma');
    fallaCon(cambiar((o) => (o.temperatura_k = '298.15')), 'temperatura_k');
    fallaCon(cambiar((o) => (o.terminos.residual = 'x')), 'terminos.residual');
    fallaCon(cambiar((o) => (o.solvente.archivo.sha256 = 'abc')), 'solvente.archivo.sha256');
    fallaCon(cambiar((o) => delete o.harness), 'harness');
    fallaCon(cambiar((o) => (o.soluto.geometria.xyz_angstrom = [1, 2])), 'soluto.geometria.xyz_angstrom');
    fallaCon('no es json', 'sintaxis');
  });
  test('rt_ln_gamma que no es residual + combinatorial, o temperatura distinta de la del harness: error', () => {
    fallaCon(cambiar((o) => (o.rt_ln_gamma = 2.5)), 'rt_ln_gamma');
    fallaCon(cambiar((o) => (o.temperatura_k = 300)), 'temperatura_k');
  });
});

describe('registro, cadena y R1', () => {
  const okCon = async (soluto: WorkspaceFile, solvente: WorkspaceFile, files: WorkspaceFile[]) => {
    motor.falso = conTerminos(TERMINOS);
    return ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, { files, solvente, parametros: PARAM, ahora: AHORA });
  };

  test('el paso se graba en el experimento del soluto; con el solvente como entrada, error', async () => {
    const soluto = etanol();
    const solvente = solMetanol();
    const files = [...base, soluto, solvente];
    const r = await okCon(soluto, solvente, files);
    const camp = await registrarPaso({ files, experimentosEscritos: [] }, soluto, r.registro, AHORA);
    const exp = camp.files.find((f) => f.name === 'etanol.experimento.toml')!;
    const leido = leerExperimento(bytesToText(exp.bytes), exp.name);
    expect(leido.muestra).toEqual({ nombre: 'etanol.smi', sha256: soluto.sha256, tipo: 'smiles' });
    expect(leido.pasos[0].solvente).toEqual({ nombre: 'metanol', smiles: 'CO', archivo: { nombre: 'metanol.smi', sha256: solvente.sha256 } });
    expect(camp.files.some((f) => f.name.startsWith('metanol.experimento'))).toBe(false);
    await expect(registrarPaso({ files, experimentosEscritos: [] }, solvente, r.registro, AHORA)).rejects.toThrow(/soluto/);
  });

  async function experimentoGrabado(): Promise<{ camp: Camp; exp: WorkspaceFile; soluto: WorkspaceFile; solvente: WorkspaceFile }> {
    const soluto = etanol();
    const solvente = solMetanol();
    const files = [...base, soluto, solvente];
    const r = await okCon(soluto, solvente, files);
    const camp = await registrarPaso({ files, experimentosEscritos: [] }, soluto, r.registro, AHORA);
    return { camp, exp: camp.files.find((f) => f.name === 'etanol.experimento.toml')!, soluto, solvente };
  }
  const leer = (f: WorkspaceFile): Experimento => leerExperimento(bytesToText(f.bytes), f.name);

  test('R1: sin cambios, ninguna diferencia; la repetición corre con el mismo solvente e idénticos', async () => {
    const { camp, exp } = await experimentoGrabado();
    expect(diferenciasR1(leer(exp), exp, camp)).toEqual([]);
    const rep = await repetirExperimento(exp, camp, { ahora: '2026-12-31T13:00:00.000Z' });
    const nuevo = leer(rep.experimento);
    expect(nuevo.pasos[0].estado).toBe('ok');
    expect(nuevo.pasos[0].solvente?.archivo.nombre).toBe('metanol.smi');
    expect(nuevo.pasos[0].comparacion?.every((c) => c.identico)).toBe(true);
  });

  test('R1: cambió el contenido del archivo del solvente: diferencia «solvente» que lo nombra', async () => {
    const { camp, exp, solvente } = await experimentoGrabado();
    const cambiado = { ...archivo(solvente.id, 'metanol.smi', 'smiles', 'OC\tmetanol seco\n') };
    const files = camp.files.map((f) => (f.id === solvente.id ? cambiado : f));
    const difs = diferenciasR1(leer(exp), exp, { ...camp, files });
    expect(difs).toHaveLength(1);
    expect(difs[0]).toMatchObject({ que: 'solvente', paso: 1 });
    expect(difs[0].registrado).toContain('metanol');
    expect(difs[0].registrado).toContain(solvente.sha256);
    expect(difs[0].vigente).toContain(cambiado.sha256);
  });

  test('R1: el archivo del solvente ya no está: error con nombre, sin confirmación posible', async () => {
    const { camp, exp, solvente } = await experimentoGrabado();
    const files = camp.files.filter((f) => f.id !== solvente.id);
    expect(() => diferenciasR1(leer(exp), exp, { ...camp, files })).toThrow(SolventeAusente);
    expect(() => diferenciasR1(leer(exp), exp, { ...camp, files })).toThrow(/metanol/);
    ejecutarPasoMock.mockClear();
    await expect(repetirExperimento(exp, { ...camp, files }, { ahora: AHORA, confirmacion: { diferencias: [] } })).rejects.toThrow(SolventeAusente);
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
  });

  // Método escrito a mano: dos solvation sobre la muestra, metanol y etanol (SMILES canónicos de OpenChemLib).
  const METODO = `formato = 1
creado = "2026-12-31T12:00:00.000Z"
tipoMuestra = ["smiles"]

[[pasos]]
herramienta = "solvation"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
temperatura = 298.15
semilla = 42
max_iteraciones = 4000
[pasos.solvente]
nombre = "metanol"
smiles = "CO"

[[pasos]]
herramienta = "solvation"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
temperatura = 298.15
semilla = 42
max_iteraciones = 4000
[pasos.solvente]
nombre = "etanol"
smiles = "CCO"
`;
  const metodo = () => archivo('f_met', 'solv.metodo.toml', 'method', METODO);
  const muestra = () => archivo('f_acetona', 'acetona.smi', 'smiles', 'CC(C)=O\tacetona\n');

  test('método con dos solvation y un solvente ausente: error con nombre, ejecutarPaso nunca llamado', async () => {
    const camp: Camp = { files: [...base, muestra(), solMetanol(), metodo()], experimentosEscritos: [] };
    const e = await aplicarMetodo(metodo(), muestra(), camp, { ahora: AHORA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MetodoInvalido);
    expect((e as Error).message).toMatch(/etanol/);
    expect((e as MetodoInvalido).paso).toBe(2);
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
  });

  test('método con dos solvation: el solvente se busca por SMILES canónico, no por nombre de archivo', async () => {
    motor.falso = conTerminos(TERMINOS);
    const camp: Camp = { files: [...base, muestra(), solMetanol(), solEtanol(), metodo()], experimentosEscritos: [] };
    const r = await aplicarMetodo(metodo(), muestra(), camp, { ahora: AHORA });
    const exp = leer(r.experimento);
    expect(exp.pasos.map((p) => p.estado)).toEqual(['ok', 'ok']);
    expect(exp.pasos[1].solvente).toEqual({ nombre: 'etanol', smiles: 'CCO', archivo: { nombre: 'solvente-etanol.smi', sha256: solEtanol().sha256 } });
    const salida = r.campana.files.find((f) => f.name === 'acetona_solv_solvente-etanol_m1.json')!;
    expect(salida.origin.parentFileIds).toEqual(['f_acetona', 'f_sol_etanol']);
    const leida = leerSalidaSolvatacion(bytesToText(salida.bytes), salida.name);
    expect(leida.solvente.smiles).toBe('OCC');
    expect(leida.solvente.smiles_canonico).toBe('CCO');
  });

  test('un error del motor dentro de un método: rechaza, no devuelve campaña ni registra nada como ok', async () => {
    motor.falso = async () => {
      throw new EngineError('cosmors', 'No se pudo cargar occjs (openCOSMO-RS en WebAssembly): sin memoria');
    };
    const files = [...base, muestra(), solMetanol(), solEtanol(), metodo()];
    const camp: Camp = { files, experimentosEscritos: [] };
    const e = await aplicarMetodo(metodo(), muestra(), camp, { ahora: AHORA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(EngineError);
    expect((e as Error).message).toMatch(/\[cosmors\]/);
    expect(camp.files).toBe(files);
    expect(camp.files).toHaveLength(files.length);
    expect(camp.experimentosEscritos).toEqual([]);
  });

  test('cancelar el primer solvation de un método: cancelado, el segundo no corrido con su solvente, sin números', async () => {
    const ac = new AbortController();
    motor.falso = (_e, o) =>
      new Promise((_res, rej) => {
        o.signal?.addEventListener('abort', () => rej(new EngineError('cosmors', 'cálculo cancelado', { cancelado: true })), { once: true });
      });
    const camp: Camp = { files: [...base, muestra(), solMetanol(), solEtanol(), metodo()], experimentosEscritos: [] };
    const p = aplicarMetodo(metodo(), muestra(), camp, { ahora: AHORA, signal: ac.signal });
    await vi.waitFor(() => expect(motor.llamadas).toHaveLength(1));
    ac.abort();
    const r = await p;
    expect(r.detenidoEn).toBe(1);
    const exp = leer(r.experimento);
    expect(exp.pasos.map((p) => p.estado)).toEqual(['cancelado', 'no_corrido']);
    expect(exp.pasos[1].solvente?.archivo.nombre).toBe('solvente-etanol.smi');
    expect(exp.pasos.every((p) => p.salida === undefined)).toBe(true);
    expect(r.campana.files.some((f) => f.kind === 'solvation')).toBe(false);
    expect(motor.llamadas).toHaveLength(1);
  });
});

describe('el mismo archivo como soluto y solvente', () => {
  const METODO_ETANOL = `formato = 1
creado = "2026-12-31T12:00:00.000Z"
tipoMuestra = ["smiles"]

[[pasos]]
herramienta = "solvation"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
temperatura = 298.15
semilla = 42
max_iteraciones = 4000
[pasos.solvente]
nombre = "etanol"
smiles = "CCO"
`;
  const met = () => archivo('f_met_et', 'etanol-en-etanol.metodo.toml', 'method', METODO_ETANOL);
  const leer = (f: WorkspaceFile): Experimento => leerExperimento(bytesToText(f.bytes), f.name);

  test('sin otro archivo de etanol: la muestra es el solvente, y la salida y el registro lo dicen', async () => {
    motor.falso = conTerminos(TERMINOS);
    const m = etanol();
    const r = await aplicarMetodo(met(), m, { files: [...base, m, met()], experimentosEscritos: [] }, { ahora: AHORA });
    const paso = leer(r.experimento).pasos[0];
    expect(paso.estado).toBe('ok');
    // En el experimento se ve porque las dos huellas coinciden.
    expect(paso.solvente?.archivo).toEqual(paso.entradaArchivo);
    expect(paso.solvente?.archivo).toEqual({ nombre: 'etanol.smi', sha256: m.sha256 });
    const salida = r.campana.files.find((f) => f.kind === 'solvation')!;
    expect(leerSalidaSolvatacion(bytesToText(salida.bytes), salida.name).mismo_archivo).toBe(true);
  });

  test('con un archivo de etanol aparte: ése es el solvente, no la muestra', async () => {
    motor.falso = conTerminos(TERMINOS);
    const m = etanol();
    const r = await aplicarMetodo(met(), m, { files: [...base, m, solEtanol(), met()], experimentosEscritos: [] }, { ahora: AHORA });
    const paso = leer(r.experimento).pasos[0];
    expect(paso.solvente?.archivo).toEqual({ nombre: 'solvente-etanol.smi', sha256: solEtanol().sha256 });
    const salida = r.campana.files.find((f) => f.kind === 'solvation')!;
    expect(leerSalidaSolvatacion(bytesToText(salida.bytes), salida.name).mismo_archivo).toBe(false);
  });

  test('dos archivos de etanol aparte de la muestra: error que nombra los dos, nada corre', async () => {
    const m = etanol();
    const otro = archivo('f_et3', 'etanol-3.smi', 'smiles', 'CCO\tetanol\n');
    const e = await aplicarMetodo(met(), m, { files: [...base, m, solEtanol(), otro, met()], experimentosEscritos: [] }, { ahora: AHORA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MetodoInvalido);
    expect((e as Error).message).toMatch(/solvente-etanol\.smi/);
    expect((e as Error).message).toMatch(/etanol-3\.smi/);
    expect((e as Error).message).toMatch(/dejá uno solo/);
    // La lista son los dos archivos aparte; la muestra (etanol.smi) no cuenta como candidata.
    expect((e as Error).message).toContain('Hay 2 archivos smiles');
    expect((e as Error).message).toContain(': solvente-etanol.smi, etanol-3.smi;');
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
  });

  test('ningún archivo de etanol y la muestra es otra molécula: error de solvente ausente', async () => {
    const m = archivo('f_acetona', 'acetona.smi', 'smiles', 'CC(C)=O\tacetona\n');
    const e = await aplicarMetodo(met(), m, { files: [...base, m, met()], experimentosEscritos: [] }, { ahora: AHORA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MetodoInvalido);
    expect((e as Error).message).toMatch(/no hay en la campaña un archivo smiles.*«etanol»/);
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
  });

  test('ejecutarPaso con el mismo archivo: mismo_archivo verdadero', async () => {
    motor.falso = conTerminos(TERMINOS);
    const m = etanol();
    const r = await ejecutarPaso('solvation', m, { tipo: 'muestra' }, { files: [...base, m], solvente: m, parametros: PARAM, ahora: AHORA });
    expect(leerSalidaSolvatacion(bytesToText(r.archivo.bytes), r.archivo.nombre).mismo_archivo).toBe(true);
    expect(r.registro.solvente?.archivo).toEqual(r.registro.entradaArchivo);
  });

  test('el lector exige mismo_archivo booleano', async () => {
    motor.falso = conTerminos(TERMINOS);
    const m = etanol();
    const r = await ejecutarPaso('solvation', m, { tipo: 'muestra' }, { files: [...base, m], solvente: m, parametros: PARAM, ahora: AHORA });
    const o = JSON.parse(bytesToText(r.archivo.bytes));
    o.mismo_archivo = 'si';
    expect(() => leerSalidaSolvatacion(JSON.stringify(o), 'x.json')).toThrow(/mismo_archivo/);
    delete o.mismo_archivo;
    expect(() => leerSalidaSolvatacion(JSON.stringify(o), 'x.json')).toThrow(/mismo_archivo/);
  });
});
