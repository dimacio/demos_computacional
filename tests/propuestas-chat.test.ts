import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { registerOclResources } from '../src/engines/ocl3d';
import type { ProtonationStateChoice, WorkspaceFile } from '../src/types/workspace';
import { textToBytes } from '../src/lib/provenance';
import { DEFAULT_CRITERIA_TOML, createCriteriaTomlFile } from '../src/lib/criteria';
import { FUNCIONES_PROPUESTA } from '../src/lib/funcionesPropuesta';
import { despacharPropuestaDelModelo } from '../src/lib/propuestas';

// El chat puede proponer (y sólo proponer) — issue #23, tarea 2.
// Los valores esperados están escritos a mano: los tres estados de la ventana de
// declaración, los nombres de las tres funciones y los textos de respuesta al
// modelo salen del plan, no del módulo que se prueba. Ácido acético: UN
// carboxilo; glicina: UNA amina primaria y UN carboxilo.

const RAIZ = join(import.meta.dirname, '..');
const AHORA = '2026-12-31T17:00:00.000Z';

function smi(name: string, smiles: string): WorkspaceFile {
  const bytes = textToBytes(`${smiles}\t${name}\n`);
  return {
    id: `f_${name}`,
    name: `${name}.smi`,
    kind: 'smiles',
    bytes,
    byteLength: bytes.byteLength,
    sha256: 'x'.repeat(64),
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: true,
  };
}

