import type { Campaign, IonizableGroupType, ProtonationDeclaration, WorkspaceFile } from '../types/workspace';
import { discrepanciaDeDeclaracion } from './interlocks';
import type { PedidoDeclaracionIonizacion } from '../components/InterlockModals';
import { contextoDeclaracion } from './calculos';
import {
  aceptarPropuestaIonizacion,
  aceptarPropuestaRegla,
  aplicarPropuestaCriterio,
  invalidar,
  notaDeLinaje,
  rechazar,
  revalidar,
  valorEnCriterios,
  type Propuesta,
  type PropuestaIonizacion,
} from './propuestas';

/**
 * Manejadores del panel de propuestas (issue #23, tarea 3), como funciones
 * puras: la interfaz sólo guarda lo que devuelven. Ninguna la llama el chat.
 *
 * El registro de propuestas es HISTORIAL: que una propuesta diga «aceptada» no
 * prueba que algo esté aplicado. Lo aplicado se lee de los archivos
 * (`loAplicadoHoy`).
 */

export type AccionPropuesta = 'revisar' | 'aceptar' | 'rechazar';

/** Qué ofrece el panel para una propuesta. Las resueltas no ofrecen nada. */
export function accionesDisponibles(p: Propuesta): AccionPropuesta[] {
  if (p.estado !== 'pendiente') return [];
  return p.tipo === 'ionizacion' ? ['revisar', 'rechazar'] : ['aceptar', 'rechazar'];
}

/** Pendientes primero; dentro de cada grupo, la más reciente arriba. */
export function ordenarPropuestas(ps: Propuesta[]): Propuesta[] {
  const fecha = (p: Propuesta) => p.resueltaEn ?? p.creadaEn;
  return [...ps].sort((a, b) => {
    const pa = a.estado === 'pendiente' ? 0 : 1;
    const pb = b.estado === 'pendiente' ? 0 : 1;
    if (pa !== pb) return pa - pb;
    return fecha(b).localeCompare(fecha(a));
  });
}

export function contarPendientes(ps: Propuesta[] | undefined): number {
  return (ps ?? []).filter((p) => p.estado === 'pendiente').length;
}

export function reemplazarPropuesta(ps: Propuesta[] | undefined, p: Propuesta): Propuesta[] {
  return (ps ?? []).map((x) => (x.id === p.id ? p : x));
}

// ---------------------------------------------------------------------------
// Declaración de ionización: el mismo camino que la ventana de S1

/** Nota de linaje de S1 para una declaración (la misma que escribía App.tsx). */
export function notaS1(decl: ProtonationDeclaration, criteriosArchivo: string | null, criteriosSha256: string | null): string {
  const criterios = `criterios ${criteriosArchivo} (SHA-256 ${criteriosSha256?.slice(0, 12) ?? 'ausente'})`;
  if (decl.cargaConfirmada !== undefined) {
    return `S1: sin grupos detectados; carga confirmada por el usuario (carga total ${decl.cargaConfirmada > 0 ? '+' : ''}${decl.cargaConfirmada}) a pH ${decl.ph} · ${criterios} · ${decl.declaredAt}.`;
  }
  if (decl.declared) {
    return `S1: ionización declarada a pH ${decl.ph} (${Object.entries(decl.decisions)
      .map(([t, d]) => `${t}=${d}`)
      .join(', ')}) · ${criterios} · ${decl.declaredAt}.`;
  }
  return `S1: declaración omitida a pH ${decl.ph} (motivo: «${decl.bypassReason}») · ${decl.declaredAt}.`;
}

/** Guarda la declaración en el archivo de ligando y agrega la nota al linaje. */
export function guardarDeclaracion(
  files: WorkspaceFile[],
  fileId: string,
  decl: ProtonationDeclaration,
  nota: string
): WorkspaceFile[] {
  return files.map((f) =>
    f.id !== fileId ? f : { ...f, declaracionIonizacion: decl, lineageNotes: [...(f.lineageNotes ?? []), nota] }
  );
}

type Contexto = ReturnType<typeof contextoDeclaracion>;
type FuncionContexto = (file: WorkspaceFile, toolId: string, files: WorkspaceFile[]) => Contexto;

export type PedidoDePropuesta = PedidoDeclaracionIonizacion & { fileId: string; propuestaId: string };

export type RevisionIonizacion =
  | { ok: true; pedido: PedidoDePropuesta; lecturas: Array<{ nombre: string; ctx: Contexto }> }
  | { ok: false; propuesta: PropuestaIonizacion; motivo: string };

function tiposDe(grupos: { type: IonizableGroupType }[]): string[] {
  return [...new Set(grupos.map((g) => g.type))].sort();
}

/**
 * Antes de abrir la ventana de S1 desde una propuesta: la propuesta tiene que
 * seguir vigente y los grupos que la ventana va a mostrar tienen que ser
 * exactamente los que cubre la propuesta. La propuesta se validó con la
 * estructura del SMILES del archivo; la ventana usa `contextoDeclaracion`, y la
 * minimización de un .mol lee su molfile: se comparan las dos lecturas. Si no
 * coinciden, la propuesta pasa a inválida con el motivo y no se abre la ventana.
 */
