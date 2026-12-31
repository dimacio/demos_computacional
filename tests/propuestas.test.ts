import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, test } from 'vitest';
import { registerOclResources } from '../src/engines/ocl3d';
import type { Campaign, ProtonationDeclaration, WorkspaceFile } from '../src/types/workspace';
import { textToBytes } from '../src/lib/provenance';
import { DEFAULT_CRITERIA_TOML, createCriteriaTomlFile, findCampaignCriteriaFile } from '../src/lib/criteria';
import { reemplazarArchivoCriterios } from '../src/lib/campanaBase';
import { exportCampaignToJson, importCampaignFromJson, normalizarCampanaCargada } from '../src/lib/storage';
import {
  aceptarPropuestaIonizacion,
  aceptarPropuestaRegla,
  aplicarPropuestaCriterio,
  crearPropuestaCriterio,
  crearPropuestaIonizacion,
  crearPropuestaRegla,
  invalidar,
  normalizarPropuestas,
  notaDeLinaje,
  rechazar,
  revalidar,
  type Propuesta,
} from '../src/lib/propuestas';

// Registro de propuestas de la IA (issue #23, tarea 1).
// Los valores esperados NO salen del módulo que se prueba: los hashes se calculan
// acá con node:crypto y los grupos ionizables se cuentan a mano (ácido acético:
// UN carboxilo; glicina: UNA amina primaria y UN carboxilo; benceno: ninguno).
// El texto esperado del archivo de criterios se arma reemplazando a mano el valor
// en DEFAULT_CRITERIA_TOML. Ningún test depende de un pKa.

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const AHORA = '2026-12-31T16:00:00.000Z';
const DESPUES = '2026-12-31T16:30:00.000Z';

function smi(name: string, smiles: string): WorkspaceFile {
  const bytes = textToBytes(`${smiles}\t${name}\n`);
  return {
    id: `f_${name}`,
    name: `${name}.smi`,
    kind: 'smiles',
    bytes,
    byteLength: bytes.byteLength,
    sha256: sha256(bytes),
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: true,
  };
}

const criterios = (texto = DEFAULT_CRITERIA_TOML) => createCriteriaTomlFile(texto, '2026-12-31T09:00:00.000Z');
const texto = (f: WorkspaceFile) => new TextDecoder().decode(f.bytes);
const gobierna = (files: WorkspaceFile[]) => findCampaignCriteriaFile(files)!;

async function conLigando(name: string, smiles: string, tomlText = DEFAULT_CRITERIA_TOML) {
  return [await criterios(tomlText), smi(name, smiles)];
}

beforeAll(async () => {
  await registerOclResources();
});

