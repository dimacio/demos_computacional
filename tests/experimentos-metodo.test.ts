import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { registerOclResources } from '../src/engines/ocl3d';
import { MOTORES } from '../src/engines/versiones';
import { crearCampanaVacia } from '../src/lib/campanaBase';
import { registrarPaso } from '../src/lib/experimentos/registro';
import { construirDeclaracion, detectIonizableGroups, InterlockError } from '../src/lib/interlocks';
import * as ejecutor from '../src/lib/experimentos/ejecutor';
import {
  ErrorDeFormato,
  leerExperimento,
  leerMetodo,
  serializarExperimento,
  serializarMetodo,
  type Experimento,
  type Metodo,
  type PasoRegistrado,
} from '../src/lib/experimentos/formato';
import {
  aplicarMetodo,
  archivoDeMetodo,
  FaltaDeclaracion,
  metodoDesdeExperimento,
  MuestraNoAdmitida,
  MetodoInvalido,
  ExperimentoInconsistente,
  ExperimentoInvalido,
  repetirExperimento,
  diferenciasR1,
} from '../src/lib/experimentos/repeticion';
import { auditFileContent, bytesToText, textToBytes } from '../src/lib/provenance';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contextoDeclaracion, ventanaS1Aplica } from '../src/lib/calculos';
import type { Campaign, FileKind, WorkspaceFile } from '../src/types/workspace';

// Los valores esperados no salen del módulo que se prueba: los hashes se calculan
// con node:crypto, y los métodos y experimentos de entrada están escritos a mano
// en el test (el TOML de los métodos, en texto literal).

vi.mock('../src/lib/experimentos/ejecutor', async (original) => {
  const m = await original<typeof import('../src/lib/experimentos/ejecutor')>();
  return { ...m, ejecutarPaso: vi.fn(m.ejecutarPaso) };
});

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const AHORA = '2026-12-31T12:00:00.000Z';
const APLICA = '2026-12-31T14:00:00.000Z';
type Camp = Pick<Campaign, 'files' | 'experimentosEscritos'>;

function archivo(id: string, nombre: string, kind: FileKind, texto: string, padre?: WorkspaceFile): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id, name: nombre, kind, bytes, byteLength: bytes.byteLength, sha256: sha(bytes), createdAt: AHORA, version: 1,
    origin: padre ? { type: 'generated', parentFileIds: [padre.id] } : { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: false,
  } as WorkspaceFile;
}

let base: WorkspaceFile[];
let criterios: WorkspaceFile;
beforeAll(async () => {
  await registerOclResources();
  base = (await crearCampanaVacia('Métodos', 'desc', AHORA)).files;
  criterios = base.find((f) => f.kind === 'criteria')!;
});

const ejecutarPasoMock = vi.mocked(ejecutor.ejecutarPaso);
const sinPasos = () => ejecutarPasoMock.mockClear();
const etanol = () => archivo('f_etanol', 'etanol.smi', 'smiles', 'CCO\tetanol\n');
const acetico = () => archivo('f_ac', 'acetico.smi', 'smiles', 'CC(=O)O\tacetico\n');
const campanaCon = (...muestras: WorkspaceFile[]): Camp => ({ files: [...base, ...muestras], experimentosEscritos: [] });

// Método escrito a mano: descriptores, geometría 3D y minimización de esa geometría.
const METODO_3_PASOS = `formato = 1
creado = "2026-12-31T12:00:00.000Z"
tipoMuestra = ["smiles", "mol3d"]

[[pasos]]
herramienta = "descriptors"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]

[[pasos]]
herramienta = "geometry_3d"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
semilla = 42
max_iteraciones = 4000

[[pasos]]
herramienta = "minimize"
[pasos.entrada]
tipo = "paso"
numero = 2
[pasos.parametros]
max_iteraciones = 4000
`;
const metodoArchivo = (texto: string, nombre = 'receta.metodo.toml') => archivo('f_metodo', nombre, 'method', texto);

