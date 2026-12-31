import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  ErrorDeFormato,
  FORMATO_VIGENTE,
  leerExperimento,
  leerMetodo,
  serializarExperimento,
  serializarMetodo,
  type Experimento,
  type Metodo,
} from '../src/lib/experimentos/formato';
import { auditFileContent, buildNumberedPreview, computeSha256, textToBytes } from '../src/lib/provenance';
import { armarArchivoParaModelo, bloqueDeArchivoParaPrompt } from '../src/lib/contextoArchivos';
import type { WorkspaceFile } from '../src/types/workspace';

// Los TOML de ejemplo y las estructuras esperadas están escritos a mano acá:
// ningún valor esperado sale de la salida del módulo que se prueba.

const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const H3 = 'c'.repeat(64);
const H4 = 'd'.repeat(64);

const EXPERIMENTO_A_MANO = `# Experimento escrito a mano
formato = 1
creado = "2026-12-31T10:00:00.000Z"

[muestra]
nombre = "etanol.smi"
sha256 = "${H1}"
tipo = "smiles"

[origen]
tipo = "suelto"

# Paso 1: geometría 3D sobre la muestra
[[pasos]]
herramienta = "geometry_3d"
estado = "ok"
fecha = "2026-12-31T10:01:00.000Z"

[pasos.entrada]
tipo = "muestra"

[pasos.parametros]
semilla = 42

[pasos.entradaArchivo]
nombre = "etanol.smi"
sha256 = "${H1}"

[[pasos.motores]]
nombre = "openchemlib"
version = "9.26.0"

[pasos.criterios]
nombre = "criterios.toml"
sha256 = "${H2}"

[pasos.ionizacion]
estado = "sin_grupos"
ph = 7.4
cargaEstructura = 0
cargaUsada = 0

[[pasos.veredictos]]
regla = "S1"
estado = "pasa"
motivo = "sin grupos ionizables"
criteriosArchivo = "criterios.toml"
criteriosSha256 = "${H2}"
evaluadoEn = "2026-12-31T10:01:00.000Z"

[pasos.salida]
nombre = "etanol_conf3d.mol"
sha256 = "${H3}"

[pasos.salida.valores]
mmff94Energy = 12.5

# Paso 2: minimizar sobre el resultado del paso 1
[[pasos]]
herramienta = "minimize"
estado = "ok"
fecha = "2026-12-31T10:02:00.000Z"
veredictos = []

[pasos.entrada]
tipo = "paso"
numero = 1

[pasos.parametros]
max_iteraciones = 500

[pasos.entradaArchivo]
nombre = "etanol_conf3d.mol"
sha256 = "${H3}"

[[pasos.motores]]
nombre = "openchemlib"
version = "9.26.0"

[pasos.criterios]
nombre = "criterios.toml"
sha256 = "${H2}"

[pasos.ionizacion]
estado = "sin_grupos"
ph = 7.4
cargaEstructura = 0
cargaUsada = 0

[pasos.salida]
nombre = "etanol_min.mol"
sha256 = "${H4}"

[pasos.salida.valores]
initialEnergy = 12.5
finalEnergy = 10
deltaEnergy = -2.5
rmsdShift = 0.25
`;

const paso1Esperado = {
  herramienta: 'geometry_3d' as const,
  entrada: { tipo: 'muestra' as const },
  parametros: { semilla: 42 },
  estado: 'ok' as const,
  fecha: '2026-12-31T10:01:00.000Z',
  entradaArchivo: { nombre: 'etanol.smi', sha256: H1 },
  motores: [{ nombre: 'openchemlib', version: '9.26.0' }],
  criterios: { nombre: 'criterios.toml', sha256: H2 },
  ionizacion: { estado: 'sin_grupos' as const, ph: 7.4, cargaEstructura: 0, cargaDeclarada: null, cargaUsada: 0 },
  veredictos: [
    {
      regla: 'S1' as const,
      estado: 'pasa' as const,
      motivo: 'sin grupos ionizables',
      criteriosArchivo: 'criterios.toml',
      criteriosSha256: H2,
      evaluadoEn: '2026-12-31T10:01:00.000Z',
    },
  ],
  salida: { nombre: 'etanol_conf3d.mol', sha256: H3, valores: { mmff94Energy: 12.5 } },
};

