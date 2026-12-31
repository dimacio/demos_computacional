import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { RepeticionR1Modal } from '../src/components/InterlockModals';
import { FileInspector } from '../src/components/FileInspector';
import { buildHelpPlainTextForRag } from '../src/data/helpManual';
import { leerExperimento, type DiferenciaR1 } from '../src/lib/experimentos/formato';
import { contarQueDifieren } from '../src/lib/experimentos/repeticion';
import { INTERLOCKS_ACTIVOS } from '../src/lib/reglasActivas';
import { textToBytes } from '../src/lib/provenance';
import type { WorkspaceFile } from '../src/types/workspace';

// El visor 3D (3Dmol) necesita `window`; el inspector de un experimento no lo usa.
vi.mock('../src/components/Molecular3DViewer', () => ({ Molecular3DViewer: () => null }));

// R1 en la interfaz: la regla figura donde figuran las demás, la ventana lista cada
// diferencia con sus dos valores, y el chat no puede repetir ni aplicar.

const RAIZ = join(__dirname, '..');
const leer = (...ruta: string[]) => readFileSync(join(RAIZ, ...ruta), 'utf8');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
function archivoDe(id: string, name: string, kind: WorkspaceFile['kind'], texto: string): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id, name, kind, bytes, byteLength: bytes.byteLength, sha256: sha(bytes), createdAt: '2026-12-31T12:00:00.000Z', version: 1,
    origin: { type: 'uploaded', parentFileIds: [] }, audit: { verdict: 'acepta', findings: [], discrepancies: [] }, selectedForContext: false,
  };
}
const ESPECTRO: DiferenciaR1[] = [
  { que: 'criterios', registrado: 'criterios.toml (SHA-256 aaaa)', vigente: 'criterios.toml (SHA-256 bbbb)' },
  { que: 'motor', paso: 2, registrado: 'openchemlib@0.0.1', vigente: 'openchemlib@9.9.9' },
];

describe('R1 en las reglas activas', () => {
  test('INTERLOCKS_ACTIVOS incluye R1 con el título y lo que gobierna', () => {
    const r1 = INTERLOCKS_ACTIVOS.find((r) => r.regla === 'R1');
    expect(r1).toBeDefined();
    expect(r1!.titulo).toBe(
      'Un experimento no se repite si cambiaron los criterios, el motor, la muestra o la ionización desde la corrida original, hasta que el usuario lo confirme viendo la lista'
    );
    expect(r1!.gobierna).toEqual(['repetir_experimento']);
    expect(r1!.siNoSeCumple).toContain('No corre ningún paso');
    expect(r1!.siNoSeCumple).toContain('no es una firma');
  });

  test('el manual de ayuda nombra R1 y su título', () => {
    const r1 = INTERLOCKS_ACTIVOS.find((r) => r.regla === 'R1')!;
    const texto = buildHelpPlainTextForRag();
    expect(texto).toContain('R1');
    expect(texto).toContain(r1.titulo);
  });
});

