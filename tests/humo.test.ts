import { describe, expect, it } from 'vitest';
import { computeSha256, textToBytes } from '../src/lib/provenance';

describe('humo: el corredor ve el código de la app', () => {
  it('SHA-256 de "abc" coincide con el vector estándar', async () => {
    // Fuente externa: FIPS 180-2, Apéndice B.1 (SHA-256 de "abc").
    const esperado = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    expect(await computeSha256(textToBytes('abc'))).toBe(esperado);
  });
});
