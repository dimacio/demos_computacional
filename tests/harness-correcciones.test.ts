import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { registerOclResources, OCL_METHOD } from '../src/engines/ocl3d';
import type { Campaign, WorkspaceFile } from '../src/types/workspace';
import { auditFileContent, textToBytes, bytesToBase64 } from '../src/lib/provenance';
import {
  DEFAULT_CRITERIA_FILENAME,
  DEFAULT_CRITERIA_TOML,
  NOMBRE_CRITERIOS_ETAPA_ANTERIOR,
  createCriteriaTomlFile,
  esArchivoCriteriosGobernante,
  resolveCampaignCriteria,
  updateTomlKeyPreservingComments,
} from '../src/lib/criteria';
import {
  CATALOGO_GRUPOS,
  construirDeclaracion,
  detectIonizableGroups,
  discrepanciaDeDeclaracion,
  estructuraParaIonizacion,
  InterlockError,
} from '../src/lib/interlocks';
import { INTERLOCKS_ACTIVOS } from '../src/lib/reglasActivas';
import { calcularGeometria3D } from '../src/lib/calculos';
import {
  asegurarArchivosBase,
  puedeBorrarse,
  reemplazarArchivoCriterios,
  registrarIntentoBloqueado,
} from '../src/lib/campanaBase';
import {
  apartarArchivosRetirados,
  exportCampaignToJson,
  importCampaignFromJson,
  reauditarCampana,
} from '../src/lib/storage';
import { armarArchivoParaModelo, bloqueDeArchivoParaPrompt } from '../src/lib/contextoArchivos';
import { buildHelpPlainTextForRag } from '../src/data/helpManual';

// Ronda de correcciones del harness (revisión independiente, 31-dic-2026).
// Valores esperados estructurales, contados a mano: glicina tiene UNA amina
// primaria y UN carboxilo; dibujada como [NH3+]CC(=O)[O-] la amina está
// protonada (N con carga +1) y el carboxilo desprotonado (O con carga −1); como
// NCC(=O)O, los dos neutros. Hashes con node:crypto. Ningún pKa.

const RAIZ = join(import.meta.dirname, '..');
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

function archivo(name: string, kind: WorkspaceFile['kind'], texto: string, extra: Partial<WorkspaceFile> = {}): WorkspaceFile {
  const bytes = textToBytes(texto);
  return {
    id: `f_${name}`,
    name,
    kind,
    bytes,
    byteLength: bytes.byteLength,
    sha256: sha256(bytes),
    createdAt: '2026-12-31T10:00:00.000Z',
    version: 1,
    origin: { type: 'uploaded', parentFileIds: [] },
    audit: { verdict: 'acepta', findings: [], discrepancies: [] },
    selectedForContext: true,
    ...extra,
  };
}

const criteriosBase = () => createCriteriaTomlFile(DEFAULT_CRITERIA_TOML, '2026-12-31T09:00:00.000Z');

function declarar(smiles: string, decisiones: Record<string, string>) {
  return construirDeclaracion({
    ph: 7.4,
    grupos: detectIonizableGroups(smiles, 7.4),
    decisiones: decisiones as never,
  });
}

function campana(files: WorkspaceFile[]): Campaign {
  return {
    id: 'camp_t',
    name: 't',
    description: '',
    createdAt: '2026-12-31T09:00:00.000Z',
    updatedAt: '2026-12-31T09:00:00.000Z',
    files,
    messages: [],
  };
}

function srcTs(ruta = join(RAIZ, 'src')): string[] {
  if (statSync(ruta).isFile()) return [ruta];
  return readdirSync(ruta).flatMap((n) => srcTs(join(ruta, n)));
}

beforeAll(async () => {
  await registerOclResources();
});