describe('metodoDesdeExperimento', () => {
  // Experimento escrito a mano sobre ácido acético: descriptores ok, geometría bloqueada por S1, minimización no corrida.
  const m = acetico();
  let pasos: PasoRegistrado[];
  let exp: Experimento;
  let archivoExp: WorkspaceFile;
  beforeAll(() => {
  const veredictoS1 = { regla: 'S1' as const, estado: 'bloquea' as const, motivo: 'S1: falta declarar.', criteriosArchivo: criterios.name, criteriosSha256: criterios.sha256, evaluadoEn: AHORA };
  const comunes = { fecha: AHORA, motores: [MOTORES.openchemlib], criterios: { nombre: criterios.name, sha256: criterios.sha256 } };
  pasos = [
    { herramienta: 'descriptors', entrada: { tipo: 'muestra' }, parametros: {}, estado: 'ok', ...comunes, entradaArchivo: { nombre: m.name, sha256: m.sha256 }, veredictos: [], salida: { nombre: 'acetico_descriptores.json', sha256: 'c'.repeat(64), valores: { molecularWeight: 60.05 } } },
    { herramienta: 'geometry_3d', entrada: { tipo: 'muestra' }, parametros: { semilla: 42, max_iteraciones: 4000 }, estado: 'bloqueado', ...comunes, entradaArchivo: { nombre: m.name, sha256: m.sha256 }, veredictos: [veredictoS1] },
    { herramienta: 'minimize', entrada: { tipo: 'paso', numero: 2 }, parametros: { max_iteraciones: 4000 }, estado: 'no_corrido', ...comunes, veredictos: [] },
  ];
  exp = { formato: 1, creado: AHORA, muestra: { nombre: m.name, sha256: m.sha256, tipo: 'smiles' }, origen: { tipo: 'suelto' }, pasos };
  archivoExp = archivo('f_exp', 'acetico.experimento.toml', 'experiment', serializarExperimento(exp), m);
  });

  test('lleva todos los pasos (también el bloqueado y el no corrido) con herramienta, entrada y parámetros solamente', () => {
    const met = metodoDesdeExperimento(exp, archivoExp, APLICA);
    expect(met).toEqual({
      formato: 1,
      creado: APLICA,
      derivadoDe: { nombre: 'acetico.experimento.toml', sha256: sha(archivoExp.bytes) },
      tipoMuestra: ['smiles', 'mol3d'],
      pasos: [
        { herramienta: 'descriptors', entrada: { tipo: 'muestra' }, parametros: {} },
        { herramienta: 'geometry_3d', entrada: { tipo: 'muestra' }, parametros: { semilla: 42, max_iteraciones: 4000 } },
        { herramienta: 'minimize', entrada: { tipo: 'paso', numero: 2 }, parametros: { max_iteraciones: 4000 } },
      ],
    });
  });

  test('el texto serializado no trae ionizacion, salida, el SHA-256 de la muestra ni veredictos', () => {
    const texto = serializarMetodo(metodoDesdeExperimento(exp, archivoExp, APLICA));
    for (const prohibido of ['ionizacion', 'salida', m.sha256, 'veredictos', 'estado', 'motores', 'comparacion', 'declar', 'S1: falta']) {
      expect(texto).not.toContain(prohibido);
    }
  });

  test('leerMetodo(serializarMetodo(método)) es igual al método', () => {
    const met = metodoDesdeExperimento(exp, archivoExp, APLICA);
    expect(leerMetodo(serializarMetodo(met), 'acetico.metodo.toml')).toEqual(met);
  });

  test('tipoMuestra se acota al tipo de muestra con el que los parámetros registrados son los que el motor usa', () => {
    const paso = (h: PasoRegistrado['herramienta'], parametros: PasoRegistrado['parametros']): Experimento => ({ ...exp, pasos: [{ ...pasos[0], herramienta: h, parametros }] });
    // minimize sobre una muestra smiles registró semilla y max_iteraciones: sobre un .mol la semilla no se usa
    expect(metodoDesdeExperimento(paso('minimize', { semilla: 42, max_iteraciones: 4000 }), archivoExp, APLICA).tipoMuestra).toEqual(['smiles']);
    // la misma cadena sobre una muestra mol3d registró sólo max_iteraciones: sobre un smiles se usarían las dos
    expect(metodoDesdeExperimento(paso('minimize', { max_iteraciones: 4000 }), archivoExp, APLICA).tipoMuestra).toEqual(['mol3d']);
    // geometry_3d usa las dos claves con cualquier tipo
    expect(metodoDesdeExperimento(paso('geometry_3d', { semilla: 42, max_iteraciones: 4000 }), archivoExp, APLICA).tipoMuestra).toEqual(['smiles', 'mol3d']);
    // descriptors no usa ninguna
    expect(metodoDesdeExperimento(paso('descriptors', {}), archivoExp, APLICA).tipoMuestra).toEqual(['smiles', 'mol3d']);
    // un paso que parte de la salida de otro no restringe el tipo de la muestra
    expect(metodoDesdeExperimento(exp, archivoExp, APLICA).tipoMuestra).toEqual(['smiles', 'mol3d']);
  });

  test('si ningún tipo sobrevive el experimento registrado es inconsistente: error con nombre, no un tipoMuestra vacío', () => {
    const raro: Experimento = { ...exp, pasos: [{ ...pasos[0], herramienta: 'minimize', parametros: { semilla: 1 } }] };
    const e = (() => { try { metodoDesdeExperimento(raro, archivoExp, APLICA); } catch (x) { return x; } })();
    expect(e).toBeInstanceOf(ExperimentoInconsistente);
    expect((e as Error).message).toContain('acetico.experimento.toml');
  });

  test('archivoDeMetodo: ${base}.metodo.toml, kind method, legible, con linaje al experimento; el nombre ocupado toma sufijo de versión', async () => {
    const met = metodoDesdeExperimento(exp, archivoExp, APLICA);
    const f = await archivoDeMetodo(met, archivoExp, [], APLICA);
    expect(f.name).toBe('acetico.metodo.toml');
    expect(f.kind).toBe('method');
    expect(f.sha256).toBe(sha(f.bytes));
    expect(f.origin).toMatchObject({ type: 'generated', parentFileIds: [archivoExp.id] });
    expect(f.audit.verdict).toBe('acepta');
    expect(leerMetodo(bytesToText(f.bytes), f.name)).toEqual(met);
    const otro = await archivoDeMetodo(met, archivoExp, [f], APLICA);
    expect(otro.name).toBe('acetico_v2.metodo.toml');
    // una repetición da un método con el sufijo de la repetición
    const rep = await archivoDeMetodo(met, { ...archivoExp, name: 'acetico.experimento_rep1.toml' }, [], APLICA);
    expect(rep.name).toBe('acetico_rep1.metodo.toml');
  });
});

