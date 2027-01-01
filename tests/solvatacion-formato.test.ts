import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { clavesUsadas, parametrosEfectivos, parametrosUsados } from '../src/engines/parametros';
import { MOTORES } from '../src/engines/versiones';
import {
  ErrorDeFormato,
  leerExperimento,
  leerMetodo,
  serializarExperimento,
  serializarMetodo,
} from '../src/lib/experimentos/formato';
import { ejecutarPaso, MOTORES_POR_HERRAMIENTA, tiposAdmitidos } from '../src/lib/experimentos/ejecutor';
import { verificarCadena } from '../src/lib/experimentos/cadena';
import { auditFileContent, inferFileKind, textToBytes } from '../src/lib/provenance';
import { KINDS_VIGENTES } from '../src/lib/storage';
import type { WorkspaceFile } from '../src/types/workspace';

// Los TOML están escritos a mano: ningún valor esperado sale del módulo que se prueba.

const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const H3 = 'c'.repeat(64);
const H4 = 'd'.repeat(64);
const H5 = 'e'.repeat(64);
const H6 = 'f'.repeat(64);

/** Un paso `solvation` registrado, con su solvente (nombre, SMILES y huella del archivo). */
function pasoSolvation(o: { estado: 'ok' | 'cancelado'; nombre: string; smiles: string; archivo: string; huella: string; salida?: string; salidaSha?: string; extra?: string }): string {
  const comun = `
[[pasos]]
herramienta = "solvation"
estado = "${o.estado}"
fecha = "2026-12-31T10:05:00.000Z"
veredictos = []

[pasos.entrada]
tipo = "muestra"

[pasos.parametros]
temperatura = 303.15
semilla = 42
max_iteraciones = 4000

[pasos.solvente]
nombre = "${o.nombre}"
smiles = "${o.smiles}"

[pasos.solvente.archivo]
nombre = "${o.archivo}"
sha256 = "${o.huella}"

[pasos.entradaArchivo]
nombre = "soluto.smi"
sha256 = "${H1}"

[[pasos.motores]]
nombre = "openchemlib"
version = "9.26.0"

[pasos.criterios]
nombre = "criterios.toml"
sha256 = "${H2}"
`;
  const ion = `
[pasos.ionizacion]
estado = "sin_grupos"
ph = 7.4
cargaEstructura = 0
cargaUsada = 0
`;
  const salida = `
[pasos.salida]
nombre = "${o.salida ?? 'x.json'}"
sha256 = "${o.salidaSha ?? H3}"

[pasos.salida.valores]
rt_ln_gamma = -1.5
`;
  return comun + (o.estado === 'ok' ? ion + salida : '') + (o.extra ?? '');
}

const CABECERA = `formato = 1
creado = "2026-12-31T10:00:00.000Z"

[muestra]
nombre = "soluto.smi"
sha256 = "${H1}"
tipo = "smiles"

[origen]
tipo = "suelto"
`;

const RANKING = (numeros: string, entrada = `tipo = "pasos"\nnumeros = [${numeros}]`) => `
[[pasos]]
herramienta = "solvent_order"
estado = "ok"
fecha = "2026-12-31T10:09:00.000Z"
motores = []
veredictos = []

[pasos.entrada]
${entrada}

[pasos.parametros]

[pasos.entradaArchivo]
nombre = "soluto.smi"
sha256 = "${H1}"

[pasos.criterios]
nombre = "criterios.toml"
sha256 = "${H2}"

[pasos.salida]
nombre = "orden.json"
sha256 = "${H6}"

[pasos.salida.valores]
solventes = 3
`;

// 1 ok (metanol), 2 cancelado (etanol), 3 ok (acetona), 4 ordenamiento de los tres.
const EXPERIMENTO =
  CABECERA +
  pasoSolvation({ estado: 'ok', nombre: 'metanol', smiles: 'CO', archivo: 'metanol.smi', huella: H4, salida: 'a.json', salidaSha: H3 }) +
  pasoSolvation({ estado: 'cancelado', nombre: 'etanol', smiles: 'CCO', archivo: 'etanol.smi', huella: H5 }) +
  pasoSolvation({ estado: 'ok', nombre: 'acetona', smiles: 'CC(C)=O', archivo: 'acetona.smi', huella: H6, salida: 'c.json', salidaSha: H5 }) +
  RANKING('1, 2, 3');

