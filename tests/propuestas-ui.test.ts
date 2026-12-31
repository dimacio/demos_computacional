import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { registerOclResources } from '../src/engines/ocl3d';
import type { ProtonationDeclaration, WorkspaceFile } from '../src/types/workspace';
import { textToBytes } from '../src/lib/provenance';
import { DEFAULT_CRITERIA_TOML, createCriteriaTomlFile } from '../src/lib/criteria';
import { reemplazarArchivoCriterios } from '../src/lib/campanaBase';
import { contextoDeclaracion as realCtx } from '../src/lib/calculos';
import { construirDeclaracion, construirOmision, detectIonizableGroups } from '../src/lib/interlocks';
import {
  crearPropuestaCriterio,
  crearPropuestaIonizacion,
  crearPropuestaRegla,
  rechazar,
  type PropuestaIonizacion,
} from '../src/lib/propuestas';
import {
  accionesDisponibles,
  aceptarDesdePanel,
  confirmarDesdeVentana,
  contarPendientes,
  loAplicadoHoy,
  ordenarPropuestas,
  prepararRevisionIonizacion,
  rechazarDesdePanel,
} from '../src/lib/propuestasUi';
import { marcadoSinPropuesta } from './fixtures/modalSinPropuesta';

// Tarea 3 de issue #23: lo que ve y decide el usuario. Los manejadores de la
// interfaz están en funciones puras (src/lib/propuestasUi.ts); acá se prueban
// sin montar la app, y tests/browser/propuestas.test.ts los ejercita con clics.
// Esperados a mano: ácido acético = UN carboxilo; etilamina = UNA amina primaria;
// los SHA-256 se calculan acá con node:crypto.

const RAIZ = join(import.meta.dirname, '..');
const AHORA = '2026-12-31T18:00:00.000Z';
const DESPUES = '2026-12-31T18:05:00.000Z';
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

function archivo(id: string, name: string, kind: WorkspaceFile['kind'], texto: string): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id,
    name,
    kind,
    bytes,
    byteLength: bytes.byteLength,
    sha256: sha(texto),
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: true,
  };
}

// Un .mol cuyos átomos son etilamina (N-C-C) y cuya etiqueta SMILES dice ácido
// acético: el SMILES ve un carboxilo; la minimización, que lee el molfile, una amina.
const MOL_DISCORDANTE = `etilamina
  hecho a mano

  3  2  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0
    1.4700    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    2.0000    1.4000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
  1  2  1  0  0  0  0
  2  3  1  0  0  0  0
M  END
> <SMILES>
CC(=O)O

$$$$
`;

async function campana(): Promise<WorkspaceFile[]> {
  return [
    await createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z'),
    archivo('f_acetico', 'acetico.smi', 'smiles', 'CC(=O)O\tacetico\n'),
    archivo('f_mol', 'discordante.mol', 'mol3d', MOL_DISCORDANTE),
  ];
}

function propuestaAcetico(files: WorkspaceFile[], estado: 'neutro' | 'desprotonado' = 'neutro'): PropuestaIonizacion {
  return crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: estado }, motivo: 'Medio ácido.', ahora: AHORA });
}

beforeAll(async () => {
  await registerOclResources();
});

