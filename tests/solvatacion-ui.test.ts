import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { FileInspector } from '../src/components/FileInspector';
import { puedeCalcular, puedeOrdenar, SolvatacionPanel } from '../src/components/SolvatacionPanel';
import { TOOL_CATALOG } from '../src/data/herramientas-catalogo';
import { buildHelpPlainTextForRag } from '../src/data/helpManual';
import { INTERLOCKS_ACTIVOS } from '../src/lib/reglasActivas';
import { DEFINICION_CORRELACION } from '../src/lib/solvatacion/referenciaCalculada';
import { textToBytes } from '../src/lib/provenance';
import type { WorkspaceFile } from '../src/types/workspace';

// El visor 3D (3Dmol) necesita `window`; estos inspectores no lo usan.
vi.mock('../src/components/Molecular3DViewer', () => ({ Molecular3DViewer: () => null }));

// Interfaz de la solvatación (render estático) y reglas S4–S9 declaradas.
// Valores esperados: archivos escritos a mano acá abajo; títulos de las reglas
// copiados del cuadro de reglas del diseño (se leen del documento, no del módulo).

const RAIZ = join(__dirname, '..');
const leer = (...ruta: string[]) => readFileSync(join(RAIZ, ...ruta), 'utf8');
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const paquete = (ruta: string) => JSON.parse(leer('node_modules', ruta, 'package.json')) as { name: string; version: string };
const OCL = { nombre: paquete('openchemlib').name, version: paquete('openchemlib').version };
const OCC = { nombre: paquete('@peterspackman/occjs').name, version: paquete('@peterspackman/occjs').version };
const AHORA = '2026-12-31T12:00:00.000Z';

function archivo(id: string, name: string, kind: WorkspaceFile['kind'], texto: string): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id, name, kind, bytes, byteLength: bytes.byteLength, sha256: sha(texto), createdAt: AHORA, version: 1,
    origin: { type: 'generated', parentFileIds: [] }, audit: { verdict: 'acepta', findings: [], discrepancies: [] }, selectedForContext: false,
  };
}
const inspector = (f: WorkspaceFile) =>
  renderToStaticMarkup(createElement(FileInspector, { file: f, allFiles: [f], target: null, onOpenCitation: () => {}, onQuickTool: () => {} }));
/** El texto visible, sin etiquetas. */
const visible = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;|&#\d+;/g, ' ').replace(/\s+/g, ' ');

