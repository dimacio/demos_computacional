import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { EntradaCosmoRs, TerminosCosmoRs } from '../src/engines/cosmors';
import { registerOclResources } from '../src/engines/ocl3d';
import { crearCampanaVacia } from '../src/lib/campanaBase';
import { verificarCadena } from '../src/lib/experimentos/cadena';
import { ejecutarPaso, PasoBloqueado } from '../src/lib/experimentos/ejecutor';
import { ErrorDeFormato, leerExperimento, serializarExperimento, type Experimento, type PasoRegistrado } from '../src/lib/experimentos/formato';
import { aplicarMetodo, repetirExperimento } from '../src/lib/experimentos/repeticion';
import { auditFileContent, bytesToText, inferFileKind, textToBytes } from '../src/lib/provenance';
import { leerArchivoOrdenamiento } from '../src/lib/solvatacion/archivoOrdenamiento';
import { kendallTauB, spearman } from '../src/lib/solvatacion/estadistica';
import {
  armarOrdenamiento,
  OrdenamientoImposible,
  OrdenamientoRechazado,
  type Ordenamiento,
  type SalidaDePaso,
} from '../src/lib/solvatacion/ordenamiento';
import { DEFINICION_CORRELACION, leerResultadosCalculados, type ResultadoDeReferencia } from '../src/lib/solvatacion/referenciaCalculada';
import { magnitudDe, parDe } from './fixtures/paresDeReferencia';
import { GEOMETRIA_GENERADA_DESDE, NOTA_ANILLOS, serializarSalidaSolvatacion, DEFINICION_RT_LN_GAMMA, type SalidaSolvatacion } from '../src/lib/solvatacion/salida';
import type { Campaign, FileKind, WorkspaceFile } from '../src/types/workspace';

// Ordenamiento de solventes (`solvent_order`) y reglas S4–S7.
//
// De dónde salen los valores esperados (ninguno sale del módulo que se prueba):
// - Estadística: casos de cinco puntos resueltos a mano (la cuenta va en el
//   comentario de cada uno) y los 26 pares de paracetamol del issue #18
//   (sondeo 4, 31-dic), cuyos Spearman y Kendall se calcularon con SciPy 1.18.1
//   (otra implementación):
//     python3 -c "from scipy import stats; ...; print(stats.spearmanr(x,y).statistic, stats.kendalltau(x,y).statistic)"
//     → 0.8242735042735042 0.6984615384615385
//   Sin empates (los 26 x y los 26 valores calculados son distintos) esos dos
//   números son racionales exactos: ρ = 1 − 6·Σd²/(n(n²−1)) con Σd² = 514 y
//   n(n²−1) = 26·675 = 17550, o sea 14466/17550; τ = (nc − nd)/325 con
//   nc − nd = 227, o sea 227/325. SciPy imprime exactamente esas dos fracciones
//   en doble precisión.
// - Salidas de `solvation`: escritas a mano acá abajo (`salidaDe`), con el
//   serializador del paso (otro módulo) y su huella con node:crypto.
// - Resultado de referencia: escrito a mano (`REF`), no sale de ningún cálculo.
// - Versiones: node_modules/<paquete>/package.json.
//
// Comparación de números. La estadística se compara redondeada a un número de
// decimales declarado en cada caso: 3 donde el issue los da a tres decimales y
// 12 contra las fracciones exactas. 12 decimales: un double tiene 15–16 cifras
// significativas y el cálculo suma a lo sumo unos cientos de términos de orden
// 1, así que el error de redondeo queda por debajo de 1e-13; redondear a 12
// decimales no oculta ninguna diferencia que no sea de redondeo de máquina. Los
// casos resueltos a mano (divisiones de números representables exactos) se
// comparan sin redondear. Los `rt_ln_gamma` no se calculan: se copian de la
// salida y se comparan con igualdad estricta.

const motor = vi.hoisted(() => ({
  falso: null as null | ((e: EntradaCosmoRs) => Promise<TerminosCosmoRs>),
}));
vi.mock('../src/engines/cosmors', async (original) => {
  const m = await original<typeof import('../src/engines/cosmors')>();
  return { ...m, cosmoRs: async (e: EntradaCosmoRs, o: { signal?: AbortSignal } = {}) => (motor.falso ? motor.falso(e) : m.cosmoRs(e, o)) };
});
// El resultado de referencia que usa el ejecutor se reemplaza por `REF` (o por una
// lista vacía, para probar la negativa de S6) sólo donde el test lo dice; si no,
// es el empaquetado.
const referencia = vi.hoisted(() => ({ actual: null as null | ResultadoDeReferencia[] }));
vi.mock('../src/lib/solvatacion/referenciaCalculada', async (original) => {
  const m = await original<typeof import('../src/lib/solvatacion/referenciaCalculada')>();
  return { ...m, resultadosDeReferencia: () => referencia.actual ?? m.resultadosDeReferencia() };
});

const RAIZ = join(__dirname, '..');
const sha = (t: string | Uint8Array) => createHash('sha256').update(t).digest('hex');
const paquete = (ruta: string) => JSON.parse(readFileSync(join(RAIZ, 'node_modules', ruta, 'package.json'), 'utf8')) as { name: string; version: string };
const OCL = { nombre: paquete('openchemlib').name, version: paquete('openchemlib').version };
const OCC = { nombre: paquete('@peterspackman/occjs').name, version: paquete('@peterspackman/occjs').version };
const AHORA = '2026-12-31T23:00:00.000Z';
const H_CRIT = sha('criterios de prueba');
const CRIT = { fileName: 'criterios.toml', sha256: H_CRIT };
const CONFIG = { metodo: 'b3lyp', base: 'def2-svp', puntos_angulares: 590, radio_sonda: 0, volumen_liquido: 0 };
const S5_42_4000 = 'un confórmero por molécula, MMFF94, semilla 42, tope 4000 iteraciones';

// Acetona (C, H, O) como soluto de todos los casos salvo el de S7.
const SOLUTO = { nombre: 'acetona.smi', sha256: sha('CC(C)=O\tacetona\n'), smiles: 'CC(C)=O', canonico: 'CC(C)=O' };

/** Una salida de `solvation` escrita a mano. rt_ln_gamma = residual + combinatorial con números binarios exactos. */
function salidaDe(o: { solvente: string; smiles: string; canonico: string; residual: number; combinatorial?: number }): SalidaSolvatacion {
  const combinatorial = o.combinatorial ?? -0.5;
  const v = (regla: 'S1' | 'S3') => ({ regla, estado: 'pasa' as const, motivo: `${regla}: pasa.`, criteriosArchivo: 'criterios.toml', criteriosSha256: H_CRIT, evaluadoEn: AHORA });
  return {
    rt_ln_gamma: o.residual + combinatorial,
    unidad: 'kJ/mol',
    definicion: DEFINICION_RT_LN_GAMMA,
    temperatura_k: 298.15,
    soluto: { archivo: { nombre: SOLUTO.nombre, sha256: SOLUTO.sha256 }, smiles: SOLUTO.smiles, smiles_canonico: SOLUTO.canonico, anillos: 0, geometria: { numeros_atomicos: [6], xyz_angstrom: [0, 0, 0] } },
    solvente: { nombre: o.solvente, archivo: { nombre: `${o.solvente}.smi`, sha256: sha(`${o.smiles}\t${o.solvente}\n`) }, smiles: o.smiles, smiles_canonico: o.canonico, anillos: 0, geometria: { numeros_atomicos: [8], xyz_angstrom: [0, 0, 0] } },
    mismo_archivo: false,
    geometria_generada_desde: GEOMETRIA_GENERADA_DESDE,
    anillos_al_motor: NOTA_ANILLOS,
    confórmeros: S5_42_4000,
    configuracion: { ...CONFIG },
    metodo: `openCOSMO-RS 24a (occjs ${OCC.version}; b3lyp/def2-svp)`,
    motor: { ...OCC },
    terminos: { dielectric: -20.5, residual: o.residual, combinatorial, vdw: -8, ring: 0, referenceState: 0, eta: 18.5, total: -7.25, cavityArea: 90.5, cavityVolume: 70.25, numRings: 0 },
    harness: {
      criterios: { archivo: 'criterios.toml', sha256: H_CRIT },
      ionizacion: { estado: 'sin_grupos', ph: 7.4, cargaEstructura: 0, cargaDeclarada: null, cargaUsada: 0 },
      veredictos: [v('S1'), v('S3')],
      motores: [{ ...OCL }, { ...OCC }],
      parametros: { temperatura: 298.15, semilla: 42, max_iteraciones: 4000 },
    },
  };
}

interface Caso {
  salida?: SalidaSolvatacion;
  /** Para un paso sin resultado: el solvente registrado. */
  solvente?: { nombre: string; smiles: string };
  estado?: PasoRegistrado['estado'];
  /** Cambios al registro del paso después de armarlo coherente con su salida. */
  paso?: (p: PasoRegistrado) => void;
  /** Qué hay en la campaña como archivo de salida: el texto escrito (por defecto), otro texto, o nada. */
  archivo?: 'ausente' | { texto: string };
}

