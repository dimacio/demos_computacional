import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Molecule } from 'openchemlib';
import { describe, expect, test } from 'vitest';
import {
  CONJUNTOS,
  ErrorDeReferencia,
  leerConjunto,
  smilesCanonico,
  SOLVENTES_DE_LISTA,
} from '../src/lib/solvatacion/referencia';

// Los valores esperados están escritos a mano desde los PDF de las fuentes, con
// la página del PDF de donde salen. No se calculan con el módulo que se testea.
//   Granberg y Rasmuson 1999, J. Chem. Eng. Data 44, 1391 (DOI 10.1021/je990124v).
//   Acree 2013, J. Phys. Chem. Ref. Data 42, 013105 (DOI 10.1063/1.4775402).

const RAIZ = join(import.meta.dirname, '..');

function conjunto(id: string) {
  const c = CONJUNTOS.find((x) => x.id === id);
  if (!c) throw new Error(`falta el conjunto ${id}`);
  return c;
}

function valorDe(id: string, solvente: string): number | undefined {
  return conjunto(id).filas.find((f) => f.solvente === solvente)?.valor;
}

// Un conjunto completo y válido, armado a mano, para ir quitándole campos.
function conjuntoValido(): Record<string, unknown> {
  return {
    id: 'paracetamol-granberg1999',
    soluto: { nombre: 'paracetamol', smiles: 'CC(=O)Nc1ccc(O)cc1' },
    magnitud: 'g_por_kg_solvente',
    unidad: 'g de paracetamol por kg de solvente',
    temperaturaK: 303.15,
    formaSolida: 'no informada por la fuente',
    fuente: { cita: 'Granberg y Rasmuson 1999', doi: '10.1021/je990124v', tabla: 'Table 1' },
    filas: [
      { solvente: 'ethanol', smiles: 'CCO', valor: 232.75 },
      { solvente: 'methanol', smiles: 'CO', valor: 371.61 },
    ],
  };
}

function sin(campo: string): Record<string, unknown> {
  const c = conjuntoValido();
  const [a, b] = campo.split('.');
  if (b) delete (c[a] as Record<string, unknown>)[b];
  else delete c[a];
  return c;
}