const etanolSmi = archivo('f_etanol', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
const etanolMol = archivo('f_etanol_mol', 'etanol_conf3d.mol', 'mol3d', 'etanol\n\n\n  0  0  0  0  0  0  0  0  0  0999 V2000\nM  END\n');
const sinCola = { enCurso: undefined, pendientes: [], terminados: [] };
const panel = (extra: Partial<Parameters<typeof SolvatacionPanel>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(SolvatacionPanel, {
      files: [etanolSmi, etanolMol],
      estadoCola: sinCola,
      onCalcular: () => {},
      onCancelar: () => {},
      onOrdenar: () => {},
      ...extra,
    })
  );

describe('panel de solvatación', () => {
  test('no ofrece calcular sin temperatura: el campo arranca vacío y el botón deshabilitado', () => {
    const html = panel();
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Calcular en estos solventes<\/button>/);
    const campo = html.match(/<input[^>]*id="solv-temperatura"[^>]*>/)?.[0] ?? '';
    expect(campo).not.toBe('');
    expect(campo).toContain('value=""');
    expect(html).not.toMatch(/298[.,]15|303[.,]15/);
  });

  test('puedeCalcular exige soluto, temperatura en K mayor que cero y al menos un solvente', () => {
    const ok = { solutoId: 'f_etanol', temperaturaTexto: '303.15', solventes: 1 };
    expect(puedeCalcular(ok)).toBeNull();
    expect(puedeCalcular({ ...ok, temperaturaTexto: '' })).toMatch(/temperatura/i);
    expect(puedeCalcular({ ...ok, temperaturaTexto: 'abc' })).toMatch(/temperatura/i);
    expect(puedeCalcular({ ...ok, temperaturaTexto: '-5' })).toMatch(/temperatura/i);
    expect(puedeCalcular({ ...ok, temperaturaTexto: '0' })).toMatch(/temperatura/i);
    expect(puedeCalcular({ ...ok, solventes: 0 })).toMatch(/solvente/i);
    expect(puedeCalcular({ ...ok, solutoId: '' })).toMatch(/soluto/i);
  });

  test('sólo ofrece muestras smiles como soluto y dice por qué no un archivo 3D', () => {
    const html = panel();
    const selector = html.match(/<select[^>]*id="solv-soluto"[\s\S]*?<\/select>/)?.[0] ?? '';
    expect(selector).toContain('etanol.smi');
    expect(selector).not.toContain('etanol_conf3d.mol');
    expect(visible(html)).toContain('etanol_conf3d.mol');
    expect(visible(html)).toMatch(/genera su propia geometría desde el SMILES/);
  });

  test('ofrece los solventes de la lista con nombre y SMILES', () => {
    const t = visible(panel());
    expect(t).toMatch(/methanol\s*·\s*CO\b/);
    expect(t).toMatch(/ethanol\s*·\s*CCO\b/);
  });

  test('avance: el solvente en curso y el tiempo transcurrido, nunca un estimado; «Cancelar» a la vista', () => {
    const html = panel({
      estadoCola: { enCurso: { solvente: 'methanol', inicioMs: 1_000 }, pendientes: ['water', 'ethanol'], terminados: [{ solvente: 'acetone', estado: 'ok', segundos: 31.5 }] },
      ahoraMs: 13_000,
    });
    const t = visible(html);
    expect(t).toMatch(/En curso: methanol/);
    // (13 000 − 1 000) / 1000 = 12 s transcurridos.
    expect(t).toMatch(/transcurrido:? 12 s/i);
    expect(t).toMatch(/En cola: water, ethanol/);
    expect(t).toMatch(/acetone.*ok.*31[.,]5 s/);
    expect(t).not.toMatch(/estimad|faltan|restan|quedan/i);
    expect(t).not.toMatch(/\bETA\b/);
    expect(html).toMatch(/<button[^>]*>Cancelar<\/button>/);
    // Con la cola andando no se encola otra tanda.
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Calcular en estos solventes<\/button>/);
  });

  test('«Ordenar» está, deshabilitado sin temperatura (dice por qué), y ningún texto del panel dice «solubilidad»', () => {
    const html = panel();
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Ordenar<\/button>/);
    expect(visible(html)).toMatch(/Ordenar toma los pasos a la temperatura escrita/);
    expect(visible(html)).not.toMatch(/solubilidad/i);
  });

  test('puedeOrdenar exige soluto y una temperatura válida', () => {
    expect(puedeOrdenar({ solutoId: 'f', temperaturaTexto: '298.15' })).toBeNull();
    expect(puedeOrdenar({ solutoId: 'f', temperaturaTexto: '' })).toMatch(/temperatura/);
    expect(puedeOrdenar({ solutoId: '', temperaturaTexto: '298.15' })).toMatch(/soluto/);
  });
});

const CONFIG = { metodo: 'b3lyp', base: 'def2-svp', puntos_angulares: 590, radio_sonda: 0, volumen_liquido: 0 };
const H_CRIT = sha('criterios de prueba');
const vered = (regla: string) => ({ regla, estado: 'pasa', motivo: `${regla}: pasa.`, criteriosArchivo: 'criterios.toml', criteriosSha256: H_CRIT, evaluadoEn: AHORA });

