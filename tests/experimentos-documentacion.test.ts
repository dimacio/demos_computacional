import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { HELP_TOPICS, buildHelpPlainTextForRag } from '../src/data/helpManual';

// Lo que el manual y el README dicen de experimentos y métodos. Cada frase exigida
// acá se contrastó antes contra el código que la hace cierta (diseño y plan de
// `docs/superpowers/`, y los archivos de `src/lib/experimentos/`); este test sólo
// impide que desaparezca o se contradiga.
// El texto del manual sale de la misma función que lee el chat (RAG).

const RAIZ = join(import.meta.dirname, '..');
const readme = readFileSync(join(RAIZ, 'README.md'), 'utf8');
const plano = (t: string) => t.replace(/\s+/g, ' ');

function temaExperimentos(): string {
  const t = HELP_TOPICS.find((x) => x.id === 'experimentos');
  expect(t, 'tema «experimentos» del manual').toBeDefined();
  const partes = [t!.title, t!.summary];
  for (const b of t!.blocks) {
    if (b.text) partes.push(b.text);
    if (b.items) partes.push(...b.items);
    if (b.rows) partes.push(...b.rows.map((r) => r.join(' | ')));
  }
  return plano(partes.join('\n'));
}

describe('manual: experimentos y métodos', () => {
  test('explica grabar, repetir, R1, comparar, guardar como método y aplicar', () => {
    const t = temaExperimentos();
    for (const p of ['se graba solo', 'Repetir', 'R1', 'Guardar como método', 'Aplicar a…', 'idéntico', 'difiere']) {
      expect(t, p).toContain(p);
    }
  });

  test('(a) la comparación: idéntico o difiere con los dos valores, un valor que falta difiere («ausente»), sin tolerancia', () => {
    const t = temaExperimentos();
    expect(t).toMatch(/no usa ninguna tolerancia/);
    expect(t).toMatch(/los dos valores/);
    expect(t).toMatch(/falta de un lado cuenta como «difiere» y se muestra «ausente»/);
  });

  test('(b) R1 compara criterios, motores con versión, muestra y la declaración de ionización, no su fecha, y el origen', () => {
    const t = temaExperimentos();
    expect(t).toMatch(/SHA-256 del archivo de criterios/);
    expect(t).toMatch(/nombre y versión de cada motor/);
    expect(t).toMatch(/SHA-256 de la muestra/);
    expect(t).toMatch(/declaración de ionización de la muestra, no la fecha en que se hizo/);
    expect(t).toMatch(/si la app escribió el experimento/);
  });

  test('(c) «escrito por esta app» no es una firma: lista de huellas, qué detecta, qué no, y el caso de los bytes restaurados', () => {
    const t = temaExperimentos();
    expect(t).toMatch(/no es una firma/);
    expect(t).toMatch(/lista de SHA-256 que guarda la campaña/);
    expect(t).toMatch(/detecta ediciones a mano y archivos de otra campaña/);
    expect(t).toMatch(/quien edite el archivo de la campaña exportada puede falsificarla/);
    expect(t).toMatch(/restaurado a mano a los bytes exactos de una versión anterior que escribió la app cuenta como escrito por la app/);
  });

  test('(d) un experimento que la app no escribió no se continúa: los pasos nuevos van a otro archivo', () => {
    expect(temaExperimentos()).toMatch(/no se continúa[^.]*los pasos nuevos van a otro archivo/);
  });

  test('(e) un método no lleva ionización; aplicarlo pide la declaración por S1; S1 bloquea sin números lo que bloquea por diseño', () => {
    const t = temaExperimentos();
    expect(t).toMatch(/Un método nunca lleva declaración de ionización/);
    expect(t).toMatch(/ventana de S1 de siempre/);
    expect(t).toMatch(/se graban como bloqueados, sin números/);
  });

  test('(f) un método admite sólo los tipos de muestra para los que sus parámetros son exactamente los que usa el motor', () => {
    const t = temaExperimentos();
    expect(t).toMatch(/sólo admite los tipos de muestra para los que los parámetros escritos son exactamente los que el motor usa/);
    expect(t).toMatch(/Un parámetro de más o de menos es un error antes de correr nada/);
  });

  test('(g) electronic arma su propia geometría desde el SMILES con la semilla registrada', () => {
    expect(temaExperimentos()).toMatch(/«electronic»[^.]*arma su propia geometría desde el SMILES con la semilla registrada y no usa la geometría minimizada de un paso anterior/);
  });

  test('(h) límites: sin cancelar una repetición, el chat no repite ni aplica (impuesto por código), salidas viejas sin experimento', () => {
    const t = temaExperimentos();
    expect(t).toMatch(/Una repetición en curso no se puede cancelar/);
    expect(t).toMatch(/El chat no repite experimentos ni aplica métodos: lo impone el código, porque no existe ninguna función del modelo que lo haga/);
    expect(t).toMatch(/Las salidas calculadas antes de este cambio no tienen experimento/);
  });

  test('el manual completo nombra R1 en la tabla de reglas y en el glosario, y los tres términos', () => {
    const m = plano(buildHelpPlainTextForRag());
    expect(m).toMatch(/\[6\. Glosario mínimo\] Términos clave en una línea/);
    const glosario = m.slice(m.indexOf('[6. Glosario mínimo]'));
    for (const termino of ['Experimento |', 'Método |', 'R1 |']) expect(glosario, termino).toContain(termino);
  });
});