describe('leerConjunto (S8: rechaza lo incompleto)', () => {
  test('acepta un conjunto completo', () => {
    expect(leerConjunto(conjuntoValido()).filas).toHaveLength(2);
  });

  test.each(['fuente.doi', 'fuente.tabla', 'temperaturaK', 'unidad', 'formaSolida'])(
    'sin %s: ErrorDeReferencia que nombra el campo',
    (campo) => {
      let error: unknown;
      try {
        leerConjunto(sin(campo));
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ErrorDeReferencia);
      expect((error as ErrorDeReferencia).campo).toBe(campo);
      expect((error as ErrorDeReferencia).conjunto).toBe('paracetamol-granberg1999');
      expect((error as ErrorDeReferencia).message).toContain(campo);
    },
  );

  test('una fila sin smiles se rechaza nombrando la fila', () => {
    const c = conjuntoValido();
    (c.filas as Record<string, unknown>[])[1] = { solvente: 'methanol', valor: 371.61 };
    expect(() => leerConjunto(c)).toThrowError(ErrorDeReferencia);
    expect(() => leerConjunto(c)).toThrowError(/filas\[1\]\.smiles/);
  });

  test.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['0', 0],
    ['negativo', -1],
    ['texto', '232.75'],
  ])('una fila con valor %s se rechaza', (_nombre, valor) => {
    const c = conjuntoValido();
    (c.filas as Record<string, unknown>[])[0] = { solvente: 'ethanol', smiles: 'CCO', valor };
    expect(() => leerConjunto(c)).toThrowError(/filas\[0\]\.valor/);
  });

  test('un campo de texto vacío cuenta como faltante', () => {
    const c = conjuntoValido();
    (c.fuente as Record<string, unknown>).doi = '  ';
    expect(() => leerConjunto(c)).toThrowError(/fuente\.doi/);
  });

  test('un campo `excluidos` mal formado se rechaza; bien formado se conserva', () => {
    const mal = conjuntoValido();
    mal.excluidos = [{ solvente: 'x' }];
    expect(() => leerConjunto(mal)).toThrowError(/excluidos\[0\]\.motivo/);
    const bien = conjuntoValido();
    bien.excluidos = [{ solvente: 'x', motivo: 'y' }];
    expect(leerConjunto(bien).excluidos).toEqual([{ solvente: 'x', motivo: 'y' }]);
  });

  test.each([
    ['en el nivel superior', (c: Record<string, unknown>) => { c.extra = 1; }, 'extra'],
    ['en soluto', (c: Record<string, unknown>) => { (c.soluto as Record<string, unknown>).cas = 'x'; }, 'soluto.cas'],
    ['en fuente', (c: Record<string, unknown>) => { (c.fuente as Record<string, unknown>).url = 'x'; }, 'fuente.url'],
    ['en una fila', (c: Record<string, unknown>) => { (c.filas as Record<string, unknown>[])[1].peso = 1; }, 'filas[1].peso'],
    ['en un excluido', (c: Record<string, unknown>) => { c.excluidos = [{ solvente: 'x', motivo: 'y', otro: 1 }]; }, 'excluidos[0].otro'],
  ])('clave desconocida %s: ErrorDeReferencia con conjunto y clave', (_n, mutar, campo) => {
    const c = conjuntoValido();
    mutar(c);
    let error: unknown;
    try {
      leerConjunto(c);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ErrorDeReferencia);
    expect((error as ErrorDeReferencia).conjunto).toBe('paracetamol-granberg1999');
    expect((error as ErrorDeReferencia).campo).toBe(campo);
  });

  test('un SMILES ilegible en el soluto o en una fila nombra conjunto y campo', () => {
    const a = conjuntoValido();
    (a.filas as Record<string, unknown>[])[1].smiles = 'CQqC';
    let error: unknown;
    try {
      leerConjunto(a);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ErrorDeReferencia);
    expect((error as ErrorDeReferencia).conjunto).toBe('paracetamol-granberg1999');
    expect((error as ErrorDeReferencia).campo).toBe('filas[1].smiles');
    const b = conjuntoValido();
    (b.soluto as Record<string, unknown>).smiles = 'CQqC';
    expect(() => leerConjunto(b)).toThrowError(/soluto\.smiles/);
  });

  test('un dato que no es objeto se rechaza', () => {
    expect(() => leerConjunto(null)).toThrowError(ErrorDeReferencia);
  });
});