const experimentoEsperado: Experimento = {
  formato: 1,
  creado: '2026-12-31T10:00:00.000Z',
  muestra: { nombre: 'etanol.smi', sha256: H1, tipo: 'smiles' },
  origen: { tipo: 'suelto' },
  pasos: [
    paso1Esperado,
    {
      herramienta: 'minimize',
      entrada: { tipo: 'paso', numero: 1 },
      parametros: { max_iteraciones: 500 },
      estado: 'ok',
      fecha: '2026-12-31T10:02:00.000Z',
      entradaArchivo: { nombre: 'etanol_conf3d.mol', sha256: H3 },
      motores: [{ nombre: 'openchemlib', version: '9.26.0' }],
      criterios: { nombre: 'criterios.toml', sha256: H2 },
      ionizacion: { estado: 'sin_grupos', ph: 7.4, cargaEstructura: 0, cargaDeclarada: null, cargaUsada: 0 },
      veredictos: [],
      salida: {
        nombre: 'etanol_min.mol',
        sha256: H4,
        valores: { initialEnergy: 12.5, finalEnergy: 10, deltaEnergy: -2.5, rmsdShift: 0.25 },
      },
    },
  ],
};

// Experimento con las tres formas de paso, origen de repetición, constancia R1 y comparación.
const experimentoCompleto: Experimento = {
  formato: 1,
  creado: '2026-12-31T11:00:00.000Z',
  muestra: { nombre: 'ligando.mol', sha256: H1, tipo: 'mol3d' },
  origen: { tipo: 'repeticion', de: { nombre: 'ligando.experimento.toml', sha256: H4 } },
  constanciaR1: {
    fecha: '2026-12-31T11:00:30.000Z',
    diferencias: [
      { que: 'motor', paso: 1, registrado: 'openchemlib 9.25.0', vigente: 'openchemlib 9.26.0' },
      { que: 'origen', registrado: 'sin huella', vigente: 'no verificable' },
    ],
  },
  pasos: [
    {
      herramienta: 'electronic',
      entrada: { tipo: 'muestra' },
      parametros: {},
      estado: 'ok',
      fecha: '2026-12-31T11:01:00.000Z',
      entradaArchivo: { nombre: 'ligando.mol', sha256: H1 },
      motores: [
        { nombre: 'openchemlib', version: '9.26.0' },
        { nombre: '@peterspackman/occjs', version: '0.9.7' },
      ],
      criterios: { nombre: 'criterios.toml', sha256: H2 },
      ionizacion: {
        estado: 'declarada',
        ph: 7.4,
        cargaEstructura: 1,
        cargaDeclarada: 1,
        cargaUsada: 1,
        declaracion: {
          ph: 7.4,
          groupsDetected: [
            {
              type: 'amina_primaria',
              label: 'Amina primaria',
              count: 1,
              approxPka: 10.6,
              suggestedState: 'protonado',
              ambiguo: false,
              estadosDibujados: ['protonado'],
              note: 'nota',
            },
          ],
          decisions: { amina_primaria: 'protonado' },
          declared: true,
          declaredAt: '2026-12-31T11:00:10.000Z',
        },
      },
      veredictos: [
        {
          regla: 'S1',
          estado: 'pasa',
          motivo: 'declarada',
          criteriosArchivo: 'criterios.toml',
          criteriosSha256: H2,
          evaluadoEn: '2026-12-31T11:01:00.000Z',
        },
      ],
      salida: { nombre: 'ligando_electronico.json', sha256: H3, valores: { homoEv: -9.5, lumoEv: 1, energyHartree: -154.25 } },
      comparacion: [
        { clave: 'homoEv', original: -9.5, nuevo: -9.5, identico: true },
        { clave: 'lumoEv', original: 1, nuevo: 1.5, identico: false },
      ],
    },
    {
      herramienta: 'minimize',
      entrada: { tipo: 'paso', numero: 1 },
      parametros: { semilla: 7, max_iteraciones: 1 },
      estado: 'bloqueado',
      fecha: '2026-12-31T11:02:00.000Z',
      entradaArchivo: { nombre: 'ligando_electronico.json', sha256: H3 },
      motores: [{ nombre: 'openchemlib', version: '9.26.0' }],
      criterios: { nombre: 'criterios.toml', sha256: H2 },
      ionizacion: { estado: 'omitida', ph: 7.4, cargaEstructura: 1, cargaDeclarada: null, cargaUsada: 1 },
      veredictos: [
        { regla: 'S3', estado: 'bloquea', motivo: 'tope de 1 iteraciones', criteriosArchivo: null, criteriosSha256: null, evaluadoEn: '2026-12-31T11:02:00.000Z' },
      ],
    },
    {
      herramienta: 'descriptors',
      entrada: { tipo: 'muestra' },
      parametros: {},
      estado: 'no_corrido',
      fecha: '2026-12-31T11:03:00.000Z',
      motores: [],
      criterios: { nombre: 'criterios.toml', sha256: H2 },
      veredictos: [],
    },
  ],
};