/** Experimento de la acetona con un paso `solvation` por caso, cada uno coherente con su salida, y los archivos de salida. */
function armar(casos: Caso[], muestra: { nombre: string; sha256: string } = SOLUTO) {
  const salidas = new Map<number, SalidaDePaso>();
  const pasos: PasoRegistrado[] = casos.map((c, i) => {
    const n = i + 1;
    const estado = c.estado ?? 'ok';
    const s = c.salida;
    const solvente = s
      ? { nombre: s.solvente.nombre, smiles: s.solvente.smiles_canonico, archivo: { ...s.solvente.archivo } }
      : { nombre: c.solvente!.nombre, smiles: c.solvente!.smiles, archivo: { nombre: `${c.solvente!.nombre}.smi`, sha256: sha(c.solvente!.nombre) } };
    const p: PasoRegistrado = {
      herramienta: 'solvation',
      entrada: { tipo: 'muestra' },
      parametros: s ? { ...s.harness.parametros } : { temperatura: 298.15, semilla: 42, max_iteraciones: 4000 },
      solvente,
      estado,
      fecha: AHORA,
      ...(estado === 'no_corrido' ? {} : { entradaArchivo: s ? { ...s.soluto.archivo } : { nombre: SOLUTO.nombre, sha256: SOLUTO.sha256 } }),
      motores: s ? s.harness.motores!.map((m) => ({ ...m })) : [{ ...OCL }, { ...OCC }],
      criterios: { nombre: 'criterios.toml', sha256: H_CRIT },
      veredictos: [],
    };
    if (estado === 'ok' && s) {
      const texto = serializarSalidaSolvatacion(s);
      const nombre = `acetona_solv_${n}.json`;
      p.salida = { nombre, sha256: sha(texto), valores: { rt_ln_gamma: s.rt_ln_gamma } };
      p.ionizacion = { ...s.harness.ionizacion };
      if (c.archivo !== 'ausente') {
        const t = c.archivo ? c.archivo.texto : texto;
        salidas.set(n, { nombre, sha256: sha(t), texto: t });
      }
    }
    c.paso?.(p);
    return p;
  });
  return { experimento: { muestra: { nombre: muestra.nombre, sha256: muestra.sha256, tipo: 'smiles' as const }, pasos }, pasos, salidas };
}

/**
 * Un resultado de referencia escrito a mano para cada conjunto, con el motor y la
 * configuración de las salidas de arriba. Los pares usan filas reales de las
 * tablas (nombre, SMILES canónico y valor publicado copiados de
 * src/data/referencia/*.json) y rt_ln_gamma inventados. Se correlaciona contra la
 * fracción molar (issue #18, 1-ene-2027): la publicada en antraceno, la derivada
 * de los g/kg en paracetamol (ver tests/fixtures/paresDeReferencia.ts); para estas
 * cinco filas de paracetamol el orden por fracción molar es el mismo que por g/kg
 * (methanol 0.0730, ethanol 0.0662, 1,2-ethanediol 0.0559, acetone 0.0411,
 * water 0.00207), así que las cuentas de abajo no cambian. Estadística, a mano y
 * con SciPy 1.18.1 (`stats.spearmanr(x, [-v for v in rt])`, `stats.kendalltau(...)`):
 *
 * Paracetamol (5 pares). Puesto experimental (1 = mayor valor): methanol 1,
 * ethanol 2, 1,2-ethanediol 3, acetone 4, water 5. Puesto calculado (1 = menor
 * rt_ln_gamma): acetone 1 (9,5), methanol 2 (10,75), ethanol 3 (11,25),
 * 1,2-ethanediol 4 (15), water 5 (22). d = −1, −1, −1, +3, 0; Σd² = 12;
 * ρ = 1 − 6·12/(5·24) = 0,4. Kendall en el orden experimental, puestos calculados
 * 2,3,4,1,5: nc = 7, nd = 3, τ = 4/10 = 0,4. SciPy: 0.39999999999999997 y
 * 0.39999999999999997 → 0.4 y 0.4 a tres decimales. Peores casos (mayor |d|,
 * desempate por puesto experimental, sin los d = 0, hasta tres): acetone 4→1,
 * methanol 1→2, ethanol 2→3.
 *
 * Antraceno (4 pares). Experimental: decane 1, 1-pentanol 2, ethanol 3,
 * methanol 4. Calculado: methanol 1 (5), 1-pentanol 2 (6,25), ethanol 3 (7),
 * decane 4 (8,5). d = −3, 0, 0, +3; Σd² = 18; ρ = 1 − 6·18/(4·15) = −0,8.
 * Kendall, puestos calculados 4,2,3,1: nc = 1, nd = 5, τ = −4/6. SciPy:
 * -0.7999999999999999 y -0.6666666666666669 → −0.8 y −0.667. Peores: decane 1→4,
 * methanol 4→1.
 */
const PARES_PARACETAMOL = [
  parDe('paracetamol-granberg1999', 'water', 'O', 17.39, 22),
  parDe('paracetamol-granberg1999', 'methanol', 'CO', 371.61, 10.75),
  parDe('paracetamol-granberg1999', 'ethanol', 'CCO', 232.75, 11.25),
  parDe('paracetamol-granberg1999', '1,2-ethanediol', 'OCCO', 144.3, 15),
  parDe('paracetamol-granberg1999', 'acetone', 'CC(C)=O', 111.65, 9.5),
];
const PARES_ANTRACENO = [
  { solvente: 'decane', smiles: 'CCCCCCCCCC', publicado: 0.002345, valorDeValidacion: 0.002345, rt_ln_gamma: 8.5 },
  { solvente: '1-pentanol', smiles: 'CCCCCO', publicado: 0.001097, valorDeValidacion: 0.001097, rt_ln_gamma: 6.25 },
  { solvente: 'ethanol', smiles: 'CCO', publicado: 0.00046, valorDeValidacion: 0.00046, rt_ln_gamma: 7 },
  { solvente: 'methanol', smiles: 'CO', publicado: 0.000243, valorDeValidacion: 0.000243, rt_ln_gamma: 5 },
];
function refDe(cambios: Partial<ResultadoDeReferencia> = {}): ResultadoDeReferencia[] {
  const base = (conjunto: string, temperaturaK: number, pares: ResultadoDeReferencia['pares'], spearman: number, kendall: number, peoresCasos: ResultadoDeReferencia['peoresCasos']): ResultadoDeReferencia => ({
    conjunto,
    motores: [{ ...OCL }, { ...OCC }],
    configuracion: { ...CONFIG },
    parametros: { semilla: 42, max_iteraciones: 4000 },
    temperaturaK,
    ...magnitudDe(conjunto),
    n: pares.length,
    spearman,
    kendall,
    peoresCasos,
    pares: pares.map((p) => ({ ...p })),
    generado: { fecha: '2026-12-31', commit: '0f67684', navegador: 'Chromium (prueba)' },
    ...cambios,
  });
  return [
    base('paracetamol-granberg1999', 303.15, PARES_PARACETAMOL, 0.4, 0.4, [
      { solvente: 'acetone', smiles: 'CC(C)=O', puestoExperimental: 4, puestoCalculado: 1 },
      { solvente: 'methanol', smiles: 'CO', puestoExperimental: 1, puestoCalculado: 2 },
      { solvente: 'ethanol', smiles: 'CCO', puestoExperimental: 2, puestoCalculado: 3 },
    ]),
    base('antraceno-acree2013', 298.15, PARES_ANTRACENO, -0.8, -0.667, [
      { solvente: 'decane', smiles: 'CCCCCCCCCC', puestoExperimental: 1, puestoCalculado: 4 },
      { solvente: 'methanol', smiles: 'CO', puestoExperimental: 4, puestoCalculado: 1 },
    ]),
  ];
}
const REF = refDe();
const VIGENTES = [{ ...OCL }, { ...OCC }];

const METANOL = (residual: number) => salidaDe({ solvente: 'metanol', smiles: 'CO', canonico: 'CO', residual });
const ETANOL = (residual: number, smiles = 'CCO') => salidaDe({ solvente: 'etanol', smiles, canonico: 'CCO', residual });
const AGUA = (residual: number) => salidaDe({ solvente: 'agua', smiles: 'O', canonico: 'O', residual });
const ACETONITRILO = (residual: number) => salidaDe({ solvente: 'acetonitrilo', smiles: 'N#CC', canonico: 'CC#N', residual });

function ordenar(casos: Caso[], numeros?: number[], ref: ResultadoDeReferencia[] = REF, muestra = SOLUTO): Ordenamiento {
  const { experimento, salidas } = armar(casos, muestra);
  return armarOrdenamiento({
    experimento,
    pasos: numeros ?? casos.map((_, i) => i + 1),
    salidas,
    referencia: ref,
    motoresVigentes: VIGENTES,
    criterios: CRIT,
    ahora: AHORA,
  });
}
function rechazo(f: () => unknown): OrdenamientoRechazado {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(OrdenamientoRechazado);
    return e as OrdenamientoRechazado;
  }
  throw new Error('se esperaba un rechazo y se ordenó');
}
const a = (x: number, decimales: number) => Number(x.toFixed(decimales));