describe('CONJUNTOS: datos empaquetados', () => {
  test('dos conjuntos: paracetamol con 26 filas y antraceno con 22', () => {
    expect(CONJUNTOS.map((c) => [c.id, c.filas.length])).toEqual([
      ['paracetamol-granberg1999', 26],
      ['antraceno-acree2013', 22],
    ]);
  });

  test('paracetamol (Granberg y Rasmuson 1999, Tabla 1, PDF pág. 2 = pág. 1392 de la revista, 30 °C)', () => {
    const c = conjunto('paracetamol-granberg1999');
    expect(c.magnitud).toBe('g_por_kg_solvente');
    expect(c.temperaturaK).toBe(303.15);
    expect(c.fuente.doi).toBe('10.1021/je990124v');
    // Cinco valores de la columna CS (g de paracetamol / kg de solvente), PDF pág. 2.
    expect(valorDe(c.id, 'water')).toBe(17.39);
    expect(valorDe(c.id, 'methanol')).toBe(371.61);
    expect(valorDe(c.id, 'diethylamine')).toBe(1316.9);
    expect(valorDe(c.id, 'dichloromethane')).toBe(0.32);
    expect(valorDe(c.id, 'dimethyl sulfoxide')).toBe(1132.56);
  });

  test('antraceno (Acree 2013, x1 a 298.15 K)', () => {
    const c = conjunto('antraceno-acree2013');
    expect(c.magnitud).toBe('fraccion_molar');
    expect(c.temperaturaK).toBe(298.15);
    expect(c.fuente.doi).toBe('10.1063/1.4775402');
    // Cinco valores de x1, con la página del PDF (= página de la revista + 1).
    expect(valorDe(c.id, 'nonane')).toBe(0.002085); // PDF pág. 30 (013105-29)
    expect(valorDe(c.id, '1,2-dimethylbenzene')).toBe(0.008458); // PDF pág. 32 (013105-31)
    expect(valorDe(c.id, 'dichloromethane')).toBe(0.009387); // PDF pág. 35 (013105-34)
    expect(valorDe(c.id, 'ethanol')).toBe(0.00046); // PDF pág. 38 (013105-37), Roy et al. 1999
    expect(valorDe(c.id, 'N,N-dimethylacetamide')).toBe(0.01267); // PDF pág. 47 (013105-46)
  });

  test('las filas con aclaración de la fuente llevan `nota`', () => {
    const c = conjunto('antraceno-acree2013');
    const nota = (s: string) => c.filas.find((f) => f.solvente === s)?.nota ?? '';
    expect(nota('2,2,4-trimethylpentane')).toContain('298.2 K');
    expect(nota('2,2,4-trimethylpentane')).toContain('Shayanfar');
    expect(nota('dichloromethane')).toContain('0.9061');
  });

  test('el éter diisopropílico no entró: ninguna fila lo tiene y `excluidos` lo nombra', () => {
    const c = conjunto('antraceno-acree2013');
    const nombres = c.filas.map((f) => f.solvente);
    expect(nombres.some((n) => n.includes('oxybispropane'))).toBe(false);
    expect(c.excluidos?.map((e) => e.solvente)).toEqual(["2,2'-oxybispropane"]);
    expect(c.excluidos?.[0].motivo).toContain('no verificada');
  });

  test('forma sólida y tabla: nada inventado; lo no informado se dice literal', () => {
    for (const c of CONJUNTOS) {
      expect(c.formaSolida).toBe('no informada por la fuente');
      expect(c.fuente.tabla.length).toBeGreaterThan(10);
      expect(c.unidad.length).toBeGreaterThan(3);
    }
    expect(conjunto('paracetamol-granberg1999').fuente.tabla).toContain('Table 1');
  });
});

describe('smilesCanonico', () => {
  test('dos escrituras equivalentes dan el mismo SMILES', () => {
    expect(smilesCanonico('OCC')).toBe(smilesCanonico('CCO'));
    expect(smilesCanonico('[H]C(Cl)(Cl)Cl')).toBe(smilesCanonico('ClC(Cl)Cl'));
    expect(smilesCanonico('[H]O[H]')).toBe(smilesCanonico('O'));
  });

  test('moléculas distintas dan SMILES distintos', () => {
    expect(smilesCanonico('CCO')).not.toBe(smilesCanonico('CO'));
  });

  test('un SMILES ilegible falla nombrándolo', () => {
    expect(() => smilesCanonico('CQqC')).toThrowError(/CQqC/);
  });

  test('ningún conjunto tiene dos filas con el mismo SMILES canónico', () => {
    for (const c of CONJUNTOS) {
      const vistos = c.filas.map((f) => smilesCanonico(f.smiles));
      expect(new Set(vistos).size, c.id).toBe(vistos.length);
    }
  });
});