const METODO = `formato = 1
creado = "2026-12-31T10:00:00.000Z"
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

function errorDe(f: () => unknown): ErrorDeFormato {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(ErrorDeFormato);
    return e as ErrorDeFormato;
  }
  throw new Error('se esperaba un ErrorDeFormato y no tiró nada');
}

function afirmarError(f: () => unknown, clave: string) {
  const e = errorDe(f);
  expect(e.archivo).toBe('x.toml');
  expect(e.clave).toBe(clave);
  expect(e.esperado.length).toBeGreaterThan(0);
  expect(e.message).toContain('x.toml');
  expect(e.message).toContain(clave);
}

const leerExp = (t: string) => () => leerExperimento(t, 'x.toml');
const leerMet = (t: string) => () => leerMetodo(t, 'x.toml');

describe('experimento con solvation: lectura e ida y vuelta', () => {
  test('lee un experimento escrito a mano con un paso ok, uno cancelado y un ordenamiento', () => {
    const e = leerExperimento(EXPERIMENTO, 'x.toml');
    expect(e.formato).toBe(1);
    expect(e.pasos.map((p) => [p.herramienta, p.estado])).toEqual([
      ['solvation', 'ok'],
      ['solvation', 'cancelado'],
      ['solvation', 'ok'],
      ['solvent_order', 'ok'],
    ]);
    expect(e.pasos[0].parametros).toEqual({ temperatura: 303.15, semilla: 42, max_iteraciones: 4000 });
    expect(e.pasos[0].solvente).toEqual({ nombre: 'metanol', smiles: 'CO', archivo: { nombre: 'metanol.smi', sha256: H4 } });
    expect(e.pasos[1].solvente).toEqual({ nombre: 'etanol', smiles: 'CCO', archivo: { nombre: 'etanol.smi', sha256: H5 } });
    expect(e.pasos[1].salida).toBeUndefined();
    expect(e.pasos[1].ionizacion).toBeUndefined();
    expect(e.pasos[3].entrada).toEqual({ tipo: 'pasos', numeros: [1, 2, 3] });
    expect(e.pasos[3].solvente).toBeUndefined();
  });

  test('ida y vuelta: escribir y volver a leer da lo mismo, y escribir dos veces da el mismo texto', () => {
    const e = leerExperimento(EXPERIMENTO, 'x.toml');
    const texto = serializarExperimento(e);
    expect(leerExperimento(texto, 'x.toml')).toEqual(e);
    expect(serializarExperimento(leerExperimento(texto, 'x.toml'))).toBe(texto);
    expect(texto).toContain('temperatura = 303.15');
    expect(texto).toContain('numeros = [ 1, 2, 3 ]');
    expect(texto).toContain('estado = "cancelado"');
  });

  test('un experimento anterior (sin solvente ni temperatura) no gana ninguna clave al escribirse', () => {
    const viejo = `${CABECERA}
[[pasos]]
herramienta = "descriptors"
estado = "ok"
fecha = "2026-12-31T10:01:00.000Z"
veredictos = []

[pasos.entrada]
tipo = "muestra"

[pasos.parametros]

[pasos.entradaArchivo]
nombre = "soluto.smi"
sha256 = "${H1}"

[[pasos.motores]]
nombre = "openchemlib"
version = "9.26.0"

[pasos.criterios]
nombre = "criterios.toml"
sha256 = "${H2}"

[pasos.salida]
nombre = "d.json"
sha256 = "${H3}"

[pasos.salida.valores]
tpsa = 20.2
`;
    const e = leerExperimento(viejo, 'x.toml');
    expect(e.pasos[0].solvente).toBeUndefined();
    const texto = serializarExperimento(e);
    expect(texto).not.toContain('solvente');
    expect(texto).not.toContain('temperatura');
    expect(leerExperimento(texto, 'x.toml')).toEqual(e);
  });

  test('la constancia R1 acepta una diferencia sobre el solvente', () => {
    const conConstancia = EXPERIMENTO.replace(
      '[muestra]',
      `[constanciaR1]
fecha = "2026-12-31T11:00:00.000Z"

[[constanciaR1.diferencias]]
que = "solvente"
paso = 1
registrado = "metanol.smi (SHA-256 ${H4})"
vigente = "metanol.smi (SHA-256 ${H5})"