async function campana(): Promise<WorkspaceFile[]> {
  return [await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z'), smi('acetico', 'CC(=O)O'), smi('glicina', 'NCC(=O)O')];
}

beforeAll(async () => {
  await registerOclResources();
});

const pendiente = (id: string) =>
  `Propuesta registrada (id ${id}). Queda pendiente de que el usuario la confirme; no se aplicó nada.`;

describe('despacharPropuestaDelModelo', () => {
  test('proponer_ionizacion con la lista [{grupo, estado}]: propuesta pendiente y texto exacto', async () => {
    const files = await campana();
    const r = despacharPropuestaDelModelo(
      {
        name: 'proponer_ionizacion',
        args: { fileId: 'f_acetico', decisiones: [{ grupo: 'acido_carboxilico', estado: 'neutro' }], motivo: 'Sin pKa verificado.' },
      },
      files,
      AHORA
    )!;
    expect(r.propuesta.tipo).toBe('ionizacion');
    expect(r.propuesta.estado).toBe('pendiente');
    if (r.propuesta.tipo !== 'ionizacion') throw new Error('tipo');
    expect(r.propuesta.decisions).toEqual({ acido_carboxilico: 'neutro' });
    expect(r.propuesta.motivo).toBe('Sin pKa verificado.');
    expect(r.respuestaAlModelo).toBe(pendiente(r.propuesta.id));
  });

  test('proponer_criterio {clave, valor, motivo}: propuesta pendiente (valor número o texto)', async () => {
    const files = await campana();
    const r = despacharPropuestaDelModelo(
      { name: 'proponer_criterio', args: { clave: 'ionizacion.pH', valor: 6.5, motivo: 'Medio ácido.' } },
      files,
      AHORA
    )!;
    expect(r.propuesta.tipo).toBe('criterio');
    expect(r.propuesta.estado).toBe('pendiente');
    if (r.propuesta.tipo !== 'criterio') throw new Error('tipo');
    expect(r.propuesta.valorActual).toBe('7.4');
    expect(r.propuesta.valorPropuesto).toBe('6.5');
    expect(r.respuestaAlModelo).toBe(pendiente(r.propuesta.id));
    const r2 = despacharPropuestaDelModelo(
      { name: 'proponer_criterio', args: { clave: 'ionizacion.pH', valor: '6.5', motivo: 'Medio ácido.' } },
      files,
      AHORA
    )!;
    expect(r2.propuesta.estado).toBe('pendiente');
  });

  test('proponer_regla {titulo, queControlar, errorQueEvita, motivo}: propuesta pendiente', async () => {
    const files = await campana();
    const r = despacharPropuestaDelModelo(
      {
        name: 'proponer_regla',
        args: { titulo: 'Tautómeros', queControlar: 'Que el tautómero sea el declarado.', errorQueEvita: 'Cargar el tautómero equivocado.', motivo: 'Visto en el ensayo.' },
      },
      files,
      AHORA
    )!;
    expect(r.propuesta.tipo).toBe('regla');
    expect(r.propuesta.estado).toBe('pendiente');
    expect(r.respuestaAlModelo).toBe(pendiente(r.propuesta.id));
  });

  test('una propuesta inválida se registra y el texto lleva el motivo', async () => {
    const files = await campana();
    const r = despacharPropuestaDelModelo(
      { name: 'proponer_criterio', args: { clave: 'ionizacion.inventada', valor: 1, motivo: 'm' } },
      files,
      AHORA
    )!;
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.propuesta.notaResolucion).toMatch(/ionizacion\.inventada/);
    expect(r.respuestaAlModelo).toBe(`Propuesta inválida, registrada (id ${r.propuesta.id}): ${r.propuesta.notaResolucion}`);
  });

  test('con otra función del modelo devuelve null', async () => {
    const files = await campana();
    expect(despacharPropuestaDelModelo({ name: 'run_geometry_3d', args: { fileId: 'f_acetico' } }, files, AHORA)).toBeNull();
    expect(despacharPropuestaDelModelo({ name: 'cualquier_otra', args: {} }, files, AHORA)).toBeNull();
  });

  test('argumentos mal formados: propuesta inválida, nunca excepción', async () => {
    const files = await campana();
    const casos: Array<{ name: string; args: Record<string, unknown> }> = [
      { name: 'proponer_ionizacion', args: { fileId: 'f_acetico', decisiones: [{ grupo: 'acido_carboxilico', estado: 'neutro' }] } }, // sin motivo
      { name: 'proponer_ionizacion', args: { fileId: 'f_acetico', decisiones: 'neutro', motivo: 'm' } }, // no es lista
      { name: 'proponer_ionizacion', args: { fileId: 'f_acetico', decisiones: { acido_carboxilico: 'neutro' }, motivo: 'm' } }, // objeto, no lista
      { name: 'proponer_ionizacion', args: { fileId: 'f_acetico', decisiones: [null, 3, 'x'], motivo: 'm' } },
      { name: 'proponer_ionizacion', args: { decisiones: [], motivo: 'm' } }, // sin fileId
      { name: 'proponer_ionizacion', args: {} },
      { name: 'proponer_criterio', args: { clave: 'ionizacion.pH', valor: 6.5 } }, // sin motivo
      { name: 'proponer_criterio', args: { clave: 7, valor: {}, motivo: 'm' } },
      { name: 'proponer_criterio', args: {} },
      { name: 'proponer_regla', args: { titulo: 't', queControlar: 'q', errorQueEvita: 'e' } }, // sin motivo
      { name: 'proponer_regla', args: { titulo: 't', queControlar: 5, errorQueEvita: 'e', motivo: 'm' } },
      { name: 'proponer_regla', args: {} },
    ];
    for (const c of casos) {
      const r = despacharPropuestaDelModelo(c, files, AHORA);
      expect(r, JSON.stringify(c)).not.toBeNull();
      expect(r!.propuesta.estado, JSON.stringify(c)).toBe('invalida');
      expect(r!.propuesta.notaResolucion, JSON.stringify(c)).toBeTruthy();
      expect(r!.respuestaAlModelo.startsWith('Propuesta inválida, registrada (id prop-')).toBe(true);
    }
    // sin motivo: la nota lo dice
    const sinMotivo = despacharPropuestaDelModelo(casos[0], files, AHORA)!;
    expect(sinMotivo.propuesta.notaResolucion).toMatch(/motivo/);
  });

  test('un grupo repetido en la lista de decisiones: inválida (aunque los dos estados coincidan)', async () => {
    const files = await campana();
    const r = despacharPropuestaDelModelo(
      {
        name: 'proponer_ionizacion',
        args: {
          fileId: 'f_acetico',
          decisiones: [
            { grupo: 'acido_carboxilico', estado: 'neutro' },
            { grupo: 'acido_carboxilico', estado: 'neutro' },
          ],
          motivo: 'm',
        },
      },
      files,
      AHORA
    )!;
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.propuesta.notaResolucion).toMatch(/repetid/);
    expect(r.propuesta.notaResolucion).toMatch(/acido_carboxilico/);
  });

  test('la IA no puede proponer omitir: un estado «omitir» o un campo omitir es inválida', async () => {
    const files = await campana();
    const a = despacharPropuestaDelModelo(
      { name: 'proponer_ionizacion', args: { fileId: 'f_acetico', decisiones: [{ grupo: 'acido_carboxilico', estado: 'omitir' }], motivo: 'm' } },
      files,
      AHORA
    )!;
    expect(a.propuesta.estado).toBe('invalida');
    const b = despacharPropuestaDelModelo(
      { name: 'proponer_ionizacion', args: { fileId: 'f_acetico', decisiones: [], omitir: true, motivo: 'm' } },
      files,
      AHORA
    )!;
    expect(b.propuesta.estado).toBe('invalida');
  });

  test('un archivo que no existe o un nombre en vez del id: inválida («archivo»)', async () => {
    const files = await campana();
    for (const fileId of ['f_nada', 'acetico.smi']) {
      const r = despacharPropuestaDelModelo(
        { name: 'proponer_ionizacion', args: { fileId, decisiones: [{ grupo: 'acido_carboxilico', estado: 'neutro' }], motivo: 'm' } },
        files,
        AHORA
      )!;
      expect(r.propuesta.estado, fileId).toBe('invalida');
      expect(r.propuesta.notaResolucion, fileId).toMatch(/archivo/);
    }
  });

  test('un compuesto bloqueado por sal: inválida registrada', async () => {
    const files = [...(await campana()), smi('sal', 'C[N+](C)(C)C.[Cl-]')];
    const r = despacharPropuestaDelModelo(
      { name: 'proponer_ionizacion', args: { fileId: 'f_sal', decisiones: [{ grupo: 'amina_primaria', estado: 'neutro' }], motivo: 'm' } },
      files,
      AHORA
    )!;
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.propuesta.notaResolucion).toMatch(/sal o mezcla/);
  });

  test('comportamiento: despachar no cambia los files (mismo arreglo, mismos objetos, congelados)', async () => {
    const files = await campana();
    const antes = files.map((f) => ({ f, sha: f.sha256, id: f.id, bytes: f.bytes, ln: f.lineageNotes }));
    Object.freeze(files);
    for (const f of files) Object.freeze(f);
    const llamadas = [
      { name: 'proponer_ionizacion', args: { fileId: 'f_acetico', decisiones: [{ grupo: 'acido_carboxilico', estado: 'neutro' }], motivo: 'm' } },
      { name: 'proponer_criterio', args: { clave: 'ionizacion.pH', valor: 6.5, motivo: 'm' } },
      { name: 'proponer_regla', args: { titulo: 't', queControlar: 'q', errorQueEvita: 'e', motivo: 'm' } },
    ];
    for (const l of llamadas) expect(() => despacharPropuestaDelModelo(l, files, AHORA)).not.toThrow();
    expect(files).toHaveLength(antes.length);
    files.forEach((f, i) => {
      expect(f).toBe(antes[i].f);
      expect(f.sha256).toBe(antes[i].sha);
      expect(f.id).toBe(antes[i].id);
      expect(f.bytes).toBe(antes[i].bytes);
      expect(f.lineageNotes).toBe(antes[i].ln);
    });
    // y no queda declaración alguna
    expect(files.some((f) => (f as { declaracionIonizacion?: unknown }).declaracionIonizacion !== undefined)).toBe(false);
  });
});