const metodoEjemplo: Metodo = {
  formato: 1,
  creado: '2026-12-31T12:00:00.000Z',
  derivadoDe: { nombre: 'ligando.experimento.toml', sha256: H4 },
  tipoMuestra: ['smiles', 'mol3d'],
  pasos: [
    { herramienta: 'geometry_3d', entrada: { tipo: 'muestra' }, parametros: { semilla: 42 } },
    { herramienta: 'minimize', entrada: { tipo: 'paso', numero: 1 }, parametros: { max_iteraciones: 500 } },
    { herramienta: 'electronic', entrada: { tipo: 'paso', numero: 2 }, parametros: {} },
  ],
};

const METODO_A_MANO = `# Método escrito a mano
formato = 1
creado = "2026-12-31T12:00:00.000Z"
tipoMuestra = ["smiles", "mol3d"]

[derivadoDe]
nombre = "ligando.experimento.toml"
sha256 = "${H4}"

[[pasos]]
herramienta = "geometry_3d"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
semilla = 42

[[pasos]]
herramienta = "minimize"
[pasos.entrada]
tipo = "paso"
numero = 1
[pasos.parametros]
max_iteraciones = 500

[[pasos]]
herramienta = "electronic"
[pasos.entrada]
tipo = "paso"
numero = 2
[pasos.parametros]
`;

function errorDe(f: () => unknown): ErrorDeFormato {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(ErrorDeFormato);
    return e as ErrorDeFormato;
  }
  throw new Error('no tiró ErrorDeFormato');
}

function afirmarError(f: () => unknown, claveEsperada: string) {
  const e = errorDe(f);
  expect(e.archivo).toBe('x.toml');
  expect(e.esperado.length).toBeGreaterThan(0);
  expect(e.clave).toBe(claveEsperada);
  expect(e.message).toContain('x.toml');
  expect(e.message).toContain(claveEsperada);
}