describe('propuesta de ionización: reglas de validez al proponer', () => {
  test('ácido acético con el carboxilo neutro: pendiente, con el pH y el hash del archivo de criterios', async () => {
    const tomlPh65 = DEFAULT_CRITERIA_TOML.replace('pH = 7.4', 'pH = 6.5');
    const files = await conLigando('acetico', 'CC(=O)O', tomlPh65);
    const p = crearPropuestaIonizacion({
      files,
      fileId: 'f_acetico',
      decisions: { acido_carboxilico: 'neutro' },
      motivo: 'Sin pKa verificado, lo dejo neutro.',
      ahora: AHORA,
    });
    expect(p.estado).toBe('pendiente');
    expect(p.tipo).toBe('ionizacion');
    expect(p.origen).toBe('ia');
    expect(p.id).toMatch(/^prop-.+/);
    expect(p.creadaEn).toBe(AHORA);
    expect(p.motivo).toBe('Sin pKa verificado, lo dejo neutro.');
    expect(p.fileId).toBe('f_acetico');
    expect(p.fileName).toBe('acetico.smi');
    expect(p.ph).toBe(6.5);
    expect(p.decisions).toEqual({ acido_carboxilico: 'neutro' });
    expect(p.criteriosSha256AlProponer).toBe(sha256(textoBytes(tomlPh65)));
  });

  test('glicina con decisión sólo para el carboxilo: inválida, nombra el grupo que falta', async () => {
    const files = await conLigando('glicina', 'NCC(=O)O');
    const p = crearPropuestaIonizacion({
      files,
      fileId: 'f_glicina',
      decisions: { acido_carboxilico: 'desprotonado' },
      motivo: 'm',
      ahora: AHORA,
    });
    expect(p.estado).toBe('invalida');
    expect(p.notaResolucion).toMatch(/amina_primaria/);
    expect(p.resueltaEn).toBe(AHORA);
  });

  test('glicina dibujada como zwitterión con las dos decisiones: pendiente', async () => {
    const files = await conLigando('glicina', '[NH3+]CC(=O)[O-]');
    const p = crearPropuestaIonizacion({
      files,
      fileId: 'f_glicina',
      decisions: { amina_primaria: 'protonado', acido_carboxilico: 'desprotonado' },
      motivo: 'm',
      ahora: AHORA,
    });
    expect(p.estado).toBe('pendiente');
    expect(p.decisions).toEqual({ amina_primaria: 'protonado', acido_carboxilico: 'desprotonado' });
  });

  test('un grupo que el compuesto no tiene: inválida', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaIonizacion({
      files,
      fileId: 'f_acetico',
      decisions: { acido_carboxilico: 'neutro', amina_primaria: 'protonado' },
      motivo: 'm',
      ahora: AHORA,
    });
    expect(p.estado).toBe('invalida');
    expect(p.notaResolucion).toMatch(/amina_primaria/);
  });

  test('benceno, sin grupos ionizables: inválida', async () => {
    const files = await conLigando('benceno', 'c1ccccc1');
    const p = crearPropuestaIonizacion({ files, fileId: 'f_benceno', decisions: {}, motivo: 'm', ahora: AHORA });
    expect(p.estado).toBe('invalida');
    expect(p.notaResolucion).toMatch(/sin grupos ionizables detectados/);
  });

  test('acetato de sodio (sal con especies cargadas): inválida, «sal o mezcla»', async () => {
    const files = await conLigando('acetato', 'CC(=O)[O-].[Na+]');
    const p = crearPropuestaIonizacion({
      files,
      fileId: 'f_acetato',
      decisions: { acido_carboxilico: 'desprotonado' },
      motivo: 'm',
      ahora: AHORA,
    });
    expect(p.estado).toBe('invalida');
    expect(p.notaResolucion).toMatch(/sal o mezcla/);
  });

  test.each([
    ['omitir', { acido_carboxilico: 'omitir' }],
    ['bypass', { acido_carboxilico: 'bypass' }],
    ['un tipo de grupo inexistente', { grupo_inventado: 'neutro', acido_carboxilico: 'neutro' }],
    ['un estado que la ventana no ofrece para un ácido (protonado)', { acido_carboxilico: 'protonado' }],
  ])('%s: inválida, y no guarda el dato crudo en decisions', async (_n, decisions) => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions, motivo: 'm', ahora: AHORA });
    expect(p.estado).toBe('invalida');
    expect(p.notaResolucion).toBeTruthy();
    expect(p.decisions).toEqual({});
  });

  test('una base sólo ofrece protonado o neutro: «desprotonado» en metilamina es inválido', async () => {
    const files = await conLigando('metilamina', 'CN');
    const mala = crearPropuestaIonizacion({
      files,
      fileId: 'f_metilamina',
      decisions: { amina_primaria: 'desprotonado' },
      motivo: 'm',
      ahora: AHORA,
    });
    expect(mala.estado).toBe('invalida');
    const buena = crearPropuestaIonizacion({
      files,
      fileId: 'f_metilamina',
      decisions: { amina_primaria: 'neutro' },
      motivo: 'm',
      ahora: AHORA,
    });
    expect(buena.estado).toBe('pendiente');
  });

  test('fileId inexistente: inválida', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaIonizacion({
      files,
      fileId: 'f_no_existe',
      decisions: { acido_carboxilico: 'neutro' },
      motivo: 'm',
      ahora: AHORA,
    });
    expect(p.estado).toBe('invalida');
    expect(p.notaResolucion).toMatch(/no existe|no se encontr/i);
  });

  test('sin archivo de criterios: inválida y sin hash', async () => {
    const files = [smi('acetico', 'CC(=O)O')];
    const p = crearPropuestaIonizacion({
      files,
      fileId: 'f_acetico',
      decisions: { acido_carboxilico: 'neutro' },
      motivo: 'm',
      ahora: AHORA,
    });
    expect(p.estado).toBe('invalida');
    expect(p.criteriosSha256AlProponer).toBeNull();
  });

  test('argumentos mal formados nunca lanzan: decisions no es un objeto', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaIonizacion({
      files,
      fileId: 'f_acetico',
      decisions: null as never,
      motivo: undefined as never,
      ahora: AHORA,
    });
    expect(p.estado).toBe('invalida');
  });
});

