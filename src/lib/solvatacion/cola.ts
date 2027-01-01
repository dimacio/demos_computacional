/**
 * Cola de solventes del panel de solvatación, y lo que el panel necesita saber
 * antes de encolar. Pura, sin React: la interfaz le da `correrUno` (que corre un
 * paso `solvation` por `ejecutarPaso` y lo graba) y dibuja lo que avisa `alCambiar`.
 *
 * - De a uno, en el orden en que se encolaron: nunca dos cálculos a la vez (cada
 *   cálculo usa un worker nuevo y bloquea el hilo donde corre).
 * - `cancelar()` aborta el que corre (su señal) y vacía los pendientes: el paso
 *   abortado queda `cancelado`, sin número, y no arranca ningún otro.
 * - Un error o un bloqueo de uno no frena los siguientes.
 * - Los tiempos son los MEDIDOS con el reloj (`ahoraMs`): el inicio del que corre y
 *   los segundos de cada terminado. La cola no estima cuánto falta.
 */
import type { Campaign, FileKind, FileOrigin, WorkspaceFile } from '../../types/workspace';
import { registrarIntentoBloqueado } from '../campanaBase';
import { resolverSolvente } from '../experimentos/cadena';
import { grabarBloqueo, type Aplicar, type ColaRegistro } from '../experimentos/colaRegistro';
import { ejecutarPaso, PasoBloqueado, PasoCancelado, sanitizeBaseName } from '../experimentos/ejecutor';
import type { Experimento } from '../experimentos/formato';
import { experimentoSueltoDe } from '../experimentos/registro';
import { textToBytes } from '../provenance';

export type EstadoTerminado = 'ok' | 'bloqueado' | 'cancelado' | 'error';

export interface EstadoCola {
  enCurso?: { solvente: string; inicioMs: number };
  pendientes: string[];
  terminados: Array<{ solvente: string; estado: EstadoTerminado; segundos: number; detalle?: string }>;
}

export interface SolventeDeCola {
  nombre: string;
  smiles: string;
}

export interface ColaDeSolvatacion<S extends SolventeDeCola> {
  encolar(solventes: S[]): void;
  cancelar(): void;
  estado(): EstadoCola;
}

export function crearColaDeSolvatacion<S extends SolventeDeCola>(o: {
  correrUno: (solvente: S, signal: AbortSignal) => Promise<'ok' | 'bloqueado' | 'cancelado'>;
  alCambiar: (e: EstadoCola) => void;
  ahoraMs?: () => number;
}): ColaDeSolvatacion<S> {
  const ahora = o.ahoraMs ?? (() => Date.now());
  let pendientes: S[] = [];
  let enCurso: { solvente: string; inicioMs: number; control: AbortController } | undefined;
  const terminados: EstadoCola['terminados'] = [];
  let corriendo = false;

  const estado = (): EstadoCola => ({
    ...(enCurso ? { enCurso: { solvente: enCurso.solvente, inicioMs: enCurso.inicioMs } } : {}),
    pendientes: pendientes.map((s) => s.nombre),
    terminados: terminados.map((t) => ({ ...t })),
  });
  const avisar = () => o.alCambiar(estado());

  async function correr(): Promise<void> {
    if (corriendo) return;
    corriendo = true;
    try {
      while (pendientes.length > 0) {
        const s = pendientes.shift()!;
        const control = new AbortController();
        enCurso = { solvente: s.nombre, inicioMs: ahora(), control };
        avisar();
        let resultado: EstadoTerminado;
        let detalle: string | undefined;
        try {
          resultado = await o.correrUno(s, control.signal);
        } catch (e) {
          resultado = 'error';
          detalle = e instanceof Error ? e.message : String(e);
        }
        const segundos = (ahora() - enCurso.inicioMs) / 1000;
        terminados.push({ solvente: s.nombre, estado: resultado, segundos, ...(detalle !== undefined ? { detalle } : {}) });
        // Un cancelado frena la cola: cancelar ya la vació (y si el paso se canceló por su cuenta, también).
        if (resultado === 'cancelado') pendientes = [];
        enCurso = undefined;
        avisar();
      }
    } finally {
      corriendo = false;
    }
  }

  return {
    encolar(solventes) {
      pendientes = [...pendientes, ...solventes];
      avisar();
      void correr();
    },
    cancelar() {
      pendientes = [];
      enCurso?.control.abort();
      avisar();
    },
    estado,
  };
}

/** Un solvente elegido en el panel: de la lista de la app (con los conjuntos de donde sale) o un archivo smiles propio. */
export interface SolventeElegido extends SolventeDeCola {
  /** Sólo de la lista: los conjuntos de referencia que lo traen. */
  conjuntos?: string[];
  /** Sólo un archivo propio: su id en la campaña. */
  archivoId?: string;
}

/** Con qué archivo corre un solvente: uno de la campaña, o uno que hay que crear (nombre, texto y nota de linaje). */
export type DestinoSolvente = { archivo: WorkspaceFile } | { crear: { nombre: string; texto: string; nota: string } };

