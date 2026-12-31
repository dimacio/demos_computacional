import { describe, expect, test } from 'vitest';
import {
  ErrorDeFormato,
  leerExperimento,
  leerMetodo,
  serializarExperimento,
  serializarMetodo,
  type Experimento,
  type Metodo,
} from '../src/lib/experimentos/formato';

// Correcciones de la revisión final sobre el lector y el escritor estrictos.
// Todo el TOML y las estructuras esperadas están escritos a mano en este archivo.

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);
const D = 'd'.repeat(64);

const ORIGEN = {
  suelto: '[origen]\ntipo = "suelto"\n',
  repeticion: `[origen]\ntipo = "repeticion"\n[origen.de]\nnombre = "etanol.experimento.toml"\nsha256 = "${B}"\n`,
  metodo: `[origen]\ntipo = "metodo"\n[origen.metodo]\nnombre = "etanol.metodo.toml"\nsha256 = "${B}"\n`,
};

const COMPARACION = '[[pasos.comparacion]]\nclave = "a"\noriginal = 1.5\nnuevo = 1.5\nidentico = true\n';

const PASO = {
  ok: `[[pasos]]
herramienta = "descriptors"
estado = "ok"
fecha = "2026-12-31T12:00:00.000Z"
veredictos = []
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
[pasos.entradaArchivo]
nombre = "etanol.smi"
sha256 = "${A}"
[[pasos.motores]]
nombre = "openchemlib"
version = "1.0.0"
[pasos.criterios]
nombre = "criterios.toml"
sha256 = "${C}"
[pasos.salida]
nombre = "etanol_descriptores_rep1.json"
sha256 = "${D}"
[pasos.salida.valores]
a = 1.5
`,
  bloqueado: `[[pasos]]
herramienta = "geometry_3d"
estado = "bloqueado"
fecha = "2026-12-31T12:00:00.000Z"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
semilla = 42
max_iteraciones = 4000
[pasos.entradaArchivo]
nombre = "etanol.smi"
sha256 = "${A}"
[[pasos.motores]]
nombre = "openchemlib"
version = "1.0.0"
[pasos.criterios]
nombre = "criterios.toml"
sha256 = "${C}"
[[pasos.veredictos]]
regla = "S1"
estado = "bloquea"
motivo = "S1: falta la declaración de ionización."
evaluadoEn = "2026-12-31T12:00:00.000Z"
`,
  no_corrido: `[[pasos]]
herramienta = "descriptors"
estado = "no_corrido"
fecha = "2026-12-31T12:00:00.000Z"
veredictos = []
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
[[pasos.motores]]
nombre = "openchemlib"
version = "1.0.0"
[pasos.criterios]
nombre = "criterios.toml"
sha256 = "${C}"
`,
};

function experimento(origen: keyof typeof ORIGEN, paso: keyof typeof PASO, comparacion: string): string {
  return `formato = 1
creado = "2026-12-31T12:00:00.000Z"

[muestra]
nombre = "etanol.smi"
sha256 = "${A}"
tipo = "smiles"

${ORIGEN[origen]}
${PASO[paso]}${comparacion}`;
}

function errorDe(f: () => unknown): ErrorDeFormato {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(ErrorDeFormato);
    return e as ErrorDeFormato;
  }
  throw new Error('no falló');
}

describe('F1: `comparacion` sólo en un paso ok de una repetición', () => {
  test('paso ok de una repetición con comparación: se lee', () => {
    const e = leerExperimento(experimento('repeticion', 'ok', COMPARACION), 'x.toml');
    expect(e.pasos[0].comparacion).toEqual([{ clave: 'a', original: 1.5, nuevo: 1.5, identico: true }]);
  });

  test.each([
    ['un paso bloqueado (de una repetición)', 'repeticion', 'bloqueado'],
    ['un paso no corrido (de una repetición)', 'repeticion', 'no_corrido'],
    ['un paso ok de un experimento suelto', 'suelto', 'ok'],
    ['un paso ok de un experimento de método', 'metodo', 'ok'],
  ] as const)('lectura: comparación en %s → error que nombra la clave', (_n, origen, paso) => {
    // Sin la comparación, el mismo archivo se lee: el error es por la comparación y nada más.
    expect(() => leerExperimento(experimento(origen, paso, ''), 'x.toml')).not.toThrow();
    const e = errorDe(() => leerExperimento(experimento(origen, paso, COMPARACION), 'x.toml'));
    expect(e.archivo).toBe('x.toml');
    expect(e.clave).toBe('pasos[1].comparacion');
  });

  test.each([
    ['bloqueado', 'repeticion', 'bloqueado'],
    ['no_corrido', 'repeticion', 'no_corrido'],
    ['ok de un suelto', 'suelto', 'ok'],
    ['ok de un método', 'metodo', 'ok'],
  ] as const)('escritura: comparación en un paso %s → ErrorDeFormato que nombra la clave', (_n, origen, paso) => {
    const e: Experimento = leerExperimento(experimento(origen, paso, ''), 'x.toml');
    e.pasos[0].comparacion = [{ clave: 'a', original: 1.5, nuevo: 1.5, identico: true }];
    expect(errorDe(() => serializarExperimento(e)).clave).toBe('pasos[1].comparacion');
  });
});

describe('F6: un método sin pasos', () => {
  const METODO_SIN_PASOS = `formato = 1
creado = "2026-12-31T12:00:00.000Z"
tipoMuestra = ["smiles"]
pasos = []
`;

  test('lectura: pasos = [] → error que nombra la clave', () => {
    const e = errorDe(() => leerMetodo(METODO_SIN_PASOS, 'vacio.metodo.toml'));
    expect(e.archivo).toBe('vacio.metodo.toml');
    expect(e.clave).toBe('pasos');
  });

  test('escritura: un método con cero pasos → ErrorDeFormato', () => {
    const m: Metodo = { formato: 1, creado: '2026-12-31T12:00:00.000Z', tipoMuestra: ['smiles'], pasos: [] };
    expect(errorDe(() => serializarMetodo(m)).clave).toBe('pasos');
  });
});

describe('F7: claves prohibidas en un conjunto abierto (`salida.valores`)', () => {
  test.each(['__proto__', 'constructor', 'prototype'])('lectura: «%s» dentro de salida.valores → error que la nombra', (clave) => {
    const t = experimento('suelto', 'ok', '').replace('[pasos.salida.valores]\na = 1.5\n', `[pasos.salida.valores]\na = 1.5\n${clave} = 3\n`);
    expect(t).toContain(`${clave} = 3`);
    const e = errorDe(() => leerExperimento(t, 'x.toml'));
    expect(e.clave).toBe(`pasos[1].salida.valores.${clave}`);
  });

  test.each(['__proto__', 'constructor', 'prototype'])('escritura: «%s» en salida.valores → ErrorDeFormato', (clave) => {
    const e = leerExperimento(experimento('suelto', 'ok', ''), 'x.toml');
    Object.defineProperty(e.pasos[0].salida!.valores, clave, { value: 3, enumerable: true, configurable: true, writable: true });
    expect(errorDe(() => serializarExperimento(e)).clave).toBe(`pasos[1].salida.valores.${clave}`);
  });
});