describe('propuesta de criterio: reglas de validez al proponer', () => {
  test('pH 5.0: pendiente, con el valor actual leído del archivo y el hash', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA });
    expect(p.estado).toBe('pendiente');
    expect(p.tipo).toBe('criterio');
    expect(p.clave).toBe('ionizacion.pH');
    expect(p.valorActual).toBe('7.4');
    expect(p.valorPropuesto).toBe('5.0');
    expect(p.criteriosSha256AlProponer).toBe(sha256(textoBytes(DEFAULT_CRITERIA_TOML)));
    expect(p.sha256Antes).toBeUndefined();
  });

  test('clave inexistente: inválida', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaCriterio({ files, clave: 'ranking.umbral', valorPropuesto: '1', motivo: 'm', ahora: AHORA });
    expect(p.estado).toBe('invalida');
    expect(p.notaResolucion).toMatch(/ranking\.umbral/);
  });

  test.each([
    ['pH fuera de rango (15)', 'ionizacion.pH', '15'],
    ['pka_min mayor que pka_max (11 > 10)', 'ionizacion.pka_min', '11'],
    ['valor no numérico', 'ionizacion.pH', 'ácido'],
    ['valor vacío', 'ionizacion.pH', '  '],
  ])('%s: inválida y el archivo no cambia', async (_n, clave, valorPropuesto) => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const antes = sha256(gobierna(files).bytes);
    const p = crearPropuestaCriterio({ files, clave, valorPropuesto, motivo: 'm', ahora: AHORA });
    expect(p.estado).toBe('invalida');
    expect(p.notaResolucion).toBeTruthy();
    expect(sha256(gobierna(files).bytes)).toBe(antes);
    expect(texto(gobierna(files))).toBe(DEFAULT_CRITERIA_TOML);
  });

  test('igual al valor actual: inválida', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '7.40', motivo: 'm', ahora: AHORA });
    expect(p.estado).toBe('invalida');
    expect(p.notaResolucion).toMatch(/igual al valor actual/);
  });

  test('sin archivo de criterios: inválida', async () => {
    const p = crearPropuestaCriterio({ files: [], clave: 'ionizacion.pH', valorPropuesto: '5', motivo: 'm', ahora: AHORA });
    expect(p.estado).toBe('invalida');
    expect(p.criteriosSha256AlProponer).toBeNull();
  });
});