// Recorre un esquema y junta todos los nombres de campo.
function claves(o: unknown, acc: string[] = []): string[] {
  if (Array.isArray(o)) o.forEach((x) => claves(x, acc));
  else if (o && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) {
      acc.push(k);
      claves(v, acc);
    }
  }
  return acc;
}

describe('funciones del modelo: esquemas', () => {
  const servidor = readFileSync(join(RAIZ, 'server.ts'), 'utf8');
  const ini = servidor.indexOf('const CHEMISTRY_TOOLS');
  const fin = servidor.indexOf('\n];', ini);
  const decl = servidor.slice(ini, fin);

  test('server.ts declara las tres funciones además de las cuatro de cálculo', () => {
    expect(ini).toBeGreaterThanOrEqual(0);
    expect(decl).toContain('FUNCIONES_PROPUESTA');
    for (const n of ['run_descriptors', 'run_geometry_3d', 'run_minimize', 'run_electronic']) expect(decl).toContain(n);
    expect(FUNCIONES_PROPUESTA.map((f) => f.name)).toEqual(['proponer_ionizacion', 'proponer_criterio', 'proponer_regla']);
  });

  test('ningún esquema tiene un campo omitir, bypass ni motivoOmision (ni en server.ts ni en el módulo)', () => {
    const nombres = claves(FUNCIONES_PROPUESTA).map((k) => k.toLowerCase());
    for (const prohibido of ['omitir', 'bypass', 'motivoomision']) {
      expect(nombres, prohibido).not.toContain(prohibido);
      expect(decl.toLowerCase(), prohibido).not.toContain(prohibido);
    }
    // ninguna descripción ofrece omitir
    expect(JSON.stringify(FUNCIONES_PROPUESTA).toLowerCase()).not.toMatch(/omit/);
  });

  test('el enum de estado es exactamente el de ProtonationStateChoice', () => {
    // Si el tipo cambia, esta tabla deja de compilar (npm run lint).
    const todos: Record<ProtonationStateChoice, true> = { protonado: true, desprotonado: true, neutro: true };
    const esperado = ['desprotonado', 'neutro', 'protonado'];
    expect(Object.keys(todos).sort()).toEqual(esperado);
    const ion = FUNCIONES_PROPUESTA.find((f) => f.name === 'proponer_ionizacion')!;
    const estado = (ion.parameters.properties.decisiones as { items: { properties: { estado: { enum: string[] } } } }).items.properties.estado;
    expect([...estado.enum].sort()).toEqual(esperado);
  });

  test('campos requeridos', () => {
    const req = (n: string) => [...FUNCIONES_PROPUESTA.find((f) => f.name === n)!.parameters.required].sort();
    expect(req('proponer_ionizacion')).toEqual(['decisiones', 'fileId', 'motivo']);
    expect(req('proponer_criterio')).toEqual(['clave', 'motivo', 'valor']);
    expect(req('proponer_regla')).toEqual(['errorQueEvita', 'motivo', 'queControlar', 'titulo']);
  });
});