describe('el chat no repite experimentos ni aplica métodos', () => {
  test('server.ts no declara ni llama repetirExperimento ni aplicarMetodo', () => {
    const server = leer('server.ts');
    expect(server).not.toContain('repetirExperimento');
    expect(server).not.toContain('aplicarMetodo');
    expect(server).not.toContain('repetir_experimento');
  });

  test('ningún archivo del chat ni del servidor importa la repetición ni los métodos; sólo App.tsx los llama', () => {
    const archivos = (ruta: string): string[] =>
      statSync(ruta).isFile() ? [ruta] : readdirSync(ruta).flatMap((n) => archivos(join(ruta, n)));
    const fuentes = archivos(join(RAIZ, 'src')).filter((f) => /\.(ts|tsx)$/.test(f));
    for (const nombre of ['repetirExperimento', 'aplicarMetodo', 'metodoDesdeExperimento', 'archivoDeMetodo']) {
      const usan = fuentes
        .filter((f) => new RegExp(`\\b${nombre}\\b`).test(readFileSync(f, 'utf8')))
        .map((f) => f.slice(RAIZ.length + 1));
      expect(usan.sort(), nombre).toEqual(['src/App.tsx', 'src/lib/experimentos/repeticion.ts']);
    }
    for (const f of ['src/components/ChatPanel.tsx', 'src/lib/propuestas.ts']) {
      try {
        expect(leer(f)).not.toMatch(/repeticion|repetirExperimento|aplicarMetodo|metodoDesdeExperimento/);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
  });
});

describe('ventana de R1', () => {
  const ventana = (pedido: Parameters<typeof RepeticionR1Modal>[0]['pedido']) =>
    renderToStaticMarkup(createElement(RepeticionR1Modal, { pedido, onCancelar: () => {}, onConfirmar: () => {} }));

  test('sin pedido no dibuja nada', () => {
    expect(ventana(null)).toBe('');
  });

  test('lista cada diferencia con el valor registrado y el vigente, y ofrece confirmar o cancelar', () => {
    const html = ventana({ archivoNombre: 'etanol.experimento.toml', diferencias: ESPECTRO });
    expect(html).toContain('Regla R1');
    expect(html).toContain('etanol.experimento.toml');
    for (const d of ESPECTRO) {
      expect(html).toContain(d.registrado);
      expect(html).toContain(d.vigente);
    }
    expect(html).toContain('Archivo de criterios');
    expect(html).toContain('Motor');
    expect(html).toContain('(paso 2)');
    expect(html).toContain('Confirmar y repetir');
    expect(html).toContain('Cancelar (no repite)');
    expect(html).toContain('no es una firma');
  });

  test('con error (muestra borrada) no hay confirmación posible', () => {
    const html = ventana({ archivoNombre: 'x.experimento.toml', diferencias: [], error: 'No se puede repetir: la muestra «x.smi» ya no está.' });
    expect(html).toContain('la muestra «x.smi» ya no está');
    expect(html).not.toContain('Confirmar y repetir');
    expect(html).toContain('Cerrar');
  });
});

describe('inspector de un experimento', () => {
  function experimento(texto: string): WorkspaceFile {
    const bytes = textToBytes(texto);
    return {
      id: 'f_exp', name: 'etanol.experimento.toml', kind: 'experiment', bytes, byteLength: bytes.byteLength, sha256: sha(bytes),
      createdAt: '2026-12-31T12:00:00.000Z', version: 1, origin: { type: 'generated', parentFileIds: [] },
      audit: { verdict: 'acepta', findings: [], discrepancies: [] }, selectedForContext: false,
    };
  }
  const inspector = (f: WorkspaceFile, conRepetir: boolean) =>
    renderToStaticMarkup(
      createElement(FileInspector, {
        file: f, allFiles: [f], target: null, onOpenCitation: () => {}, onQuickTool: () => {},
        ...(conRepetir ? { onRepetir: () => {} } : {}),
      })
    );

  // TOML escrito a mano: una repetición con un valor idéntico y uno que difiere.
  const TOML = `formato = 1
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
b = 2.0001
[[pasos.comparacion]]
clave = "a"
original = 1.5
nuevo = 1.5
identico = true
[[pasos.comparacion]]
clave = "b"
original = 2.0
nuevo = 2.0001
identico = false
`;

  test('un experimento legible ofrece «Repetir» y muestra idéntico / difiere con los dos valores', () => {
    const html = inspector(experimento(TOML), true);
    expect(html).toContain('>Repetir<');
    expect(html).toContain('a: idéntico · original 1.5 · nuevo 1.5');
    expect(html).toContain('b: difiere · original 2 · nuevo 2.0001');
    expect(html).toContain('repetición de etanol.experimento.toml');
  });

  test('una entrada de un solo lado se muestra «difiere» con el lado que falta como «ausente»', () => {
    const t = TOML.replace('[[pasos.comparacion]]\nclave = "b"\noriginal = 2.0\nnuevo = 2.0001\nidentico = false\n', '[[pasos.comparacion]]\nclave = "b"\noriginal = 2.0\nidentico = false\n');
    expect(t).not.toBe(TOML);
    const html = inspector(experimento(t), true);
    expect(html).toContain('b: difiere · original 2 · nuevo ausente');
    expect(html).not.toContain('idéntico (');
    expect(contarQueDifieren(leerExperimento(t, 'x.toml'))).toBe(1);
  });

  test('un experimento que no se lee muestra el error y no ofrece «Repetir»', () => {
    const html = inspector(experimento(TOML.replace('formato = 1', 'formato = 7')), true);
    expect(html).toContain('No se puede leer este experimento');
    expect(html).toContain('formato');
    expect(html).not.toContain('>Repetir<');
  });

  test('sin la función de repetir (p. ej. otro contexto) no se ofrece el botón', () => {
    expect(inspector(experimento(TOML), false)).not.toContain('>Repetir<');
  });
});

describe('«Guardar como método» en el inspector de un experimento', () => {
  const TOML = `formato = 1
creado = "2026-12-31T12:00:00.000Z"

[muestra]
nombre = "etanol.smi"
sha256 = "${'a'.repeat(64)}"
tipo = "smiles"

[origen]
tipo = "suelto"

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
nombre = "etanol_descriptores.json"
sha256 = "${'d'.repeat(64)}"
[pasos.salida.valores]
a = 1.5
`;
  const exp = (texto: string): WorkspaceFile => archivoDe('f_exp', 'etanol.experimento.toml', 'experiment', texto);
  const ver = (f: WorkspaceFile, extra: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(FileInspector, { file: f, allFiles: [f], target: null, onOpenCitation: () => {}, onQuickTool: () => {}, ...extra }));

  test('un experimento legible ofrece «Guardar como método» junto a «Repetir»', () => {
    const html = ver(exp(TOML), { onRepetir: () => {}, onGuardarMetodo: () => {} });
    expect(html).toContain('>Guardar como método<');
    expect(html.indexOf('>Repetir<')).toBeGreaterThan(-1);
    expect(html.indexOf('>Repetir<')).toBeLessThan(html.indexOf('>Guardar como método<'));
  });

  test('sin la función no se ofrece, y un experimento que no se lee tampoco', () => {
    expect(ver(exp(TOML), { onRepetir: () => {} })).not.toContain('Guardar como método');
    const html = ver(exp(TOML.replace('formato = 1', 'formato = 7')), { onGuardarMetodo: () => {} });
    expect(html).toContain('No se puede leer este experimento');
    expect(html).not.toContain('Guardar como método');
  });
});

describe('«Aplicar a…» en el inspector de un método', () => {
  const METODO = (tipos: string) => `formato = 1
creado = "2026-12-31T12:00:00.000Z"
tipoMuestra = ${tipos}

[[pasos]]
herramienta = "geometry_3d"
[pasos.entrada]
tipo = "muestra"
[pasos.parametros]
semilla = 42
max_iteraciones = 4000
`;
  const metodo = (texto: string) => archivoDe('f_metodo', 'receta.metodo.toml', 'method', texto);
  const smi = archivoDe('f_smi', 'etanol.smi', 'smiles', 'CCO\n');
  const mol = archivoDe('f_mol', 'etanol_conf3d.mol', 'mol3d', 'x\n');
  const json = archivoDe('f_json', 'etanol_descriptores.json', 'descriptors', '{}');
  const ver = (f: WorkspaceFile, extra: Record<string, unknown> = { onAplicarMetodo: () => {} }) =>
    renderToStaticMarkup(createElement(FileInspector, { file: f, allFiles: [f, smi, mol, json], target: null, onOpenCitation: () => {}, onQuickTool: () => {}, ...extra }));

  test('el selector lista sólo los archivos cuyo tipo está en tipoMuestra', () => {
    const solo = ver(metodo(METODO('["smiles"]')));
    expect(solo).toContain('>Aplicar a…<');
    expect(solo).toContain('value="f_smi"');
    expect(solo).not.toContain('value="f_mol"');
    expect(solo).not.toContain('value="f_json"');
    const ambos = ver(metodo(METODO('["smiles", "mol3d"]')));
    expect(ambos).toContain('value="f_smi"');
    expect(ambos).toContain('value="f_mol"');
    expect(ambos).not.toContain('value="f_json"');
    expect(ambos).not.toContain('value="f_metodo"');
  });

  test('un método con tipoMuestra = [smiles] (derivado de minimize sobre un smiles) no ofrece archivos mol3d', () => {
    const html = ver(metodo(METODO('["smiles"]').replace('geometry_3d', 'minimize')));
    expect(html).toContain('value="f_smi"');
    expect(html).not.toContain('value="f_mol"');
  });

  test('muestra los pasos del método', () => {
    const html = ver(metodo(METODO('["smiles"]')));
    expect(html).toContain('data-testid="metodo-visual"');
    expect(html).toContain('geometry_3d');
    expect(html).toContain('semilla');
  });

  test('sin ningún archivo del tipo no hay botón y se dice por qué', () => {
    const html = ver(metodo(METODO('["mol3d"]')), { onAplicarMetodo: () => {} });
    expect(html).toContain('value="f_mol"');
    const sinMol = renderToStaticMarkup(
      createElement(FileInspector, { file: metodo(METODO('["mol3d"]')), allFiles: [metodo(METODO('["mol3d"]')), smi], target: null, onOpenCitation: () => {}, onQuickTool: () => {}, onAplicarMetodo: () => {} })
    );
    expect(sinMol).not.toContain('>Aplicar a…<');
    expect(sinMol).toContain('No hay archivos de tipo mol3d');
  });

  test('un método que no se lee muestra el error de formato y no ofrece ninguna acción', () => {
    const html = ver(metodo(METODO('["smiles"]').replace('formato = 1', 'formato = 1\ncolor = "rojo"')));
    expect(html).toContain('No se puede leer este método');
    expect(html).toContain('color');
    expect(html).toContain('receta.metodo.toml');
    expect(html).not.toContain('Aplicar a…');
    expect(html).not.toContain('<select');
  });

  test('sin la función de aplicar no se ofrece', () => {
    expect(ver(metodo(METODO('["smiles"]')), {})).not.toContain('Aplicar a…');
  });
});