describe('README: experimentos y métodos', () => {
  test('R1 figura entre las reglas, con su estado y sin decir que el chat repite o aplica', () => {
    const fila = readme.split('\n').find((l) => l.startsWith('| R1 |'));
    expect(fila, 'fila de R1 en la tabla de reglas').toBeDefined();
    expect(fila).toContain('**Activa**');
    expect(fila).toContain('src/lib/experimentos/repeticion.ts');
    expect(plano(readme)).toMatch(/el chat no repite experimentos ni aplica métodos/);
    expect(plano(readme)).not.toMatch(/el chat (puede|sabe) (repetir|aplicar)/i);
  });

  test('dice que la marca «escrito por esta app» no es una firma y que no hay tolerancia', () => {
    const r = plano(readme);
    expect(r).toMatch(/no es una firma/);
    expect(r).toMatch(/sin tolerancia/);
  });

  test('distingue lo que impone el código de lo que se le exige al modelo', () => {
    const r = plano(readme);
    expect(r).toMatch(/lo impone el código/);
  });
});

// Ronda 1 de correcciones: cada frase se acotó a lo que el código hace de verdad.
describe('alcance exacto de lo que se afirma', () => {
  const manual = () => temaExperimentos();
  const rd = plano(readme);

  test('I1: la comparación existe sólo para pasos que corrieron con números de los dos lados; un paso detenido muestra «—» y no cuenta', () => {
    for (const t of [manual(), rd]) {
      expect(t).toMatch(/sólo existe para los pasos que corrieron con números de los dos lados/);
      expect(t).toMatch(/un paso detenido o bloqueado muestra «—», sin comparación y sin contarse/i);
      expect(t).not.toMatch(/la repetición no lo produjo/);
    }
    expect(manual()).toMatch(/dentro de un paso comparado, un valor que falta de un lado cuenta como «difiere» y se muestra «ausente»/);
    expect(rd).toMatch(/dentro de un paso comparado, un valor que falta de un lado cuenta como «difiere» y se muestra «ausente»/);
  });

  test('I2: «idéntico» es a la precisión con que la app guarda cada valor', () => {
    for (const t of [manual(), rd]) {
      expect(t).toMatch(/«idéntico» quiere decir idéntico a la precisión con que la app guarda cada valor \(redondeado a entre 2 y 8 decimales según la clave\)/i);
      expect(t).toMatch(/una diferencia menor no se ve/);
    }
  });

  test('M1: la frase de los bytes restaurados dice cuándo vale', () => {
    expect(manual()).toMatch(/si el archivo conserva origen «generado», por ejemplo editando el JSON de la campaña exportada; un archivo vuelto a subir figura como subido y no cuenta/);
    expect(rd).toMatch(/si el archivo conserva origen «generado», por ejemplo editando el JSON de la campaña exportada; un archivo vuelto a subir figura como subido y no cuenta/);
  });

  test('M2: si grabar un paso falla, el cálculo se hace, el paso no queda en el experimento y hay un AVISO', () => {
    expect(manual()).toMatch(/Si no se puede grabar un paso que terminó con resultado, el cálculo se hizo igual: su salida queda en el árbol, el paso no queda en el experimento y la app muestra un «AVISO»/);
    expect(manual()).toMatch(/Si lo que no se puede grabar es un intento bloqueado, no se calculó nada/);
    expect(manual()).not.toMatch(/Si no se puede grabar un paso, el cálculo se hizo igual/);
  });

  test('M3: la ventana de S1 se abre una vez por intento', () => {
    expect(manual()).toMatch(/una vez por intento de aplicar/);
    expect(manual()).not.toMatch(/de siempre, una vez, antes/);
  });

  test('R1: ionización sólo si algún paso la registró (contra el primero) y qué es «motor sin registrar»', () => {
    expect(manual()).toMatch(/la declaración de ionización de la muestra, no la fecha en que se hizo, sólo si algún paso registró ionización y contra el primero que la registró \(un experimento de sólo descriptores no la compara\)/);
    expect(manual()).toMatch(/«motor sin registrar» es un paso cuya lista de motores está vacía/);
  });

  test('restos: R1 en el comentario de interlocks.ts y sin versión de occjs escrita a mano en el README', () => {
    expect(readFileSync(join(RAIZ, 'src', 'lib', 'interlocks.ts'), 'utf8')).toMatch(/Activos: S1, S2, S3 y R1/);
    expect(readme).not.toMatch(/occjs 0\.9\.7/);
  });
});

// Revisión final: frases contrastadas contra registro.ts (F2) y storage.ts (importar trae la lista de huellas).
describe('revisión final: de dónde sale la entrada y qué detecta la lista de huellas', () => {
  const rd = plano(readme);

  test('F2: un archivo que ningún paso grabado produjo empieza su propio experimento como muestra', () => {
    expect(temaExperimentos()).toMatch(/Un archivo que ningún paso grabado produjo[^.]*no se registra como si viniera de la muestra: un paso sobre él empieza su propio experimento, en el que ese archivo es la muestra/);
    expect(rd).toMatch(/Un archivo que ningún paso grabado produjo[^.]*no se registra como si viniera de la muestra: un paso sobre él empieza su propio experimento, con ese archivo como muestra/);
  });

  test('la lista de huellas detecta archivos de otra campaña subidos de a uno; una campaña importada trae la suya', () => {
    for (const t of [temaExperimentos(), rd]) {
      expect(t).toMatch(/archivos de otra campaña subidos de a uno/);
      expect(t).toMatch(/una campaña importada entera trae su propia lista de huellas, y sus experimentos cuentan como escritos por la app/);
    }
  });
});