describe('aplicar una propuesta de criterio (sólo lo llama la interfaz al confirmar el usuario)', () => {
  test('el archivo que gobierna pasa a pH 5.0, conserva sus comentarios, cambia su hash y lleva la nota de linaje', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const original = gobierna(files);
    const p = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'Abajo del pKa.', ahora: AHORA });
    const r = await aplicarPropuestaCriterio(p, files, 'de acuerdo', DESPUES);

    const esperado = DEFAULT_CRITERIA_TOML.replace('pH = 7.4        #', 'pH = 5.0        #');
    expect(esperado).not.toBe(DEFAULT_CRITERIA_TOML);
    const nuevo = gobierna(r.files);
    expect(texto(nuevo)).toBe(esperado);
    expect(nuevo.sha256).toBe(sha256(textoBytes(esperado)));
    expect(nuevo.sha256).not.toBe(original.sha256);
    expect(nuevo.version).toBe(original.version + 1);

    expect(r.propuesta.estado).toBe('aceptada');
    expect(r.propuesta.resueltaEn).toBe(DESPUES);
    expect(r.propuesta.notaResolucion).toBe('de acuerdo');
    expect(r.propuesta.sha256Antes).toBe(sha256(textoBytes(DEFAULT_CRITERIA_TOML)));
    expect(r.propuesta.sha256Despues).toBe(sha256(textoBytes(esperado)));

    const nota = notaDeLinaje(r.propuesta);
    expect(nuevo.lineageNotes).toContain(nota);
    expect(nota).toMatch(/Propuesta por la IA \(id prop-.+\)/);
    expect(nota).toMatch(/confirmada por el usuario el 2026-12-31T16:30:00.000Z/);
    expect(nota).toContain('ionizacion.pH');
    expect(nota).toContain('Abajo del pKa.');
    // Los demás archivos no se tocan.
    expect(r.files.find((f) => f.id === 'f_acetico')).toBe(files.find((f) => f.id === 'f_acetico'));
  });

  test('Review Focus 1: el archivo cambió por fuera después de proponer → no se aplica, pasa a inválida', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA });
    const editado = await reemplazarArchivoCriterios(
      files,
      gobierna(files).id,
      DEFAULT_CRITERIA_TOML.replace('pH = 7.4', 'pH = 6.0'),
      '2026-12-31T16:10:00.000Z'
    );
    const r = await aplicarPropuestaCriterio(p, editado, '', DESPUES);
    expect(r.propuesta.estado).toBe('invalida');
    expect(r.propuesta.notaResolucion).toMatch(/el archivo de criterios cambió desde que se propuso/);
    expect(r.files).toBe(editado);
    expect(texto(gobierna(r.files))).toContain('pH = 6.0');
    expect(texto(gobierna(r.files))).not.toContain('pH = 5.0');
  });

  test('una propuesta ya resuelta no se vuelve a aplicar', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA });
    const r = await aplicarPropuestaCriterio(p, files, '', DESPUES);
    await expect(aplicarPropuestaCriterio(r.propuesta, r.files, '', DESPUES)).rejects.toThrow(/ya está resuelta/);
  });
});

describe('vigencia al aceptar (Review Focus 2)', () => {
  test('la propuesta de ionización sigue vigente si nada cambió', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA });
    expect(revalidar(p, files)).toEqual({ vigente: true });
  });

  test('el archivo del compuesto se borró → no vigente', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA });
    const r = revalidar(p, files.filter((f) => f.id !== 'f_acetico'));
    expect(r.vigente).toBe(false);
    if (!r.vigente) expect(r.motivo).toMatch(/ya no existe/);
  });

  test('el pH del archivo de criterios cambió → no vigente', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA });
    const editado = await reemplazarArchivoCriterios(files, gobierna(files).id, DEFAULT_CRITERIA_TOML.replace('pH = 7.4', 'pH = 5.0'));
    const r = revalidar(p, editado);
    expect(r.vigente).toBe(false);
    if (!r.vigente) expect(r.motivo).toMatch(/pH/);
  });

  test('el compuesto cambió y ya no tiene el grupo propuesto → no vigente', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA });
    const otro = [files[0], smi('acetico', 'c1ccccc1')];
    expect(revalidar(p, otro).vigente).toBe(false);
  });

  test('aceptarPropuestaIonizacion sobre un archivo borrado: queda inválida, no aceptada', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA });
    const decl = declaracion(p.ph, p.decisions);
    const r = aceptarPropuestaIonizacion(p, [files[0]], decl, '', DESPUES);
    expect(r.estado).toBe('invalida');
    expect(r.notaResolucion).toMatch(/ya no existe/);
  });

  test('propuesta de regla: siempre vigente', () => {
    const p = crearPropuestaRegla({ files: [], titulo: 't', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', ahora: AHORA });
    expect(revalidar(p, [])).toEqual({ vigente: true });
  });
});

