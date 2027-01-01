import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import * as ocl from '../src/engines/ocl3d';
import * as xtb from '../src/engines/xtb';
import { registerOclResources } from '../src/engines/ocl3d';
import type { Campaign, WorkspaceFile } from '../src/types/workspace';
import { auditFileContent, textToBytes } from '../src/lib/provenance';
import {
  DEFAULT_CRITERIA_FILENAME,
  DEFAULT_CRITERIA_TOML,
  NOMBRE_CRITERIOS_ETAPA_ANTERIOR,
  createCriteriaTomlFile,
  parseCriteriaToml,
  updateTomlKeyPreservingComments,
} from '../src/lib/criteria';
import {
  INTERLOCKS_ACTIVOS,
  cargaImplicadaPorProtonacion,
  construirDeclaracion,
  construirOmision,
  detectIonizableGroups,
} from '../src/lib/interlocks';
import { calcularElectronica, calcularGeometria3D, minimizarGeometria } from '../src/lib/calculos';
import { asegurarArchivosBase, crearCampanaVacia, reemplazarArchivoCriterios } from '../src/lib/campanaBase';
import { normalizarCampanaCargada } from '../src/lib/storage';

// Harness de solubilidad (issue #19, incidente I-019, diseño
// docs/superpowers/specs/2026-12-31-harness-solubilidad-design.md). Reglas
// activas: S1 (ionización declarada), S2 (archivo rechazado no se cita sin sus
// discrepancias), S3 (sin convergencia no hay número).
//
// Los valores esperados NO salen de los módulos que se prueban:
// - los hashes se calculan acá con node:crypto;
// - grupos ionizables y cargas se eligen para que la respuesta sea estructural y
//   se cuente a mano: ácido acético tiene UN grupo carboxilo (desprotonado → −1),
//   metilamina UNA amina primaria (protonada → +1), benceno ninguno;
// - número de electrones contado a mano: acetato C2H3O2⁻ = 2·6 + 3·1 + 2·8 + 1 = 32;
//   metilamonio CH3NH3⁺ = 6 + 7 + 6·1 − 1 = 18.
// No se cita ningún pKa: ningún test depende del valor de pKa de un grupo.