describe('solutos de CONJUNTOS', () => {
  const doc = readFileSync(join(RAIZ, 'docs/validacion/solventes-referencia.md'), 'utf8');
  const smilesDelDoc = new Set([...doc.matchAll(/^\| [^|]+ \| `([^`]+)` \|/gm)].map((m) => m[1]));

  test('cada soluto figura en el documento y es una molécula neutra de un solo fragmento', () => {
    for (const c of CONJUNTOS) {
      expect(smilesDelDoc.has(c.soluto.smiles), c.id).toBe(true);
      const mol = Molecule.fromSmiles(c.soluto.smiles);
      expect(mol.getFragments().length, c.id).toBe(1);
      for (let i = 0; i < mol.getAllAtoms(); i++) expect(mol.getAtomCharge(i), c.id).toBe(0);
    }
  });
});

describe('SOLVENTES_DE_LISTA', () => {
  const doc = readFileSync(join(RAIZ, 'docs/validacion/solventes-referencia.md'), 'utf8');
  const smilesDelDoc = new Set([...doc.matchAll(/^\| [^|]+ \| `([^`]+)` \|/gm)].map((m) => m[1]));
  const canonicosDelDoc = new Set([...smilesDelDoc].map((s) => smilesCanonico(s)));

  test('cada SMILES es una molécula neutra de un solo fragmento', () => {
    expect(SOLVENTES_DE_LISTA.length).toBeGreaterThan(0);
    for (const s of SOLVENTES_DE_LISTA) {
      const mol = Molecule.fromSmiles(s.smiles);
      expect(mol.getFragments().length, s.nombre).toBe(1);
      for (let i = 0; i < mol.getAllAtoms(); i++) {
        expect(mol.getAtomCharge(i), s.nombre).toBe(0);
      }
    }
  });

  test('cada SMILES figura en docs/validacion/solventes-referencia.md', () => {
    expect(smilesDelDoc.size).toBeGreaterThan(40);
    for (const s of SOLVENTES_DE_LISTA) {
      expect(smilesDelDoc.has(s.smiles), s.nombre).toBe(true);
      expect(canonicosDelDoc.has(smilesCanonico(s.smiles)), s.nombre).toBe(true);
    }
  });

  test('la lista es la unión por SMILES canónico: ninguno repetido y ninguno perdido', () => {
    const canonicos = SOLVENTES_DE_LISTA.map((s) => smilesCanonico(s.smiles));
    expect(new Set(canonicos).size).toBe(canonicos.length);
    const deConjuntos = new Set(
      CONJUNTOS.flatMap((c) => c.filas.map((f) => smilesCanonico(f.smiles))),
    );
    expect(new Set(canonicos)).toEqual(deConjuntos);
  });

  test('cada solvente nombra los conjuntos donde aparece', () => {
    const etanol = SOLVENTES_DE_LISTA.find((s) => smilesCanonico(s.smiles) === smilesCanonico('OCC'));
    expect(etanol?.conjuntos.sort()).toEqual(['antraceno-acree2013', 'paracetamol-granberg1999']);
    const dioxano = SOLVENTES_DE_LISTA.find((s) => s.nombre === '1,4-dioxane');
    expect(dioxano?.conjuntos).toEqual(['paracetamol-granberg1999']);
    const nonano = SOLVENTES_DE_LISTA.find((s) => s.nombre === 'nonane');
    expect(nonano?.conjuntos).toEqual(['antraceno-acree2013']);
  });
});

describe('src/data/referencia/: nada entra sin procedencia', () => {
  // Este test sostiene la excepción de etiquetas.test.ts para el SMILES de
  // paracetamol en ese directorio: todo archivo ahí tiene que ser un conjunto
  // con cita, DOI, tabla, temperatura, unidad y forma sólida.
  const dir = join(RAIZ, 'src/data/referencia');
  const enDisco = readdirSync(dir).sort();

  test('todo archivo del directorio es un .json que leerConjunto acepta', () => {
    expect(enDisco.length).toBeGreaterThan(0);
    for (const nombre of enDisco) {
      expect(nombre.endsWith('.json'), nombre).toBe(true);
      expect(() => leerConjunto(JSON.parse(readFileSync(join(dir, nombre), 'utf8'))), nombre).not.toThrow();
    }
  });

  test('cada archivo termina en salto de línea', () => {
    for (const nombre of enDisco) {
      expect(readFileSync(join(dir, nombre), 'utf8').endsWith('\n'), nombre).toBe(true);
    }
  });

  test('los archivos en disco son exactamente los de CONJUNTOS', () => {
    expect(enDisco).toEqual(CONJUNTOS.map((c) => `${c.id}.json`).sort());
  });
});