/**
 * El archivo de un solvente elegido. Uno propio: ese archivo, que tiene que ser
 * smiles. Uno de la lista: el archivo de la campaña con su SMILES canónico (la
 * muestra cuenta, y se usa sólo si es la única coincidencia: autosolvatación;
 * dos archivos con ese SMILES son un error que los nombra, `resolverSolvente`);
 * si no hay ninguno, el .smi que hay que crear, con una nota de linaje que dice
 * de qué conjuntos sale.
 */
export function destinoDelSolvente(s: SolventeElegido, files: WorkspaceFile[], soluto: WorkspaceFile): DestinoSolvente {
  if (s.archivoId !== undefined) {
    const f = files.find((x) => x.id === s.archivoId);
    if (!f) throw new Error(`El solvente «${s.nombre}» ya no está en la campaña.`);
    if (f.kind !== 'smiles') throw new Error(`El solvente «${f.name}» no es un archivo smiles (es de tipo «${f.kind}»): el solvente se da por su SMILES.`);
    return { archivo: f };
  }
  const existente = resolverSolvente(s, files, soluto);
  if (existente) return { archivo: existente };
  const base = sanitizeBaseName(`${s.nombre}.smi`);
  return {
    crear: {
      nombre: `${base}.smi`,
      texto: `${s.smiles}\t${s.nombre}\n# Solvente de la lista de la app\n`,
      nota: `Creado desde la lista de solventes de la app (${s.nombre}, ${s.smiles}; conjuntos de referencia: ${(s.conjuntos ?? []).join(', ') || 'ninguno'}).`,
    },
  };
}

/** Números de los pasos `solvation` de un experimento (con o sin resultado): los que ordena «Ordenar». */
export function pasosSolvationDe(experimento: Pick<Experimento, 'pasos'>): number[] {
  return experimento.pasos.flatMap((p, i) => (p.herramienta === 'solvation' ? [i + 1] : []));
}

/**
 * Lo que el panel necesita de la app para correr y grabar un paso, inyectado (así
 * esta lógica no vive en App.tsx ni depende de React): la campaña vigente, cómo se
 * crea un archivo (nombre libre, hash y auditoría), cómo entra al estado y la cola
 * de registro de pasos de siempre.
 */
export interface EntornoDelPanel {
  leer(campaignId: string): Campaign | undefined;
  crearArchivo(nombre: string, kind: FileKind, bytes: Uint8Array, origen: FileOrigin, files: WorkspaceFile[], seleccionar: boolean): Promise<WorkspaceFile>;
  /** Un solvente recién creado: a la copia vigente y al estado, ya (el solvente siguiente de la tanda tiene que verlo). */
  agregarArchivo(campaignId: string, f: WorkspaceFile): void;
  /** Una salida, con lo que aplica su registro si lo hay; `abrir` la muestra en el inspector. */
  agregarSalida(f: WorkspaceFile, abrir: boolean, aplicar?: Aplicar): void;
  /** Aplica un cambio (el registro de un paso sin salida) al estado de la campaña. */
  aplicar(aplicar: Aplicar): void;
  registro: ColaRegistro;
  avisar(texto: string): void;
}

function notaDeVeredictos(veredictos: Array<{ regla: string; estado: string; criteriosArchivo: string | null; criteriosSha256: string | null }>): string {
  const sha = veredictos[0]?.criteriosSha256;
  return `Harness: ${veredictos.map((v) => `${v.regla} ${v.estado}`).join(', ')} · criterios ${veredictos[0]?.criteriosArchivo ?? 'sin archivo'} (SHA-256 ${
    sha ? sha.slice(0, 12) : 'ausente'
  }).`;
}

const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Un paso `solvation` de la cola del panel: el solvente elegido se resuelve a un
 * archivo de la campaña o se crea su .smi (`destinoDelSolvente`); el paso corre
 * por `ejecutarPaso` y se graba en el experimento del soluto por la cola de
 * registro, como cualquier paso. Bloqueado (con la nota de intento en el linaje
 * del soluto) y cancelado también se graban, sin números. Otro error sale tal
 * cual: la cola lo anota como «error» y sigue con el siguiente.
 */