[muestra]`
    );
    const e = leerExperimento(conConstancia, 'x.toml');
    expect(e.constanciaR1?.diferencias[0]).toEqual({ que: 'solvente', paso: 1, registrado: `metanol.smi (SHA-256 ${H4})`, vigente: `metanol.smi (SHA-256 ${H5})` });
    expect(leerExperimento(serializarExperimento(e), 'x.toml')).toEqual(e);
  });
});

describe('experimento: una regla, un error que nombra la clave', () => {
  const SIN_SOLVENTE = EXPERIMENTO.replace(/\[pasos\.solvente\]\nnombre = "metanol"\nsmiles = "CO"\n\n\[pasos\.solvente\.archivo\]\nnombre = "metanol\.smi"\nsha256 = "d{64}"\n/, '');

  test('solvation sin solvente', () => {
    expect(SIN_SOLVENTE).not.toBe(EXPERIMENTO);
    afirmarError(leerExp(SIN_SOLVENTE), 'pasos[1].solvente');
  });

  test('solvente en un paso que no es solvation', () => {
    const conSolvente = EXPERIMENTO.replace(
      'herramienta = "solvent_order"',
      'herramienta = "solvent_order"\n'
    ).replace(
      '[pasos.parametros]\n\n[pasos.entradaArchivo]',
      '[pasos.parametros]\n\n[pasos.solvente]\nnombre = "x"\nsmiles = "C"\n\n[pasos.solvente.archivo]\nnombre = "x.smi"\nsha256 = "' + H1 + '"\n\n[pasos.entradaArchivo]'
    );
    expect(conSolvente).not.toBe(EXPERIMENTO);
    afirmarError(leerExp(conSolvente), 'pasos[4].solvente');
  });

  test('el solvente de un paso registrado exige la huella del archivo', () => {
    const sinArchivo = EXPERIMENTO.replace(/\n\[pasos\.solvente\.archivo\]\nnombre = "metanol\.smi"\nsha256 = "d{64}"\n/, '\n');
    expect(sinArchivo).not.toBe(EXPERIMENTO);
    afirmarError(leerExp(sinArchivo), 'pasos[1].solvente.archivo');
  });

  test('el solvente no admite claves de más, ni SMILES o nombre vacíos, ni huella mal formada', () => {
    afirmarError(leerExp(EXPERIMENTO.replace('smiles = "CO"', 'smiles = "CO"\nformula = "CH4O"')), 'pasos[1].solvente.formula');
    afirmarError(leerExp(EXPERIMENTO.replace('smiles = "CO"', 'smiles = ""')), 'pasos[1].solvente.smiles');
    afirmarError(leerExp(EXPERIMENTO.replace('nombre = "metanol"', 'nombre = ""')), 'pasos[1].solvente.nombre');
    afirmarError(leerExp(EXPERIMENTO.replace('smiles = "CO"', 'smiles = 3')), 'pasos[1].solvente.smiles');
    afirmarError(leerExp(EXPERIMENTO.replace(`sha256 = "${H4}"`, 'sha256 = "corta"')), 'pasos[1].solvente.archivo.sha256');
  });

  test('entrada de tipo pasos sólo en solvent_order', () => {
    const otraHerramienta = `
[[pasos]]
herramienta = "geometry_3d"
estado = "no_corrido"
fecha = "2026-12-31T10:01:00.000Z"
motores = []
veredictos = []

[pasos.entrada]
tipo = "pasos"
numeros = [1, 2]

[pasos.parametros]
semilla = 42
max_iteraciones = 4000

[pasos.criterios]
nombre = "criterios.toml"
sha256 = "${H2}"
`;
    const dos = CABECERA + pasoSolvation({ estado: 'ok', nombre: 'metanol', smiles: 'CO', archivo: 'm.smi', huella: H4 }) + pasoSolvation({ estado: 'ok', nombre: 'etanol', smiles: 'CCO', archivo: 'e.smi', huella: H5 });
    afirmarError(leerExp(dos + otraHerramienta), 'pasos[3].entrada');
  });

  test('solvent_order no admite otra entrada que una lista de pasos', () => {
    afirmarError(leerExp(CABECERA + pasoSolvation({ estado: 'ok', nombre: 'metanol', smiles: 'CO', archivo: 'm.smi', huella: H4 }) + RANKING('', 'tipo = "muestra"')), 'pasos[2].entrada');
    afirmarError(leerExp(CABECERA + pasoSolvation({ estado: 'ok', nombre: 'metanol', smiles: 'CO', archivo: 'm.smi', huella: H4 }) + RANKING('', 'tipo = "paso"\nnumero = 1')), 'pasos[2].entrada');
  });

  const DOS = (r: string) =>
    CABECERA +
    pasoSolvation({ estado: 'ok', nombre: 'metanol', smiles: 'CO', archivo: 'm.smi', huella: H4 }) +
    pasoSolvation({ estado: 'ok', nombre: 'etanol', smiles: 'CCO', archivo: 'e.smi', huella: H5 }) +
    r;

  test('la lista de pasos: al menos dos, anteriores, sin repetidos, enteros, todos solvation', () => {
    expect(leerExperimento(DOS(RANKING('1, 2')), 'x.toml').pasos[2].entrada).toEqual({ tipo: 'pasos', numeros: [1, 2] });
    afirmarError(leerExp(DOS(RANKING('1'))), 'pasos[3].entrada.numeros');
    afirmarError(leerExp(DOS(RANKING(''))), 'pasos[3].entrada.numeros');
    afirmarError(leerExp(DOS(RANKING('1, 1'))), 'pasos[3].entrada.numeros[2]');
    afirmarError(leerExp(DOS(RANKING('1, 3'))), 'pasos[3].entrada.numeros[2]');
    afirmarError(leerExp(DOS(RANKING('0, 2'))), 'pasos[3].entrada.numeros[1]');
    afirmarError(leerExp(DOS(RANKING('1, 2.5'))), 'pasos[3].entrada.numeros[2]');
    afirmarError(leerExp(DOS(RANKING('1, "2"'))), 'pasos[3].entrada.numeros[2]');
  });

  test('todos los pasos de la lista son de herramienta solvation', () => {
    const conOtro =
      CABECERA +
      pasoSolvation({ estado: 'ok', nombre: 'metanol', smiles: 'CO', archivo: 'm.smi', huella: H4 }) +
      `
