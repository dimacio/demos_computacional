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
import type { PedidoDeclaracionIonizacion } from '../../components/InterlockModals';
import { CONFIGURACION_COSMORS } from '../../engines/cosmors';
import { PARAMETROS_POR_DEFECTO } from '../../engines/parametros';
import type { MotorRegistrado } from '../../engines/versiones';
import type { Campaign, FileKind, FileOrigin, ProtonationDeclaration, WorkspaceFile } from '../../types/workspace';
import { contextoDeclaracion, declaracionDeArchivo, evaluarS1Previo, smilesDeArchivo } from '../calculos';
import { registrarIntentoBloqueado } from '../campanaBase';
import { estructuraParaIonizacion, type InterlockError } from '../interlocks';
import { guardarDeclaracion, notaS1 } from '../propuestasUi';
import { leerSalidaSolvatacion, type ConfiguracionRegistrada } from './salida';
import { resolverSolvente } from '../experimentos/cadena';
import { grabarBloqueo, type Aplicar, type ColaRegistro } from '../experimentos/colaRegistro';
import { ejecutarPaso, MOTORES_POR_HERRAMIENTA, PasoBloqueado, PasoCancelado, sanitizeBaseName } from '../experimentos/ejecutor';
import type { Experimento, PasoRegistrado } from '../experimentos/formato';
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

/** Lo que devuelve correr un solvente: el estado y, si hay, el motivo (p. ej. el de un bloqueo), que queda en su terminado. */
export type ResultadoDeUno = 'ok' | 'bloqueado' | 'cancelado' | { estado: 'ok' | 'bloqueado' | 'cancelado'; detalle?: string };