describe('estadística: Spearman (rangos promedio en los empates) y Kendall tau-b', () => {
  test('cinco puntos sin empates, a mano', () => {
    // x = 1..5, y = 2,1,4,3,5. Rangos = valores. d = −1,1,−1,1,0; Σd² = 4;
    // ρ = 1 − 6·4/(5·24) = 0,8. Con la fórmula de Pearson sobre rangos: centrados
    // dx = −2,−1,0,1,2; dy = −1,−2,1,0,2; Σdx·dy = 2+2+0+0+4 = 8; Σdx² = Σdy² = 10;
    // 8/√(10·10) = 8/10 (todas operaciones exactas en doble precisión).
    // Kendall: 10 pares; discordantes (1,2) y (3,4); nc = 8, nd = 2; τ = 6/10.
    expect(spearman([1, 2, 3, 4, 5], [2, 1, 4, 3, 5])).toBe(8 / 10);
    expect(kendallTauB([1, 2, 3, 4, 5], [2, 1, 4, 3, 5])).toBe(6 / 10);
  });

  test('cinco puntos con un empate en cada variable, a mano', () => {
    // x = 1,2,2,4,5 → rangos 1; 2,5; 2,5; 4; 5. y = 2,1,4,4,3 → rangos 2; 1; 4,5; 4,5; 3.
    // Centrados (media 3): dx = −2,−0,5,−0,5,1,2; dy = −1,−2,1,5,1,5,0.
    // Σdx·dy = 2 + 1 − 0,75 + 1,5 + 0 = 3,75; Σdx² = 4+0,25+0,25+1+4 = 9,5; Σdy² = 1+4+2,25+2,25+0 = 9,5.
    // ρ = 3,75/√(9,5·9,5) = 3,75/9,5 = 15/38 (SciPy: 0.3947368421052632).
    // Kendall tau-b, los 10 pares (i<j): (1,2) d; (1,3) c; (1,4) c; (1,5) c; (2,3) empate en x;
    // (2,4) c; (2,5) c; (3,4) empate en y; (3,5) d; (4,5) d → nc = 5, nd = 3;
    // n0 = 10, n1 = 1 (empates en x), n2 = 1 (en y): τb = (5−3)/√(9·9) = 2/9 (SciPy: 0.2222222222222222).
    expect(spearman([1, 2, 2, 4, 5], [2, 1, 4, 4, 3])).toBe(3.75 / 9.5);
    expect(a(spearman([1, 2, 2, 4, 5], [2, 1, 4, 4, 3]), 12)).toBe(a(15 / 38, 12));
    expect(kendallTauB([1, 2, 2, 4, 5], [2, 1, 4, 4, 3])).toBe(2 / 9);
  });

  test('los 26 pares de paracetamol del issue #18 (x experimental, −RT ln γ calculado): 0.824 y 0.698', () => {
    // Issue #18, sondeo 4 (31-dic-2026): Granberg y Rasmuson 1999, Tabla 1, fracción
    // molar a 30 °C, y RT ln γ calculado con `occ cosmo-rs` (kJ/mol), en el orden de la tabla.
    const x = [0.38919, 0.36925, 0.32857, 0.07302, 0.069, 0.06623, 0.05594, 0.05094, 0.05014, 0.0439, 0.04113, 0.03804, 0.03251, 0.03231, 0.03182, 0.02797, 0.02312, 0.01166, 0.00986, 0.00884, 0.00622, 0.00207, 0.00121, 0.0009, 0.00021, 0.00018];
    const rtLnGammaCalc = [-3.3, -5.32, 4.24, 10.8, 6.0, 11.29, 15.06, 11.72, 12.72, 12.75, 9.5, 13.22, 14.96, 11.85, 14.09, 16.37, 14.51, 14.42, 7.76, 14.92, 15.0, 21.96, 24.21, 36.83, 30.93, 26.63];
    const y = rtLnGammaCalc.map((v) => -v);
    expect(x).toHaveLength(26);
    expect(a(spearman(x, y), 3)).toBe(0.824);
    expect(a(kendallTauB(x, y), 3)).toBe(0.698);
    expect(a(spearman(x, y), 12)).toBe(a(14466 / 17550, 12));
    expect(a(kendallTauB(x, y), 12)).toBe(a(227 / 325, 12));
  });

  test('entradas inválidas: error con nombre, nunca un número', () => {
    expect(() => spearman([1, 2], [1])).toThrow(/largo/);
    expect(() => kendallTauB([1], [1])).toThrow(/al menos dos/);
    expect(() => spearman([1, Number.NaN], [1, 2])).toThrow(/finito/);
    expect(() => spearman([1, 1, 1], [1, 2, 3])).toThrow(/todos iguales/);
    expect(() => kendallTauB([1, 2, 3], [4, 4, 4])).toThrow(/todos iguales/);
  });
});

describe('ordenamiento de salidas escritas a mano', () => {
  test('tres salidas: de menor a mayor rt_ln_gamma, puestos 1 a 3, con las condiciones comunes', () => {
    // rt_ln_gamma = residual − 0,5: metanol 2,75; etanol −1,5; agua 10,25.
    const o = ordenar([{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }, { salida: AGUA(10.75) }]);
    expect(o.filas).toEqual([
      { puesto: 1, solvente: 'etanol', smiles: 'CCO', rt_ln_gamma: -1.5, paso: 2, enTablasDeReferencia: true },
      { puesto: 2, solvente: 'metanol', smiles: 'CO', rt_ln_gamma: 2.75, paso: 1, enTablasDeReferencia: true },
      { puesto: 3, solvente: 'agua', smiles: 'O', rt_ln_gamma: 10.25, paso: 3, enTablasDeReferencia: true },
    ]);
    expect(o.soluto).toEqual({ nombre: SOLUTO.nombre, sha256: SOLUTO.sha256, smiles: 'CC(C)=O' });
    expect(o.temperaturaK).toBe(298.15);
    expect(o.configuracion).toEqual(CONFIG);
    expect(o.conformeros).toBe(S5_42_4000);
    expect(o.sinResultado).toEqual([]);
    expect(o.repetidos).toEqual([]);
    expect(o.validacion).toEqual(REF);
    expect(o.veredictos.map((v) => [v.regla, v.estado])).toEqual([['S4', 'pasa'], ['S5', 'pasa'], ['S6', 'pasa'], ['S7', 'pasa']]);
    expect(o.veredictos.every((v) => v.criteriosSha256 === H_CRIT && v.evaluadoEn === AHORA)).toBe(true);
  });

  test('dos valores iguales comparten el puesto (el siguiente salta)', () => {
    const o = ordenar([{ salida: METANOL(3.25) }, { salida: ETANOL(3.25) }, { salida: AGUA(0.5) }, { salida: ACETONITRILO(5.5) }]);
    expect(o.filas.map((f) => [f.puesto, f.solvente])).toEqual([[1, 'agua'], [2, 'metanol'], [2, 'etanol'], [4, 'acetonitrilo']]);
  });

  test('sólo entran los pasos pedidos', () => {
    const o = ordenar([{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }, { salida: AGUA(10.75) }], [1, 3]);
    expect(o.filas.map((f) => f.paso)).toEqual([1, 3]);
  });

  test('un número que no es un paso solvation del experimento: error, no se ordena', () => {
    expect(() => ordenar([{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }], [1, 5])).toThrow(/paso 5/);
  });
});