describe('C1: S1 compara grupo por grupo el estado dibujado con el declarado', () => {
  test('estado dibujado de cada grupo, contado a mano', () => {
    const zw = detectIonizableGroups('[NH3+]CC(=O)[O-]', 7.4);
    expect(zw.find((g) => g.type === 'amina_primaria')?.estadosDibujados).toEqual(['protonado']);
    expect(zw.find((g) => g.type === 'acido_carboxilico')?.estadosDibujados).toEqual(['desprotonado']);
    const neutra = detectIonizableGroups('NCC(=O)O', 7.4);
    expect(neutra.find((g) => g.type === 'amina_primaria')?.estadosDibujados).toEqual(['neutro']);
    expect(neutra.find((g) => g.type === 'acido_carboxilico')?.estadosDibujados).toEqual(['neutro']);
  });

  test('glicina dibujada neutra y declarada zwitterión: bloquea nombrando el grupo y los dos estados', async () => {
    const files = [await criteriosBase()];
    const decl = declarar('NCC(=O)O', { amina_primaria: 'protonado', acido_carboxilico: 'desprotonado' });
    expect(() => calcularGeometria3D('NCC(=O)O', 'glicina', { files, declaracion: decl })).toThrowError(
      /S1.*Amina primaria.*dibujad[oa] neutr[oa].*declar[oó].*protonad/
    );
  });

  test('glicina dibujada zwitterión y declarada neutra: bloquea', async () => {
    const files = [await criteriosBase()];
    const decl = declarar('[NH3+]CC(=O)[O-]', { amina_primaria: 'neutro', acido_carboxilico: 'neutro' });
    expect(() => calcularGeometria3D('[NH3+]CC(=O)[O-]', 'glicina', { files, declaracion: decl })).toThrowError(
      /S1.*dibujad[oa] protonad[oa].*declar[oó].*neutr/
    );
  });

  test('glicina zwitterión declarada zwitterión y glicina neutra declarada neutra: pasan', async () => {
    const files = [await criteriosBase()];
    const zw = calcularGeometria3D('[NH3+]CC(=O)[O-]', 'glicina', {
      files,
      declaracion: declarar('[NH3+]CC(=O)[O-]', { amina_primaria: 'protonado', acido_carboxilico: 'desprotonado' }),
    });
    expect(zw.cargaUsada).toBe(0);
    const ne = calcularGeometria3D('NCC(=O)O', 'glicina', {
      files,
      declaracion: declarar('NCC(=O)O', { amina_primaria: 'neutro', acido_carboxilico: 'neutro' }),
    });
    expect(ne.cargaUsada).toBe(0);
  });

  test('discrepanciaDeDeclaracion: null si coincide, mensaje si no (la usa la ventana)', () => {
    const e = estructuraParaIonizacion({ smiles: 'NCC(=O)O' });
    const grupos = detectIonizableGroups(e.smiles, 7.4);
    const ok = declarar('NCC(=O)O', { amina_primaria: 'neutro', acido_carboxilico: 'neutro' });
    const mal = declarar('NCC(=O)O', { amina_primaria: 'protonado', acido_carboxilico: 'desprotonado' });
    expect(discrepanciaDeDeclaracion({ grupos, cargaEstructura: e.cargaFormal, declaracion: ok })).toBeNull();
    expect(discrepanciaDeDeclaracion({ grupos, cargaEstructura: e.cargaFormal, declaracion: mal })).toMatch(/Amina primaria/);
  });
});