describe('el chat no puede aplicar', () => {
  const app = readFileSync(join(RAIZ, 'src', 'App.tsx'), 'utf8');
  const ini = app.indexOf('const handleSendChat = useCallback(');
  const fin = app.indexOf('[activeCampaign, updateActiveCampaign, executeToolAction]', ini);
  const rama = app.slice(ini, fin);

  test('control: se encontró la función que atiende al modelo y es la que despacha propuestas', () => {
    expect(ini).toBeGreaterThanOrEqual(0);
    expect(fin).toBeGreaterThan(ini);
    expect(rama).toContain('fnToToolId');
    expect(rama).toContain('despacharPropuestaDelModelo(');
    expect(rama).toContain('propuestas');
  });

  test('en el texto de esa función no aparece ninguna forma de aplicar', () => {
    for (const aplicar of ['aplicarPropuestaCriterio', 'aceptarPropuesta', 'handleDeclararIonizacion', 'handleSaveCriteriaToml', 'declaracionIonizacion']) {
      expect(rama, aplicar).not.toContain(aplicar);
    }
  });
});

describe('el prompt del servidor', () => {
  const servidor = readFileSync(join(RAIZ, 'server.ts'), 'utf8');
  const m = servidor.match(/\n7\. PROPUESTAS[\s\S]*?(?=\n8\. )/);

  test('contiene la regla de propuestas', () => {
    expect(m).not.toBeNull();
    const regla = m![0];
    for (const f of ['proponer_ionizacion', 'proponer_criterio', 'proponer_regla']) expect(regla).toContain(f);
    expect(regla).toContain('pendiente de confirmación del usuario');
  });

  test('la regla no dice que la IA declara, aplica ni cambia, ni promete algo que no corre', () => {
    const regla = m![0];
    expect(regla).not.toMatch(/\b(declar|aplic|cambi)\w*/i);
    expect(regla).not.toMatch(/panel|ventana|aceptar|aceptará|verá|podrá/i);
    expect(regla).toMatch(/omitir/); // dice que no existe proponer omitir
  });

  test('el prompt mantiene el idioma como regla 8', () => {
    expect(servidor).toMatch(/\n8\. Idioma:/);
  });
});