describe('S4: sólo compara pasos con el mismo soluto, temperatura, configuración, semilla, tope y motores', () => {
  const conCambio = (cambiar: (s: SalidaSolvatacion) => void) => {
    const s = ETANOL(-1);
    cambiar(s);
    return [{ salida: METANOL(3.25) }, { salida: s }, { salida: AGUA(10.75) }];
  };
  test.each([
    ['soluto', (s: SalidaSolvatacion) => { s.soluto.archivo = { nombre: 'acetona-2.smi', sha256: sha('otra') }; }, `paso 2: acetona-2.smi (SHA-256 ${sha('otra')})`],
    ['temperatura', (s: SalidaSolvatacion) => { s.temperatura_k = 303.15; s.harness.parametros!.temperatura = 303.15; }, '(paso 1: 298.15 K; paso 2: 303.15 K)'],
    ['configuracion.base', (s: SalidaSolvatacion) => { s.configuracion.base = 'def2-tzvp'; }, '(paso 1: def2-svp; paso 2: def2-tzvp)'],
    ['semilla', (s: SalidaSolvatacion) => { s.harness.parametros!.semilla = 7; s.confórmeros = 'un confórmero por molécula, MMFF94, semilla 7, tope 4000 iteraciones'; }, '(paso 1: 42; paso 2: 7)'],
    ['max_iteraciones', (s: SalidaSolvatacion) => { s.harness.parametros!.max_iteraciones = 500; s.confórmeros = 'un confórmero por molécula, MMFF94, semilla 42, tope 500 iteraciones'; }, '(paso 1: 4000; paso 2: 500)'],
    ['motores', (s: SalidaSolvatacion) => { s.harness.motores = [{ ...OCL }, { nombre: OCC.nombre, version: '0.0.1' }]; s.motor = { nombre: OCC.nombre, version: '0.0.1' }; }, `paso 2: ${OCC.nombre}@0.0.1, ${OCL.nombre}@${OCL.version})`],
  ])('%s distinto en el paso 2: se niega nombrando el paso y el campo', (campo, cambiar, valor) => {
    const e = rechazo(() => ordenar(conCambio(cambiar)));
    expect(e.regla).toBe('S4');
    expect(e.veredicto.estado).toBe('bloquea');
    expect(e.paso).toBe(2);
    expect(e.campo).toBe(campo);
    expect(e.message).toMatch(/^S4:/);
    expect(e.message).toContain('paso 2');
    expect(e.message).toContain(`«${campo}»`);
    expect(e.message).toContain(valor);
  });

  test('el soluto de los pasos no es la muestra del experimento: se niega nombrando el paso', () => {
    const otro = { nombre: 'otra-muestra.smi', sha256: sha('otra muestra') };
    const e = rechazo(() => ordenar([{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }], undefined, REF, { ...SOLUTO, ...otro }));
    expect([e.regla, e.paso, e.campo]).toEqual(['S4', 1, 'soluto']);
    expect(e.message).toContain('otra-muestra.smi');
    expect(e.message).toContain('muestra del experimento');
  });

  test('el registro del paso y su salida no dicen lo mismo (temperatura): se niega nombrando el paso y el campo', () => {
    const e = rechazo(() => ordenar([{ salida: METANOL(3.25), paso: (p) => { p.parametros.temperatura = 303.15; } }, { salida: ETANOL(-1) }]));
    expect(e.regla).toBe('S4');
    expect([e.paso, e.campo]).toEqual([1, 'temperatura']);
    expect(e.message).toMatch(/registro.*salida|salida.*registro/);
  });

  test('el registro del paso y su salida no dicen lo mismo (motores)', () => {
    const e = rechazo(() => ordenar([{ salida: METANOL(3.25) }, { salida: ETANOL(-1), paso: (p) => { p.motores = [{ ...OCL }]; } }]));
    expect([e.regla, e.paso, e.campo]).toEqual(['S4', 2, 'motores']);
  });

  test('un SMILES canónico registrado que no es el canónico del SMILES escrito: se niega (la identidad del solvente es el SMILES)', () => {
    const s = ETANOL(-1);
    s.solvente.smiles_canonico = 'CO';
    const e = rechazo(() => ordenar([{ salida: AGUA(3.25) }, { salida: s, paso: (p) => { p.solvente!.smiles = 'CO'; } }]));
    expect([e.regla, e.paso, e.campo]).toEqual(['S4', 2, 'solvente.smiles_canonico']);
  });
});

describe('S6: sólo se ordena con el motor y la configuración del caso de referencia', () => {
  const casos = () => [{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }];

  test('sin resultado de referencia: se niega diciendo que no hay y qué corre', () => {
    const e = rechazo(() => ordenar(casos(), undefined, []));
    expect(e.regla).toBe('S6');
    expect(e.message).toMatch(/^S6:/);
    expect(e.message).toMatch(/no hay .*referencia/);
    expect(e.message).toContain(`${OCC.nombre}@${OCC.version}`);
    expect(e.message).toContain('def2-svp');
  });

  test('referencia calculada con otra versión de occjs: nombra las dos versiones', () => {
    const e = rechazo(() => ordenar(casos(), undefined, refDe({ motores: [{ ...OCL }, { nombre: OCC.nombre, version: '0.9.6' }] })));
    expect(e.regla).toBe('S6');
    expect(e.message).toContain(`${OCC.nombre}@0.9.6`);
    expect(e.message).toContain(`${OCC.nombre}@${OCC.version}`);
  });

  test('referencia calculada con otra base: nombra las dos', () => {
    const e = rechazo(() => ordenar(casos(), undefined, refDe({ configuracion: { ...CONFIG, base: 'def2-tzvp' } })));
    expect(e.regla).toBe('S6');
    expect(e.message).toContain('def2-tzvp');
    expect(e.message).toContain('def2-svp');
  });

  test('referencia con otra semilla: se niega', () => {
    const e = rechazo(() => ordenar(casos(), undefined, refDe({ parametros: { semilla: 7, max_iteraciones: 4000 } })));
    expect(e.regla).toBe('S6');
    expect(e.message).toContain('semilla 7');
  });

  test('referencia de un solo conjunto con este motor: se niega nombrando el que falta', () => {
    const e = rechazo(() => ordenar(casos(), undefined, [REF[0]]));
    expect(e.regla).toBe('S6');
    expect(e.message).toContain('antraceno-acree2013');
  });

  test('pasos calculados con un motor distinto del instalado: se niega nombrando los dos', () => {
    const { experimento, salidas } = armar(casos());
    const e = rechazo(() =>
      armarOrdenamiento({ experimento, pasos: [1, 2], salidas, referencia: REF, motoresVigentes: [{ ...OCL }, { nombre: OCC.nombre, version: '1.0.0' }], criterios: CRIT, ahora: AHORA })
    );
    expect(e.regla).toBe('S6');
    expect(e.message).toContain(`${OCC.nombre}@1.0.0`);
    expect(e.message).toContain(`${OCC.nombre}@${OCC.version}`);
  });
});

describe('repetidos, sin resultado y menos de dos', () => {
  test('el mismo solvente dos veces (OCC y CCO): entra el paso de número mayor y el otro va a repetidos con su valor', () => {
    const o = ordenar([{ salida: ETANOL(3.25, 'OCC') }, { salida: METANOL(-1) }, { salida: ETANOL(4.5, 'CCO') }]);
    expect(o.filas.map((f) => [f.solvente, f.paso, f.rt_ln_gamma])).toEqual([['metanol', 2, -1.5], ['etanol', 3, 4]]);
    expect(o.repetidos).toEqual([{ solvente: 'etanol', smiles: 'CCO', pasoUsado: 3, pasosDescartados: [{ paso: 1, rt_ln_gamma: 2.75 }] }]);
  });

  test('sin resultado: cancelado, bloqueado, no corrido, salida ausente, alterada o ilegible; ninguno deja un número', () => {
    const ilegible = '{"rt_ln_gamma": 1}\n';
    const o = ordenar([
      { salida: METANOL(3.25) },
      { estado: 'cancelado', solvente: { nombre: 'etanol', smiles: 'CCO' } },
      { estado: 'bloqueado', solvente: { nombre: 'agua', smiles: 'O' } },
      { estado: 'no_corrido', solvente: { nombre: 'acetonitrilo', smiles: 'CC#N' } },
      { salida: ETANOL(1), archivo: 'ausente' },
      { salida: AGUA(1), archivo: { texto: serializarSalidaSolvatacion(AGUA(2)) } },
      { salida: ACETONITRILO(1), archivo: { texto: ilegible }, paso: (p) => { p.salida!.sha256 = sha(ilegible); } },
      { salida: AGUA(10.75) },
    ]);
    expect(o.filas.map((f) => [f.solvente, f.paso])).toEqual([['metanol', 1], ['agua', 8]]);
    expect(o.sinResultado.map((s) => [s.paso, s.solvente, s.smiles, s.motivo])).toEqual([
      [2, 'etanol', 'CCO', 'cancelado'],
      [3, 'agua', 'O', 'bloqueado'],
      [4, 'acetonitrilo', 'CC#N', 'no_corrido'],
      [5, 'etanol', 'CCO', 'salida_ausente'],
      [6, 'agua', 'O', 'salida_alterada'],
      [7, 'acetonitrilo', 'CC#N', 'salida_ilegible'],
    ]);
    expect(o.sinResultado.every((s) => !('rt_ln_gamma' in s))).toBe(true);
    expect(o.sinResultado[3].detalle).toContain('acetona_solv_5.json');
    expect(o.sinResultado[5].detalle).toMatch(/rt_ln_gamma|unidad|clave/);
    // Ni el valor de la salida alterada (2 − 0,5 = 1,5), ni el de la ausente (1 − 0,5 = 0,5), ni el de la
    // ilegible (también 0,5 en su registro) aparecen como número en ningún lado del ordenamiento.
    const numeros: number[] = [];
    const juntar = (x: unknown): void => {
      if (typeof x === 'number') numeros.push(x);
      else if (x && typeof x === 'object') Object.values(x).forEach(juntar);
    };
    juntar(o);
    expect(numeros).not.toContain(1.5);
    expect(numeros).not.toContain(0.5);
    expect(o.entradas.map((e) => e.paso)).toEqual([1, 8]);
  });

  test('un paso ok sin salida registrada: salida_ausente con un detalle que lo dice', () => {
    const o = ordenar([{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }, { salida: AGUA(1), paso: (p) => { delete p.salida; } }]);
    expect(o.sinResultado).toHaveLength(1);
    expect(o.sinResultado[0].motivo).toBe('salida_ausente');
    expect(o.sinResultado[0].detalle).toMatch(/estado ok pero no registra su archivo de salida/);
  });

  test('menos de dos solventes con resultado: S4 se niega nombrando cuántos hay y cuáles no sirven, sin ordenamiento', () => {
    const e1 = (() => {
      try {
        ordenar([{ salida: METANOL(3.25) }, { estado: 'cancelado', solvente: { nombre: 'etanol', smiles: 'CCO' } }]);
      } catch (e) {
        return e;
      }
    })();
    expect(e1).toBeInstanceOf(OrdenamientoImposible);
    // Es un rechazo de regla (S4): en una cadena el paso queda bloqueado y lo anterior se conserva.
    expect(e1).toBeInstanceOf(OrdenamientoRechazado);
    expect((e1 as OrdenamientoRechazado).regla).toBe('S4');
    expect((e1 as Error).message).toMatch(/^S4: .*dos solventes/);
    expect((e1 as Error).message).toContain('hay 1');
    expect((e1 as Error).message).toContain('cancelado');
    expect((e1 as Error).message).toContain('etanol');
    // Dos resultados del mismo solvente son uno solo.
    expect(() => ordenar([{ salida: ETANOL(3.25, 'OCC') }, { salida: ETANOL(1, 'CCO') }])).toThrow(OrdenamientoImposible);
  });
});