[[pasos]]
herramienta = "descriptors"
estado = "ok"
fecha = "2026-12-31T10:01:00.000Z"
veredictos = []

[pasos.entrada]
tipo = "muestra"

[pasos.parametros]

[pasos.entradaArchivo]
nombre = "soluto.smi"
sha256 = "${H1}"

[[pasos.motores]]
nombre = "openchemlib"
version = "9.26.0"

[pasos.criterios]
nombre = "criterios.toml"
sha256 = "${H2}"

[pasos.salida]
nombre = "d.json"
sha256 = "${H3}"

[pasos.salida.valores]
tpsa = 20.2
` +
      RANKING('1, 2');
    afirmarError(leerExp(conOtro), 'pasos[3].entrada.numeros[2]');
  });

  test('un paso cancelado no lleva salida, ionización ni comparación', () => {
    const cancelado = pasoSolvation({ estado: 'cancelado', nombre: 'etanol', smiles: 'CCO', archivo: 'e.smi', huella: H5 });
    const base = (extra: string) => CABECERA + cancelado + extra;
    expect(leerExperimento(base(''), 'x.toml').pasos[0].estado).toBe('cancelado');
    afirmarError(leerExp(base(`\n[pasos.salida]\nnombre = "x.json"\nsha256 = "${H3}"\n\n[pasos.salida.valores]\nrt_ln_gamma = 1\n`)), 'pasos[1].salida');
    afirmarError(leerExp(base('\n[pasos.ionizacion]\nestado = "sin_grupos"\nph = 7.4\ncargaEstructura = 0\ncargaUsada = 0\n')), 'pasos[1].ionizacion');
    afirmarError(leerExp(base('\n[[pasos.comparacion]]\nclave = "rt_ln_gamma"\noriginal = 1\nnuevo = 1\nidentico = true\n')), 'pasos[1].comparacion');
  });

  test('un paso cancelado registra su entradaArchivo como uno bloqueado: si falta, error', () => {
    const sin = CABECERA + pasoSolvation({ estado: 'cancelado', nombre: 'etanol', smiles: 'CCO', archivo: 'e.smi', huella: H5 }).replace(/\n\[pasos\.entradaArchivo\]\nnombre = "soluto\.smi"\nsha256 = "a{64}"\n/, '\n');
    afirmarError(leerExp(sin), 'pasos[1].entradaArchivo');
  });

  test('un paso ok de solvation sin ionización: error; solvent_order ok sin ionización: se lee', () => {
    const sinIon = EXPERIMENTO.replace(/\n\[pasos\.ionizacion\]\nestado = "sin_grupos"\nph = 7\.4\ncargaEstructura = 0\ncargaUsada = 0\n/, '\n');
    expect(sinIon).not.toBe(EXPERIMENTO);
    afirmarError(leerExp(sinIon), 'pasos[1].ionizacion');
    expect(leerExperimento(EXPERIMENTO, 'x.toml').pasos[3].ionizacion).toBeUndefined();
    const ionEnRanking = EXPERIMENTO + '\n[pasos.ionizacion]\nestado = "sin_grupos"\nph = 7.4\ncargaEstructura = 0\ncargaUsada = 0\n';
    afirmarError(leerExp(ionEnRanking), 'pasos[4].ionizacion');
  });

  test('temperatura: sólo en solvation, número finito mayor que cero', () => {
    const otraHerramienta = EXPERIMENTO.replace('herramienta = "solvation"\nestado = "cancelado"', 'herramienta = "minimize"\nestado = "cancelado"');
    afirmarError(leerExp(otraHerramienta.replace(/\[pasos\.solvente\]\nnombre = "etanol"\nsmiles = "CCO"\n\n\[pasos\.solvente\.archivo\]\nnombre = "etanol\.smi"\nsha256 = "e{64}"\n/, '')), 'pasos[2].parametros.temperatura');
    for (const malo of ['0', '-5.5', '"303.15"', 'nan', 'inf', 'true']) {
      afirmarError(leerExp(EXPERIMENTO.replace('temperatura = 303.15', `temperatura = ${malo}`)), 'pasos[1].parametros.temperatura');
    }
  });

  test('un solvation cancelado sin temperatura se lee: el formato no inventa ninguna', () => {
    const sinTemp = EXPERIMENTO.replace(/(estado = "cancelado"[\s\S]*?\[pasos\.parametros\]\n)temperatura = 303\.15\n/, '$1');
    expect(sinTemp).not.toBe(EXPERIMENTO);
    const e = leerExperimento(sinTemp, 'x.toml');
    expect(e.pasos[1].parametros).toEqual({ semilla: 42, max_iteraciones: 4000 });
    expect('temperatura' in e.pasos[1].parametros).toBe(false);
  });

  test('claves desconocidas de un paso siguen siendo error', () => {
    afirmarError(leerExp(EXPERIMENTO.replace('herramienta = "solvation"\nestado = "ok"', 'herramienta = "solvation"\nestado = "ok"\nmezcla = "si"')), 'pasos[1].mezcla');
    afirmarError(leerExp(EXPERIMENTO.replace('estado = "cancelado"', 'estado = "abortado"')), 'pasos[2].estado');
  });
});

describe('experimento: la escritura aplica las mismas reglas', () => {
  const base = () => leerExperimento(EXPERIMENTO, 'x.toml');
  const falla = (e: ReturnType<typeof base>, clave: string) => {
    const err = errorDe(() => serializarExperimento(e));
    expect(err.clave).toBe(clave);
    expect(err.esperado.length).toBeGreaterThan(0);
  };

  test('solvation sin solvente', () => {
    const e = base();
    delete e.pasos[0].solvente;
    falla(e, 'pasos[1].solvente');
  });

  test('solvente en un paso que no es solvation', () => {
    const e = base();
    e.pasos[3].solvente = e.pasos[0].solvente;
    falla(e, 'pasos[4].solvente');
  });

  test('lista de pasos con un solo número, repetidos, hacia adelante o con un paso que no es solvation', () => {
    const uno = base();
    uno.pasos[3].entrada = { tipo: 'pasos', numeros: [1] };
    falla(uno, 'pasos[4].entrada.numeros');
    const rep = base();
    rep.pasos[3].entrada = { tipo: 'pasos', numeros: [1, 1] };
    falla(rep, 'pasos[4].entrada.numeros[2]');
    const adelante = base();
    adelante.pasos[3].entrada = { tipo: 'pasos', numeros: [1, 4] };
    falla(adelante, 'pasos[4].entrada.numeros[2]');
    const otra = base();
    otra.pasos[2].herramienta = 'descriptors';
    delete otra.pasos[2].solvente;
    otra.pasos[2].parametros = {};
    falla(otra, 'pasos[4].entrada.numeros[3]');
  });

  test('solvent_order con entrada distinta de una lista de pasos', () => {
    const e = base();
    e.pasos[3].entrada = { tipo: 'muestra' };
    falla(e, 'pasos[4].entrada');
  });

  test('entrada de lista de pasos en otra herramienta', () => {
    const e = base();
    e.pasos[0].herramienta = 'minimize';
    delete e.pasos[0].solvente;
    e.pasos[0].parametros = {};
    e.pasos[0].entrada = { tipo: 'pasos', numeros: [1, 2] };
    falla(e, 'pasos[1].entrada');
  });

  test('paso cancelado con salida, ionización o comparación', () => {
    const conSalida = base();
    conSalida.pasos[1].salida = { nombre: 'x.json', sha256: H3, valores: { rt_ln_gamma: 1 } };
    falla(conSalida, 'pasos[2].salida');
    const conIon = base();
    conIon.pasos[1].ionizacion = { estado: 'sin_grupos', ph: 7.4, cargaEstructura: 0, cargaDeclarada: null, cargaUsada: 0 };
    falla(conIon, 'pasos[2].ionizacion');
    const conComp = base();
    conComp.pasos[1].comparacion = [{ clave: 'rt_ln_gamma', original: 1, nuevo: 1, identico: true }];
    falla(conComp, 'pasos[2].comparacion');
  });

  test('temperatura fuera de solvation o inválida', () => {
    const otra = base();
    otra.pasos[3].parametros = { temperatura: 300 };
    falla(otra, 'pasos[4].parametros.temperatura');
    for (const malo of [0, -1, NaN, Infinity]) {
      const e = base();
      e.pasos[0].parametros = { temperatura: malo, semilla: 42, max_iteraciones: 4000 };
      falla(e, 'pasos[1].parametros.temperatura');
    }
  });
});

describe('método con solvation: lectura e ida y vuelta', () => {
  test('dos solvation y un solvent_order', () => {
    const m = leerMetodo(METODO, 'x.toml');
    expect(m.pasos.map((p) => p.herramienta)).toEqual(['solvation', 'solvation', 'solvent_order']);
    expect(m.pasos[0].solvente).toEqual({ nombre: 'metanol', smiles: 'CO' });
    expect(m.pasos[1].solvente).toEqual({ nombre: 'etanol', smiles: 'CCO' });
    expect(m.pasos[0].parametros).toEqual({ temperatura: 298.15, semilla: 42, max_iteraciones: 4000 });
    expect(m.pasos[2].entrada).toEqual({ tipo: 'pasos', numeros: [1, 2] });
    const texto = serializarMetodo(m);
    expect(leerMetodo(texto, 'x.toml')).toEqual(m);
    expect(serializarMetodo(leerMetodo(texto, 'x.toml'))).toBe(texto);
    expect(texto).toContain('temperatura = 298.15');
  });

  test('un método no lleva la huella del archivo del solvente', () => {
    afirmarError(leerMet(METODO.replace('smiles = "CO"', 'smiles = "CO"\n\n[pasos.solvente.archivo]\nnombre = "m.smi"\nsha256 = "' + H1 + '"')), 'pasos[1].solvente.archivo');
  });

  test('las mismas reglas de lectura', () => {
    afirmarError(leerMet(METODO.replace(/\[pasos\.solvente\]\nnombre = "metanol"\nsmiles = "CO"\n/, '')), 'pasos[1].solvente');
    afirmarError(leerMet(METODO.replace('numeros = [1, 2]', 'numeros = [1]')), 'pasos[3].entrada.numeros');
    afirmarError(leerMet(METODO.replace('numeros = [1, 2]', 'numeros = [1, 1]')), 'pasos[3].entrada.numeros[2]');
    afirmarError(leerMet(METODO.replace('numeros = [1, 2]', 'numeros = [1, 3]')), 'pasos[3].entrada.numeros[2]');
    afirmarError(leerMet(METODO.replace('temperatura = 298.15', 'temperatura = 0')), 'pasos[1].parametros.temperatura');
    afirmarError(leerMet(METODO.replace('tipo = "pasos"\nnumeros = [1, 2]', 'tipo = "muestra"')), 'pasos[3].entrada');
  });

  test('un método escrito con un solvente sin SMILES no se escribe', () => {
    const m = leerMetodo(METODO, 'x.toml');
    m.pasos[0].solvente = { nombre: 'metanol', smiles: '' };
    expect(() => serializarMetodo(m)).toThrow(ErrorDeFormato);
    const n = leerMetodo(METODO, 'x.toml');
    delete n.pasos[1].solvente;
    expect(errorDe(() => serializarMetodo(n)).clave).toBe('pasos[2].solvente');
  });

  test('un método anterior sigue leyéndose igual y no gana claves', () => {
    const viejo = `formato = 1