/** Salida de un paso solvation, escrita a mano (residual + combinatorial = 3.25 − 0.5 = 2.75). */
const SALIDA = {
  rt_ln_gamma: 2.75,
  unidad: 'kJ/mol',
  definicion: 'rt_ln_gamma = residual + combinatorial (kJ/mol)',
  temperatura_k: 298.15,
  soluto: { archivo: { nombre: 'acetona.smi', sha256: sha('acetona') }, smiles: 'CC(C)=O', smiles_canonico: 'CC(C)=O', anillos: 0, geometria: { numeros_atomicos: [6], xyz_angstrom: [0, 0, 0] } },
  solvente: { nombre: 'metanol', archivo: { nombre: 'metanol.smi', sha256: sha('metanol') }, smiles: 'CO', smiles_canonico: 'CO', anillos: 0, geometria: { numeros_atomicos: [8], xyz_angstrom: [0, 0, 0] } },
  mismo_archivo: false,
  geometria_generada_desde: 'SMILES canónico de OpenChemLib (smiles_canonico) de cada molécula: la misma molécula escrita de otra forma da la misma geometría',
  anillos_al_motor:
    'anillos: número ciclomático (enlaces − átomos + fragmentos), igual al tamaño del conjunto mínimo de anillos, con los átomos y enlaces de OpenChemLib; occjs recibe los del soluto; los del solvente se cuentan igual y se registran, no entran al cálculo',
  confórmeros: 'un confórmero por molécula, MMFF94, semilla 42, tope 4000 iteraciones',
  configuracion: CONFIG,
  metodo: `openCOSMO-RS 24a (occjs ${OCC.version}; b3lyp/def2-svp)`,
  motor: OCC,
  terminos: { dielectric: -20.5, residual: 3.25, combinatorial: -0.5, vdw: -8, ring: 0, referenceState: 0, eta: 18.5, total: -7.25, cavityArea: 90.5, cavityVolume: 70.25, numRings: 0 },
  harness: {
    criterios: { archivo: 'criterios.toml', sha256: H_CRIT },
    ionizacion: { estado: 'sin_grupos', ph: 7.4, cargaEstructura: 0, cargaDeclarada: null, cargaUsada: 0 },
    veredictos: [vered('S1'), vered('S3')],
    motores: [OCL, OCC],
    parametros: { temperatura: 298.15, semilla: 42, max_iteraciones: 4000 },
  },
};

/**
 * Ordenamiento escrito a mano. Validación: el conjunto de antraceno con los cuatro
 * pares de tests/solvatacion-ordenamiento.test.ts (Spearman −0,8 y Kendall −0,667,
 * resueltos a mano y con SciPy allí). Dos solventes ordenados (etanol −1,5 y
 * metanol 2,75), uno sin resultado (agua, cancelado) y una línea fuera del dominio.
 */
const ORDEN = {
  ordenamiento: [
    { puesto: 1, solvente: 'etanol', smiles: 'CCO', rt_ln_gamma: -1.5, paso: 2, enTablasDeReferencia: true },
    { puesto: 2, solvente: 'metanol', smiles: 'CO', rt_ln_gamma: 2.75, paso: 1, enTablasDeReferencia: true },
  ],
  criterio:
    'de menor a mayor rt_ln_gamma: menor valor, antes en el orden; los iguales comparten el puesto y, entre ellos, van por número de paso creciente (orden relativo entre solventes para este soluto a esta temperatura)',
  unidad: 'kJ/mol',
  definicion: 'rt_ln_gamma = residual + combinatorial (kJ/mol)',
  // El texto fijo de la app (el lector exige ese texto exacto); lo que muestra el
  // inspector de él se comprueba abajo con fragmentos escritos a mano.
  correlacion: DEFINICION_CORRELACION,
  soluto: { nombre: 'acetona.smi', sha256: sha('acetona'), smiles: 'CC(C)=O' },
  temperaturaK: 298.15,
  configuracion: CONFIG,
  metodo: `openCOSMO-RS 24a (occjs ${OCC.version}; b3lyp/def2-svp)`,
  motores: [OCL, OCC],
  parametros: { semilla: 42, max_iteraciones: 4000 },
  conformeros: 'un confórmero por molécula, MMFF94, semilla 42, tope 4000 iteraciones',
  entradas: [
    { paso: 1, salida: { nombre: 'acetona_solv_metanol.json', sha256: sha('m') } },
    { paso: 2, salida: { nombre: 'acetona_solv_etanol.json', sha256: sha('e') } },
  ],
  sinResultado: [{ solvente: 'agua', smiles: 'O', paso: 3, motivo: 'cancelado', detalle: 'el paso 3 está cancelado' }],
  repetidos: [],
  validacion: [
    {
      conjunto: 'antraceno-acree2013',
      motores: [OCL, OCC],
      configuracion: CONFIG,
      parametros: { semilla: 42, max_iteraciones: 4000 },
      temperaturaK: 298.15,
      valorPublicado: { magnitud: 'fraccion_molar', unidad: 'fracción molar del soluto (x1)' },
      magnitudDeValidacion: 'fraccion_molar',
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
      generado: { fecha: '2026-12-31', commit: '0f67684', navegador: 'Chromium (prueba)' },
    },
  ],
  dominio: {
    texto: 'Dominio validado (texto de prueba escrito a mano): dos solutos neutros, C, H, N, O, un confórmero por molécula.',
    fueraDeDominio: ['Fuera del dominio validado: línea de prueba escrita a mano.'],
  },
  harness: { criterios: { archivo: 'criterios.toml', sha256: H_CRIT }, veredictos: ['S4', 'S5', 'S6', 'S7'].map(vered) },
};