describe('S7: dominio validado, declarado, sin bloquear', () => {
  const DMSO = { nombre: 'dmso.smi', sha256: sha('CS(C)=O\tdmso\n'), smiles: 'CS(C)=O' };
  const conDmso = (s: SalidaSolvatacion) => {
    s.soluto.archivo = { nombre: DMSO.nombre, sha256: DMSO.sha256 };
    s.soluto.smiles = DMSO.smiles;
    s.soluto.smiles_canonico = DMSO.smiles;
    return s;
  };

  test('un soluto con azufre y un solvente fuera de las tablas: una línea cada uno; ordena igual', () => {
    const benceno = salidaDe({ solvente: 'benceno', smiles: 'c1ccccc1', canonico: 'C1=CC=CC=C1', residual: 1 });
    const o = ordenar([{ salida: conDmso(METANOL(3.25)) }, { salida: conDmso(benceno) }], undefined, REF, { ...SOLUTO, ...DMSO });
    expect(o.filas.map((f) => [f.solvente, f.enTablasDeReferencia])).toEqual([['benceno', false], ['metanol', true]]);
    expect(o.dominio.fueraDeDominio).toHaveLength(2);
    expect(o.dominio.fueraDeDominio[0]).toMatch(/soluto.*S\b/);
    expect(o.dominio.fueraDeDominio[1]).toMatch(/benceno.*C1=CC=CC=C1/);
    expect(o.dominio.fueraDeDominio.every((l) => !l.includes('\n'))).toBe(true);
    const s7 = o.veredictos.find((v) => v.regla === 'S7')!;
    expect(s7.estado).toBe('pasa');
    expect(s7.motivo).toContain('benceno');
  });

  test('dentro del dominio: ninguna línea; el texto sale de los conjuntos y de la validación', () => {
    const o = ordenar([{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }]);
    expect(o.dominio.fueraDeDominio).toEqual([]);
    const t = o.dominio.texto;
    // De CONJUNTOS (src/data/referencia/*.json, escritos a mano desde los PDF):
    expect(t).toContain('paracetamol');
    expect(t).toContain('anthracene');
    expect(t).toContain('Granberg, R. A.; Rasmuson, Å. C.');
    expect(t).toContain('Acree, W. E., Jr.');
    expect(t).toContain('26 solventes');
    expect(t).toContain('22 solventes');
    expect(t).toContain('C, H, N, O');
    expect(t).toContain('un confórmero por molécula');
    // De la validación (REF, escrita a mano):
    expect(t).toContain('Spearman 0.4, Kendall 0.4 (n = 5)');
    expect(t).toContain('Spearman -0.8, Kendall -0.667 (n = 4)');
    expect(t).toContain('acetone (CC(C)=O): puesto experimental 4, calculado 1');
    expect(t).toContain('decane (CCCCCCCCCC): puesto experimental 1, calculado 4');
    // La definición fija de qué se correlaciona y en qué sentido va junto a los números.
    expect(t).toContain(DEFINICION_CORRELACION);
    expect(o.veredictos.find((v) => v.regla === 'S6')!.motivo).toContain(DEFINICION_CORRELACION);
    expect(DEFINICION_CORRELACION).toMatch(/−rt_ln_gamma/);
    expect(DEFINICION_CORRELACION).not.toMatch(/solubilidad/i);
  });

  test('ningún texto del ordenamiento dice «solubilidad»', () => {
    const o = ordenar([{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }]);
    expect(JSON.stringify(o)).not.toMatch(/solubilidad/i);
  });
});

// ─────────────── resultado de referencia empaquetado ───────────────

