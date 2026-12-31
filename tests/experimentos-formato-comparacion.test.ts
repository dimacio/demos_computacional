import { describe, expect, test } from 'vitest';
import { ErrorDeFormato, leerExperimento, serializarExperimento } from '../src/lib/experimentos/formato';

// Una entrada de `comparacion` puede tener un solo lado (el valor falta en la
// repetición o sólo está en ella). Estructuras y TOML escritos a mano.

function toml(comparacion: string): string {
  return `formato = 1
creado = "2026-12-31T12:00:00.000Z"

[muestra]
nombre = "etanol.smi"
sha256 = "${'a'.repeat(64)}"
tipo = "smiles"

[origen]
tipo = "repeticion"
[origen.de]
nombre = "etanol.experimento.toml"
sha256 = "${'b'.repeat(64)}"

[[pasos]]
herramienta = "descriptors"
estado = "ok"
fecha = "2026-12-31T12:00:00.000Z"
veredictos = []
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
[pasos.entradaArchivo]
nombre = "etanol.smi"
sha256 = "${'a'.repeat(64)}"
[[pasos.motores]]
nombre = "openchemlib"
version = "1.0.0"
[pasos.criterios]
nombre = "criterios.toml"
sha256 = "${'c'.repeat(64)}"
[pasos.salida]
nombre = "etanol_descriptores_rep1.json"
sha256 = "${'d'.repeat(64)}"
[pasos.salida.valores]
a = 1.5
${comparacion}`;
}
const entrada = (cuerpo: string) => `[[pasos.comparacion]]\n${cuerpo}\n`;

function error(texto: string): ErrorDeFormato {
  try {
    leerExperimento(texto, 'x.toml');
  } catch (e) {
    expect(e).toBeInstanceOf(ErrorDeFormato);
    return e as ErrorDeFormato;
  }
  throw new Error('no falló');
}

describe('comparacion con un solo lado', () => {
  test('sólo original o sólo nuevo, con identico = false: se lee y se escribe igual', () => {
    const t = toml(entrada('clave = "a"\noriginal = 1.5\nidentico = false') + entrada('clave = "b"\nnuevo = 2.5\nidentico = false'));
    const e = leerExperimento(t, 'x.toml');
    expect(e.pasos[0].comparacion).toEqual([
      { clave: 'a', original: 1.5, identico: false },
      { clave: 'b', nuevo: 2.5, identico: false },
    ]);
    const otra = leerExperimento(serializarExperimento(e), 'x.toml');
    expect(otra).toEqual(e);
    expect(serializarExperimento(e)).not.toContain('NaN');
  });

  test('un solo lado con identico = true: error que nombra la clave', () => {
    const e = error(toml(entrada('clave = "a"\noriginal = 1.5\nidentico = true')));
    expect(e.clave).toBe('pasos[1].comparacion[1].identico');
    expect(e.esperado).toContain('false');
  });

  test('ningún lado: error que nombra la entrada', () => {
    const e = error(toml(entrada('clave = "a"\nidentico = false')));
    expect(e.clave).toBe('pasos[1].comparacion[1]');
    expect(e.esperado).toContain('original');
  });

  test('los dos lados con identico inconsistente: error (no puede declararse idéntico lo que difiere, ni al revés)', () => {
    expect(error(toml(entrada('clave = "a"\noriginal = 1\nnuevo = 2\nidentico = true'))).clave).toBe('pasos[1].comparacion[1].identico');
    expect(error(toml(entrada('clave = "a"\noriginal = 1.5\nnuevo = 1.5\nidentico = false'))).clave).toBe('pasos[1].comparacion[1].identico');
  });

  test('escribir una entrada inconsistente falla igual que leerla', () => {
    const e = leerExperimento(toml(entrada('clave = "a"\noriginal = 1\nnuevo = 2\nidentico = false')), 'x.toml');
    for (const mala of [
      { clave: 'a', original: 1, nuevo: 2, identico: true },
      { clave: 'a', original: 1, identico: true },
      { clave: 'a', identico: false },
      { clave: 'a', original: 1, nuevo: 1, identico: false },
    ]) {
      const x = structuredClone(e);
      x.pasos[0].comparacion = [mala];
      expect(() => serializarExperimento(x), JSON.stringify(mala)).toThrow(ErrorDeFormato);
    }
  });
});