export async function correrSolventeDelPanel(
  u: EntornoDelPanel,
  o: { campaignId: string; solutoId: string; temperaturaK: number; solvente: SolventeElegido; signal: AbortSignal }
): Promise<{ estado: 'ok' | 'bloqueado' | 'cancelado'; mensaje?: string }> {
  const camp = u.leer(o.campaignId);
  const soluto = camp?.files.find((f) => f.id === o.solutoId);
  if (!camp || !soluto) throw new Error('El soluto ya no está en la campaña.');
  let files = camp.files;
  const destino = destinoDelSolvente(o.solvente, files, soluto);
  let solvente: WorkspaceFile;
  if ('archivo' in destino) {
    solvente = destino.archivo;
  } else {
    solvente = await u.crearArchivo(
      destino.crear.nombre,
      'smiles',
      textToBytes(destino.crear.texto),
      { type: 'generated', toolId: 'solvation', toolLabel: 'Lista de solventes de la app', parentFileIds: [] },
      files,
      false
    );
    solvente = { ...solvente, lineageNotes: [destino.crear.nota] };
    u.agregarArchivo(o.campaignId, solvente);
    files = [...files, solvente];
  }
  try {
    const paso = await ejecutarPaso('solvation', soluto, { tipo: 'muestra' }, { files, solvente, nombreSolvente: o.solvente.nombre, parametros: { temperatura: o.temperaturaK }, signal: o.signal });
    const creada = await u.crearArchivo(
      paso.archivo.nombre,
      paso.archivo.kind,
      paso.archivo.bytes,
      { type: 'generated', toolId: 'solvation', toolLabel: 'Solvatación', parentFileIds: [soluto.id, solvente.id] },
      u.leer(o.campaignId)?.files ?? files,
      true
    );
    const wf: WorkspaceFile = { ...creada, lineageNotes: [notaDeVeredictos(paso.veredictos)] };
    let agregada = false;
    try {
      await u.registro.grabar(o.campaignId, soluto, paso.registro, wf, (aplicar) => {
        u.agregarSalida(wf, false, aplicar);
        agregada = true;
      });
    } catch (e) {
      u.avisar(`AVISO: el cálculo en ${o.solvente.nombre} se hizo, pero no se pudo grabar el paso en el experimento: ${mensajeDe(e)}`);
    }
    if (!agregada) u.agregarSalida(wf, false);
    return { estado: 'ok' };
  } catch (e) {
    if (e instanceof PasoBloqueado) {
      const r = await grabarBloqueo(u.registro, o.campaignId, soluto, e.registro, (aplicar) =>
        u.aplicar((c) => aplicar({ ...c, files: registrarIntentoBloqueado(c.files, soluto.id, 'solvation', e.causa) }))
      );
      return { estado: 'bloqueado', mensaje: `${o.solvente.nombre}: ${e.message}${r.grabado ? '' : ` ${r.aviso}`}` };
    }
    if (e instanceof PasoCancelado) {
      try {
        await u.registro.grabar(o.campaignId, soluto, e.registro, undefined, (aplicar) => u.aplicar(aplicar));
      } catch (err) {
        u.avisar(`AVISO: la cancelación en ${o.solvente.nombre} NO quedó grabada en el experimento: ${mensajeDe(err)}`);
      }
      return { estado: 'cancelado' };
    }
    throw e;
  }
}

/**
 * «Ordenar»: un paso `solvent_order` sobre todos los pasos `solvation` del
 * experimento del soluto (con o sin resultado; S4–S7 en el ordenamiento). Con
 * menos de dos pasos solvation no corre ni graba nada. Ordenado: la salida entra
 * al árbol y se abre; negado por S4 o S6: el paso queda grabado como bloqueado,
 * sin archivo. Devuelve el texto para el panel.
 */
export async function ordenarDesdeElPanel(u: EntornoDelPanel, o: { campaignId: string; solutoId: string }): Promise<string> {
  const camp = u.leer(o.campaignId);
  const soluto = camp?.files.find((f) => f.id === o.solutoId);
  if (!camp || !soluto) return 'El soluto ya no está en la campaña.';
  const ubicado = experimentoSueltoDe(camp, soluto);
  const numeros = ubicado ? pasosSolvationDe(ubicado.experimento) : [];
  if (!ubicado || numeros.length < 2) {
    return `Ordenar compara al menos dos pasos solvation del experimento de ${soluto.name}; hay ${numeros.length}. No se ordenó (no se grabó ningún paso).`;
  }
  try {
    const paso = await ejecutarPaso('solvent_order', soluto, { tipo: 'pasos', numeros }, { files: camp.files, experimento: ubicado.experimento });
    const padres = numeros.flatMap((n) => {
      const s = ubicado.experimento.pasos[n - 1].salida;
      const f = s && camp.files.find((x) => x.name === s.nombre && x.sha256 === s.sha256);
      return f ? [f.id] : [];
    });
    const wf = await u.crearArchivo(
      paso.archivo.nombre,
      paso.archivo.kind,
      paso.archivo.bytes,
      { type: 'generated', toolId: 'solvent_order', toolLabel: 'Ordenar solventes', parentFileIds: padres },
      camp.files,
      true
    );
    let agregada = false;
    let aviso = '';
    try {
      await u.registro.grabar(o.campaignId, soluto, paso.registro, wf, (aplicar) => {
        u.agregarSalida(wf, true, aplicar);
        agregada = true;
      });
    } catch (e) {
      aviso = ` AVISO: no se pudo grabar el paso en el experimento: ${mensajeDe(e)}`;
    }
    if (!agregada) u.agregarSalida(wf, true);
    return paso.resumen + aviso;
  } catch (e) {
    if (e instanceof PasoBloqueado) {
      const r = await grabarBloqueo(u.registro, o.campaignId, soluto, e.registro, (aplicar) => u.aplicar(aplicar));
      return `${e.message}${r.grabado ? '' : ` ${r.aviso}`}`;
    }
    return mensajeDe(e);
  }
}