describe('src/data/referencia-calculada/: el resultado de referencia calculado, con lector estricto', () => {
  const dir = join(RAIZ, 'src/data/referencia-calculada');
  const enDisco = readdirSync(dir).sort();

  test('el directorio tiene sólo resultado-calculado.json, que el lector acepta y termina en salto de línea', () => {
    expect(enDisco).toEqual(['resultado-calculado.json']);
    for (const nombre of enDisco) {
      const texto = readFileSync(join(dir, nombre), 'utf8');
      expect(texto.endsWith('\n'), nombre).toBe(true);
      expect(() => leerResultadosCalculados(JSON.parse(texto), nombre), nombre).not.toThrow();
    }
  });

  test('trae un resultado por conjunto (lo llenó la Tarea 7 con el motor de la app; el contenido se prueba en solvatacion-referencia-calculada.test.ts)', () => {
    const r = leerResultadosCalculados(JSON.parse(readFileSync(join(dir, 'resultado-calculado.json'), 'utf8')), 'resultado-calculado.json');
    expect(r.map((x) => x.conjunto).sort()).toEqual(['antraceno-acree2013', 'paracetamol-granberg1999']);
  });

  test('un archivo vacío ({ "conjuntos": [] }) se lee: no trae ningún resultado', () => {
    expect(leerResultadosCalculados({ conjuntos: [] }, 'vacio.json')).toEqual([]);
  });

  const archivo = (conjuntos: unknown[]) => ({ conjuntos });
  test('acepta un resultado completo por conjunto', () => {
    expect(leerResultadosCalculados(archivo(REF), 'r.json')).toEqual(REF);
  });

  test.each([
    ['clave desconocida', { ...REF[0], extra: 1 }, /extra/],
    ['falta n', (() => { const { n: _n, ...r } = REF[0]; return r; })(), /«conjuntos\[1\]\.n»/],
    ['conjunto que no está en CONJUNTOS', { ...REF[0], conjunto: 'otro-2020' }, /conjunto/],
    ['temperatura distinta de la del conjunto', { ...REF[0], temperaturaK: 298.15 }, /temperaturaK/],
    ['Spearman fuera de [−1, 1]', { ...REF[0], spearman: 1.2 }, /spearman/],
    ['n distinto del número de pares', { ...REF[0], n: 6 }, /«conjuntos\[1\]\.n»/],
    ['un Spearman que no es el de los pares', { ...REF[0], spearman: 0.5 }, /«conjuntos\[1\]\.spearman».*0\.4/],
    ['un Kendall que no es el de los pares', { ...REF[1], kendall: -0.666 }, /«conjuntos\[1\]\.kendall».*-0\.667/],
    ['el signo dado vuelta (Spearman de +rt_ln_gamma)', { ...REF[0], spearman: -0.4, kendall: -0.4 }, /«conjuntos\[1\]\.spearman»/],
    ['un par que falta (n y estadística de 5)', { ...REF[0], pares: REF[0].pares.slice(1) }, /«conjuntos\[1\]\.n»/],
    ['un par que no es una fila del conjunto', { ...REF[0], pares: [...REF[0].pares.slice(1), { solvente: 'benzene', smiles: 'C1=CC=CC=C1', publicado: 17.39, valorDeValidacion: 0.002, rt_ln_gamma: 22 }] }, /«conjuntos\[1\]\.pares\[5\]\.smiles»/],
    ['un valor publicado alterado', { ...REF[0], pares: [{ ...REF[0].pares[0], publicado: 17.4 }, ...REF[0].pares.slice(1)] }, /«conjuntos\[1\]\.pares\[1\]\.publicado».*17\.39/],
    ['una fracción molar derivada que no es la del valor publicado', { ...REF[0], pares: [{ ...REF[0].pares[0], valorDeValidacion: REF[0].pares[0].valorDeValidacion * 1.001 }, ...REF[0].pares.slice(1)] }, /«conjuntos\[1\]\.pares\[1\]\.valorDeValidacion».*derivada/],
    ['una masa molar que no es la de OpenChemLib', { ...REF[0], pares: [{ ...REF[0].pares[0], masasMolares: { ...REF[0].pares[0].masasMolares!, solvente: 18.015 } }, ...REF[0].pares.slice(1)] }, /«conjuntos\[1\]\.pares\[1\]\.masasMolares\.solvente»/],
    ['paracetamol sin masas molares', { ...REF[0], pares: [(({ masasMolares: _m, ...p }) => p)(REF[0].pares[0]), ...REF[0].pares.slice(1)] }, /«conjuntos\[1\]\.pares\[1\]\.masasMolares»/],
    ['paracetamol sin conversión', (({ conversion: _c, ...r }) => r)(REF[0]), /«conjuntos\[1\]\.conversion».*fracción molar/],
    ['una fórmula de conversión distinta', { ...REF[0], conversion: { ...REF[0].conversion!, formula: 'x = m' } }, /«conjuntos\[1\]\.conversion\.formula»/],
    ['masas molares de otra versión de OpenChemLib', { ...REF[0], conversion: { ...REF[0].conversion!, masasMolaresCon: { nombre: 'openchemlib', version: '1.0.0' } } }, /«conjuntos\[1\]\.conversion\.masasMolaresCon»/],
    ['la magnitud publicada equivocada', { ...REF[0], valorPublicado: { ...REF[0].valorPublicado, magnitud: 'fraccion_molar' } }, /«conjuntos\[1\]\.valorPublicado\.magnitud»/],
    ['otra magnitud de validación', { ...REF[0], magnitudDeValidacion: 'g_por_kg_solvente' }, /«conjuntos\[1\]\.magnitudDeValidacion»/],
    ['antraceno con conversión', { ...REF[1], conversion: REF[0].conversion }, /«conjuntos\[1\]\.conversion».*ninguna/],
    ['antraceno con masas molares', { ...REF[1], pares: [{ ...REF[1].pares[0], masasMolares: { soluto: 178.2334, solvente: 142.28 } }, ...REF[1].pares.slice(1)] }, /«conjuntos\[1\]\.pares\[1\]\.masasMolares»/],
    ['antraceno con un valor de validación distinto del publicado', { ...REF[1], pares: [{ ...REF[1].pares[0], valorDeValidacion: 0.0023 }, ...REF[1].pares.slice(1)] }, /«conjuntos\[1\]\.pares\[1\]\.valorDeValidacion».*publicado/],
    ['una fracción molar de 1 o más', { ...REF[1], pares: [{ ...REF[1].pares[0], valorDeValidacion: 1 }, ...REF[1].pares.slice(1)] }, /«conjuntos\[1\]\.pares\[1\]\.valorDeValidacion».*menor que 1/],
    ['un nombre de solvente distinto del de la tabla', { ...REF[0], pares: [{ ...REF[0].pares[0], solvente: 'agua' }, ...REF[0].pares.slice(1)] }, /«conjuntos\[1\]\.pares\[1\]\.solvente».*water/],
    ['un SMILES que no es el canónico', { ...REF[0], pares: [{ ...REF[0].pares[0], smiles: '[H]O[H]' }, ...REF[0].pares.slice(1)] }, /«conjuntos\[1\]\.pares\[1\]\.smiles».*canónico/],
    ['un par repetido', { ...REF[0], pares: [...REF[0].pares, REF[0].pares[0]], n: 6 }, /«conjuntos\[1\]\.pares\[6\]\.smiles»/],
    ['peores casos que no son los de los pares', { ...REF[0], peoresCasos: REF[0].peoresCasos.slice(0, 2) }, /«conjuntos\[1\]\.peoresCasos»/],
    ['configuración incompleta', { ...REF[0], configuracion: { metodo: 'b3lyp', base: 'def2-svp' } }, /configuracion/],
    ['peor caso sin SMILES', { ...REF[0], peoresCasos: [{ solvente: 'acetone', puestoExperimental: 4, puestoCalculado: 1 }] }, /smiles/],
    ['sin pares', (() => { const { pares: _p, ...r } = REF[0]; return r; })(), /«conjuntos\[1\]\.pares»/],
  ])('rechaza %s, con el archivo y la clave', (_caso, fila, clave) => {
    const e = (() => {
      try {
        leerResultadosCalculados(archivo([fila]), 'r.json');
      } catch (x) {
        return x;
      }
    })();
    expect(e).toBeInstanceOf(ErrorDeFormato);
    expect((e as Error).message).toContain('r.json');
    expect((e as Error).message).toMatch(clave);
  });

  test('rechaza dos resultados del mismo conjunto con el mismo motor, configuración y parámetros', () => {
    expect(() => leerResultadosCalculados(archivo([REF[0], REF[0]]), 'r.json')).toThrow(/repetido/);
  });
});

// ─────────────── el paso por el ejecutor, el archivo y el auditor ───────────────

const AHORA_CAMP = '2026-12-31T12:00:00.000Z';
function archivoWs(id: string, nombre: string, kind: FileKind, texto: string): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id, name: nombre, kind, bytes, byteLength: bytes.byteLength, sha256: sha(bytes), createdAt: AHORA_CAMP, version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: false,
  } as WorkspaceFile;
}

let base: WorkspaceFile[];
beforeAll(async () => {
  await registerOclResources();
  base = (await crearCampanaVacia('Ordenamiento', 'desc', AHORA_CAMP)).files;
});
beforeEach(() => {
  motor.falso = null;
  referencia.actual = null;
});

/** Campaña con la muestra acetona, el experimento de `casos` y sus salidas como archivos. */
function campanaDe(casos: Caso[]) {
  const { pasos, salidas } = armar(casos);
  const muestra = archivoWs('f_acetona', 'acetona.smi', 'smiles', 'CC(C)=O\tacetona\n');
  const archivos = [...salidas.values()].map((s, i) => archivoWs(`f_s${i}`, s.nombre, 'solvation', s.texto));
  const experimento: Pick<Experimento, 'muestra' | 'pasos'> = { muestra: { nombre: muestra.name, sha256: muestra.sha256, tipo: 'smiles' }, pasos };
  return { muestra, experimento, files: [...base, muestra, ...archivos] };
}
const ordenarPorEjecutor = (casos: Caso[], numeros: number[]) => {
  const c = campanaDe(casos);
  return { c, r: ejecutarPaso('solvent_order', c.muestra, { tipo: 'pasos', numeros }, { files: c.files, experimento: c.experimento, ahora: AHORA }) };
};