describe('formato de experimento: lectura', () => {
  test('FORMATO_VIGENTE es 1', () => {
    expect(FORMATO_VIGENTE).toBe(1);
  });

  test('un TOML escrito a mano (con comentarios) se lee a la estructura esperada', () => {
    expect(leerExperimento(EXPERIMENTO_A_MANO, 'x.toml')).toEqual(experimentoEsperado);
  });

  test('un experimento sin pasos es legible', () => {
    const t = EXPERIMENTO_A_MANO.slice(0, EXPERIMENTO_A_MANO.indexOf('# Paso 1'));
    const conPasosVacios = t.replace('creado = "2026-12-31T10:00:00.000Z"\n', 'creado = "2026-12-31T10:00:00.000Z"\npasos = []\n');
    expect(leerExperimento(conPasosVacios, 'x.toml').pasos).toEqual([]);
  });

  test('ida y vuelta: ok + bloqueado + no_corrido, origen de repetición, constancia y comparación', () => {
    expect(leerExperimento(serializarExperimento(experimentoCompleto), 'x.toml')).toEqual(experimentoCompleto);
  });

  test('ida y vuelta del experimento escrito a mano', () => {
    expect(leerExperimento(serializarExperimento(experimentoEsperado), 'x.toml')).toEqual(experimentoEsperado);
  });

  test('origen de método: ida y vuelta', () => {
    const e: Experimento = { ...experimentoEsperado, origen: { tipo: 'metodo', metodo: { nombre: 'm.metodo.toml', sha256: H4 } } };
    expect(leerExperimento(serializarExperimento(e), 'x.toml').origen).toEqual(e.origen);
  });

  test('escribir dos veces el mismo contenido da el mismo texto, con independencia del orden de claves de entrada', () => {
    const t1 = serializarExperimento(experimentoCompleto);
    expect(serializarExperimento(experimentoCompleto)).toBe(t1);
    const p = experimentoCompleto.pasos[0];
    const reordenado: Experimento = {
      ...experimentoCompleto,
      pasos: [{ salida: p.salida, veredictos: p.veredictos, criterios: p.criterios, motores: p.motores, ionizacion: p.ionizacion, comparacion: p.comparacion, entradaArchivo: p.entradaArchivo, fecha: p.fecha, estado: p.estado, parametros: p.parametros, entrada: p.entrada, herramienta: p.herramienta }, ...experimentoCompleto.pasos.slice(1)],
    };
    expect(serializarExperimento(reordenado)).toBe(t1);
  });

  test('la salida escrita empieza por `formato = 1`', () => {
    expect(serializarExperimento(experimentoEsperado)).toMatch(/^formato = 1$/m);
  });

  test('formato de otra versión → error en `formato`', () => {
    afirmarError(() => leerExperimento(EXPERIMENTO_A_MANO.replace('formato = 1', 'formato = 2'), 'x.toml'), 'formato');
  });

  test('herramienta desconocida → error en esa clave', () => {
    afirmarError(
      () => leerExperimento(EXPERIMENTO_A_MANO.replace('herramienta = "minimize"', 'herramienta = "docking"'), 'x.toml'),
      'pasos[2].herramienta'
    );
  });

  test('entrada.numero que no apunta a un paso anterior → error (a sí mismo, posterior, cero)', () => {
    for (const n of ['2', '3', '0']) {
      afirmarError(
        () => leerExperimento(EXPERIMENTO_A_MANO.replace('numero = 1', `numero = ${n}`), 'x.toml'),
        'pasos[2].entrada.numero'
      );
    }
  });

  test('entrada de tipo muestra con numero, o de tipo paso sin numero → error', () => {
    afirmarError(
      () => leerExperimento(EXPERIMENTO_A_MANO.replace('[pasos.entrada]\ntipo = "muestra"', '[pasos.entrada]\ntipo = "muestra"\nnumero = 1'), 'x.toml'),
      'pasos[1].entrada.numero'
    );
    afirmarError(
      () => leerExperimento(EXPERIMENTO_A_MANO.replace('tipo = "paso"\nnumero = 1\n', 'tipo = "paso"\n'), 'x.toml'),
      'pasos[2].entrada.numero'
    );
  });

  test('estado ok sin salida → error', () => {
    const sinSalida = EXPERIMENTO_A_MANO.replace(/\[pasos\.salida\]\nnombre = "etanol_min\.mol"\nsha256 = "d+"\n\n\[pasos\.salida\.valores\]\n[^]*$/, '');
    expect(sinSalida).not.toBe(EXPERIMENTO_A_MANO);
    afirmarError(() => leerExperimento(sinSalida, 'x.toml'), 'pasos[2].salida');
  });

  test('salida con estado distinto de ok → error', () => {
    afirmarError(
      () => leerExperimento(EXPERIMENTO_A_MANO.replace('estado = "ok"\nfecha = "2026-12-31T10:02', 'estado = "bloqueado"\nfecha = "2026-12-31T10:02'), 'x.toml'),
      'pasos[2].salida'
    );
  });

  test('clave desconocida en la raíz, en el paso y en una tabla anidada → error con la clave', () => {
    afirmarError(() => leerExperimento(EXPERIMENTO_A_MANO.replace('formato = 1\n', 'formato = 1\nextra = 1\n'), 'x.toml'), 'extra');
    afirmarError(
      () => leerExperimento(EXPERIMENTO_A_MANO.replace('herramienta = "geometry_3d"\n', 'herramienta = "geometry_3d"\nextra = 1\n'), 'x.toml'),
      'pasos[1].extra'
    );
    afirmarError(
      () => leerExperimento(EXPERIMENTO_A_MANO.replace('[pasos.criterios]\nnombre = "criterios.toml"', '[pasos.criterios]\ncolor = "rojo"\nnombre = "criterios.toml"'), 'x.toml'),
      'pasos[1].criterios.color'
    );
  });

  test('parámetros: clave que no es semilla ni max_iteraciones → error', () => {
    afirmarError(() => leerExperimento(EXPERIMENTO_A_MANO.replace('semilla = 42', 'temperatura = 3'), 'x.toml'), 'pasos[1].parametros.temperatura');
  });

  test('parámetros: valor no entero positivo (0, negativo, decimal, texto) → error', () => {
    for (const v of ['0', '-5', '2.5', '"42"', 'true']) {
      afirmarError(() => leerExperimento(EXPERIMENTO_A_MANO.replace('semilla = 42', `semilla = ${v}`), 'x.toml'), 'pasos[1].parametros.semilla');
    }
  });

  test('tipo equivocado y clave faltante → error con la clave', () => {
    afirmarError(() => leerExperimento(EXPERIMENTO_A_MANO.replace('ph = 7.4', 'ph = "7.4"'), 'x.toml'), 'pasos[1].ionizacion.ph');
    afirmarError(() => leerExperimento(EXPERIMENTO_A_MANO.replace(`sha256 = "${H1}"\ntipo`, 'tipo'), 'x.toml'), 'muestra.sha256');
    afirmarError(() => leerExperimento(EXPERIMENTO_A_MANO.replace('[muestra]', '[otra]'), 'x.toml'), 'otra');
  });

  test('un valor de salida que no es número → error', () => {
    afirmarError(() => leerExperimento(EXPERIMENTO_A_MANO.replace('mmff94Energy = 12.5', 'mmff94Energy = "12.5"'), 'x.toml'), 'pasos[1].salida.valores.mmff94Energy');
  });

  test('un sha256 que no tiene 64 hexadecimales → error', () => {
    afirmarError(() => leerExperimento(EXPERIMENTO_A_MANO.replace(`sha256 = "${H1}"\ntipo`, 'sha256 = "abc"\ntipo'), 'x.toml'), 'muestra.sha256');
  });

  test('origen de repetición sin `de` → error', () => {
    afirmarError(() => leerExperimento(EXPERIMENTO_A_MANO.replace('tipo = "suelto"', 'tipo = "repeticion"'), 'x.toml'), 'origen.de');
  });

  test('clave repetida en el TOML → error (lo da la librería)', () => {
    const e = errorDe(() => leerExperimento(EXPERIMENTO_A_MANO.replace('formato = 1\n', 'formato = 1\nformato = 1\n'), 'x.toml'));
    expect(e.archivo).toBe('x.toml');
    expect(e.clave.length).toBeGreaterThan(0);
    expect(e.esperado.length).toBeGreaterThan(0);
  });

  test('TOML con sintaxis rota → error', () => {
    const e = errorDe(() => leerExperimento('formato = ', 'x.toml'));
    expect(e.archivo).toBe('x.toml');
  });
});