describe('inspector de una salida solvation', () => {
  const f = archivo('f_s', 'acetona_solv_metanol.json', 'solvation', JSON.stringify(SALIDA, null, 2) + '\n');
  const t = visible(inspector(f));

  test('muestra rt_ln_gamma como RT ln γ (residual + combinatorial), los términos, la temperatura, la configuración, S5 y el motor', () => {
    expect(t).toMatch(/RT ln γ \(residual \+ combinatorial\)/);
    expect(t).toMatch(/2[.,]75 kJ\/mol/);
    expect(t).toContain('298.15 K');
    expect(t).toContain('metanol');
    expect(t).toMatch(/residual\s*3[.,]25/);
    expect(t).toMatch(/combinatorial\s*-0[.,]5/);
    expect(t).toContain('b3lyp');
    expect(t).toContain('def2-svp');
    expect(t).toContain('590');
    expect(t).toContain('un confórmero por molécula, MMFF94, semilla 42, tope 4000 iteraciones');
    expect(t).toContain(`${OCC.nombre} ${OCC.version}`);
  });

  test('ningún rótulo dice «solubilidad»', () => {
    expect(t).not.toMatch(/solubilidad/i);
  });

  test('una salida que no pasa el lector estricto no muestra números: dice qué clave falla', () => {
    const malo = archivo('f_m', 'x_solv_y.json', 'solvation', JSON.stringify({ ...SALIDA, rt_ln_gamma: 9 }, null, 2));
    const tm = visible(inspector(malo));
    expect(tm).toMatch(/No se puede leer/);
    expect(tm).not.toMatch(/RT ln γ \(residual \+ combinatorial\)\s*9/);
  });
});

describe('inspector de un ordenamiento escrito a mano', () => {
  const f = archivo('f_o', 'acetona_ordenamiento.json', 'solvent_order', JSON.stringify(ORDEN, null, 2) + '\n');
  const t = visible(inspector(f));

  test('la tabla ordenada, los sin resultado, la validación (S6) y el dominio (S7)', () => {
    expect(t).toMatch(/1\s*etanol\s*CCO\s*-1[.,]5/);
    expect(t).toMatch(/2\s*metanol\s*CO\s*2[.,]75/);
    expect(t).toMatch(/Sin resultado/);
    expect(t).toMatch(/agua.*cancelado/);
    expect(t).toMatch(/antraceno-acree2013/);
    expect(t).toMatch(/Spearman\s*-0[.,]8/);
    expect(t).toMatch(/Kendall\s*-0[.,]667/);
    expect(t).toMatch(/n = 4/);
    expect(t).toMatch(/decane/);
    expect(t).toContain('Dominio validado (texto de prueba escrito a mano)');
    expect(t).toContain('Fuera del dominio validado: línea de prueba escrita a mano.');
    expect(t).toContain('298.15 K');
  });

  test('la validación dice contra qué magnitud se correlacionó cada conjunto, con la fórmula de la conversión', () => {
    expect(t).toMatch(/antraceno-acree2013.*fracción molar publicada, sin conversión/);
    expect(t).toContain('x₁ = (m/M₁) / (m/M₁ + 1000/M₂)');
    expect(t).toContain('paracetamol: la fracción molar derivada de los valores publicados (g de paracetamol por kg de solvente)');
  });

  test('ningún rótulo dice «solubilidad»', () => {
    expect(t).not.toMatch(/solubilidad/i);
  });

  test('un ordenamiento que no pasa el lector estricto no muestra la tabla', () => {
    const malo = archivo('f_om', 'x_ordenamiento.json', 'solvent_order', JSON.stringify({ ...ORDEN, validacion: [] }, null, 2));
    const tm = visible(inspector(malo));
    expect(tm).toMatch(/No se puede leer/);
    expect(tm).not.toMatch(/1\s*etanol\s*CCO/);
  });
});