export function prepararRevisionIonizacion(
  p: PropuestaIonizacion,
  files: WorkspaceFile[],
  ahora: string,
  ctxFn: FuncionContexto = contextoDeclaracion
): RevisionIonizacion {
  const fallar = (motivo: string): RevisionIonizacion => ({ ok: false, motivo, propuesta: invalidar(p, motivo, ahora) });
  const vigencia = revalidar(p, files);
  if (!vigencia.vigente) return fallar(vigencia.motivo);

  const file = files.find((f) => f.id === p.fileId);
  if (!file) return fallar('el archivo del compuesto ya no existe en la campaña.');

  const propuestos = Object.keys(p.decisions).sort();
  // geometry_3d y electronic leen el SMILES; minimize de un .mol lee el molfile.
  const lecturas: Array<{ toolId: string; nombre: string }> = [{ toolId: 'geometry_3d', nombre: 'geometría 3D y energías electrónicas' }];
  if (file.kind === 'mol3d') lecturas.push({ toolId: 'minimize', nombre: 'minimización (lee el molfile)' });

  let ventana: Contexto | null = null;
  const leidas: Array<{ nombre: string; ctx: Contexto }> = [];
  for (const l of lecturas) {
    let ctx: Contexto;
    try {
      ctx = ctxFn(file, l.toolId, files);
    } catch (e) {
      return fallar(`no se pudo leer la estructura de «${file.name}» para ${l.nombre}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!ctx.criteriosValidos) return fallar('el archivo de criterios no es válido.');
    if (ctx.bloqueadaPorSal) return fallar('el compuesto es una sal o mezcla con especies cargadas: S1 la bloquea.');
    const vistos = tiposDe(ctx.grupos);
    if (vistos.join(',') !== propuestos.join(',')) {
      return fallar(
        `los grupos que la ventana de S1 muestra para ${l.nombre} (${vistos.join(', ') || 'ninguno'}) no son los que cubre la propuesta (${propuestos.join(', ') || 'ninguno'}).`
      );
    }
    if (ctx.ph !== p.ph) return fallar(`el pH de criterios es ${ctx.ph} y la propuesta era a pH ${p.ph}.`);
    ventana ??= ctx;
    leidas.push({ nombre: l.nombre, ctx });
  }
  const ctx = ventana!;
  return {
    ok: true,
    lecturas: leidas,
    pedido: {
      fileName: file.name,
      smiles: ctx.smiles,
      cargaEstructura: ctx.cargaEstructura,
      grupos: ctx.grupos,
      ph: ctx.ph,
      criteriosArchivo: ctx.criteriosArchivo,
      criteriosSha256: ctx.criteriosSha256,
      motivo:
        'Revisión de una propuesta de la IA. Confirmá o cambiá el estado de cada grupo: al confirmar, la declaración se guarda en el archivo de ligando (no corre ningún cálculo). Si cerrás la ventana, la propuesta queda pendiente.',
      fileId: file.id,
      propuestaId: p.id,
    },
  };
}

export const NOTA_OMISION = 'el usuario omitió la declaración';

/**
 * Lo que pasa cuando el usuario confirma la ventana abierta desde una propuesta.
 * - Declaró: se revalida (también los grupos de la ventana) y se registra la
 *   aceptación; la declaración va al archivo con la nota de S1 y la de linaje
 *   de la propuesta. Si ya no vale, inválida y archivos sin tocar.
 * - Omitió (acción del usuario): la omisión va al archivo como siempre y la
 *   propuesta queda rechazada.
 */
export function confirmarDesdeVentana(
  p: PropuestaIonizacion,
  files: WorkspaceFile[],
  decl: ProtonationDeclaration,
  nota: string,
  ahora: string,
  ctxFn: FuncionContexto = contextoDeclaracion
): { files: WorkspaceFile[]; propuesta: PropuestaIonizacion; motivo?: string } {
  const revision = prepararRevisionIonizacion(p, files, ahora, ctxFn);
  if (!revision.ok) return { files, propuesta: revision.propuesta };
  const { criteriosArchivo, criteriosSha256, fileId } = revision.pedido;

  // Segunda defensa (la ventana ya deshabilita confirmar): una declaración que
  // S1 bloquearía en alguna de las lecturas no se guarda y la propuesta no se
  // resuelve; se devuelve el motivo.
  if (decl.declared && !decl.bypassed) {
    for (const { nombre, ctx } of revision.lecturas) {
      const d = discrepanciaDeDeclaracion({ grupos: ctx.grupos, cargaEstructura: ctx.cargaEstructura, declaracion: decl });
      if (d !== null) {
        return { files, propuesta: p, motivo: `la declaración no coincide con lo dibujado (lectura de ${nombre}): ${d}` };
      }
    }
  }

  if (!decl.declared || decl.bypassed) {
    const rechazada = rechazar(p, NOTA_OMISION, ahora);
    return {
      files: guardarDeclaracion(files, fileId, decl, `${notaS1(decl, criteriosArchivo, criteriosSha256)} ${notaDeLinaje(rechazada)}`),
      propuesta: rechazada,
    };
  }

  const resultado = aceptarPropuestaIonizacion(p, files, decl, nota.trim(), ahora);
  if (resultado.estado !== 'aceptada') return { files, propuesta: resultado };
  return {
    files: guardarDeclaracion(files, fileId, decl, `${notaS1(decl, criteriosArchivo, criteriosSha256)} ${notaDeLinaje(resultado)}`),
    propuesta: resultado,
  };
}

// ---------------------------------------------------------------------------
// Criterio y regla

/** Aceptar desde el panel (criterio o regla). Nota vacía admitida. */
export async function aceptarDesdePanel(
  p: Propuesta,
  files: WorkspaceFile[],
  nota: string,
  ahora: string
): Promise<{ files: WorkspaceFile[]; propuesta: Propuesta }> {
  if (p.tipo === 'criterio') return aplicarPropuestaCriterio(p, files, nota.trim(), ahora);
  if (p.tipo === 'regla') return { files, propuesta: aceptarPropuestaRegla(p, nota.trim(), ahora) };
  throw new Error('Una propuesta de ionización se acepta desde la ventana de S1 («Revisar»), no con «Aceptar».');
}

/** Rechazar desde el panel: la nota es obligatoria. */
export function rechazarDesdePanel(
  p: Propuesta,
  nota: string,
  ahora: string
): { ok: true; propuesta: Propuesta } | { ok: false; error: string } {
  if (p.estado !== 'pendiente') rechazar(p, nota, ahora); // lanza «ya está resuelta»
  const limpia = nota.trim();
  if (!limpia) return { ok: false, error: 'Para rechazar escribí una nota: queda en el registro.' };
  return { ok: true, propuesta: rechazar(p, limpia, ahora) };
}

// ---------------------------------------------------------------------------
// Lo aplicado, leído de los archivos

/** Qué dicen HOY los archivos sobre lo que toca la propuesta (no el registro). */
export function loAplicadoHoy(p: Propuesta, files: WorkspaceFile[]): string {
  if (p.tipo === 'regla') {
    return 'Una propuesta de regla no agrega ningún control: a lo sumo queda tomada como pedido de desarrollo.';
  }
  if (p.tipo === 'criterio') {
    const v = valorEnCriterios(files, p.clave);
    return v === null ? `Hoy ${p.clave} no figura en el archivo de criterios.` : `Hoy en el archivo de criterios: ${p.clave} = ${v}.`;
  }
  const f = files.find((x) => x.id === p.fileId);
  if (!f) return `Hoy el archivo ${p.fileName} no está en la campaña.`;
  const d = f.declaracionIonizacion;
  if (!d) return `Hoy ${f.name} no tiene declaración de ionización.`;
  if (!d.declared) return `Hoy ${f.name} tiene la declaración omitida a pH ${d.ph}.`;
  const estados = Object.entries(d.decisions).map(([g, e]) => `${g} ${e}`).join(', ');
  return `Hoy ${f.name} tiene declarado a pH ${d.ph}: ${estados || 'sin grupos'}.`;
}

// ---------------------------------------------------------------------------
// Guardado de una decisión en la campaña

/**
 * Aplica a la campaña el resultado de una decisión del usuario: archivos y
 * propuesta juntos. No guarda nada (y dice por qué) si la propuesta ya no está
 * pendiente en la campaña o si algún archivo tocado cambió respecto de la base
 * sobre la que se decidió. Pura: se puede llamar dos veces (StrictMode) y da lo
 * mismo.
 */
export function aplicarDecisionACampana(
  c: Campaign,
  base: WorkspaceFile[],
  r: { files: WorkspaceFile[]; propuesta: Propuesta }
): { campaign: Campaign; guardado: boolean; motivo?: string } {
  const actual = (c.propuestas ?? []).find((x) => x.id === r.propuesta.id);
  if (!actual) return { campaign: c, guardado: false, motivo: 'la propuesta ya no está en la campaña activa.' };
  if (actual.estado !== 'pendiente') {
    return { campaign: c, guardado: false, motivo: `la propuesta ya estaba resuelta (${actual.estado}) por otra decisión.` };
  }
  const tocados = r.files.filter((f) => !base.includes(f));
  for (const t of tocados) {
    const antes = base.find((f) => f.id === t.id);
    const ahora = c.files.find((f) => f.id === t.id);
    if (!antes || !ahora || ahora.sha256 !== antes.sha256 || ahora.declaracionIonizacion !== antes.declaracionIonizacion) {
      return { campaign: c, guardado: false, motivo: `el archivo ${t.name} cambió mientras se decidía.` };
    }
  }
  return {
    campaign: {
      ...c,
      files: c.files.map((f) => tocados.find((t) => t.id === f.id) ?? f),
      propuestas: reemplazarPropuesta(c.propuestas, r.propuesta),
    },
    guardado: true,
  };
}