describe('rechazar e invalidar', () => {
  test('rechazar guarda nota y fecha y no toca los archivos', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const antes = files.map((f) => f.sha256);
    const p = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA });
    const r = rechazar(p, 'prefiero 7.4', DESPUES);
    expect(r.estado).toBe('rechazada');
    expect(r.notaResolucion).toBe('prefiero 7.4');
    expect(r.resueltaEn).toBe(DESPUES);
    expect(files.map((f) => f.sha256)).toEqual(antes);
    expect(p.estado).toBe('pendiente'); // no muta el original
  });

  test('invalidar guarda el motivo y la fecha', async () => {
    const p = crearPropuestaRegla({ files: [], titulo: 't', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', ahora: AHORA });
    const r = invalidar(p, 'porque sí', DESPUES);
    expect(r.estado).toBe('invalida');
    expect(r.notaResolucion).toBe('porque sí');
    expect(r.resueltaEn).toBe(DESPUES);
  });

  test('no se resuelve dos veces', () => {
    const p = crearPropuestaRegla({ files: [], titulo: 't', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', ahora: AHORA });
    const r = rechazar(p, 'n', DESPUES);
    expect(() => rechazar(r, 'otra', DESPUES)).toThrow(/ya está resuelta/);
    expect(() => invalidar(r, 'otra', DESPUES)).toThrow(/ya está resuelta/);
  });
});

describe('aceptar propuesta de ionización', () => {
  test('con una declaración distinta de la propuesta: modificadaPorUsuario true', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA });
    const r = aceptarPropuestaIonizacion(p, files, declaracion(p.ph, { acido_carboxilico: 'desprotonado' }), 'cambié', DESPUES);
    expect(r.estado).toBe('aceptada');
    expect(r.modificadaPorUsuario).toBe(true);
    expect(r.notaResolucion).toBe('cambié');
    expect(r.resueltaEn).toBe(DESPUES);
    expect(notaDeLinaje(r)).toMatch(/Propuesta por la IA \(id prop-.+\).*confirmada por el usuario el 2026-12-31T16:30:00.000Z/);
    expect(notaDeLinaje(r)).toMatch(/modificada por el usuario/);
  });

  test('con la misma declaración: modificadaPorUsuario false', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA });
    const r = aceptarPropuestaIonizacion(p, files, declaracion(p.ph, { acido_carboxilico: 'neutro' }), '', DESPUES);
    expect(r.estado).toBe('aceptada');
    expect(r.modificadaPorUsuario).toBe(false);
    expect(notaDeLinaje(r)).not.toMatch(/modificada por el usuario/);
  });

  test('una omisión no acepta la propuesta', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA });
    const omision = { ...declaracion(p.ph, {}), declared: false, bypassed: true, bypassReason: 'x' };
    expect(() => aceptarPropuestaIonizacion(p, files, omision, '', DESPUES)).toThrow(/omisión/);
  });
});

describe('propuesta de regla', () => {
  test('pendiente, con sus tres campos; aceptarla no cambia ningún archivo', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const antes = files.map((f) => f.sha256);
    const p = crearPropuestaRegla({
      files,
      titulo: 'Control de tautómeros',
      queControlar: 'Que el tautómero dibujado sea el declarado.',
      errorQueEvita: 'Calcular una especie que nadie eligió.',
      motivo: 'Lo vi en un cálculo.',
      ahora: AHORA,
    });
    expect(p.estado).toBe('pendiente');
    expect(p.tipo).toBe('regla');
    expect(p.titulo).toBe('Control de tautómeros');
    expect(p.criteriosSha256AlProponer).toBe(sha256(textoBytes(DEFAULT_CRITERIA_TOML)));
    const r = aceptarPropuestaRegla(p, 'queda anotada', DESPUES);
    expect(r.estado).toBe('aceptada');
    expect(r.notaResolucion).toBe('queda anotada');
    expect(files.map((f) => f.sha256)).toEqual(antes);
    expect(notaDeLinaje(r)).toMatch(/Propuesta por la IA/);
  });

  test('con campos vacíos o que no son texto: inválida, nunca lanza', () => {
    const p = crearPropuestaRegla({ files: [], titulo: '', queControlar: 5 as never, errorQueEvita: 'e', motivo: 'm', ahora: AHORA });
    expect(p.estado).toBe('invalida');
    expect(p.notaResolucion).toMatch(/titulo|queControlar/);
  });
});