describe('aplicarMetodo', () => {
  test('sobre una muestra sin grupos ionizables: experimento con origen método y el SHA-256 del archivo de método; una salida nueva por paso ok', async () => {
    const met = metodoArchivo(METODO_3_PASOS);
    const c = campanaCon(etanol());
    sinPasos();
    const r = await aplicarMetodo(met, c.files.find((f) => f.id === 'f_etanol')!, c, { ahora: APLICA });
    expect(ejecutarPasoMock).toHaveBeenCalledTimes(3);
    expect(r.detenidoEn).toBeUndefined();
    expect(r.experimento.name).toBe('etanol.experimento_m1.toml');
    expect(r.experimento.kind).toBe('experiment');
    const nuevo = leerExperimento(bytesToText(r.experimento.bytes), r.experimento.name);
    expect(nuevo.origen).toEqual({ tipo: 'metodo', metodo: { nombre: 'receta.metodo.toml', sha256: sha(met.bytes) } });
    expect(nuevo.muestra).toEqual({ nombre: 'etanol.smi', sha256: sha(textToBytes('CCO\tetanol\n')), tipo: 'smiles' });
    expect(nuevo.constanciaR1).toBeUndefined();
    expect(nuevo.pasos.map((p) => p.estado)).toEqual(['ok', 'ok', 'ok']);
    for (const p of nuevo.pasos) expect(p.comparacion).toBeUndefined();
    expect(nuevo.pasos.map((p) => p.salida?.nombre)).toEqual(['etanol_descriptores_m1.json', 'etanol_conf3d_m1.mol', 'etanol_conf3d_m1_minimizado_m1.mol']);
    expect(nuevo.pasos[2].entradaArchivo?.nombre).toBe('etanol_conf3d_m1.mol');
    const nuevas = r.campana.files.filter((f) => !c.files.some((g) => g.id === f.id));
    expect(nuevas.map((f) => f.name)).toEqual([...nuevo.pasos.map((p) => p.salida!.nombre), 'etanol.experimento_m1.toml']);
    for (const f of nuevas) expect(f.sha256).toBe(sha(f.bytes));
    for (const f of c.files) expect(r.campana.files.find((g) => g.id === f.id)).toBe(f);
    expect(r.campana.experimentosEscritos).toContain(r.experimento.sha256);
  });

  test('una segunda aplicación no pisa a la primera (_m2)', async () => {
    const met = metodoArchivo(METODO_3_PASOS);
    const c = campanaCon(etanol());
    const r1 = await aplicarMetodo(met, c.files.find((f) => f.id === 'f_etanol')!, c, { ahora: APLICA });
    const r2 = await aplicarMetodo(met, r1.campana.files.find((f) => f.id === 'f_etanol')!, r1.campana, { ahora: APLICA });
    expect(r2.experimento.name).toBe('etanol.experimento_m2.toml');
    expect(r2.campana.files.length).toBe(r1.campana.files.length + 4);
  });

  test('una muestra con grupo ionizable y sin declaración: FaltaDeclaracion (S1) y nada nuevo, nada corrió', async () => {
    const met = metodoArchivo(METODO_3_PASOS);
    const c = campanaCon(acetico());
    const antes = [...c.files];
    sinPasos();
    const e = (await aplicarMetodo(met, c.files.find((f) => f.id === 'f_ac')!, c, { ahora: APLICA }).catch((x: unknown) => x)) as FaltaDeclaracion;
    expect(e).toBeInstanceOf(FaltaDeclaracion);
    expect(e.causa).toBeInstanceOf(InterlockError);
    expect(e.causa.regla).toBe('S1');
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
    expect(c.files).toEqual(antes);
  });

  test('con la declaración del archivo de la muestra corre; el método no aporta ninguna', async () => {
    const met = metodoArchivo(METODO_3_PASOS);
    const grupos = detectIonizableGroups('CC(=O)O', 7.4, { pkaMin: 3, pkaMax: 11 });
    const decl = construirDeclaracion({ ph: 7.4, grupos, decisiones: { acido_carboxilico: 'neutro' }, ahora: AHORA });
    const m = { ...acetico(), declaracionIonizacion: decl };
    const c = campanaCon(m);
    const r = await aplicarMetodo(met, m, c, { ahora: APLICA });
    expect(r.detenidoEn).toBeUndefined();
    const nuevo = leerExperimento(bytesToText(r.experimento.bytes), r.experimento.name);
    expect(nuevo.pasos.map((p) => p.estado)).toEqual(['ok', 'ok', 'ok']);
    expect(nuevo.pasos[1].ionizacion?.estado).toBe('declarada');
    expect(nuevo.pasos[1].ionizacion?.declaracion).toMatchObject({ ph: 7.4, declared: true, decisions: { acido_carboxilico: 'neutro' } });
  });

  test('una sal (sin ventana posible): la cadena corre y el bloqueo queda en el experimento; los pasos siguientes no corridos', async () => {
    const sal = archivo('f_sal', 'acetato.smi', 'smiles', '[Na+].CC(=O)[O-]\tacetato de sodio\n');
    const c = campanaCon(sal);
    sinPasos();
    const r = await aplicarMetodo(metodoArchivo(METODO_3_PASOS), sal, c, { ahora: APLICA });
    expect(r.detenidoEn).toBe(2);
    expect(ejecutarPasoMock).toHaveBeenCalledTimes(2);
    const nuevo = leerExperimento(bytesToText(r.experimento.bytes), r.experimento.name);
    expect(nuevo.pasos.map((p) => p.estado)).toEqual(['ok', 'bloqueado', 'no_corrido']);
    expect(nuevo.pasos[1].veredictos.map((v) => [v.regla, v.estado])).toEqual([['S1', 'bloquea']]);
    expect(nuevo.pasos[1].salida).toBeUndefined();
    expect(nuevo.pasos[2].salida).toBeUndefined();
    expect(nuevo.origen.tipo).toBe('metodo');
    expect(r.campana.files.map((f) => f.name).filter((n) => !c.files.some((g) => g.name === n))).toEqual(['acetato_descriptores_m1.json', 'acetato.experimento_m1.toml']);
  });

  test('un método de sólo descriptores no pide declaración', async () => {
    const soloDesc = `formato = 1
creado = "2026-12-31T12:00:00.000Z"
tipoMuestra = ["smiles"]

[[pasos]]
herramienta = "descriptors"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
`;
    const m = acetico();
    const r = await aplicarMetodo(metodoArchivo(soloDesc), m, campanaCon(m), { ahora: APLICA });
    const nuevo = leerExperimento(bytesToText(r.experimento.bytes), r.experimento.name);
    expect(nuevo.pasos.map((p) => p.estado)).toEqual(['ok']);
  });

  test('tipoMuestra = ["mol3d"] aplicado a una muestra smiles: MuestraNoAdmitida con herramienta y tipo; nada corre ni se crea', async () => {
    const soloMol = METODO_3_PASOS.replace('["smiles", "mol3d"]', '["mol3d"]');
    const c = campanaCon(etanol());
    const antes = c.files.length;
    sinPasos();
    const e = (await aplicarMetodo(metodoArchivo(soloMol), c.files.find((f) => f.id === 'f_etanol')!, c, { ahora: APLICA }).catch((x: unknown) => x)) as MuestraNoAdmitida;
    expect(e).toBeInstanceOf(MuestraNoAdmitida);
    expect(e.herramienta).toBe('descriptors');
    expect(e.tipo).toBe('smiles');
    // el rechazo viene del tipoMuestra del método, no de la herramienta (descriptors sí admite smiles): el texto lo dice así
    expect(e.message).toContain('el método admite sólo mol3d');
    expect(e.message).toContain('la muestra es smiles');
    expect(e.message).not.toContain('no admite una muestra');
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
    expect(c.files.length).toBe(antes);
  });

  test('una muestra que no es estructura (un descriptors.json) es MuestraNoAdmitida', async () => {
    const d = archivo('f_d', 'x_descriptores.json', 'descriptors', '{}');
    const e = (await aplicarMetodo(metodoArchivo(METODO_3_PASOS), d, campanaCon(d), { ahora: APLICA }).catch((x: unknown) => x)) as MuestraNoAdmitida;
    expect(e).toBeInstanceOf(MuestraNoAdmitida);
    expect(e.tipo).toBe('descriptors');
  });

  test('método editado a mano con semilla = 7: el paso registra la semilla 7 y la salida difiere de la de 42', async () => {
    const decanol = archivo('f_dec', 'decanol.smi', 'smiles', 'CCCCCCCCCCO\tdecanol\n');
    const uno = (semilla: number) => `formato = 1
creado = "2026-12-31T12:00:00.000Z"
tipoMuestra = ["smiles"]

[[pasos]]
herramienta = "geometry_3d"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
semilla = ${semilla}
max_iteraciones = 4000
`;
    const c = campanaCon(decanol);
    sinPasos();
    const r7 = await aplicarMetodo(metodoArchivo(uno(7)), decanol, c, { ahora: APLICA });
    expect(ejecutarPasoMock.mock.calls[0][3].parametros).toEqual({ semilla: 7, max_iteraciones: 4000 });
    const e7 = leerExperimento(bytesToText(r7.experimento.bytes), r7.experimento.name);
    expect(e7.pasos[0].parametros).toEqual({ semilla: 7, max_iteraciones: 4000 });
    const r42 = await aplicarMetodo(metodoArchivo(uno(42)), decanol, c, { ahora: APLICA });
    const e42 = leerExperimento(bytesToText(r42.experimento.bytes), r42.experimento.name);
    expect(e42.pasos[0].parametros.semilla).toBe(42);
    expect(e7.pasos[0].salida!.sha256).not.toBe(e42.pasos[0].salida!.sha256);
  });

  test('un parámetro que el motor no usa con esa entrada es MetodoInvalido y no corre nada (semilla en minimize sobre un .mol; parámetros en descriptors)', async () => {
    const conf = archivo('f_conf', 'etanol_conf3d.mol', 'mol3d', (await generarMol()));
    const c = campanaCon(conf);
    const minimizar = (params: string) => `formato = 1
creado = "2026-12-31T12:00:00.000Z"
tipoMuestra = ["mol3d"]

[[pasos]]
herramienta = "minimize"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
${params}
`;
    sinPasos();
    const e = (await aplicarMetodo(metodoArchivo(minimizar('semilla = 7\nmax_iteraciones = 4000')), conf, c, { ahora: APLICA }).catch((x: unknown) => x)) as MetodoInvalido;
    expect(e).toBeInstanceOf(MetodoInvalido);
    expect(e.message).toContain('semilla');
    expect(e.message).toContain('minimize');
    expect(e.message).toContain('receta.metodo.toml');
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
    // con sólo lo que usa, corre
    const ok = await aplicarMetodo(metodoArchivo(minimizar('max_iteraciones = 4000')), conf, c, { ahora: APLICA });
    expect(ok.detenidoEn).toBeUndefined();
    // y en descriptors, ningún parámetro
    const desc = METODO_3_PASOS.replace('herramienta = "descriptors"\n[pasos.entrada]\ntipo = "muestra"\n[pasos.parametros]\n', 'herramienta = "descriptors"\n[pasos.entrada]\ntipo = "muestra"\n[pasos.parametros]\nsemilla = 1\n');
    expect(desc).not.toBe(METODO_3_PASOS);
    const m = etanol();
    sinPasos();
    const e2 = await aplicarMetodo(metodoArchivo(desc), m, campanaCon(m), { ahora: APLICA }).catch((x: unknown) => x);
    expect(e2).toBeInstanceOf(MetodoInvalido);
    expect((e2 as Error).message).toContain('descriptors');
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
  });

  test('un paso que parte de una salida que la herramienta no admite es MetodoInvalido antes de correr (descriptores → electronic)', async () => {
    const malo = `formato = 1
creado = "2026-12-31T12:00:00.000Z"
tipoMuestra = ["smiles"]

[[pasos]]
herramienta = "descriptors"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]

[[pasos]]
herramienta = "electronic"
[pasos.entrada]
tipo = "paso"
numero = 1
[pasos.parametros]
semilla = 42
max_iteraciones = 4000
`;
    const m = etanol();
    sinPasos();
    const e = await aplicarMetodo(metodoArchivo(malo), m, campanaCon(m), { ahora: APLICA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MetodoInvalido);
    expect((e as Error).message).toContain('electronic');
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
  });

  test('método con clave desconocida o con ionización: ErrorDeFormato con archivo y clave; nada corre', async () => {
    const m = etanol();
    for (const [texto, clave] of [
      [METODO_3_PASOS.replace('formato = 1', 'formato = 1\ncolor = "rojo"'), 'color'],
      [METODO_3_PASOS.replace('[pasos.parametros]\n\n[[pasos]]\nherramienta = "geometry_3d"', '[pasos.parametros]\n[pasos.ionizacion]\nestado = "declarada"\n\n[[pasos]]\nherramienta = "geometry_3d"'), 'ionizacion'],
    ] as const) {
      sinPasos();
      const e = (await aplicarMetodo(metodoArchivo(texto), m, campanaCon(m), { ahora: APLICA }).catch((x: unknown) => x)) as ErrorDeFormato;
      expect(e).toBeInstanceOf(ErrorDeFormato);
      expect(e.archivo).toBe('receta.metodo.toml');
      expect(e.clave).toContain(clave);
      expect(ejecutarPasoMock).not.toHaveBeenCalled();
    }
  });

  test('un método que no se puede leer figura rechazado por el auditor con el error de formato', () => {
    const f = metodoArchivo(METODO_3_PASOS.replace('formato = 1', 'formato = 1\ncolor = "rojo"'));
    const auditoria = auditFileContent(f.name, 'method', f.bytes);
    expect(auditoria.verdict).toBe('rechaza');
    expect(auditoria.discrepancies.join(' ')).toMatch(/receta\.metodo\.toml.*color/);
    expect(() => leerMetodo(bytesToText(f.bytes), f.name)).toThrow(/receta\.metodo\.toml.*color/);
  });

  test('aplicarMetodo es pura: no modifica la campaña recibida', async () => {
    const m = etanol();
    const c = campanaCon(m);
    const copia = JSON.stringify({ n: c.files.map((f) => f.id), e: c.experimentosEscritos });
    await aplicarMetodo(metodoArchivo(METODO_3_PASOS), m, c, { ahora: APLICA });
    expect(JSON.stringify({ n: c.files.map((f) => f.id), e: c.experimentosEscritos })).toBe(copia);
  });
});

/** Un .mol 3D de etanol, generado por el ejecutor (sólo como muestra de entrada). */
async function generarMol(): Promise<string> {
  const m = etanol();
  const r = await ejecutor.ejecutarPaso('geometry_3d', m, { tipo: 'muestra' }, { files: base, ahora: AHORA });
  return bytesToText(r.archivo.bytes);
}

// Para que el tipo Metodo quede referenciado: el método de ejemplo es un Metodo legible.
test('el método de ejemplo escrito a mano es legible', () => {
  const m: Metodo = leerMetodo(METODO_3_PASOS, 'receta.metodo.toml');
  expect(m.pasos).toHaveLength(3);
});

describe('método derivado de un experimento con minimize sobre una muestra smiles', () => {
  test('el método queda sólo para smiles y aplicarlo a un mol3d es MuestraNoAdmitida (no MetodoInvalido)', async () => {
    const m = etanol();
    const comunes = { fecha: AHORA, motores: [MOTORES.openchemlib], criterios: { nombre: criterios.name, sha256: criterios.sha256 }, entradaArchivo: { nombre: m.name, sha256: m.sha256 } };
    const exp: Experimento = {
      formato: 1, creado: AHORA, muestra: { nombre: m.name, sha256: m.sha256, tipo: 'smiles' }, origen: { tipo: 'suelto' },
      pasos: [{
        herramienta: 'minimize', entrada: { tipo: 'muestra' }, parametros: { semilla: 42, max_iteraciones: 4000 }, estado: 'ok', ...comunes,
        ionizacion: { estado: 'sin_grupos', ph: 7.4, cargaEstructura: 0, cargaDeclarada: null, cargaUsada: 0 }, veredictos: [],
        salida: { nombre: 'x_minimizado.mol', sha256: 'e'.repeat(64), valores: { v: 1 } },
      }],
    };
    const fExp = archivo('f_exp_min', 'etanol.experimento.toml', 'experiment', serializarExperimento(exp), m);
    const met = metodoDesdeExperimento(exp, fExp, APLICA);
    expect(met.tipoMuestra).toEqual(['smiles']);
    const fMet = await archivoDeMetodo(met, fExp, [], APLICA);
    const conf = archivo('f_conf', 'etanol_conf3d.mol', 'mol3d', await generarMol());
    sinPasos();
    const e = await aplicarMetodo(fMet, conf, campanaCon(conf), { ahora: APLICA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MuestraNoAdmitida);
    expect(e).not.toBeInstanceOf(MetodoInvalido);
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
  });
});

describe('ventanaS1Aplica y la condición escrita en App.tsx coinciden', () => {
  // La condición en línea de App.tsx se extrae del código fuente y se evalúa sobre el contexto real,
  // para que las dos copias no se separen.
  const app = readFileSync(join(__dirname, '..', 'src', 'App.tsx'), 'utf8');
  const enLinea = app.match(/if \((ctx\.criteriosValidos[^{]*?)\) \{/)![1];
  const evaluarEnLinea = new Function('ctx', `return ${enLinea};`) as (ctx: unknown) => boolean;

  const casos: Array<[string, () => { m: WorkspaceFile; files: WorkspaceFile[] }, boolean]> = [
    ['necesita declaración (ácido acético)', () => ({ m: acetico(), files: base }), true],
    ['sal o mezcla con especies cargadas', () => ({ m: archivo('f_sal', 'sal.smi', 'smiles', '[Na+].CC(=O)[O-]\tsal\n'), files: base }), false],
    ['criterios inválidos', () => {
      const malo = { ...criterios, bytes: textToBytes('esto no es toml válido = = ='), sha256: sha(textToBytes('esto no es toml válido = = =')) };
      return { m: acetico(), files: base.map((f) => (f.id === criterios.id ? malo : f)) };
    }, false],
    ['carga formal sin grupos: pide constancia de la carga', () => ({ m: archivo('f_q', 'cuaternaria.smi', 'smiles', 'C[N+](C)(C)C\tcuaternaria\n'), files: base }), true],
    ['sin grupos ni carga (etanol)', () => ({ m: etanol(), files: base }), false],
  ];
  for (const [nombre, armar, esperado] of casos) {
    test(nombre, () => {
      const { m, files } = armar();
      const ctx = contextoDeclaracion(m, 'geometry_3d', files);
      expect(ventanaS1Aplica(ctx)).toBe(esperado);
      expect(evaluarEnLinea(ctx)).toBe(esperado);
    });
  }
});

// ───────────── ronda de arreglos 1: claves de parámetros exactas en toda cadena ─────────────

const metodoCon = (herramienta: string, entrada: string, params: string, tipos = '["smiles", "mol3d"]') => `formato = 1
creado = "2026-12-31T12:00:00.000Z"
tipoMuestra = ${tipos}

[[pasos]]
herramienta = "${herramienta}"
[pasos.entrada]
${entrada}
[pasos.parametros]
${params}
`;

describe('parámetro faltante en un método: error, nunca un valor por defecto', () => {
  test('geometry_3d con [pasos.parametros] vacío: MetodoInvalido que nombra archivo, paso y clave; no corre nada', async () => {
    const m = etanol();
    sinPasos();
    const e = (await aplicarMetodo(metodoArchivo(metodoCon('geometry_3d', 'tipo = "muestra"', '')), m, campanaCon(m), { ahora: APLICA }).catch((x: unknown) => x)) as MetodoInvalido;
    expect(e).toBeInstanceOf(MetodoInvalido);
    expect(e.message).toContain('receta.metodo.toml');
    expect(e.message).toContain('paso 1');
    expect(e.message).toContain('semilla');
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
  });

  test('falta sólo una de las dos claves; y minimize sobre un .mol exige max_iteraciones', async () => {
    const m = etanol();
    const conf = archivo('f_conf2', 'etanol_conf3d.mol', 'mol3d', await generarMol());
    sinPasos();
    const e1 = (await aplicarMetodo(metodoArchivo(metodoCon('geometry_3d', 'tipo = "muestra"', 'semilla = 42')), m, campanaCon(m), { ahora: APLICA }).catch((x: unknown) => x)) as Error;
    expect(e1).toBeInstanceOf(MetodoInvalido);
    expect(e1.message).toContain('max_iteraciones');
    const e2 = (await aplicarMetodo(metodoArchivo(metodoCon('minimize', 'tipo = "muestra"', '', '["mol3d"]')), conf, campanaCon(conf), { ahora: APLICA }).catch((x: unknown) => x)) as Error;
    expect(e2).toBeInstanceOf(MetodoInvalido);
    expect(e2.message).toContain('max_iteraciones');
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
  });

  test('el paso encadenado se verifica con el tipo de la salida del paso anterior (minimize desde geometry_3d: sin semilla, con max_iteraciones)', async () => {
    const m = etanol();
    const dosPasos = (paramsMin: string) => `formato = 1
creado = "2026-12-31T12:00:00.000Z"
tipoMuestra = ["smiles"]

[[pasos]]
herramienta = "geometry_3d"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
semilla = 42
max_iteraciones = 4000

[[pasos]]
herramienta = "minimize"
[pasos.entrada]
tipo = "paso"
numero = 1
[pasos.parametros]
${paramsMin}
`;
    sinPasos();
    const falta = await aplicarMetodo(metodoArchivo(dosPasos('')), m, campanaCon(m), { ahora: APLICA }).catch((x: unknown) => x);
    expect(falta).toBeInstanceOf(MetodoInvalido);
    expect((falta as Error).message).toContain('paso 2');
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
    const ok = await aplicarMetodo(metodoArchivo(dosPasos('max_iteraciones = 4000')), m, campanaCon(m), { ahora: APLICA });
    expect(ok.detenidoEn).toBeUndefined();
  });

  test('los pasos no_corrido de una aplicación llevan los parámetros de la receta', async () => {
    const sal = archivo('f_sal2', 'acetato.smi', 'smiles', '[Na+].CC(=O)[O-]\tacetato\n');
    const r = await aplicarMetodo(metodoArchivo(METODO_3_PASOS), sal, campanaCon(sal), { ahora: APLICA });
    const nuevo = leerExperimento(bytesToText(r.experimento.bytes), r.experimento.name);
    expect(nuevo.pasos.map((p) => p.estado)).toEqual(['ok', 'bloqueado', 'no_corrido']);
    expect(nuevo.pasos.map((p) => p.parametros)).toEqual([{}, { semilla: 42, max_iteraciones: 4000 }, { max_iteraciones: 4000 }]);
  });
});

describe('un criterio faltante se detecta antes de correr', () => {
  test('sin archivo de criterios: error que nombra los criterios y ningún paso se intentó', async () => {
    const m = etanol();
    const c = { files: [...base.filter((f) => f.kind !== 'criteria'), m], experimentosEscritos: [] };
    sinPasos();
    const e = await aplicarMetodo(metodoArchivo(METODO_3_PASOS), m, c, { ahora: APLICA }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect((e as Error).message).toContain('criterios');
    expect(ejecutarPasoMock).not.toHaveBeenCalled();
  });
});

describe('repetir: las claves de parámetros del experimento también son exactas', () => {
  /** Experimento escrito a mano sobre etanol con un geometry_3d al que se le saca una clave. */
  function experimentoSin(clave: 'semilla' | 'max_iteraciones'): { f: WorkspaceFile; c: Camp; exp: Experimento } {
    const m = etanol();
    const params = clave === 'semilla' ? { max_iteraciones: 4000 } : { semilla: 42 };
    const exp: Experimento = {
      formato: 1, creado: AHORA, muestra: { nombre: m.name, sha256: m.sha256, tipo: 'smiles' }, origen: { tipo: 'suelto' },
      pasos: [{
        herramienta: 'geometry_3d', entrada: { tipo: 'muestra' }, parametros: params, estado: 'ok', fecha: AHORA,
        entradaArchivo: { nombre: m.name, sha256: m.sha256 }, motores: [MOTORES.openchemlib],
        criterios: { nombre: criterios.name, sha256: criterios.sha256 }, veredictos: [],
        ionizacion: { estado: 'sin_grupos', ph: 7.4, cargaEstructura: 0, cargaDeclarada: null, cargaUsada: 0 },
        salida: { nombre: 'x_conf3d.mol', sha256: 'a'.repeat(64), valores: { v: 1 } },
      }],
    };
    const f = archivo('f_exp_sin', 'etanol.experimento.toml', 'experiment', serializarExperimento(exp), m);
    return { f, c: { files: [...base, m, f], experimentosEscritos: [] }, exp };
  }

  for (const clave of ['semilla', 'max_iteraciones'] as const) {
    test(`a un paso le falta ${clave}, confirmado por R1 como origen no verificable: ExperimentoInvalido y no corre`, async () => {
      const { f, c, exp } = experimentoSin(clave);
      const dif = diferenciasR1(exp, f, c);
      expect(dif.map((d) => d.que)).toEqual(['origen']);
      sinPasos();
      const e = (await repetirExperimento(f, c, { confirmacion: { diferencias: dif }, ahora: APLICA }).catch((x: unknown) => x)) as ExperimentoInvalido;
      expect(e).toBeInstanceOf(ExperimentoInvalido);
      expect(e.message).toContain('etanol.experimento.toml');
      expect(e.message).toContain('paso 1');
      expect(e.message).toContain(clave);
      expect(ejecutarPasoMock).not.toHaveBeenCalled();
    });
  }
});

describe('pasos bloqueados: parámetros efectivos y ciclo completo', () => {
  test('un paso bloqueado llamado sin parámetros explícitos registra los efectivos (geometry_3d: semilla 42, max_iteraciones 4000)', async () => {
    const m = acetico();
    const e = (await ejecutor.ejecutarPaso('geometry_3d', m, { tipo: 'muestra' }, { files: base, ahora: AHORA }).catch((x: unknown) => x)) as ejecutor.PasoBloqueado;
    expect(e).toBeInstanceOf(ejecutor.PasoBloqueado);
    expect(e.registro.estado).toBe('bloqueado');
    expect(e.registro.parametros).toEqual({ semilla: 42, max_iteraciones: 4000 });
  });

  test('un experimento con un paso bloqueado se repite (se vuelve a bloquear) y se guarda como método sin errores', async () => {
    const m = acetico();
    const bloqueado = (await ejecutor.ejecutarPaso('geometry_3d', m, { tipo: 'muestra' }, { files: base, ahora: AHORA }).catch((x: unknown) => x)) as ejecutor.PasoBloqueado;
    const campana = await registrarPaso(campanaCon(m), m, bloqueado.registro, AHORA);
    const fExp = campana.files.find((f) => f.kind === 'experiment')!;
    const exp = leerExperimento(bytesToText(fExp.bytes), fExp.name);
    const rep = await repetirExperimento(fExp, campana, { ahora: APLICA });
    expect(rep.detenidoEn).toBe(1);
    const metodo = metodoDesdeExperimento(exp, fExp, APLICA);
    expect(metodo.pasos).toEqual([{ herramienta: 'geometry_3d', entrada: { tipo: 'muestra' }, parametros: { semilla: 42, max_iteraciones: 4000 } }]);
    expect(metodo.tipoMuestra).toEqual(['smiles', 'mol3d']);
  });
});

describe('un experimento producido por un método se repite y se guarda de nuevo como método', () => {
  test('_m1 → sin diferencias para R1, repetición _rep1, y los dos se guardan como método', async () => {
    const m = etanol();
    const aplicado = await aplicarMetodo(metodoArchivo(METODO_3_PASOS), m, campanaCon(m), { ahora: APLICA });
    expect(aplicado.experimento.name).toBe('etanol.experimento_m1.toml');
    const expM = leerExperimento(bytesToText(aplicado.experimento.bytes), aplicado.experimento.name);
    expect(diferenciasR1(expM, aplicado.experimento, aplicado.campana)).toEqual([]);
    const rep = await repetirExperimento(aplicado.experimento, aplicado.campana, { ahora: APLICA });
    expect(rep.experimento.name).toBe('etanol.experimento_rep1.toml');
    expect(rep.detenidoEn).toBeUndefined();
    const expR = leerExperimento(bytesToText(rep.experimento.bytes), rep.experimento.name);
    expect(expR.origen.tipo).toBe('repeticion');
    const deM = await archivoDeMetodo(metodoDesdeExperimento(expM, aplicado.experimento, APLICA), aplicado.experimento, rep.campana.files, APLICA);
    const deR = await archivoDeMetodo(metodoDesdeExperimento(expR, rep.experimento, APLICA), rep.experimento, rep.campana.files, APLICA);
    expect([deM.name, deR.name]).toEqual(['etanol_m1.metodo.toml', 'etanol_rep1.metodo.toml']);
    for (const f of [deM, deR]) expect(auditFileContent(f.name, 'method', f.bytes).verdict).toBe('acepta');
    // y el método re-derivado se aplica
    const otra = await aplicarMetodo(deM, m, rep.campana, { ahora: APLICA });
    expect(otra.experimento.name).toBe('etanol.experimento_m2.toml');
  });
});