creado = "2026-12-31T10:00:00.000Z"
tipoMuestra = ["smiles"]

[[pasos]]
herramienta = "geometry_3d"

[pasos.entrada]
tipo = "muestra"

[pasos.parametros]
semilla = 42
max_iteraciones = 4000
`;
    const m = leerMetodo(viejo, 'x.toml');
    expect(serializarMetodo(m)).not.toContain('solvente');
    expect(leerMetodo(serializarMetodo(m), 'x.toml')).toEqual(m);
  });
});

describe('parámetros de solvatación', () => {
  test('temperatura 303.15 (real, no entero) se acepta para solvation y no se redondea', () => {
    expect(parametrosEfectivos({ temperatura: 303.15 }, 'solvation')).toEqual({ semilla: 42, max_iteraciones: 4000, temperatura: 303.15 });
    expect(parametrosEfectivos({ temperatura: 298.15, semilla: 7 }, 'solvation')).toEqual({ semilla: 7, max_iteraciones: 4000, temperatura: 298.15 });
  });

  test('temperatura 0, negativa, NaN, infinita o texto se rechazan nombrándola', () => {
    for (const malo of [0, -1, NaN, Infinity, -Infinity, '303.15', null, true]) {
      expect(() => parametrosEfectivos({ temperatura: malo as never }, 'solvation'), String(malo)).toThrow(/temperatura/);
    }
  });

  test('sin temperatura no la inventa: no hay valor por defecto', () => {
    const p = parametrosEfectivos({ semilla: 3 }, 'solvation');
    expect(p).toEqual({ semilla: 3, max_iteraciones: 4000 });
    expect('temperatura' in p).toBe(false);
    expect('temperatura' in parametrosEfectivos()).toBe(false);
    expect('temperatura' in parametrosEfectivos(undefined, 'solvation')).toBe(false);
  });

  test('temperatura fuera de solvation es un error que la nombra (con o sin herramienta)', () => {
    expect(() => parametrosEfectivos({ temperatura: 303.15 })).toThrow(/temperatura/);
    expect(() => parametrosEfectivos({ temperatura: 303.15 }, 'geometry_3d')).toThrow(/temperatura/);
    expect(() => parametrosEfectivos({ temperatura: 303.15 }, 'solvent_order')).toThrow(/temperatura/);
  });

  test('clavesUsadas', () => {
    expect(clavesUsadas('solvation', 'smiles')).toEqual(['temperatura', 'semilla', 'max_iteraciones']);
    expect(clavesUsadas('solvation', 'mol3d')).toEqual(['temperatura', 'semilla', 'max_iteraciones']);
    expect(clavesUsadas('solvent_order', 'smiles')).toEqual([]);
    expect(clavesUsadas('solvent_order', 'mol3d')).toEqual([]);
  });

  test('parametrosUsados exige la temperatura a solvation y la devuelve con el resto', () => {
    expect(() => parametrosUsados('solvation', 'smiles', parametrosEfectivos({}, 'solvation'))).toThrow(/temperatura/);
    expect(parametrosUsados('solvation', 'smiles', parametrosEfectivos({ temperatura: 303.15 }, 'solvation'))).toEqual({ temperatura: 303.15, semilla: 42, max_iteraciones: 4000 });
    expect(parametrosUsados('solvent_order', 'smiles', parametrosEfectivos({}))).toEqual({});
  });
});

describe('solvent_order corre desde la Tarea 5 (tests/solvatacion-ordenamiento.test.ts); acá, sus rechazos de entrada', () => {
  const smiles: WorkspaceFile = {
    id: 'f1',
    name: 'soluto.smi',
    kind: 'smiles',
    bytes: textToBytes('CCO\n'),
    byteLength: 4,
    sha256: H1,
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: true,
  };

  test.each(['solvent_order'] as const)('ejecutarPaso rechaza «%s» sobre la muestra (sin lista de pasos) nombrándola, sin resultado', async (h) => {
    const e = await ejecutarPaso(h, smiles, { tipo: 'muestra' }, { files: [smiles], parametros: { temperatura: 303.15 } }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect((e as Error).message).toContain(h);
    expect((e as Error).message).toContain('lista de pasos solvation');
  });

  test('una cadena con un solvent_order que ordena un paso que no es solvation se rechaza entera antes de correr nada, con el número de paso', () => {
    const pasos = [
      { herramienta: 'descriptors' as const, entrada: { tipo: 'muestra' as const }, parametros: {} },
      { herramienta: 'solvent_order' as const, entrada: { tipo: 'pasos' as const, numeros: [1, 1] }, parametros: {} },
    ];
    let dicho = '';
    expect(() =>
      verificarCadena(
        pasos,
        'smiles',
        (paso, motivo) => {
          dicho = `${paso}: ${motivo}`;
          return new Error(dicho);
        },
        () => new Error('muestra no admitida')
      )
    ).toThrow(/solvent_order/);
    expect(dicho).toMatch(/^2: .*solvent_order.*sólo ordena pasos solvation \(el paso 1 es descriptors\)/);
  });

  test('tipos admitidos y motores de las dos herramientas', () => {
    expect(tiposAdmitidos('solvation')).toEqual(['smiles']);
    expect(tiposAdmitidos('solvent_order')).toEqual([]);
    expect(tiposAdmitidos('minimize')).toEqual(['mol3d', 'smiles']);
    expect(MOTORES_POR_HERRAMIENTA.solvation).toEqual([MOTORES.openchemlib, MOTORES.occjs]);
    expect(MOTORES_POR_HERRAMIENTA.solvent_order).toEqual([]);
  });
});

describe('tipos de archivo nuevos', () => {
  test('son vigentes en la campaña', () => {
    expect(KINDS_VIGENTES.has('solvation')).toBe(true);
    expect(KINDS_VIGENTES.has('solvent_order')).toBe(true);
  });

  test('inferFileKind los reconoce por su contenido JSON; un .json sin esas claves sigue siendo raw', () => {
    expect(inferFileKind('soluto_solvatacion_metanol.json', '{"rt_ln_gamma": -1.5, "residual": 1}')).toBe('solvation');
    expect(inferFileKind('soluto_ordenamiento.json', '{"ordenamiento": [], "rt_ln_gamma": 1}')).toBe('solvent_order');
    expect(inferFileKind('otro.json', '{"a": 1}')).toBe('raw');
    expect(inferFileKind('etanol_electronica.json', '{"homoEv": 1}')).toBe('electronic');
  });

  test('el auditor rechaza un JSON de solvatación con bloque de harness incompleto y no acepta uno sin bloque', () => {
    const sinBloque = auditFileContent('a.json', 'solvation', textToBytes('{"rt_ln_gamma": -1.5}\n'));
    expect(sinBloque.verdict).toBe('no_verificable');
    const incompleto = auditFileContent('a.json', 'solvation', textToBytes('{"rt_ln_gamma": -1.5, "harness": {"criterios": {"archivo": "c.toml", "sha256": "x"}, "veredictos": []}}\n'));
    expect(incompleto.verdict).toBe('rechaza');
    expect(incompleto.discrepancies.length).toBeGreaterThan(0);
    expect(auditFileContent('o.json', 'solvent_order', textToBytes('{"ordenamiento": []}\n')).verdict).toBe('no_verificable');
    const ordIncompleto = auditFileContent('o.json', 'solvent_order', textToBytes('{"ordenamiento": [], "harness": {"criterios": {"archivo": "c.toml", "sha256": "x"}, "veredictos": []}}\n'));
    expect(ordIncompleto.verdict).toBe('rechaza');
  });
});

describe('archivos escritos antes de la rama: ida y vuelta de texto exacto', () => {
  const dir = join(import.meta.dirname, 'fixtures', 'formato-anterior');

  test('un experimento anterior se lee y se vuelve a escribir idéntico, byte a byte', () => {
    const texto = readFileSync(join(dir, 'etanol.experimento.toml'), 'utf8');
    const e = leerExperimento(texto, 'etanol.experimento.toml');
    expect(e.pasos.map((p) => p.estado)).toEqual(['ok', 'bloqueado', 'no_corrido']);
    expect(e.pasos[0].comparacion?.length).toBe(2);
    expect(serializarExperimento(e)).toBe(texto);
  });

  test('un método anterior se lee y se vuelve a escribir idéntico, byte a byte', () => {
    const texto = readFileSync(join(dir, 'etanol.metodo.toml'), 'utf8');
    const m = leerMetodo(texto, 'etanol.metodo.toml');
    expect(m.pasos.length).toBe(3);
    expect(serializarMetodo(m)).toBe(texto);
  });
});

describe('solvation ok exige su temperatura; parámetros con undefined', () => {
  test('lectura: un paso solvation ok sin temperatura es error con la clave indexada', () => {
    afirmarError(leerExp(EXPERIMENTO.replace('temperatura = 303.15\n', '')), 'pasos[1].parametros.temperatura');
  });

  test('un método sin temperatura se lee (lo exige la verificación de claves exactas de la cadena)', () => {
    expect(leerMetodo(METODO.replace(/temperatura = [0-9.]+\n/g, ''), 'x.toml').pasos[0].parametros).toEqual({ semilla: 42, max_iteraciones: 4000 });
  });

  test('escritura: un paso solvation ok sin temperatura no se escribe', () => {
    const e = leerExperimento(EXPERIMENTO, 'x.toml');
    e.pasos[0].parametros = { semilla: 42, max_iteraciones: 4000 };
    const err = errorDe(() => serializarExperimento(e));
    expect(err.clave).toBe('pasos[1].parametros.temperatura');
    expect(err.esperado.length).toBeGreaterThan(0);
    // el cancelado (paso 2) sin temperatura sí se escribe
    const c = leerExperimento(EXPERIMENTO, 'x.toml');
    c.pasos[1].parametros = { semilla: 42, max_iteraciones: 4000 };
    expect(() => serializarExperimento(c)).not.toThrow();
  });

  test('parametrosEfectivos: temperatura undefined cuenta como no pedida, en cualquier herramienta', () => {
    expect(parametrosEfectivos({ temperatura: undefined }, 'geometry_3d')).toEqual({ semilla: 42, max_iteraciones: 4000 });
    expect(parametrosEfectivos({ temperatura: undefined })).toEqual({ semilla: 42, max_iteraciones: 4000 });
    expect('temperatura' in parametrosEfectivos({ temperatura: undefined }, 'solvation')).toBe(false);
  });
});