describe('persistencia en la campaña (Review Focus 5)', () => {
  async function tresPropuestas(files: WorkspaceFile[]): Promise<Propuesta[]> {
    const pendiente = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm1', ahora: AHORA });
    const rechazada = rechazar(
      crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm2', ahora: AHORA }),
      'no',
      DESPUES
    );
    const invalida = crearPropuestaRegla({ files, titulo: '', queControlar: 'q', errorQueEvita: 'e', motivo: 'm3', ahora: AHORA });
    return [pendiente, rechazada, invalida];
  }

  function campana(files: WorkspaceFile[], propuestas?: Propuesta[]): Campaign {
    return {
      id: 'camp_p',
      name: 'p',
      description: '',
      createdAt: AHORA,
      updatedAt: AHORA,
      files,
      messages: [],
      ...(propuestas ? { propuestas } : {}),
    };
  }

  test('exportar e importar conserva las propuestas idénticas, con su estado', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const propuestas = await tresPropuestas(files);
    expect(propuestas.map((p) => p.estado)).toEqual(['pendiente', 'rechazada', 'invalida']);
    const { campaign } = await importCampaignFromJson(exportCampaignToJson(campana(files, propuestas)));
    expect(campaign.propuestas).toEqual(propuestas);
  });

  test('importar un paquete sin el campo: propuestas []', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const { campaign } = await importCampaignFromJson(exportCampaignToJson(campana(files)));
    expect(campaign.propuestas).toEqual([]);
  });

  test('cargar una campaña vieja sin el campo: propuestas []; con el campo, intactas', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    expect(normalizarCampanaCargada(campana(files)).campaign.propuestas).toEqual([]);
    const propuestas = await tresPropuestas(files);
    expect(normalizarCampanaCargada(campana(files, propuestas)).campaign.propuestas).toEqual(propuestas);
  });
});

describe('ronda de corrección: proponer no toca los archivos', () => {
  test('crear una propuesta de ionización o de criterio válida deja files intacto', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const copia = [...files];
    const shas = files.map((f) => sha256(f.bytes));
    const i = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA });
    const c = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA });
    expect([i.estado, c.estado]).toEqual(['pendiente', 'pendiente']);
    expect(files).toEqual(copia);
    files.forEach((f, k) => {
      expect(f).toBe(copia[k]);
      expect(sha256(f.bytes)).toBe(shas[k]);
    });
  });

  test('dos pendientes sobre ionizacion.pH: la primera se aplica, la segunda queda inválida y no toca files', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const a = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'a', ahora: AHORA });
    const b = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '6.0', motivo: 'b', ahora: AHORA });
    const ra = await aplicarPropuestaCriterio(a, files, '', DESPUES);
    expect(ra.propuesta.estado).toBe('aceptada');
    const rb = await aplicarPropuestaCriterio(b, ra.files, '', DESPUES);
    expect(rb.propuesta.estado).toBe('invalida');
    expect(rb.propuesta.notaResolucion).toMatch(/cambió desde que se propuso/);
    expect(rb.files).toBe(ra.files);
    expect(texto(gobierna(rb.files))).toContain('pH = 5.0');
  });

  test('aceptarPropuestaIonizacion con una declaración a otro pH: inválida, no lanza', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const p = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA });
    const r = aceptarPropuestaIonizacion(p, files, declaracion(p.ph + 1, { acido_carboxilico: 'neutro' }), '', DESPUES);
    expect(r.estado).toBe('invalida');
    expect(r.notaResolucion).toMatch(/pH/);
    expect(r.notaResolucion).toContain(String(p.ph + 1));
  });
});