describe('ejecutarPaso(solvent_order)', () => {
  test('con referencia: archivo JSON de tipo solvent_order, registro sin motores ni valores, y el auditor lo acepta', async () => {
    referencia.actual = REF;
    const { c, r: p } = ordenarPorEjecutor([{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }, { salida: AGUA(10.75) }], [1, 2, 3]);
    const r = await p;
    expect(r.archivo.nombre).toBe('acetona_ordenamiento.json');
    expect(r.archivo.kind).toBe('solvent_order');
    const texto = bytesToText(r.archivo.bytes);
    expect(inferFileKind(r.archivo.nombre, texto)).toBe('solvent_order');
    expect(auditFileContent(r.archivo.nombre, 'solvent_order', r.archivo.bytes).verdict).toBe('acepta');
    const leido = leerArchivoOrdenamiento(texto, r.archivo.nombre);
    expect(leido.ordenamiento.map((f) => [f.puesto, f.smiles, f.rt_ln_gamma])).toEqual([[1, 'CCO', -1.5], [2, 'CO', 2.75], [3, 'O', 10.25]]);
    expect(leido.entradas).toEqual(c.experimento.pasos.map((p, i) => ({ paso: i + 1, salida: { nombre: p.salida!.nombre, sha256: p.salida!.sha256 } })));
    expect(leido.harness.veredictos.map((v) => v.regla)).toEqual(['S4', 'S5', 'S6', 'S7']);
    expect(leido.correlacion).toBe(DEFINICION_CORRELACION);
    expect(leido.criterio).toMatch(/iguales comparten el puesto/);
    expect(leido.criterio).toMatch(/número de paso/);
    expect(texto).not.toMatch(/solubilidad/i);

    expect(r.registro).toMatchObject({
      herramienta: 'solvent_order',
      entrada: { tipo: 'pasos', numeros: [1, 2, 3] },
      parametros: {},
      estado: 'ok',
      motores: [],
      entradaArchivo: { nombre: 'acetona.smi', sha256: c.muestra.sha256 },
      salida: { nombre: 'acetona_ordenamiento.json', sha256: sha(r.archivo.bytes), valores: {} },
    });
    expect(r.registro.ionizacion).toBeUndefined();
    expect(r.registro.veredictos.map((v) => [v.regla, v.estado])).toEqual([['S4', 'pasa'], ['S5', 'pasa'], ['S6', 'pasa'], ['S7', 'pasa']]);
    expect(r.resumen).not.toMatch(/solubilidad/i);
    // El experimento con el paso de ordenamiento se escribe y se vuelve a leer.
    const exp: Experimento = { formato: 1, creado: AHORA, muestra: c.experimento.muestra, origen: { tipo: 'suelto' }, pasos: [...c.experimento.pasos, r.registro] };
    expect(leerExperimento(serializarExperimento(exp), 'acetona.experimento.toml').pasos[3]).toEqual(r.registro);
    // Los veredictos S4–S7 sólo los admite un paso solvent_order, y un solvent_order sólo admite ésos.
    const conS1: Experimento = { ...exp, pasos: [...exp.pasos.slice(0, 3), { ...r.registro, veredictos: [{ ...r.registro.veredictos[0], regla: 'S1' }] }] };
    expect(() => leerExperimento(serializarExperimento(conS1), 'x.experimento.toml')).toThrow(/pasos\[4\]\.veredictos\[1\]\.regla/);
    const solvConS4: Experimento = { ...exp, pasos: [{ ...exp.pasos[0], veredictos: [{ ...r.registro.veredictos[0] }] }] };
    expect(() => leerExperimento(serializarExperimento(solvConS4), 'x.experimento.toml')).toThrow(/pasos\[1\]\.veredictos\[1\]\.regla/);
  });

  test('sin ningún resultado de referencia (fixture vacío explícito): S6 bloquea, sin archivo ni número', async () => {
    referencia.actual = [];
    const { r } = ordenarPorEjecutor([{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }], [1, 2]);
    const e = await r.catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PasoBloqueado);
    const b = e as PasoBloqueado;
    expect(b.causa).toBeInstanceOf(OrdenamientoRechazado);
    expect(b.causa.regla).toBe('S6');
    expect(b.message).toMatch(/resultado-calculado\.json/);
    expect(b.registro).toMatchObject({ herramienta: 'solvent_order', estado: 'bloqueado', entrada: { tipo: 'pasos', numeros: [1, 2] }, motores: [] });
    expect(b.registro.salida).toBeUndefined();
    expect(b.registro.veredictos.map((v) => [v.regla, v.estado])).toEqual([['S6', 'bloquea']]);
    expect(e).not.toHaveProperty('archivo');
  });

  test('S4 por el ejecutor: bloqueado con el paso y el campo, sin archivo', async () => {
    referencia.actual = REF;
    const s = ETANOL(-1);
    s.temperatura_k = 303.15;
    s.harness.parametros!.temperatura = 303.15;
    const e = await ordenarPorEjecutor([{ salida: METANOL(3.25) }, { salida: s }], [1, 2]).r.catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PasoBloqueado);
    expect((e as PasoBloqueado).causa.regla).toBe('S4');
    expect((e as PasoBloqueado).registro.salida).toBeUndefined();
  });

  test('una salida editada en la campaña (otra huella): sin resultado; con uno solo que quede, error sin ordenamiento', async () => {
    referencia.actual = REF;
    const c = campanaDe([{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }]);
    const files = c.files.map((f) => (f.name === 'acetona_solv_2.json' ? archivoWs(f.id, f.name, 'solvation', serializarSalidaSolvatacion(ETANOL(-3))) : f));
    const e = await ejecutarPaso('solvent_order', c.muestra, { tipo: 'pasos', numeros: [1, 2] }, { files, experimento: c.experimento, ahora: AHORA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PasoBloqueado);
    expect((e as PasoBloqueado).causa).toBeInstanceOf(OrdenamientoImposible);
    expect((e as PasoBloqueado).registro.estado).toBe('bloqueado');
    expect((e as Error).message).toContain('salida_alterada');
  });

  test('salidas cuyo soluto no es la muestra del experimento: S4 bloquea nombrando el paso, sin archivo', async () => {
    referencia.actual = REF;
    const c = campanaDe([{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }]);
    const otra = archivoWs('f_otra_m', 'acetona.smi', 'smiles', 'CC(C)=O\tacetona (otra)\n');
    const experimento = { ...c.experimento, muestra: { nombre: otra.name, sha256: otra.sha256, tipo: 'smiles' as const } };
    const e = await ejecutarPaso('solvent_order', otra, { tipo: 'pasos', numeros: [1, 2] }, { files: [...c.files, otra], experimento, ahora: AHORA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PasoBloqueado);
    expect((e as PasoBloqueado).causa).toMatchObject({ regla: 'S4', paso: 1, campo: 'soluto' });
    expect((e as PasoBloqueado).registro.salida).toBeUndefined();
  });

  test('sin experimento, con otra entrada o con parámetros: error con nombre, sin resultado', async () => {
    const c = campanaDe([{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }]);
    await expect(ejecutarPaso('solvent_order', c.muestra, { tipo: 'pasos', numeros: [1, 2] }, { files: c.files, ahora: AHORA })).rejects.toThrow(/experimento/);
    await expect(ejecutarPaso('solvent_order', c.muestra, { tipo: 'muestra' }, { files: c.files, experimento: c.experimento, ahora: AHORA })).rejects.toThrow(/lista de pasos/);
    await expect(
      ejecutarPaso('solvent_order', c.muestra, { tipo: 'pasos', numeros: [1, 2] }, { files: c.files, experimento: c.experimento, parametros: { semilla: 3 }, ahora: AHORA })
    ).rejects.toThrow(/semilla/);
    const otra = archivoWs('f_otra', 'otra.smi', 'smiles', 'CCCC\n');
    await expect(
      ejecutarPaso('solvent_order', otra, { tipo: 'pasos', numeros: [1, 2] }, { files: [...c.files, otra], experimento: c.experimento, ahora: AHORA })
    ).rejects.toThrow(/muestra/);
  });
});

describe('el auditor lee un ordenamiento con su lector estricto, no sólo por tener un bloque del harness', () => {
  async function valido(): Promise<Record<string, unknown>> {
    referencia.actual = REF;
    // Filas: etanol (paso 2, −1,5), metanol (paso 1, 2,75), agua (paso 3, 10,25).
    const r = await ordenarPorEjecutor([{ salida: METANOL(3.25) }, { salida: ETANOL(-1) }, { salida: AGUA(10.75) }], [1, 2, 3]).r;
    return JSON.parse(bytesToText(r.archivo.bytes));
  }
  const auditar = (o: unknown) => auditFileContent('o.json', 'solvent_order', textToBytes(JSON.stringify(o, null, 2) + '\n'));

  test('«ordenamiento» vacío con un bloque del harness válido: rechaza', async () => {
    const o = await valido();
    expect(auditar({ ordenamiento: [], harness: o.harness }).verdict).toBe('rechaza');
    expect(auditar({ ...o, ordenamiento: [] }).verdict).toBe('rechaza');
  });

  test.each([
    ['una fila sin SMILES', (o: any) => { delete o.ordenamiento[0].smiles; }, /smiles/],
    ['una fila con un SMILES que no es el canónico', (o: any) => { o.ordenamiento[0].smiles = 'OCC'; }, /canónico/],
    ['una fila sin valor', (o: any) => { delete o.ordenamiento[0].rt_ln_gamma; }, /rt_ln_gamma/],
    ['una fila sin puesto', (o: any) => { delete o.ordenamiento[0].puesto; }, /puesto/],
    ['filas fuera de orden', (o: any) => { o.ordenamiento.reverse(); }, /orden/],
    ['una fila de un paso que no está en las entradas', (o: any) => { o.ordenamiento[0].paso = 9; }, /entradas/],
    ['entradas sin huella', (o: any) => { delete o.entradas[0].salida.sha256; }, /sha256/],
    ['sin validación', (o: any) => { o.validacion = []; }, /validacion/],
    ['validación sin Spearman', (o: any) => { delete o.validacion[0].spearman; }, /spearman/],
    ['veredictos que no son S4–S7', (o: any) => { o.harness.veredictos = o.harness.veredictos.slice(0, 2); }, /S4, S5, S6, S7/],
    ['clave desconocida', (o: any) => { o.nota = 'x'; }, /nota/],
    ['una fila borrada que sigue en entradas', (o: any) => { o.ordenamiento.pop(); }, /«entradas\[3\]»/],
    ['un paso que es fila y también está sin resultado', (o: any) => { o.sinResultado.push({ solvente: 'agua', smiles: 'O', paso: 3, motivo: 'cancelado', detalle: 'x' }); }, /«sinResultado\[1\]\.paso»/],
    ['un paso que es fila y también repetido descartado', (o: any) => { o.repetidos.push({ solvente: 'etanol', smiles: 'CCO', pasoUsado: 2, pasosDescartados: [{ paso: 1, rt_ln_gamma: 2.75 }] }); }, /«entradas\[1\]»/],
    ['una validación con otro motor que el del archivo', (o: any) => { o.validacion[0].motores[1].version = '0.0.1'; }, /«validacion\[1\]».*0\.0\.1/],
    ['una validación con otra base', (o: any) => { o.validacion[1].configuracion.base = 'def2-tzvp'; }, /«validacion\[2\]».*def2-tzvp/],
    ['una validación de un conjunto que no existe', (o: any) => { o.validacion[0].conjunto = 'otro-2020'; }, /«validacion\[1\]\.conjunto»/],
    ['una validación con un Spearman que no es el de sus pares', (o: any) => { o.validacion[0].spearman = 0.9; }, /«validacion\[1\]\.spearman»/],
    ['un empate con el paso mayor primero', (o: any) => { o.ordenamiento[1].rt_ln_gamma = -1.5; o.ordenamiento[1].puesto = 1; }, /«ordenamiento\[2\]\.paso»/],
    ['otra definición de la correlación', (o: any) => { o.correlacion = 'Spearman de la solubilidad'; }, /correlacion/],
  ])('%s: rechaza con la clave', async (_caso, romper, clave) => {
    const o = await valido();
    expect(auditar(o).verdict).toBe('acepta');
    romper(o);
    const a = auditar(o);
    expect(a.verdict).toBe('rechaza');
    expect(a.discrepancies.join(' ')).toMatch(clave);
  });
});