describe('I1: gobierna sólo criterios.toml', () => {
  test('otro .toml más nuevo no gobierna', async () => {
    const gob = await criteriosBase();
    const otroTexto = updateTomlKeyPreservingComments(DEFAULT_CRITERIA_TOML, 'ionizacion', 'pH', 5.0);
    const otro = archivo('mis_criterios.toml', 'criteria', otroTexto, { version: 9, createdAt: '2027-01-01T00:00:00.000Z' });
    const files = [gob, otro];
    const r = resolveCampaignCriteria(files);
    expect(r.fileName).toBe(DEFAULT_CRITERIA_FILENAME);
    expect(r.sha256).toBe(sha256(gob.bytes));
    expect(esArchivoCriteriosGobernante(gob)).toBe(true);
    expect(esArchivoCriteriosGobernante(otro)).toBe(false);
    const res = calcularGeometria3D('c1ccccc1', 'benceno', { files });
    expect(res.veredictos[0].criteriosSha256).toBe(sha256(gob.bytes));
  });

  test('sin criterios.toml, otro .toml no lo reemplaza: bloquea', () => {
    const otro = archivo('mis_criterios.toml', 'criteria', DEFAULT_CRITERIA_TOML);
    expect(resolveCampaignCriteria([otro]).valid).toBe(false);
    expect(() => calcularGeometria3D('c1ccccc1', 'b', { files: [otro] })).toThrowError(/criterios\.toml/);
  });

  test('guardar escribe en el archivo que se está viendo, nunca en otro', async () => {
    const gob = await criteriosBase();
    const otro = archivo('mis_criterios.toml', 'criteria', DEFAULT_CRITERIA_TOML);
    const texto = updateTomlKeyPreservingComments(DEFAULT_CRITERIA_TOML, 'ionizacion', 'pH', 6.0);
    const despues = await reemplazarArchivoCriterios([gob, otro], otro.id, texto, '2026-12-31T12:00:00.000Z');
    expect(despues.find((f) => f.id === gob.id)!.sha256).toBe(gob.sha256);
    expect(despues.find((f) => f.id === otro.id)!.sha256).toBe(sha256(textToBytes(texto)));
  });

  test('el inspector avisa cuando el archivo no gobierna los veredictos', () => {
    const fi = readFileSync(join(RAIZ, 'src', 'components', 'FileInspector.tsx'), 'utf8');
    expect(fi).toContain('esArchivoCriteriosGobernante');
    expect(fi).toContain('no gobierna los veredictos');
  });
});

describe('I2: el archivo que gobierna no se borra; si falta, se recrea con constancia', () => {
  test('puedeBorrarse rechaza el que gobierna, con motivo; acepta otro .toml', async () => {
    const gob = await criteriosBase();
    const r = puedeBorrarse(gob);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toContain(DEFAULT_CRITERIA_FILENAME);
    expect(puedeBorrarse(archivo('mis_criterios.toml', 'criteria', DEFAULT_CRITERIA_TOML)).ok).toBe(true);
  });

  test('la app pasa el borrado por puedeBorrarse', () => {
    const app = readFileSync(join(RAIZ, 'src', 'App.tsx'), 'utf8');
    expect(app).toContain('puedeBorrarse(');
  });

  test('una campaña guardada sin el archivo lo recibe con constancia persistente', async () => {
    const { campaign } = await asegurarArchivosBase(campana([archivo('etanol.smi', 'smiles', 'CCO\n')]), '2026-12-31T13:00:00.000Z');
    const crit = campaign.files.find((f) => f.name === DEFAULT_CRITERIA_FILENAME)!;
    const nota = (crit.lineageNotes ?? []).join(' ');
    expect(nota).toMatch(/[Rr]ecread/);
    expect(nota).toContain('2026-12-31T13:00:00.000Z');
    expect(nota).toContain(sha256(crit.bytes).slice(0, 12));
    // Viaja con la campaña: se exporta.
    expect(exportCampaignToJson(campaign)).toContain(sha256(crit.bytes).slice(0, 12));
  });

  test('el manual ya no dice que el archivo se puede borrar', () => {
    expect(buildHelpPlainTextForRag()).not.toMatch(/criterios\.toml borrado/);
  });
});