describe('formato de método', () => {
  test('un TOML escrito a mano se lee a la estructura esperada', () => {
    expect(leerMetodo(METODO_A_MANO, 'x.toml')).toEqual(metodoEjemplo);
  });

  test('ida y vuelta, con y sin derivadoDe', () => {
    expect(leerMetodo(serializarMetodo(metodoEjemplo), 'x.toml')).toEqual(metodoEjemplo);
    const sin: Metodo = { formato: 1, creado: metodoEjemplo.creado, tipoMuestra: ['smiles'], pasos: metodoEjemplo.pasos.slice(0, 1) };
    expect(leerMetodo(serializarMetodo(sin), 'x.toml')).toEqual(sin);
    expect(serializarMetodo(metodoEjemplo)).toBe(serializarMetodo(metodoEjemplo));
  });

  test('formato de otra versión, herramienta desconocida, numero inválido, clave desconocida → error', () => {
    afirmarError(() => leerMetodo(METODO_A_MANO.replace('formato = 1', 'formato = 3'), 'x.toml'), 'formato');
    afirmarError(() => leerMetodo(METODO_A_MANO.replace('"electronic"', '"docking"'), 'x.toml'), 'pasos[3].herramienta');
    afirmarError(() => leerMetodo(METODO_A_MANO.replace('numero = 2', 'numero = 3'), 'x.toml'), 'pasos[3].entrada.numero');
    afirmarError(() => leerMetodo(METODO_A_MANO.replace('formato = 1\n', 'formato = 1\nextra = 1\n'), 'x.toml'), 'extra');
    afirmarError(() => leerMetodo(METODO_A_MANO.replace('semilla = 42', 'semilla = 0'), 'x.toml'), 'pasos[1].parametros.semilla');
    afirmarError(() => leerMetodo(METODO_A_MANO.replace('["smiles", "mol3d"]', '["pdb"]'), 'x.toml'), 'tipoMuestra[1]');
  });

  test('un método no lleva declaración: `ionizacion` o cualquier clave de un paso registrado → error', () => {
    const conIon = METODO_A_MANO.replace('[pasos.parametros]\nsemilla = 42', '[pasos.parametros]\nsemilla = 42\n[pasos.ionizacion]\nestado = "omitida"\nph = 7.4\ncargaEstructura = 0\ncargaUsada = 0');
    const e = errorDe(() => leerMetodo(conIon, 'x.toml'));
    expect(e.clave).toBe('pasos[1].ionizacion');
    expect(e.esperado).toMatch(/no lleva/);
    for (const clave of ['estado = "ok"', 'fecha = "x"', 'veredictos = []', 'motores = []']) {
      const n = clave.split(' ')[0];
      const e2 = errorDe(() => leerMetodo(METODO_A_MANO.replace('herramienta = "geometry_3d"\n', `herramienta = "geometry_3d"\n${clave}\n`), 'x.toml'));
      expect(e2.clave).toBe(`pasos[1].${n}`);
    }
  });
});