// ─────────────── en una cadena (método) ───────────────

describe('solvent_order en una cadena', () => {
  const falla = (paso: number, motivo: string) => new Error(`${paso}: ${motivo}`);
  const noAdmitida = () => new Error('muestra no admitida');
  const solv = (nombre: string, smiles: string) => ({ herramienta: 'solvation' as const, entrada: { tipo: 'muestra' as const }, parametros: { temperatura: 298.15, semilla: 42, max_iteraciones: 4000 }, solvente: { nombre, smiles } });

  test('verificarCadena acepta dos solvation y un ordenamiento de los dos', () => {
    const files = [archivoWs('a', 'metanol.smi', 'smiles', 'CO\n'), archivoWs('b', 'etanol.smi', 'smiles', 'CCO\n')];
    expect(() =>
      verificarCadena([solv('metanol', 'CO'), solv('etanol', 'CCO'), { herramienta: 'solvent_order', entrada: { tipo: 'pasos', numeros: [1, 2] }, parametros: {} }], 'smiles', falla, noAdmitida, files)
    ).not.toThrow();
  });

  test('verificarCadena rechaza un ordenamiento de un paso que no es solvation, o con parámetros, con el número de paso', () => {
    const files = [archivoWs('a', 'metanol.smi', 'smiles', 'CO\n')];
    const desc = { herramienta: 'descriptors' as const, entrada: { tipo: 'muestra' as const }, parametros: {} };
    expect(() => verificarCadena([solv('metanol', 'CO'), desc, { herramienta: 'solvent_order', entrada: { tipo: 'pasos', numeros: [1, 2] }, parametros: {} }], 'smiles', falla, noAdmitida, files)).toThrow(/^3: .*solvation/);
    expect(() =>
      verificarCadena([solv('metanol', 'CO'), solv('metanol', 'CO'), { herramienta: 'solvent_order', entrada: { tipo: 'pasos', numeros: [1, 2] }, parametros: { semilla: 3 } }], 'smiles', falla, noAdmitida, files)
    ).toThrow(/^3: .*semilla/);
    expect(() => verificarCadena([solv('metanol', 'CO'), { herramienta: 'solvent_order', entrada: { tipo: 'muestra' }, parametros: {} }], 'smiles', falla, noAdmitida, files)).toThrow(/^2: .*lista de pasos/);
  });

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

[[pasos]]
herramienta = "solvent_order"
[pasos.entrada]
tipo = "pasos"
numeros = [1, 2]
[pasos.parametros]
`;
  const terminos = (residual: number): TerminosCosmoRs => ({ dielectric: -20.5, residual, combinatorial: -0.5, vdw: -8, ring: 0, referenceState: 0, eta: 18.5, total: -7.25, cavityArea: 90.5, cavityVolume: 70.25, numRings: 0 });
  // Metanol (6 átomos con H) → residual 3,25; etanol (9 átomos) → −1: rt_ln_gamma 2,75 y −1,5.
  const porSolvente = async (e: EntradaCosmoRs) => terminos(e.solvente.atomicNumbers.length === 6 ? 3.25 : -1);
  const camp = (): Pick<Campaign, 'files' | 'experimentosEscritos'> => ({
    files: [...base, archivoWs('f_acetona', 'acetona.smi', 'smiles', 'CC(C)=O\tacetona\n'), archivoWs('f_met', 'metanol.smi', 'smiles', 'CO\tmetanol\n'), archivoWs('f_et', 'etanol.smi', 'smiles', 'CCO\tetanol\n'), archivoWs('f_m', 'orden.metodo.toml', 'method', METODO)],
    experimentosEscritos: [],
  });
  const leer = (f: WorkspaceFile) => leerExperimento(bytesToText(f.bytes), f.name);

  test('con referencia: tres pasos ok y el ordenamiento de las salidas nuevas, con ellas como padres', async () => {
    referencia.actual = REF;
    motor.falso = porSolvente;
    const c = camp();
    const r = await aplicarMetodo(c.files.find((f) => f.kind === 'method')!, c.files.find((f) => f.name === 'acetona.smi')!, c, { ahora: AHORA });
    const exp = leer(r.experimento);
    expect(exp.pasos.map((p) => [p.herramienta, p.estado])).toEqual([['solvation', 'ok'], ['solvation', 'ok'], ['solvent_order', 'ok']]);
    const orden = r.campana.files.find((f) => f.kind === 'solvent_order')!;
    expect(orden.name).toBe('acetona_ordenamiento_m1.json');
    const salidas = r.campana.files.filter((f) => f.kind === 'solvation');
    expect(orden.origin.parentFileIds).toEqual(salidas.map((f) => f.id));
    const leido = leerArchivoOrdenamiento(bytesToText(orden.bytes), orden.name);
    expect(leido.ordenamiento.map((f) => [f.puesto, f.solvente, f.rt_ln_gamma, f.paso])).toEqual([[1, 'etanol', -1.5, 2], [2, 'metanol', 2.75, 1]]);
    expect(exp.pasos[2].salida?.sha256).toBe(sha(orden.bytes));
  });

  // El mismo solvente dos veces: un solo resultado que sirve (el del paso 2; el 1 es su repetido).
  const METODO_REPETIDO = METODO.replace('nombre = "etanol"\nsmiles = "CCO"', 'nombre = "metanol"\nsmiles = "CO"');

  test('menos de dos solventes en un método: el ordenamiento queda bloqueado (S4) y los solvation y sus salidas se conservan', async () => {
    referencia.actual = REF;
    motor.falso = porSolvente;
    expect(METODO_REPETIDO).not.toContain('"CCO"');
    const c = camp();
    const metodo = archivoWs('f_m2', 'repetido.metodo.toml', 'method', METODO_REPETIDO);
    const r = await aplicarMetodo(metodo, c.files.find((f) => f.name === 'acetona.smi')!, { ...c, files: [...c.files, metodo] }, { ahora: AHORA });
    const exp = leer(r.experimento);
    expect(exp.pasos.map((p) => [p.herramienta, p.estado])).toEqual([['solvation', 'ok'], ['solvation', 'ok'], ['solvent_order', 'bloqueado']]);
    const v = exp.pasos[2].veredictos;
    expect(v.map((x) => [x.regla, x.estado])).toEqual([['S4', 'bloquea']]);
    expect(v[0].motivo).toMatch(/dos solventes/);
    expect(v[0].motivo).toContain('hay 1');
    expect(exp.pasos[2].salida).toBeUndefined();
    expect(r.detenidoEn).toBe(3);
    const salidas = r.campana.files.filter((f) => f.kind === 'solvation');
    expect(salidas.map((f) => f.name)).toEqual(['acetona_solv_metanol_m1.json', 'acetona_solv_metanol_paso2_m1.json']);
    expect(salidas.map((f) => f.sha256)).toEqual([exp.pasos[0].salida!.sha256, exp.pasos[1].salida!.sha256]);
    expect(r.campana.files.some((f) => f.kind === 'solvent_order')).toBe(false);

    // «Repetir» ese experimento: lo mismo, y tampoco se pierde nada.
    const rep = await repetirExperimento(r.experimento, r.campana, { ahora: AHORA });
    const expRep = leer(rep.experimento);
    expect(expRep.pasos.map((p) => [p.herramienta, p.estado])).toEqual([['solvation', 'ok'], ['solvation', 'ok'], ['solvent_order', 'bloqueado']]);
    expect(expRep.pasos[2].veredictos.map((x) => [x.regla, x.estado])).toEqual([['S4', 'bloquea']]);
    expect(rep.campana.files.filter((f) => f.kind === 'solvation')).toHaveLength(4);
    expect(rep.campana.files.some((f) => f.kind === 'solvent_order')).toBe(false);
    expect(rep.detenidoEn).toBe(3);
  });

  test('sin ningún resultado de referencia (fixture vacío explícito): los solvation quedan ok y el ordenamiento bloqueado por S6, sin archivo', async () => {
    referencia.actual = [];
    motor.falso = porSolvente;
    const c = camp();
    const r = await aplicarMetodo(c.files.find((f) => f.kind === 'method')!, c.files.find((f) => f.name === 'acetona.smi')!, c, { ahora: AHORA });
    const exp = leer(r.experimento);
    expect(exp.pasos.map((p) => p.estado)).toEqual(['ok', 'ok', 'bloqueado']);
    expect(exp.pasos[2].veredictos.map((v) => [v.regla, v.estado])).toEqual([['S6', 'bloquea']]);
    expect(exp.pasos[2].salida).toBeUndefined();
    expect(r.campana.files.some((f) => f.kind === 'solvent_order')).toBe(false);
    expect(r.detenidoEn).toBe(3);
  });
});