describe('ronda de corrección: normalizarPropuestas (carga e importación)', () => {
  const buena = (): Propuesta[] => [
    crearPropuestaRegla({ files: [], titulo: 't', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', ahora: AHORA }),
    rechazar(crearPropuestaRegla({ files: [], titulo: 't2', queControlar: 'q', errorQueEvita: 'e', motivo: 'm', ahora: AHORA }), 'n', DESPUES),
  ];

  test('las bien formadas pasan idénticas, incluidas las resueltas (historial)', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const todas: Propuesta[] = [
      ...buena(),
      crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA }),
      crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA }),
      crearPropuestaCriterio({ files, clave: 'nada.nada', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA }),
    ];
    expect(normalizarPropuestas(JSON.parse(JSON.stringify(todas)))).toEqual({ propuestas: todas, descartadas: 0 });
  });

  test('undefined y null: lista vacía, nada descartado', () => {
    expect(normalizarPropuestas(undefined)).toEqual({ propuestas: [], descartadas: 0 });
    expect(normalizarPropuestas(null)).toEqual({ propuestas: [], descartadas: 0 });
  });

  test('algo que no es lista: lista vacía y una descartada', () => {
    expect(normalizarPropuestas({ a: 1 })).toEqual({ propuestas: [], descartadas: 1 });
  });

  test('basura mezclada con una buena: sólo queda la buena y se cuenta lo descartado', () => {
    const [b] = buena();
    const crudo = [{ estado: 'aceptada', motivo: 5, fileId: 1 }, 'basura', null, 42, b, [], { ...b, id: 7 }, { ...b, origen: 'usuario' }, { ...b, estado: 'hecha' }, { ...b, tipo: 'otra' }, { ...b, titulo: 3 }];
    const r = normalizarPropuestas(crudo);
    expect(r.propuestas).toEqual([b]);
    expect(r.descartadas).toBe(10);
  });

  test('tipos de campo mal puestos por tipo de propuesta se descartan', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const i = crearPropuestaIonizacion({ files, fileId: 'f_acetico', decisions: { acido_carboxilico: 'neutro' }, motivo: 'm', ahora: AHORA });
    const c = crearPropuestaCriterio({ files, clave: 'ionizacion.pH', valorPropuesto: '5.0', motivo: 'm', ahora: AHORA });
    const malas = [
      { ...i, ph: '7.4' },
      { ...i, decisions: { acido_carboxilico: 'omitir' } },
      { ...i, decisions: [] },
      { ...c, valorPropuesto: 5 },
      { ...c, criteriosSha256AlProponer: 3 },
      { ...c, estado: 'aceptada' }, // resuelta sin fecha de resolución
    ];
    expect(normalizarPropuestas(malas)).toEqual({ propuestas: [], descartadas: malas.length });
  });

  test('una propuesta repetida (mismo id) se cuenta como descartada', () => {
    const [b] = buena();
    expect(normalizarPropuestas([b, b])).toEqual({ propuestas: [b], descartadas: 1 });
  });

  test('importar un paquete con basura: conserva las buenas, informa las descartadas y notaDeLinaje no lanza', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const [b] = buena();
    const paquete = JSON.parse(exportCampaignToJson({ id: 'c', name: 'c', description: '', createdAt: AHORA, updatedAt: AHORA, files, messages: [] }));
    paquete.propuestas = [{ estado: 'aceptada', motivo: 5, fileId: 1 }, 'basura', null, 42, b];
    const imp = await importCampaignFromJson(JSON.stringify(paquete));
    expect(imp.campaign.propuestas).toEqual([b]);
    expect(imp.propuestasDescartadas).toBe(4);
    for (const p of imp.campaign.propuestas!) expect(() => notaDeLinaje(p)).not.toThrow();
  });

  test('importar sin basura: 0 descartadas', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const imp = await importCampaignFromJson(exportCampaignToJson({ id: 'c', name: 'c', description: '', createdAt: AHORA, updatedAt: AHORA, files, messages: [] }));
    expect(imp.propuestasDescartadas).toBe(0);
  });

  test('cargar una campaña con basura: normalizarCampanaCargada conserva las buenas e informa', async () => {
    const files = await conLigando('acetico', 'CC(=O)O');
    const [b] = buena();
    const r = normalizarCampanaCargada({
      id: 'c', name: 'c', description: '', createdAt: AHORA, updatedAt: AHORA, files, messages: [],
      propuestas: ['basura', b, 42] as never,
    });
    expect(r.campaign.propuestas).toEqual([b]);
    expect(r.propuestasDescartadas).toBe(2);
  });
});

function textoBytes(t: string): Uint8Array {
  return textToBytes(t);
}

function declaracion(ph: number, decisions: Record<string, string>): ProtonationDeclaration {
  return { ph, groupsDetected: [], decisions, declared: true, declaredAt: DESPUES } as ProtonationDeclaration;
}