describe('auditoría y contexto', () => {
  test('auditFileContent: acepta un experimento válido y rechaza uno inválido con el mensaje del error', () => {
    const bueno = auditFileContent('x.experimento.toml', 'experiment', textToBytes(EXPERIMENTO_A_MANO));
    expect(bueno.verdict).toBe('acepta');
    expect(bueno.discrepancies).toEqual([]);
    const malo = EXPERIMENTO_A_MANO.replace('formato = 1', 'formato = 2');
    const r = auditFileContent('x.experimento.toml', 'experiment', textToBytes(malo));
    expect(r.verdict).toBe('rechaza');
    // Texto escrito a mano: archivo, clave y lo esperado, tal como lo ve el usuario.
    expect(r.discrepancies).toEqual(['x.experimento.toml: clave «formato»: se esperaba formato = 1 (este archivo trae 2).']);
  });

  test('auditFileContent: lo mismo para un método', () => {
    expect(auditFileContent('m.metodo.toml', 'method', textToBytes(METODO_A_MANO)).verdict).toBe('acepta');
    const r = auditFileContent('m.metodo.toml', 'method', textToBytes(METODO_A_MANO.replace('formato = 1', 'formato = 9')));
    expect(r.verdict).toBe('rechaza');
    expect(r.discrepancies[0]).toContain('m.metodo.toml');
    expect(r.discrepancies[0]).toContain('formato');
  });

  test('un experimento marcado como contexto llega al modelo como texto, igual que los demás', async () => {
    const bytes = textToBytes(EXPERIMENTO_A_MANO);
    const file: WorkspaceFile = {
      id: 'f1',
      name: 'x.experimento.toml',
      kind: 'experiment',
      bytes,
      byteLength: bytes.byteLength,
      sha256: await computeSha256(bytes),
      createdAt: '2026-12-31T10:00:00.000Z',
      version: 1,
      origin: { type: 'generated', parentFileIds: [] },
      audit: auditFileContent('x.experimento.toml', 'experiment', bytes),
      selectedForContext: true,
    };
    const a = armarArchivoParaModelo(file, buildNumberedPreview(file));
    expect(a.kind).toBe('experiment');
    expect(a.numberedPreview).toContain('L2: formato = 1');
    const bloque = bloqueDeArchivoParaPrompt(a);
    expect(bloque).toContain('tipo=experiment');
    expect(bloque).toContain('herramienta = "geometry_3d"');
  });
});