const RAIZ = join(import.meta.dirname, '..');

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function smi(name: string, smiles: string): Promise<WorkspaceFile> {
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

async function archivosConCriterios(texto = DEFAULT_CRITERIA_TOML): Promise<WorkspaceFile[]> {
  return [await createCriteriaTomlFile(texto, '2026-12-31T09:00:00.000Z')];
}

function declaracionAcido(ph = 7.4) {
  return construirDeclaracion({
    ph,
    grupos: detectIonizableGroups('CC(=O)O', ph),
    decisiones: { acido_carboxilico: 'desprotonado' },
  });
}

beforeAll(async () => {
  await registerOclResources();
});

describe('archivo de criterios en la campaña', () => {
  test('una campaña nueva trae el archivo de criterios, con su hash', async () => {
    const camp = await crearCampanaVacia('Nueva', 'desc', '2026-12-31T10:00:00.000Z');
    const crit = camp.files.find((f) => f.kind === 'criteria');
    expect(crit, 'falta el archivo de criterios en la campaña nueva').toBeDefined();
    expect(crit!.name).toBe(DEFAULT_CRITERIA_FILENAME);
    expect(crit!.sha256).toBe(sha256(crit!.bytes));
    expect(new TextDecoder().decode(crit!.bytes)).toBe(DEFAULT_CRITERIA_TOML);
  });

  test('el nombre por defecto no es el de la etapa anterior', () => {
    expect(DEFAULT_CRITERIA_FILENAME).not.toBe(NOMBRE_CRITERIOS_ETAPA_ANTERIOR);
  });

  test('el archivo por defecto es válido y el auditor lo acepta con sus claves en los hallazgos', () => {
    const parsed = parseCriteriaToml(DEFAULT_CRITERIA_TOML);
    expect(parsed.errors).toEqual([]);
    expect(parsed.warnings).toEqual([]);
    const audit = auditFileContent(DEFAULT_CRITERIA_FILENAME, 'criteria', textToBytes(DEFAULT_CRITERIA_TOML));
    expect(audit.verdict).toBe('acepta');
    expect(audit.findings.join(' ')).toMatch(/ionizacion\.pH/);
  });

  test('un archivo de criterios inválido lo rechaza el auditor y nombra el error', () => {
    const roto = DEFAULT_CRITERIA_TOML.replace(/pka_max = [0-9.]+/, 'pka_max = 1.0');
    const audit = auditFileContent(DEFAULT_CRITERIA_FILENAME, 'criteria', textToBytes(roto));
    expect(audit.verdict).toBe('rechaza');
    expect(audit.discrepancies.join(' ')).toMatch(/pka_min/);
  });

  test('una campaña vieja aparta su archivo de criterios de la etapa anterior y recibe el nuevo', async () => {
    const viejoBytes = textToBytes('[pose]\nvalor_viejo = 1.0\n');
    const viejo: WorkspaceFile = {
      ...(await smi('x', 'C')),
      id: 'f_criterios_viejos',
      name: NOMBRE_CRITERIOS_ETAPA_ANTERIOR,
      kind: 'criteria',
      bytes: viejoBytes,
      byteLength: viejoBytes.byteLength,
      sha256: sha256(viejoBytes),
    };
    const vieja: Campaign = {
      id: 'camp_vieja',
      name: 'Vieja',
      description: '',
      createdAt: '2026-12-30T10:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
      files: [viejo, await smi('etanol', 'CCO')],
      messages: [],
    };
    const { campaign: normalizada, omitidos } = normalizarCampanaCargada(vieja);
    expect(normalizada.archivosRetirados?.map((f) => f.name)).toEqual([NOMBRE_CRITERIOS_ETAPA_ANTERIOR]);
    expect(omitidos.map((o) => o.name)).toEqual([NOMBRE_CRITERIOS_ETAPA_ANTERIOR]);
    expect(normalizada.files.some((f) => f.kind === 'criteria')).toBe(false);

    const { campaign: lista, cambiada } = await asegurarArchivosBase(normalizada);
    expect(cambiada).toBe(true);
    const nuevos = lista.files.filter((f) => f.kind === 'criteria');
    expect(nuevos.map((f) => f.name)).toEqual([DEFAULT_CRITERIA_FILENAME]);
    // El apartado sigue byte a byte.
    expect(lista.archivosRetirados![0].bytes).toEqual(viejoBytes);
    // Idempotente.
    expect((await asegurarArchivosBase(lista)).cambiada).toBe(false);
  });

  test('un .toml propio del usuario con otro nombre es vigente: no se aparta', async () => {
    const propio: WorkspaceFile = { ...(await smi('x', 'C')), id: 'f_mio', name: 'mis_criterios.toml', kind: 'criteria' };
    const { campaign } = normalizarCampanaCargada({
      id: 'c',
      name: 'c',
      description: '',
      createdAt: '',
      updatedAt: '',
      files: [propio],
      messages: [],
    });
    expect(campaign.files.map((f) => f.name)).toEqual(['mis_criterios.toml']);
    expect(campaign.archivosRetirados).toBeUndefined();
  });
});

describe('cada veredicto registra el hash del archivo de criterios', () => {
  test('geometría 3D: los veredictos y el archivo de salida llevan el SHA-256 de los criterios', async () => {
    const files = await archivosConCriterios();
    const esperado = sha256(files[0].bytes);
    const res = calcularGeometria3D('c1ccccc1', 'benceno', { files });
    expect(res.veredictos.length).toBeGreaterThan(0);
    for (const v of res.veredictos) {
      expect(v.criteriosSha256, `veredicto ${v.regla} sin hash`).toBe(esperado);
      expect(v.criteriosArchivo).toBe(DEFAULT_CRITERIA_FILENAME);
    }
    expect(res.molBlock).toContain(esperado);
    expect(auditFileContent('benceno_conf3d.mol', 'mol3d', textToBytes(res.molBlock)).verdict).toBe('acepta');
  });

  test('electrónica: el JSON lleva el SHA-256 de los criterios en cada veredicto', async () => {
    const files = await archivosConCriterios();
    const esperado = sha256(files[0].bytes);
    const el = await calcularElectronica('c1ccccc1', { files });
    expect(el.harness.veredictos.length).toBeGreaterThan(0);
    for (const v of el.harness.veredictos) expect(v.criteriosSha256).toBe(esperado);
    expect(el.harness.criterios.sha256).toBe(esperado);
  }, 120_000);

  test('el auditor rechaza un archivo de salida cuyo veredicto perdió el hash', async () => {
    const files = await archivosConCriterios();
    const res = calcularGeometria3D('c1ccccc1', 'benceno', { files });
    const sinHash = res.molBlock.split(sha256(files[0].bytes)).join('');
    const audit = auditFileContent('benceno_conf3d.mol', 'mol3d', textToBytes(sinHash));
    expect(audit.verdict).toBe('rechaza');
    expect(audit.discrepancies.join(' ')).toMatch(/hash/i);
  });

  test('sin archivo de criterios no se calcula: falla y lo nombra', async () => {
    expect(() => calcularGeometria3D('c1ccccc1', 'benceno', { files: [] })).toThrowError(/archivo de criterios/);
    await expect(calcularElectronica('c1ccccc1', { files: [] })).rejects.toThrowError(/archivo de criterios/);
  });

  test('con el archivo de criterios inválido no se calcula: falla y nombra el error', async () => {
    const files = await archivosConCriterios(DEFAULT_CRITERIA_TOML.replace(/pka_max = [0-9.]+/, 'pka_max = 1.0'));
    expect(() => calcularGeometria3D('c1ccccc1', 'benceno', { files })).toThrowError(/pka_min/);
  });
});

describe('editar un umbral cambia el hash y el veredicto siguiente lo refleja', () => {
  test('pH 7.4 → 5.0: hash nuevo, comentarios intactos, veredicto con el hash nuevo', async () => {
    const files = await archivosConCriterios();
    const shaAntes = sha256(files[0].bytes);
    const antes = calcularGeometria3D('c1ccccc1', 'benceno', { files });
    expect(antes.veredictos[0].criteriosSha256).toBe(shaAntes);

    const texto = updateTomlKeyPreservingComments(DEFAULT_CRITERIA_TOML, 'ionizacion', 'pH', 5.0);
    // Las líneas de comentario se conservan todas.
    const comentarios = (t: string) => t.split('\n').filter((l) => l.includes('#')).map((l) => l.slice(l.indexOf('#')));
    expect(comentarios(texto)).toEqual(comentarios(DEFAULT_CRITERIA_TOML));
    const editados = await reemplazarArchivoCriterios(files, files[0].id, texto, '2026-12-31T11:00:00.000Z');
    const crit = editados.find((f) => f.kind === 'criteria')!;
    const shaDespues = sha256(textToBytes(texto));
    expect(crit.sha256).toBe(shaDespues);
    expect(shaDespues).not.toBe(shaAntes);
    expect(crit.version).toBe(2);
    expect(crit.lineageNotes?.join(' ')).toContain(shaAntes.slice(0, 12));

    const despues = calcularGeometria3D('c1ccccc1', 'benceno', { files: editados });
    for (const v of despues.veredictos) expect(v.criteriosSha256).toBe(shaDespues);
  });
});

describe('S1: estado de ionización declarado antes de calcular', () => {
  test('detección estructural: ácido acético, metilamina, benceno', () => {
    const acido = detectIonizableGroups('CC(=O)O', 7.4);
    expect(acido.map((g) => [g.type, g.count])).toEqual([['acido_carboxilico', 1]]);
    const amina = detectIonizableGroups('CN', 7.4);
    expect(amina.map((g) => [g.type, g.count])).toEqual([['amina_primaria', 1]]);
    expect(detectIonizableGroups('c1ccccc1', 7.4)).toEqual([]);
  });

  test('la detección no depende de la ventana de pKa: todo grupo detectado pide declaración', async () => {
    // Ventana que no contiene ningún pKa posible: el grupo se sigue detectando.
    const lejos = DEFAULT_CRITERIA_TOML.replace(/pka_min = [0-9.]+/, 'pka_min = 100.0').replace(
      /pka_max = [0-9.]+/,
      'pka_max = 200.0'
    );
    const files = await archivosConCriterios(lejos);
    expect(() => calcularGeometria3D('CC(=O)O', 'acetico', { files })).toThrowError(/S1/);
  });

  test('la ventana de pKa decide qué grupos quedan sin sugerencia preseleccionada', () => {
    // [0, 14] contiene cualquier pKa acuoso: el grupo es ambiguo. [100, 200] no contiene ninguno.
    expect(detectIonizableGroups('CC(=O)O', 7.4, { pkaMin: 0, pkaMax: 14 })[0].ambiguo).toBe(true);
    expect(detectIonizableGroups('CC(=O)O', 7.4, { pkaMin: 100, pkaMax: 200 })[0].ambiguo).toBe(false);
  });

  test('cargas implicadas contadas a mano', () => {
    expect(cargaImplicadaPorProtonacion(declaracionAcido())).toBe(-1);
    const amina = construirDeclaracion({
      ph: 7.4,
      grupos: detectIonizableGroups('CN', 7.4),
      decisiones: { amina_primaria: 'protonado' },
    });
    expect(cargaImplicadaPorProtonacion(amina)).toBe(1);
    const neutro = construirDeclaracion({
      ph: 7.4,
      grupos: detectIonizableGroups('CC(=O)O', 7.4),
      decisiones: { acido_carboxilico: 'neutro' },
    });
    expect(cargaImplicadaPorProtonacion(neutro)).toBe(0);
  });

  test('con un grupo ionizable y sin declaración, geometría 3D no corre y dice por qué', async () => {
    const files = await archivosConCriterios();
    expect(() => calcularGeometria3D('CC(=O)O', 'acetico', { files })).toThrowError(
      /S1.*(ácido carboxílico|Ácido carboxílico).*sin estado de ionización declarado/i
    );
  });

  test('con un grupo ionizable y sin declaración, la minimización no corre', async () => {
    const files = await archivosConCriterios();
    expect(() => minimizarGeometria('CN\tmetilamina\n', 'smiles', 'm', 'metilamina.smi', { files })).toThrowError(/S1/);
  });

  test('con un grupo ionizable y sin declaración, electrónica no corre y xTB no se llama', async () => {
    const files = await archivosConCriterios();
    const espia = vi.spyOn(xtb, 'gfn2SinglePoint');
    try {
      await expect(calcularElectronica('CC(=O)O', { files })).rejects.toThrowError(/S1/);
      expect(espia).not.toHaveBeenCalled();
    } finally {
      espia.mockRestore();
    }
  });

  test('sin grupos ionizables (benceno) corre sin declaración, con carga 0', async () => {
    const files = await archivosConCriterios();
    const el = await calcularElectronica('c1ccccc1', { files });
    expect(el.charge).toBe(0);
    expect(el.harness.veredictos.find((v) => v.regla === 'S1')?.estado).toBe('pasa');
  }, 120_000);

  test('acetato declarado desprotonado: la carga que usa xTB es la declarada (−1)', async () => {
    const files = await archivosConCriterios();
    const el = await calcularElectronica('CC(=O)[O-]', { files, declaracion: declaracionAcido() });
    expect(el.charge).toBe(-1);
    expect(el.nElectrons).toBe(32);
    expect(el.harness.ionizacion?.cargaDeclarada).toBe(-1);
  }, 120_000);

  test('metilamonio declarado protonado: la carga que usa xTB es la declarada (+1)', async () => {
    const files = await archivosConCriterios();
    const decl = construirDeclaracion({
      ph: 7.4,
      grupos: detectIonizableGroups('C[NH3+]', 7.4),
      decisiones: { amina_primaria: 'protonado' },
    });
    const el = await calcularElectronica('C[NH3+]', { files, declaracion: decl });
    expect(el.charge).toBe(1);
    expect(el.nElectrons).toBe(18);
  }, 120_000);

  test('geometría 3D de acetato declarado: el .mol lleva la carga −1 y la declaración', async () => {
    const files = await archivosConCriterios();
    const res = calcularGeometria3D('CC(=O)[O-]', 'acetato', { files, declaracion: declaracionAcido() });
    expect(res.cargaUsada).toBe(-1);
    expect(res.molBlock).toMatch(/M {2}CHG {2}1 +\d+ +-1/);
    expect(res.molBlock).toContain('> <IONIZACION>');
  });

  test('declarado desprotonado sobre la estructura neutra: bloquea nombrando el grupo y los dos estados', async () => {
    // Ronda de correcciones (C1): S1 compara primero grupo por grupo.
    const files = await archivosConCriterios();
    expect(() => calcularGeometria3D('CC(=O)O', 'acetico', { files, declaracion: declaracionAcido() })).toThrowError(
      /S1.*Ácido carboxílico.*dibujado neutro.*declaró desprotonado/
    );
  });

  test('grupos de acuerdo pero carga total distinta (fosfonato con dos O⁻, declarado −1): bloquea nombrando las dos cargas', async () => {
    // Contado a mano: dos oxígenos con carga −1 → carga formal −2; «desprotonado» suma −1 por grupo.
    const files = await archivosConCriterios();
    const decl = construirDeclaracion({
      ph: 7.4,
      grupos: detectIonizableGroups('CP(=O)([O-])[O-]', 7.4),
      decisiones: { fosfato: 'desprotonado' },
    });
    expect(() => calcularGeometria3D('CP(=O)([O-])[O-]', 'metilfosfonato', { files, declaracion: decl })).toThrowError(
      /S1.*carga formal -2.*implica -1/
    );
  });

  test('una declaración hecha a otro pH que el de los criterios bloquea', async () => {
    const files = await archivosConCriterios(
      updateTomlKeyPreservingComments(DEFAULT_CRITERIA_TOML, 'ionizacion', 'pH', 5.0)
    );
    expect(() =>
      calcularGeometria3D('CC(=O)[O-]', 'acetato', { files, declaracion: declaracionAcido(7.4) })
    ).toThrowError(/S1.*pH/);
  });

  test('una declaración de otros grupos no vale para esta estructura', async () => {
    const files = await archivosConCriterios();
    expect(() => calcularGeometria3D('C[NH3+]', 'metilamonio', { files, declaracion: declaracionAcido() })).toThrowError(
      /S1/
    );
  });

  test('la minimización de un .mol hereda la declaración que viaja en su contenido', async () => {
    const files = await archivosConCriterios();
    const conf = calcularGeometria3D('CC(=O)[O-]', 'acetato', { files, declaracion: declaracionAcido() });
    const min = minimizarGeometria(conf.molBlock, 'mol3d', 'acetato_min', 'acetato_conf3d.mol', { files });
    expect(min.cargaUsada).toBe(-1);
    expect(min.veredictos.find((v) => v.regla === 'S1')?.estado).toBe('pasa');
  });

  test('omitir deja constancia: corre con la carga dibujada y el auditor rechaza la salida', async () => {
    const files = await archivosConCriterios();
    const omision = construirOmision({
      ph: 7.4,
      grupos: detectIonizableGroups('CC(=O)O', 7.4),
      motivo: 'exploración sin pH definido',
    });
    const res = calcularGeometria3D('CC(=O)O', 'acetico', { files, declaracion: omision });
    expect(res.cargaUsada).toBe(0);
    expect(res.veredictos.find((v) => v.regla === 'S1')?.estado).toBe('omitida');
    expect(res.molBlock).toContain('exploración sin pH definido');
    const audit = auditFileContent('acetico_conf3d.mol', 'mol3d', textToBytes(res.molBlock));
    expect(audit.verdict).toBe('rechaza');
    expect(audit.discrepancies.join(' ')).toMatch(/S1.*omiti/i);
  });

  test('omitir sin motivo no se acepta', () => {
    expect(() => construirOmision({ ph: 7.4, grupos: detectIonizableGroups('CC(=O)O', 7.4), motivo: '  ' })).toThrowError(
      /motivo/
    );
  });

  test('declarar sin decidir todos los grupos no se acepta', () => {
    expect(() =>
      construirDeclaracion({ ph: 7.4, grupos: detectIonizableGroups('NCC(=O)O', 7.4), decisiones: { amina_primaria: 'protonado' } })
    ).toThrowError(/acido_carboxilico|Ácido carboxílico/);
  });
});

describe('S3: sin convergencia no hay número', () => {
  test('MMFF94 sin converger: la geometría falla nombrando S3', async () => {
    const files = await archivosConCriterios();
    const real = ocl.minimizeMmff94;
    const espia = vi.spyOn(ocl, 'minimizeMmff94').mockImplementation((mf, o) => ({ ...real(mf, o), converged: false }));
    try {
      expect(() => calcularGeometria3D('c1ccccc1', 'benceno', { files })).toThrowError(/S3.*MMFF94 no convergió/);
    } finally {
      espia.mockRestore();
    }
  });

  test('SCF de xTB sin converger: electrónica falla nombrando S3 y no devuelve número', async () => {
    const files = await archivosConCriterios();
    const espia = vi.spyOn(xtb, 'gfn2SinglePoint').mockResolvedValue({
      energyHartree: -1,
      homoEv: NaN,
      lumoEv: NaN,
      gapEv: NaN,
      dipoleDebye: NaN,
      converged: false,
      iterations: 250,
      charge: 0,
      method: xtb.XTB_METHOD,
    });
    try {
      await expect(calcularElectronica('c1ccccc1', { files })).rejects.toThrowError(/S3.*SCF/);
    } finally {
      espia.mockRestore();
    }
  });
});

describe('interlocks activos y criterios: sólo lo que corre', () => {
  test('los interlocks activos son exactamente S1, S2, S3, R1 y S4–S9', () => {
    expect(INTERLOCKS_ACTIVOS.map((i) => i.regla)).toEqual(['S1', 'S2', 'S3', 'R1', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9']);
  });

  function archivosSrc(ruta: string): string[] {
    if (statSync(ruta).isFile()) return [ruta];
    return readdirSync(ruta).flatMap((n) => archivosSrc(join(ruta, n)));
  }

  // Corrección M3: una clave que sólo aparece en un comentario no cuenta como consumida.
  function sinComentarios(fuente: string): string {
    return fuente.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  }
  function usaClave(fuente: string, clave: string): boolean {
    return new RegExp(`\\.${clave.replace('.', '\\.')}\\b`).test(fuente);
  }

  test('control: una clave que sólo está en un comentario no cuenta', () => {
    expect(usaClave(sinComentarios('// lee c.ionizacion.pH\nconst x = 1;'), 'ionizacion.pH')).toBe(false);
    expect(usaClave(sinComentarios('/* c.ionizacion.pH */ const x = 1;'), 'ionizacion.pH')).toBe(false);
    expect(usaClave(sinComentarios('const x = c.ionizacion.pH; // nota'), 'ionizacion.pH')).toBe(true);
  });

  test('toda clave del archivo de criterios por defecto tiene un consumidor fuera de criteria.ts', () => {
    // Las claves se leen del texto con una expresión propia del test, no con el parser del módulo.
    const claves: string[] = [];
    let seccion = '';
    for (const linea of DEFAULT_CRITERIA_TOML.split('\n')) {
      const sinComentario = linea.replace(/#.*/, '').trim();
      const sec = sinComentario.match(/^\[([A-Za-z0-9_]+)\]$/);
      if (sec) {
        seccion = sec[1];
        continue;
      }
      const kv = sinComentario.match(/^([A-Za-z0-9_]+)\s*=/);
      if (kv) claves.push(`${seccion}.${kv[1]}`);
    }
    expect(claves.length, 'el archivo por defecto no declara ninguna clave').toBeGreaterThan(0);

    const fuentes = archivosSrc(join(RAIZ, 'src'))
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .filter((f) => relative(RAIZ, f) !== join('src', 'lib', 'criteria.ts'))
      .map((f) => sinComentarios(readFileSync(f, 'utf8')))
      .join('\n');
    for (const clave of claves) {
      expect(usaClave(fuentes, clave), `la clave ${clave} no la lee ningún control`).toBe(true);
    }
  });

  test('el pH del archivo de criterios gobierna la declaración', async () => {
    const files = await archivosConCriterios(
      updateTomlKeyPreservingComments(DEFAULT_CRITERIA_TOML, 'ionizacion', 'pH', 5.0)
    );
    const res = calcularGeometria3D('CC(=O)[O-]', 'acetato', { files, declaracion: declaracionAcido(5.0) });
    expect(res.veredictos.find((v) => v.regla === 'S1')?.estado).toBe('pasa');
  });
});

describe('la app calcula sólo a través del harness', () => {
  const app = readFileSync(join(RAIZ, 'src', 'App.tsx'), 'utf8');

  test('App.tsx no llama a los motores sin gobernar', () => {
    for (const crudo of ['generate3DConformerMol(', 'minimizeGeometry3D(', 'computeElectronicProperties(', 'computeDescriptorsFromSmiles(']) {
      expect(app, crudo).not.toContain(crudo);
    }
    expect(app).toContain('ejecutarPaso(');
  });

  test('el ejecutor de pasos calcula sólo con las funciones gobernadas', () => {
    const ejecutor = readFileSync(join(RAIZ, 'src', 'lib', 'experimentos', 'ejecutor.ts'), 'utf8');
    for (const gobernado of ['calcularGeometria3D(', 'minimizarGeometria(', 'calcularElectronica(', 'calcularDescriptores(']) {
      expect(ejecutor, gobernado).toContain(gobernado);
    }
    for (const crudo of ['generate3DConformerMol(', 'minimizeGeometry3D(', 'computeElectronicProperties(', 'computeDescriptorsFromSmiles(']) {
      expect(ejecutor, crudo).not.toContain(crudo);
    }
  });

  test('la campaña nueva y la hidratación de las guardadas salen de campanaBase', () => {
    expect(app).toContain('crearCampanaVacia(');
    expect(app).toContain('asegurarArchivosBase(');
    expect(app).not.toMatch(/async function crearCampanaVacia/);
  });

  test('la app abre la ventana de declaración de ionización', () => {
    expect(app).toContain('DeclaracionIonizacionModal');
  });
});

describe('S2 en el contexto del modelo', () => {
  test('el bloque de un archivo rechazado nombra el interlock S2 y lleva sus discrepancias', async () => {
    const { armarArchivoParaModelo, bloqueDeArchivoParaPrompt } = await import('../src/lib/contextoArchivos');
    const f = await smi('x', 'C');
    const rechazado = { ...f, audit: { verdict: 'rechaza' as const, findings: [], discrepancies: ['contradicción A'] } };
    const bloque = bloqueDeArchivoParaPrompt(armarArchivoParaModelo(rechazado, 'L1: C'));
    expect(bloque).toContain('S2');
    expect(bloque).toContain('contradicción A');
  });
});