describe('I3: un intento bloqueado deja rastro persistente, sin números', () => {
  test('registrarIntentoBloqueado anota herramienta, regla, motivo, fecha y hash en el linaje', async () => {
    const crit = await criteriosBase();
    const lig = archivo('acetico.smi', 'smiles', 'CC(=O)O\tacetico\n');
    let err: unknown;
    try {
      calcularGeometria3D('CC(=O)O', 'acetico', { files: [crit, lig] });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(InterlockError);
    const files = registrarIntentoBloqueado([crit, lig], lig.id, 'geometry_3d', err as InterlockError, '2026-12-31T14:00:00.000Z');
    const nota = files.find((f) => f.id === lig.id)!.lineageNotes!.at(-1)!;
    expect(nota).toContain('geometry_3d');
    expect(nota).toContain('S1');
    expect(nota).toContain('sin estado de ionización declarado');
    expect(nota).toContain('2026-12-31T14:00:00.000Z');
    expect(nota).toContain(sha256(crit.bytes).slice(0, 12));
    expect(nota).not.toMatch(/kcal|eV|Hartree/);

    // Se exporta y vuelve al importar.
    const imp = await importCampaignFromJson(exportCampaignToJson(campana(files)));
    expect(imp.campaign.files.find((f) => f.name === 'acetico.smi')!.lineageNotes!.at(-1)).toBe(nota);
  });

  test('executeToolAction registra los bloqueos S1/S3', () => {
    const app = readFileSync(join(RAIZ, 'src', 'App.tsx'), 'utf8');
    expect(app).toContain('registrarIntentoBloqueado(');
  });
});

describe('I4: salidas de herramientas gobernadas sin bloque de harness', () => {
  const molSinHarness = [
    'x',
    '  OpenChemLib 3D',
    '',
    '  1  0  0  0  0  0  0  0  0  0999 V2000',
    '    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
    'M  END',
    '> <METHOD>',
    OCL_METHOD,
    '',
    '$$$$',
    '',
  ].join('\n');
  const jsonSinHarness = JSON.stringify({ smiles: 'C', method: 'GFN2-xTB (occjs 0.9.7)', converged: true, homoEv: -10 }, null, 2) + '\n';

  test('el auditor marca «no gobernada» un .mol de geometría y un .json de electrónica sin harness', () => {
    for (const [n, k, t] of [
      ['x_conf3d.mol', 'mol3d', molSinHarness],
      ['x_electronica.json', 'electronic', jsonSinHarness],
    ] as const) {
      const a = auditFileContent(n, k, textToBytes(t));
      expect(a.verdict, n).not.toBe('acepta');
      expect(a.discrepancies.join(' '), n).toMatch(/no gobernada/i);
    }
  });

  test('un .mol subido por el usuario (sin propiedad METHOD) sigue aceptado', () => {
    const subido = molSinHarness.replace(`> <METHOD>\n${OCL_METHOD}\n\n`, '');
    expect(auditFileContent('mio.mol', 'mol3d', textToBytes(subido)).verdict).toBe('acepta');
  });

  test('la discrepancia viaja al modelo (S2)', () => {
    const f = archivo('x_conf3d.mol', 'mol3d', molSinHarness);
    const f2 = { ...f, audit: auditFileContent(f.name, f.kind, f.bytes) };
    expect(bloqueDeArchivoParaPrompt(armarArchivoParaModelo(f2, 'L1: x'))).toMatch(/no gobernada/i);
  });

  test('al cargar se re-audita en vez de confiar en la auditoría guardada; la de integridad se conserva', async () => {
    const f = archivo('x_conf3d.mol', 'mol3d', molSinHarness); // audit guardado: acepta
    const roto = archivo('y.smi', 'smiles', 'CCO\n', {
      audit: { verdict: 'rechaza', findings: [], discrepancies: ['Integridad alterada al importar: hash esperado a ≠ calculado b.'] },
    });
    const c = await reauditarCampana(campana([f, roto]));
    expect(c.files[0].audit.verdict).not.toBe('acepta');
    expect(c.files[1].audit.verdict).toBe('rechaza');
    expect(c.files[1].audit.discrepancies.join(' ')).toMatch(/Integridad alterada/);
  });

  test('al importar se re-audita', async () => {
    const f = archivo('x_conf3d.mol', 'mol3d', molSinHarness);
    const { bytes, ...resto } = f;
    const paquete = JSON.stringify({
      name: 'p',
      description: '',
      createdAt: '2026-12-31T10:00:00.000Z',
      files: [{ ...resto, bytesBase64: bytesToBase64(bytes) }],
      messages: [],
    });
    const { campaign } = await importCampaignFromJson(paquete);
    expect(campaign.files[0].audit.verdict).not.toBe('acepta');
  });
});

describe('I5: no se guarda una declaración que va a bloquear', () => {
  test('la ventana deshabilita «Declarar y calcular» con la discrepancia del mismo chequeo que S1', () => {
    const m = readFileSync(join(RAIZ, 'src', 'components', 'InterlockModals.tsx'), 'utf8');
    expect(m).toContain('discrepanciaDeDeclaracion(');
    expect(m).toMatch(/disabled=\{!completa \|\| discrepancia !== null\}/);
  });
});

describe('I6: notas del catálogo neutras respecto del pH y sin nada de unión a receptor', () => {
  test('ninguna nota menciona un pH, ranking, puentes salinos ni catión-π; fosfato sin dianión', () => {
    for (const [tipo, meta] of Object.entries(CATALOGO_GRUPOS)) {
      expect(meta.note, tipo).not.toMatch(/7[,.]4|pH fisiol|ranking|puente|cati[oó]n-?π/i);
    }
    expect(CATALOGO_GRUPOS.fosfato.note).not.toMatch(/di-?desprotonad|mono- o di/i);
  });

  test('la ventana dice que el pKa de catálogo es aproximado y sin fuente verificada', () => {
    const m = readFileSync(join(RAIZ, 'src', 'components', 'InterlockModals.tsx'), 'utf8');
    expect(m).toMatch(/pKa[^<]*aproximado[^<]*sin fuente verificada/);
  });
});

describe('M1/M2: apartado por nombre', () => {
  test('el apartado por nombre dice el motivo y no deja el archivo en los dos lados', () => {
    const viejo = archivo(NOMBRE_CRITERIOS_ETAPA_ANTERIOR, 'criteria', '[x]\n');
    const tipo = archivo('a.dlg', 'dlg' as WorkspaceFile['kind'], 'x\n');
    const r = apartarArchivosRetirados([viejo, tipo]);
    expect(r.files).toEqual([]);
    expect(r.omitidos.find((o) => o.name === viejo.name)?.motivo).toBe('criterios_etapa_anterior');
    expect(r.omitidos.find((o) => o.name === 'a.dlg')?.motivo).toBe('tipo_retirado');
    // Ya apartado y otra vez en files: sale de files, no se duplica.
    const r2 = apartarArchivosRetirados([viejo], [viejo]);
    expect(r2.files).toEqual([]);
    expect(r2.retirados).toHaveLength(1);
  });

  test('la app aparta al subir y redacta el aviso según el caso', () => {
    const app = readFileSync(join(RAIZ, 'src', 'App.tsx'), 'utf8');
    expect(app).toMatch(/handleUploadFiles[\s\S]*apartarArchivosRetirados\(/);
    expect(app).toContain("criterios_etapa_anterior");
  });
});

describe('M3: tests más estrictos', () => {
  test('ningún archivo de src/ salvo calculos.ts, chemistry.ts y engines/ llama a los motores sin gobernar', () => {
    const permitidos = [join('src', 'lib', 'calculos.ts'), join('src', 'lib', 'chemistry.ts')];
    for (const f of srcTs()) {
      const rel = relative(RAIZ, f);
      if (!/\.(ts|tsx)$/.test(rel) || permitidos.includes(rel) || rel.startsWith(join('src', 'engines'))) continue;
      const t = readFileSync(f, 'utf8');
      for (const crudo of ['generate3DConformerMol(', 'minimizeGeometry3D(', 'computeElectronicProperties(', 'gfn2SinglePoint(', 'minimizeMmff94(']) {
        expect(t.includes(crudo), `${rel} llama ${crudo}`).toBe(false);
      }
    }
  });
});

describe('M4: lo que existe se usa', () => {
  test('la grilla del inspector edita umbrales con updateTomlKeyPreservingComments', () => {
    const fi = readFileSync(join(RAIZ, 'src', 'components', 'FileInspector.tsx'), 'utf8');
    expect(fi).toContain('updateTomlKeyPreservingComments(');
  });

  test('el manual y el prompt listan las reglas activas desde INTERLOCKS_ACTIVOS', () => {
    const texto = buildHelpPlainTextForRag();
    for (const r of INTERLOCKS_ACTIVOS) expect(texto, r.regla).toContain(r.titulo);
    const server = readFileSync(join(RAIZ, 'server.ts'), 'utf8');
    expect(server).toContain('INTERLOCKS_ACTIVOS');
  });

  test('S2 no se describe como un bloqueo en código', () => {
    const s2 = INTERLOCKS_ACTIVOS.find((r) => r.regla === 'S2')!;
    expect(s2.titulo + s2.siNoSeCumple).not.toMatch(/bloque/i);
    expect(buildHelpPlainTextForRag()).not.toMatch(/Interlock[^.\n]*Control que bloquea/);
  });
});