describe('licencias', () => {
  test('LICENCIAS.md tiene la fila de smol-toml con la versión y la licencia de node_modules', () => {
    const pkg = JSON.parse(readFileSync('node_modules/smol-toml/package.json', 'utf8')) as { version: string; license: string };
    const fila = readFileSync('LICENCIAS.md', 'utf8')
      .split('\n')
      .find((l) => /^\|\s*smol-toml\s*\|/.test(l));
    expect(fila).toBeDefined();
    const celdas = fila!.split('|').map((c) => c.trim());
    // ['', componente, versión, licencia, para qué, cómo se distribuye, '']
    expect(celdas[2]).toContain(pkg.version);
    expect(celdas[3]).toBe(pkg.license);
  });
});

describe('ionización obligatoria y números finitos', () => {
  const sinIon = (herr: string) => {
    const t = EXPERIMENTO_A_MANO.replace(/\[pasos\.ionizacion\]\nestado = "sin_grupos"\nph = 7\.4\ncargaEstructura = 0\ncargaUsada = 0\n\n/, '');
    expect(t).not.toBe(EXPERIMENTO_A_MANO);
    return t.replace(/herramienta = "geometry_3d"/, `herramienta = "${herr}"`);
  };

  test.each(['geometry_3d', 'minimize', 'electronic'])('paso ok de %s sin `ionizacion` → error que nombra la clave', (herr) => {
    afirmarError(() => leerExperimento(sinIon(herr), 'x.toml'), 'pasos[1].ionizacion');
  });

  test('paso bloqueado sin `ionizacion` se lee (el bloqueo S1 puede no tener registro)', () => {
    const t = EXPERIMENTO_A_MANO.replace(/\[pasos\.ionizacion\][^]*?\n\n/, '')
      .replace(/\[pasos\.salida\]\nnombre = "etanol_conf3d\.mol"\nsha256 = "c+"\n\n\[pasos\.salida\.valores\]\nmmff94Energy = 12\.5\n\n/, '')
      .replace('estado = "ok"\nfecha = "2026-12-31T10:01', 'estado = "bloqueado"\nfecha = "2026-12-31T10:01');
    const e = leerExperimento(t.split('# Paso 2')[0], 'x.toml');
    expect(e.pasos[0].estado).toBe('bloqueado');
    expect(e.pasos[0].ionizacion).toBeUndefined();
  });

  test.each([
    ['valor de salida', 'mmff94Energy = 12.5', 'mmff94Energy = nan', 'pasos[1].salida.valores.mmff94Energy'],
    ['valor de salida infinito', 'mmff94Energy = 12.5', 'mmff94Energy = inf', 'pasos[1].salida.valores.mmff94Energy'],
    ['ph', 'ph = 7.4', 'ph = -inf', 'pasos[1].ionizacion.ph'],
  ])('lectura: %s no finito → error', (_n, de, a, clave) => {
    afirmarError(() => leerExperimento(EXPERIMENTO_A_MANO.replace(de, a), 'x.toml'), clave);
  });

  test('lectura: valor no finito en una comparación → error', () => {
    const conComp = EXPERIMENTO_A_MANO.replace(
      '[pasos.salida.valores]\nmmff94Energy = 12.5\n',
      '[pasos.salida.valores]\nmmff94Energy = 12.5\n\n[[pasos.comparacion]]\nclave = "mmff94Energy"\noriginal = 12.5\nnuevo = nan\nidentico = false\n'
    );
    afirmarError(() => leerExperimento(conComp, 'x.toml'), 'pasos[1].comparacion[1].nuevo');
  });

  test('escritura: NaN e Infinity en valores, comparación y ph → ErrorDeFormato', () => {
    const clon = (): Experimento => JSON.parse(JSON.stringify(experimentoCompleto));
    const a = clon();
    a.pasos[0].salida!.valores.homoEv = Number.NaN;
    expect(() => serializarExperimento(a)).toThrow(ErrorDeFormato);
    const b = clon();
    b.pasos[0].comparacion![0].nuevo = Number.POSITIVE_INFINITY;
    expect(() => serializarExperimento(b)).toThrow(ErrorDeFormato);
    const c = clon();
    c.pasos[0].ionizacion!.ph = Number.NEGATIVE_INFINITY;
    expect(() => serializarExperimento(c)).toThrow(ErrorDeFormato);
    const d = clon();
    d.pasos[0].ionizacion!.declaracion!.ph = Number.NaN;
    expect(() => serializarExperimento(d)).toThrow(ErrorDeFormato);
  });
});