describe('guardas de fuente', () => {
  test('el chat no lanza solvatación ni ordenamientos: server.ts no los nombra', () => {
    const server = leer('server.ts');
    expect(server).not.toContain('solvation');
    expect(server).not.toContain('solvent_order');
  });

  test('el panel, la cola y App.tsx no llaman al motor ni a la función gobernada: los pasos corren por ejecutarPaso', () => {
    for (const f of [['src', 'components', 'SolvatacionPanel.tsx'], ['src', 'lib', 'solvatacion', 'cola.ts'], ['src', 'App.tsx']]) {
      const fuente = leer(...f);
      expect(fuente, f.join('/')).not.toContain('cosmoRs(');
      expect(fuente, f.join('/')).not.toContain('calcularSolvatacion(');
    }
    const cola = leer('src', 'lib', 'solvatacion', 'cola.ts');
    expect(cola).toMatch(/ejecutarPaso\(\s*'solvation'/);
    expect(cola).toMatch(/ejecutarPaso\(\s*'solvent_order'/);
    // El panel no corre pasos: sólo avisa qué se pidió.
    expect(leer('src', 'components', 'SolvatacionPanel.tsx')).not.toContain('ejecutarPaso');
    expect(leer('src', 'App.tsx')).toMatch(/correrSolventeDelPanel\(/);
  });

  test('el catálogo ofrece solvation y solvent_order', () => {
    const ids = TOOL_CATALOG.map((t) => t.id);
    expect(ids).toContain('solvation');
    expect(ids).toContain('solvent_order');
    for (const t of TOOL_CATALOG.filter((x) => x.id === 'solvation' || x.id === 'solvent_order')) {
      expect(`${t.name} ${t.shortDesc} ${t.defaultPrompt}`).not.toMatch(/solubilidad/i);
    }
  });
});

describe('reglas S4–S9 declaradas, con el texto del cuadro del diseño', () => {
  // Filas del cuadro de reglas del diseño: | Sn | Qué exige | Cómo se impone |.
  const diseno = leer('docs', 'superpowers', 'specs', '2026-12-31-solvatacion-design.md');
  const fila = (regla: string) => {
    const l = diseno.split('\n').find((x) => x.startsWith(`| ${regla} |`));
    if (!l) throw new Error(`el diseño no tiene la fila ${regla}`);
    const [, , exige, impone] = l.split('|').map((c) => c.trim().replace(/\*\*/g, '').replace(/`/g, ''));
    return { exige, impone: impone.replace(/^Código: /, '') };
  };
  const regla = (r: string) => INTERLOCKS_ACTIVOS.find((x) => x.regla === r);

  test.each(['S4', 'S5', 'S6', 'S7', 'S8', 'S9'])('%s: título = «qué exige» del diseño; lo que pasa empieza con «cómo se impone»', (r) => {
    const d = fila(r);
    const a = regla(r);
    expect(a, r).toBeDefined();
    expect(a!.titulo).toBe(d.exige);
    // Copiado entero (con mayúscula inicial, salvo que empiece con un identificador); lo que se agrega va después.
    const inicio = d.impone.startsWith('solvent_order') ? d.impone : d.impone.charAt(0).toUpperCase() + d.impone.slice(1);
    expect(a!.siNoSeCumple.startsWith(inicio), `${r}: «${a!.siNoSeCumple}» no empieza con «${inicio}»`).toBe(true);
  });

  test('S6: los motores de los pasos tienen que ser los instalados e iguales a los del resultado de referencia', () => {
    const s6 = regla('S6')!;
    expect(s6.siNoSeCumple).toMatch(/instalad/);
    expect(s6.siNoSeCumple).toMatch(/resultado de referencia|caso de referencia/);
    expect(s6.siNoSeCumple).toMatch(/actualiz/);
    expect(s6.siNoSeCumple).toContain('Spearman y Kendall');
    expect(s6.gobierna).toEqual(['solvent_order']);
  });

  test('S7 declara y no bloquea', () => {
    const s7 = regla('S7')!;
    expect(s7.siNoSeCumple).toMatch(/no bloquea/);
    expect(s7.siNoSeCumple).toMatch(/declara/);
  });

  test('gobierna: S4–S7 el ordenamiento; S5 y S9 también el paso solvation; S8 el ordenamiento', () => {
    expect(regla('S4')!.gobierna).toEqual(['solvent_order']);
    expect(regla('S5')!.gobierna).toEqual(['solvation', 'solvent_order']);
    expect(regla('S7')!.gobierna).toEqual(['solvent_order']);
    expect(regla('S8')!.gobierna).toEqual(['solvent_order']);
    expect(regla('S9')!.gobierna).toEqual(['solvation', 'solvent_order']);
  });

  test('S1 y S3 también gobiernan solvation (soluto y solvente neutros y de un fragmento; sin convergencia no hay número)', () => {
    expect(regla('S1')!.gobierna).toContain('solvation');
    expect(regla('S1')!.siNoSeCumple).toMatch(/solvente/);
    expect(regla('S3')!.gobierna).toContain('solvation');
    expect(regla('S3')!.titulo).toMatch(/openCOSMO-RS/);
  });

  test('el manual las lista (la tabla sale de INTERLOCKS_ACTIVOS) y su título las nombra', () => {
    const texto = buildHelpPlainTextForRag();
    for (const r of ['S4', 'S5', 'S6', 'S7', 'S8', 'S9']) expect(texto, r).toContain(regla(r)!.titulo);
    expect(texto).toContain(`reglas del harness (${INTERLOCKS_ACTIVOS.map((r) => r.regla).join(', ')})`);
    // El título sale de la lista, no está escrito a mano.
    expect(leer('src', 'data', 'helpManual.ts')).not.toMatch(/reglas del harness \(S1/);
  });

  test('los comentarios que decían que S4–S9 no corren ya no lo dicen', () => {
    expect(leer('src', 'lib', 'reglasActivas.ts')).not.toMatch(/S4–S9 no figuran/);
    expect(leer('src', 'lib', 'interlocks.ts')).not.toMatch(/S4–S9 están especificadas en el diseño y entran con la herramienta/);
  });
});

describe('correcciones de revisión: textos declarados que no queden viejos', () => {
  const regla = (r: string) => INTERLOCKS_ACTIVOS.find((x) => x.regla === r)!;

  test('R1 no enumera a mano qué controles corren en cada herramienta, y dice que compara el solvente', () => {
    const r1 = regla('R1').siNoSeCumple;
    expect(r1).not.toMatch(/S1 y S3 en geometría 3D, minimización y energías electrónicas; los descriptores no tienen ninguno/);
    expect(r1).toMatch(/los que esta lista declara para su herramienta/);
    expect(r1).toMatch(/solvente/);
  });

  test('S8 dice lo que pasa con un conjunto incompleto: la app no carga', () => {
    expect(regla('S8').siNoSeCumple).toMatch(/la app no carga/);
  });

  test('S6 dice que desde el panel «Ordenar» deja afuera (y nombra) los pasos de otro motor o temperatura', () => {
    expect(regla('S6').siNoSeCumple).toMatch(/desde el panel, «Ordenar» deja afuera/);
  });

  test('el texto del catálogo de solvent_order no enumera (de menos) las reglas', () => {
    const t = TOOL_CATALOG.find((x) => x.id === 'solvent_order')!;
    expect(`${t.shortDesc} ${t.defaultPrompt}`).not.toMatch(/S\d/);
  });
});