describe('acciones que ofrece el panel', () => {
  test('pendientes: ionización «revisar» y «rechazar»; criterio y regla «aceptar» y «rechazar»; resueltas: ninguna', async () => {
    const files = await campana();
    const ion = propuestaAcetico(files);
    const crit = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA });
    const regla = crearPropuestaRegla({ files, titulo: 't', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', ahora: AHORA });
    expect(accionesDisponibles(ion)).toEqual(['revisar', 'rechazar']);
    expect(accionesDisponibles(crit)).toEqual(['aceptar', 'rechazar']);
    expect(accionesDisponibles(regla)).toEqual(['aceptar', 'rechazar']);
    for (const p of [rechazar(ion, 'no', AHORA), rechazar(crit, 'no', AHORA)]) expect(accionesDisponibles(p)).toEqual([]);
    const invalida = crearPropuestaRegla({ files, titulo: '', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', ahora: AHORA });
    expect(invalida.estado).toBe('invalida');
    expect(accionesDisponibles(invalida)).toEqual([]);
  });

  test('pendientes primero y el contador cuenta sólo pendientes', async () => {
    const files = await campana();
    const a = rechazar(crearPropuestaRegla({ files, titulo: 'a', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', ahora: '2026-12-31T18:00:00.000Z' }), 'no', AHORA);
    const b = crearPropuestaRegla({ files, titulo: 'b', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', ahora: '2026-12-31T17:00:00.000Z' });
    const c = crearPropuestaRegla({ files, titulo: 'c', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', ahora: '2026-12-31T19:00:00.000Z' });
    const orden = ordenarPropuestas([a, b, c]);
    expect(orden.map((p) => p.estado)).toEqual(['pendiente', 'pendiente', 'rechazada']);
    expect(contarPendientes([a, b, c])).toBe(2);
  });
});

describe('rechazar desde el panel', () => {
  test('sin nota (o sólo espacios) no procede; con nota queda rechazada con esa nota', async () => {
    const files = await campana();
    const p = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA });
    for (const nota of ['', '   ']) {
      const r = rechazarDesdePanel(p, nota, DESPUES);
      expect(r.ok, JSON.stringify(nota)).toBe(false);
    }
    const r = rechazarDesdePanel(p, 'El pH de trabajo es 7.4.', DESPUES);
    if (!r.ok) throw new Error(r.error);
    expect(r.propuesta.estado).toBe('rechazada');
    expect(r.propuesta.notaResolucion).toBe('El pH de trabajo es 7.4.');
    expect(r.propuesta.resueltaEn).toBe(DESPUES);
  });
});

describe('aceptar desde el panel', () => {
  test('criterio: cambia el archivo (SHA-256 nuevo calculado acá), propuesta aceptada; nota vacía admitida', async () => {
    const files = await campana();
    const crit = files[0];
    const p = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA });
    const r = await aceptarDesdePanel(p, files, '', DESPUES);
    expect(r.propuesta.estado).toBe('aceptada');
    const nuevo = r.files.find((f) => f.id === crit.id)!;
    const textoNuevo = new TextDecoder().decode(nuevo.bytes);
    expect(textoNuevo).toMatch(/^pH = 5(\.0)?\b/m);
    expect(nuevo.sha256).toBe(sha(textoNuevo));
    expect(nuevo.sha256).not.toBe(crit.sha256);
    expect(loAplicadoHoy(r.propuesta, r.files)).toContain('5');
  });

  test('criterio con el archivo cambiado desde que se propuso: no se aplica, queda inválida, archivos intactos', async () => {
    const files = await campana();
    const p = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA });
    const editados = await reemplazarArchivoCriterios(files, files[0].id, DEFAULT_CRITERIA_TOML.replace('pka_min = 6.0', 'pka_min = 5.0'));
    const r = await aceptarDesdePanel(p, editados, '', DESPUES);
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.files).toBe(editados);
  });

  test('regla: «aceptar» la toma como pedido; no cambia ningún archivo', async () => {
    const files = await campana();
    const p = crearPropuestaRegla({ files, titulo: 't', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', ahora: AHORA });
    const r = await aceptarDesdePanel(p, files, 'para la próxima versión', DESPUES);
    expect(r.propuesta.estado).toBe('aceptada');
    expect(r.files).toBe(files);
    expect(loAplicadoHoy(r.propuesta, r.files)).toMatch(/pedido de desarrollo/);
  });

  test('una propuesta ya resuelta no se puede aceptar ni rechazar', async () => {
    const files = await campana();
    const p = rechazar(crearPropuestaRegla({ files, titulo: 't', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', ahora: AHORA }), 'no', AHORA);
    await expect(aceptarDesdePanel(p, files, '', DESPUES)).rejects.toThrow(/ya está resuelta/);
    expect(() => rechazarDesdePanel(p, 'otra', DESPUES)).toThrow(/ya está resuelta/);
  });
});

describe('revisar una propuesta de ionización', () => {
  test('vigente: abre la ventana con los mismos grupos que cubre la propuesta y lo propuesto precargado', async () => {
    const files = await campana();
    const p = propuestaAcetico(files);
    const r = prepararRevisionIonizacion(p, files, DESPUES);
    if (!r.ok) throw new Error(r.motivo);
    expect(r.pedido.grupos.map((g) => g.type)).toEqual(['acido_carboxilico']);
    expect(r.pedido.fileId).toBe('f_acetico');
    expect(r.pedido.ph).toBe(7.4);
  });

  test('el .mol cuyo molfile no coincide con su SMILES: la propuesta es inválida desde que se propone, con el motivo de la lectura del molfile', async () => {
    const files = await campana();
    const p = crearPropuestaIonizacion({ files, fileId: 'f_mol', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA });
    expect(p.estado).toBe('invalida'); // el SMILES de la etiqueta coincide; el molfile (etilamina) no
    expect(p.notaResolucion).toMatch(/minimiz/);
    expect(p.notaResolucion).toMatch(/no decide el estado/);
  });

  test('comparación genérica: si la ventana mostraría otros grupos, inválida (contexto sustituido)', async () => {
    const files = await campana();
    const p = propuestaAcetico(files);
    const otros = detectIonizableGroups('NCC(=O)O', 7.4); // amina + carboxilo
    const r = prepararRevisionIonizacion(p, files, DESPUES, (file, toolId, fs) => ({
      ...realCtx(file, toolId, fs),
      grupos: otros,
    }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.propuesta.notaResolucion).toMatch(/amina_primaria/);
  });

  test('el pH de criterios cambió: inválida al revisar', async () => {
    const files = await campana();
    const p = propuestaAcetico(files);
    const editados = await reemplazarArchivoCriterios(files, files[0].id, DEFAULT_CRITERIA_TOML.replace('pH = 7.4', 'pH = 5.0'));
    const r = prepararRevisionIonizacion(p, editados, DESPUES);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.propuesta.notaResolucion).toMatch(/pH/);
  });

  test('el archivo se borró: inválida al revisar', async () => {
    const files = await campana();
    const p = propuestaAcetico(files);
    const r = prepararRevisionIonizacion(p, files.filter((f) => f.id !== 'f_acetico'), DESPUES);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.propuesta.estado).toBe('invalida');
  });
});

describe('confirmar desde la ventana', () => {
  const grupos = () => detectIonizableGroups('CC(=O)O', 7.4, { pkaMin: 6.0, pkaMax: 10.0 });

  test('confirmar lo propuesto: aceptada, el archivo con la declaración y la nota de linaje dice quién propuso y quién confirmó', async () => {
    const files = await campana();
    const p = propuestaAcetico(files);
    const decl = construirDeclaracion({ ph: 7.4, grupos: grupos(), decisiones: { acido_carboxilico: 'neutro' }, ahora: DESPUES });
    const r = confirmarDesdeVentana(p, files, decl, '', DESPUES);
    expect(r.propuesta.estado).toBe('aceptada');
    expect(r.propuesta.tipo === 'ionizacion' && r.propuesta.modificadaPorUsuario).toBe(false);
    const f = r.files.find((x) => x.id === 'f_acetico')!;
    expect(f.declaracionIonizacion).toEqual(decl);
    const nota = (f.lineageNotes ?? []).join('\n');
    expect(nota).toContain('Propuesta por la IA');
    expect(nota).toContain('confirmada por el usuario');
    expect(nota).toContain('S1: ionización declarada a pH 7.4');
    expect(loAplicadoHoy(r.propuesta, r.files)).toMatch(/neutro/);
  });

  test('confirmar sobre el acetato dibujado: aceptada, sin «modificada por el usuario»', async () => {
    // Issue #25: una propuesta que no coincide con lo dibujado es inválida al
    // proponerla, así que lo que se confirma coincide con lo propuesto.
    const files = [...(await campana()), archivo('f_acetato', 'acetato.smi', 'smiles', 'CC(=O)[O-]\tacetato\n')];
    const p = crearPropuestaIonizacion({ files, fileId: 'f_acetato', decisions: { acido_carboxilico: 'desprotonado' }, motivo: 'm', ahora: AHORA });
    const g = detectIonizableGroups('CC(=O)[O-]', 7.4, { pkaMin: 6.0, pkaMax: 10.0 });
    const decl = construirDeclaracion({ ph: 7.4, grupos: g, decisiones: { acido_carboxilico: 'desprotonado' }, ahora: DESPUES });
    const r = confirmarDesdeVentana(p, files, decl, '', DESPUES);
    expect(r.propuesta.estado).toBe('aceptada');
    const nota = (r.files.find((x) => x.id === 'f_acetato')!.lineageNotes ?? []).join('\n');
    expect(nota).not.toContain('(modificada por el usuario)');
  });

  test('omitir dejando constancia: la propuesta queda rechazada con «el usuario omitió la declaración»; la omisión queda en el archivo', async () => {
    const files = await campana();
    const p = propuestaAcetico(files);
    const decl = construirOmision({ ph: 7.4, grupos: grupos(), motivo: 'sin tiempo', ahora: DESPUES });
    const r = confirmarDesdeVentana(p, files, decl, '', DESPUES);
    expect(r.propuesta.estado).toBe('rechazada');
    expect(r.propuesta.notaResolucion).toBe('el usuario omitió la declaración');
    const f = r.files.find((x) => x.id === 'f_acetico')!;
    expect(f.declaracionIonizacion).toEqual(decl);
    expect((f.lineageNotes ?? []).join('\n')).toContain('declaración omitida');
  });

  test('una declaración a otro pH: inválida y los archivos no cambian', async () => {
    const files = await campana();
    const p = propuestaAcetico(files);
    const decl: ProtonationDeclaration = construirDeclaracion({ ph: 5.0, grupos: grupos(), decisiones: { acido_carboxilico: 'neutro' }, ahora: DESPUES });
    const r = confirmarDesdeVentana(p, files, decl, '', DESPUES);
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.files).toBe(files);
  });
});

describe('la ventana de S1 sin propuesta es la de antes', () => {
  test('el marcado sin propuesta es idéntico al de la versión anterior (commit ede6454)', () => {
    const antes = readFileSync(join(RAIZ, 'tests', 'fixtures', 'modal-s1-sin-propuesta-ede6454.html'), 'utf8');
    expect(marcadoSinPropuesta()).toBe(antes);
  });
});

describe('manual y README', () => {
  const manual = readFileSync(join(RAIZ, 'src', 'data', 'helpManual.ts'), 'utf8');

  test('el manual no promete cambios del usuario sobre una propuesta de ionización y dice qué se confirma', () => {
    expect(manual).not.toMatch(/si cambiaste algo/);
    expect(manual).toMatch(/se confirma el estado de la especie dibujada tal como lo propuso la IA/i);
  });

  const readme = readFileSync(join(RAIZ, 'README.md'), 'utf8');

  test('describen las tres propuestas y dicen que la IA no aplica', () => {
    for (const [nombre, texto] of [['manual', manual], ['README', readme]] as const) {
      for (const f of ['proponer_ionizacion', 'proponer_criterio', 'proponer_regla']) expect(texto, `${nombre}: ${f}`).toContain(f);
      expect(texto, nombre).toMatch(/la IA no aplica/i);
      expect(texto, nombre).toMatch(/pedido de desarrollo/);
      expect(texto, nombre).toMatch(/Propuestas/);
    }
  });
});