export function crearColaDeSolvatacion<S extends SolventeDeCola>(o: {
  correrUno: (solvente: S, signal: AbortSignal) => Promise<ResultadoDeUno>;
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
          const r = await o.correrUno(s, control.signal);
          if (typeof r === 'string') resultado = r;
          else {
            resultado = r.estado;
            detalle = r.detalle;
          }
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
  /**
   * Cambia un archivo (el soluto: se le guarda la declaración de ionización) en la copia vigente y en el estado, ya.
   * Es un cambio, no un archivo entero: en el estado, el archivo puede traer notas que la copia vigente todavía no tiene.
   */
  actualizarArchivo(campaignId: string, fileId: string, cambio: (f: WorkspaceFile) => WorkspaceFile): void;
  /**
   * Abre la ventana de declaración de S1 de siempre y espera: la declaración (o la constancia de omisión) que dio
   * el usuario, o null si la cerró o si se canceló la tanda (`signal`). Mientras espera, la cola no sigue.
   */
  pedirDeclaracionS1(pedido: PedidoDeclaracionIonizacion, fileId: string, signal: AbortSignal): Promise<ProtonationDeclaration | null>;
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
): Promise<{ estado: 'ok' | 'bloqueado' | 'cancelado'; detalle?: string }> {
  return correrUnaVez(u, o, true);
}

/**
 * S1 bloqueó al soluto y la ventana lo puede destrabar: el bloqueo es el de la
 * declaración del soluto (el mismo motivo que da S1 evaluado antes de correr),
 * no el de una especie con carga o de varios fragmentos, que ninguna declaración
 * destraba, ni el del solvente.
 */
function ventanaS1Aplica(soluto: WorkspaceFile, files: WorkspaceFile[], causa: InterlockError): boolean {
  if (causa.regla !== 'S1') return false;
  const e = estructuraParaIonizacion({ smiles: smilesDeArchivo(soluto) });
  if (e.cargaFormal !== 0 || e.fragmentos > 1) return false;
  const previo = evaluarS1Previo(soluto, 'solvation', files);
  return previo.ventana && previo.veredicto.motivo === causa.message;
}

/**
 * `pedirDeclaracionS1` sobre una ventana: `abrir` la muestra con una función para
 * responder (la declaración o null); si la tanda se cancela (`signal`) antes de la
 * respuesta, se llama a `cerrar` y se responde null. Lo usa App.tsx con la ventana
 * de S1 de siempre.
 */
export function pedirConVentana(
  abrir: (pedido: PedidoDeclaracionIonizacion, responder: (d: ProtonationDeclaration | null) => void, fileId: string) => void,
  cerrar: () => void
): EntornoDelPanel['pedirDeclaracionS1'] {
  return (pedido, fileId, signal) =>
    new Promise((resolver) => {
      let respondida = false;
      const responder = (d: ProtonationDeclaration | null) => {
        if (respondida) return;
        respondida = true;
        signal.removeEventListener('abort', alCancelar);
        resolver(d);
      };
      const alCancelar = () => {
        if (respondida) return;
        cerrar();
        responder(null);
      };
      if (signal.aborted) {
        resolver(null);
        return;
      }
      signal.addEventListener('abort', alCancelar, { once: true });
      abrir(pedido, responder, fileId);
    });
}

/**
 * Envuelve `pedirDeclaracionS1` para una tanda: si el usuario cerró la ventana una
 * vez, en esa tanda no se vuelve a abrir (los solventes siguientes quedan
 * bloqueados con su motivo, sin preguntar de nuevo).
 */
export function preguntarUnaVezPorTanda(pedir: EntornoDelPanel['pedirDeclaracionS1']): EntornoDelPanel['pedirDeclaracionS1'] {
  let cerrada = false;
  return async (pedido, fileId, signal) => {
    if (cerrada) return null;
    const d = await pedir(pedido, fileId, signal);
    if (d === null) cerrada = true;
    return d;
  };
}

async function correrUnaVez(
  u: EntornoDelPanel,
  o: { campaignId: string; solutoId: string; temperaturaK: number; solvente: SolventeElegido; signal: AbortSignal },
  puedePreguntar: boolean
): Promise<{ estado: 'ok' | 'bloqueado' | 'cancelado'; detalle?: string }> {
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
      // Como en las demás herramientas: el intento bloqueado queda grabado (y anotado en el linaje del soluto) antes de la ventana.
      const r = await grabarBloqueo(u.registro, o.campaignId, soluto, e.registro, (aplicar) =>
        u.aplicar((c) => aplicar({ ...c, files: registrarIntentoBloqueado(c.files, soluto.id, 'solvation', e.causa) }))
      );
      const detalle = `${e.message}${r.grabado ? '' : ` ${r.aviso}`}`;
      if (puedePreguntar && !o.signal.aborted && ventanaS1Aplica(soluto, files, e.causa)) {
        const ctx = contextoDeclaracion(soluto, 'solvation', files);
        const decl = await u.pedirDeclaracionS1(
          { ...ctx, fileName: soluto.name, motivo: e.message, inicial: declaracionDeArchivo(soluto) },
          soluto.id,
          o.signal
        );
        // Se canceló la tanda con la ventana abierta: ese solvente termina cancelado (el intento bloqueado ya grabado queda).
        if (o.signal.aborted) {
          const cancelado: PasoRegistrado = { ...e.registro, estado: 'cancelado', veredictos: [] };
          try {
            await u.registro.grabar(o.campaignId, soluto, cancelado, undefined, (aplicar) => u.aplicar(aplicar));
          } catch (err) {
            u.avisar(`AVISO: la cancelación en ${o.solvente.nombre} NO quedó grabada en el experimento: ${mensajeDe(err)}`);
          }
          return { estado: 'cancelado' };
        }
        if (decl) {
          const nota = notaS1(decl, ctx.criteriosArchivo, ctx.criteriosSha256);
          u.actualizarArchivo(o.campaignId, soluto.id, (f) => guardarDeclaracion([f], f.id, decl, nota)[0]);
          // Una sola ventana por intento: si vuelve a bloquear, queda bloqueado.
          return correrUnaVez(u, o, false);
        }
      }
      return { estado: 'bloqueado', detalle };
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
export async function ordenarDesdeElPanel(u: EntornoDelPanel, o: { campaignId: string; solutoId: string; temperaturaK: number }): Promise<string> {
  const camp = u.leer(o.campaignId);
  const soluto = camp?.files.find((f) => f.id === o.solutoId);
  if (!camp || !soluto) return 'El soluto ya no está en la campaña.';
  const ubicado = experimentoSueltoDe(camp, soluto);
  const sel = ubicado
    ? seleccionarParaOrdenar({
        experimento: ubicado.experimento,
        temperaturaK: o.temperaturaK,
        motoresVigentes: MOTORES_POR_HERRAMIENTA.solvation,
        parametrosVigentes: { semilla: PARAMETROS_POR_DEFECTO.semilla, max_iteraciones: PARAMETROS_POR_DEFECTO.max_iteraciones },
        configuracionVigente: { ...CONFIGURACION_COSMORS },
        files: camp.files,
      })
    : { numeros: [], fuera: [] };
  const afuera = sel.fuera.length > 0 ? ` Quedaron afuera: ${sel.fuera.map((f) => `paso ${f.paso} (${f.solvente}): ${f.motivo}`).join('; ')}.` : '';
  const numeros = sel.numeros;
  // Comprobación previa del panel (no es el código de S4 del ordenamiento): cuenta solventes DISTINTOS por SMILES canónico.
  const distintos = new Set(numeros.map((n) => ubicado!.experimento.pasos[n - 1].solvente?.smiles)).size;
  if (!ubicado || distintos < 2) {
    return `Comprobación previa del panel (regla S4): un ordenamiento compara al menos dos solventes distintos con resultado; en el experimento de ${soluto.name}, a ${o.temperaturaK} K y con el motor y la configuración instalados, hay ${distintos} solventes distintos en ${numeros.length} pasos ok. No se corrió el ordenamiento y no se grabó ningún paso en el experimento.${afuera}`;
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
    return paso.resumen + aviso + afuera;
  } catch (e) {
    if (e instanceof PasoBloqueado) {
      const r = await grabarBloqueo(u.registro, o.campaignId, soluto, e.registro, (aplicar) => u.aplicar(aplicar));
      return `${e.message}${r.grabado ? '' : ` ${r.aviso}`}${afuera}`;
    }
    return mensajeDe(e);
  }
}

const textoMotor = (m: MotorRegistrado) => `${m.nombre}@${m.version}`;

/**
 * Qué pasos `solvation` pasa «Ordenar» desde el panel (decisión del coordinador del
 * 1-ene-2027, al final del diseño): sólo los `ok`, del soluto del experimento, a la
 * temperatura escrita en el panel y calculados con los motores instalados, la
 * configuración fija y los parámetros de la interfaz. Los demás se devuelven con
 * su motivo, para nombrarlos. Los repetidos (mismo solvente, mismas condiciones)
 * quedan adentro: los resuelve el ordenamiento (entra el más reciente). En un
 * método no se usa: su lista de pasos es explícita y S4 rechaza mezclas.
 */
export function seleccionarParaOrdenar(o: {
  experimento: Pick<Experimento, 'muestra' | 'pasos'>;
  temperaturaK: number;
  motoresVigentes: readonly MotorRegistrado[];
  parametrosVigentes: { semilla: number; max_iteraciones: number };
  configuracionVigente: ConfiguracionRegistrada;
  files: readonly WorkspaceFile[];
}): { numeros: number[]; fuera: Array<{ paso: number; solvente: string; motivo: string }> } {
  const numeros: number[] = [];
  const fuera: Array<{ paso: number; solvente: string; motivo: string }> = [];
  const vigentes = new Set(o.motoresVigentes.map(textoMotor));
  const cfg = (c: ConfiguracionRegistrada) => `${c.metodo}/${c.base}, ${c.puntos_angulares} puntos angulares, radio de sonda ${c.radio_sonda}, volumen de líquido ${c.volumen_liquido}`;
  o.experimento.pasos.forEach((p: PasoRegistrado, i) => {
    if (p.herramienta !== 'solvation') return;
    const n = i + 1;
    const solvente = p.solvente?.nombre ?? '(sin solvente)';
    const motivo = ((): string | null => {
      if (p.estado !== 'ok') return `estado ${p.estado}`;
      if (p.entradaArchivo && p.entradaArchivo.sha256 !== o.experimento.muestra.sha256) return `otro soluto (${p.entradaArchivo.nombre})`;
      if (p.parametros.temperatura !== o.temperaturaK) return `otra temperatura: ${String(p.parametros.temperatura)} K`;
      const otros = p.motores.filter((m) => !vigentes.has(textoMotor(m)));
      if (otros.length > 0 || p.motores.length !== o.motoresVigentes.length) {
        const instalados = o.motoresVigentes.filter((v) => otros.some((m) => m.nombre === v.nombre));
        return `otro motor: ${(otros.length ? otros : p.motores).map(textoMotor).join(', ')} (instalado: ${(instalados.length ? instalados : o.motoresVigentes).map(textoMotor).join(', ')})`;
      }
      const pv = o.parametrosVigentes;
      if (p.parametros.semilla !== pv.semilla || p.parametros.max_iteraciones !== pv.max_iteraciones) {
        return `otros parámetros: semilla ${String(p.parametros.semilla)}, tope ${String(p.parametros.max_iteraciones)} iteraciones (los de ahora: semilla ${pv.semilla}, tope ${pv.max_iteraciones})`;
      }
      // La configuración va en la salida: si se puede leer y es otra, queda afuera (si no se puede leer, el ordenamiento lo dice como «sin resultado»).
      const f = p.salida && o.files.find((x) => x.name === p.salida!.nombre && x.sha256 === p.salida!.sha256);
      if (f) {
        try {
          const c = leerSalidaSolvatacion(new TextDecoder().decode(f.bytes), f.name).configuracion;
          if (cfg(c) !== cfg(o.configuracionVigente)) return `otra configuración: ${cfg(c)} (la de ahora: ${cfg(o.configuracionVigente)})`;
        } catch {
          // la lee y la objeta el ordenamiento
        }
      }
      return null;
    })();
    if (motivo === null) numeros.push(n);
    else fuera.push({ paso: n, solvente, motivo });
  });
  return { numeros, fuera };
}
