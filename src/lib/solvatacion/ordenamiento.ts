/**
 * Ordenamiento de solventes para un soluto (`solvent_order`), con las reglas
 * S4–S7. Lógica pura: recibe los pasos `solvation` de un experimento, el texto
 * de sus archivos de salida (con la huella que tienen hoy) y los resultados de
 * referencia, y devuelve el ordenamiento o se niega nombrando la regla.
 *
 * - Entra cada paso pedido; uno que no está `ok`, o cuya salida falta, cambió
 *   (otra huella que la registrada) o no se puede leer con el lector estricto,
 *   va a «sin resultado» con su motivo y no aporta ningún número.
 * - S4: todos los pasos con resultado tienen el mismo soluto (huella de su
 *   archivo, que es la muestra del experimento), temperatura, configuración, semilla, tope de iteraciones y motores;
 *   y en cada paso el registro y su salida dicen lo mismo. Si no, se niega
 *   nombrando el paso y el campo.
 * - Repetidos: el mismo solvente (por SMILES canónico) con más de un resultado:
 *   entra el de número de paso mayor; los demás se listan con su valor.
 * - Menos de dos solventes con resultado: S4 se niega (`OrdenamientoImposible`),
 *   diciendo cuántos sirven y por qué no sirven los demás. Como todo rechazo de
 *   regla, en una cadena el paso queda bloqueado y lo anterior se conserva.
 * - S6: el caso de referencia está calculado, para cada conjunto experimental,
 *   con los mismos motores (nombre y versión), configuración y parámetros que
 *   los pasos, y esos motores son los instalados. Si no, se niega diciendo qué se
 *   validó y qué corre. No hay umbral: la correlación medida va escrita siempre.
 * - S5 y S7 declaran (no bloquean): qué se hizo con los confórmeros y el dominio
 *   validado, con una línea por cada cosa que queda fuera de él.
 */
import { Molecule } from 'openchemlib';
import type { MotorRegistrado } from '../../engines/versiones';
import type { WorkspaceFile } from '../../types/workspace';
import { textoConformeros } from '../calculos';
import { ErrorDeFormato, type ArchivoRef, type Experimento, type PasoRegistrado } from '../experimentos/formato';
import type { VeredictoInterlock } from '../harnessContenido';
import { InterlockError, veredicto } from '../interlocks';
import { computeSha256 } from '../provenance';
import type { EntradaOrdenamiento, FilaOrdenamiento, Repetido, SinResultado } from './archivoOrdenamiento';
import { CONJUNTOS, SOLVENTES_DE_LISTA, smilesCanonico } from './referencia';
import { ARCHIVO_RESULTADO_CALCULADO, DEFINICION_CORRELACION, huellaDeCalculo, type ResultadoDeReferencia } from './referenciaCalculada';
import { leerSalidaSolvatacion, type ConfiguracionRegistrada, type SalidaSolvatacion } from './salida';

export type { ResultadoDeReferencia };

/** Veredicto de S4 o S6: el ordenamiento no se arma. Lleva el paso y el campo cuando la regla los nombra. */
export class OrdenamientoRechazado extends InterlockError {
  constructor(
    v: VeredictoInterlock,
    public paso?: number,
    public campo?: string
  ) {
    super(v);
    this.name = 'OrdenamientoRechazado';
  }
}

/** S4: no hay qué comparar (menos de dos solventes con resultado). */
export class OrdenamientoImposible extends OrdenamientoRechazado {
  constructor(v: VeredictoInterlock) {
    super(v);
    this.name = 'OrdenamientoImposible';
  }
}

/** El archivo de salida de un paso tal como está hoy en la campaña: nombre, huella de sus bytes y texto. */
export interface SalidaDePaso {
  nombre: string;
  sha256: string;
  texto: string;
}

export interface Ordenamiento {
  soluto: ArchivoRef & { smiles: string };
  temperaturaK: number;
  configuracion: ConfiguracionRegistrada;
  /** Etiqueta del método, la de las salidas. */
  metodo: string;
  motores: MotorRegistrado[];
  parametros: { semilla: number; max_iteraciones: number };
  /** S5: generado de los parámetros registrados. */
  conformeros: string;
  filas: FilaOrdenamiento[];
  sinResultado: SinResultado[];
  repetidos: Repetido[];
  /** Los pasos con resultado leídos (usados y repetidos), con la huella de su salida. */
  entradas: EntradaOrdenamiento[];
  /** S6: lo que se validó, tal cual. */
  validacion: ResultadoDeReferencia[];
  /** S7. */
  dominio: { texto: string; fueraDeDominio: string[] };
  /** Los veredictos de las reglas que corrieron: S4, S5, S6 y S7, en estado «pasa». */
  veredictos: VeredictoInterlock[];
}

type Criterios = { fileName: string | null; sha256: string | null } | null;

const textoMotores = (m: readonly MotorRegistrado[]) => (m.length === 0 ? 'ningún motor registrado' : m.map((x) => `${x.nombre}@${x.version}`).sort().join(', '));
const textoArchivo = (a: ArchivoRef) => `${a.nombre} (SHA-256 ${a.sha256})`;

/**
 * Busca en la campaña el archivo de salida de cada paso `ok` pedido (por el
 * nombre registrado) y calcula la huella de sus bytes. Si hay varios con ese
 * nombre, el que tiene la huella registrada; si ninguno la tiene, el primero
 * (y el ordenamiento lo da por alterado). Un paso sin archivo no entra al mapa.
 */
export async function buscarSalidas(pasos: readonly PasoRegistrado[], numeros: readonly number[], files: readonly WorkspaceFile[]): Promise<Map<number, SalidaDePaso>> {
  const salidas = new Map<number, SalidaDePaso>();
  for (const n of numeros) {
    const registrada = pasos[n - 1]?.estado === 'ok' ? pasos[n - 1].salida : undefined;
    if (!registrada) continue;
    const candidatos = await Promise.all(
      files.filter((f) => f.name === registrada.nombre).map(async (f) => ({ f, sha256: await computeSha256(f.bytes) }))
    );
    const elegido = candidatos.find((c) => c.sha256 === registrada.sha256) ?? candidatos[0];
    if (elegido) salidas.set(n, { nombre: elegido.f.name, sha256: elegido.sha256, texto: new TextDecoder().decode(elegido.f.bytes) });
  }
  return salidas;
}

interface ConResultado {
  n: number;
  paso: PasoRegistrado;
  s: SalidaSolvatacion;
}

/** Lo que S4 compara entre pasos, campo por campo, en este orden. */
function camposS4(c: ConResultado): Array<[string, string]> {
  const s = c.s;
  const p = s.harness.parametros ?? {};
  return [
    ['soluto', textoArchivo(s.soluto.archivo)],
    ['temperatura', `${s.temperatura_k} K`],
    ['configuracion.metodo', s.configuracion.metodo],
    ['configuracion.base', s.configuracion.base],
    ['configuracion.puntos_angulares', String(s.configuracion.puntos_angulares)],
    ['configuracion.radio_sonda', String(s.configuracion.radio_sonda)],
    ['configuracion.volumen_liquido', String(s.configuracion.volumen_liquido)],
    ['semilla', String(p.semilla)],
    ['max_iteraciones', String(p.max_iteraciones)],
    ['motores', textoMotores(s.harness.motores ?? [])],
    ['metodo', s.metodo],
  ];
}

/** En un mismo paso, lo que dice el registro contra lo que dice su salida. */
function coherenciaDelPaso(c: ConResultado): Array<[string, string, string]> {
  const { paso, s } = c;
  const p = s.harness.parametros ?? {};
  const canonicoDe = (smiles: string) => {
    try {
      return smilesCanonico(smiles);
    } catch (e) {
      return `ilegible (${e instanceof Error ? e.message : String(e)})`;
    }
  };
  return [
    ['soluto', paso.entradaArchivo ? textoArchivo(paso.entradaArchivo) : 'sin archivo de entrada', textoArchivo(s.soluto.archivo)],
    ['soluto.smiles_canonico', canonicoDe(s.soluto.smiles), s.soluto.smiles_canonico],
    ['solvente', paso.solvente ? `${paso.solvente.smiles}; ${textoArchivo(paso.solvente.archivo)}` : 'sin solvente', `${s.solvente.smiles_canonico}; ${textoArchivo(s.solvente.archivo)}`],
    ['solvente.smiles_canonico', canonicoDe(s.solvente.smiles), s.solvente.smiles_canonico],
    ['temperatura', `${String(paso.parametros.temperatura)} K`, `${s.temperatura_k} K`],
    ['semilla', String(paso.parametros.semilla), String(p.semilla)],
    ['max_iteraciones', String(paso.parametros.max_iteraciones), String(p.max_iteraciones)],
    ['motores', textoMotores(paso.motores), textoMotores(s.harness.motores ?? [])],
    ['confórmeros', p.semilla !== undefined && p.max_iteraciones !== undefined ? textoConformeros({ semilla: p.semilla, max_iteraciones: p.max_iteraciones }) : 'sin parámetros', s.confórmeros],
  ];
}

const ELEMENTOS_VALIDADOS = ['C', 'H', 'N', 'O'];

function elementosFuera(smiles: string): string[] {
  const mol = Molecule.fromSmiles(smiles);
  const fuera = new Set<string>();
  for (let i = 0; i < mol.getAllAtoms(); i++) {
    const e = mol.getAtomLabel(i);
    if (!ELEMENTOS_VALIDADOS.includes(e)) fuera.add(e);
  }
  return [...fuera].sort();
}

function textoDominio(validacion: readonly ResultadoDeReferencia[]): string {
  const solutos = CONJUNTOS.map(
    (c) => `${c.soluto.nombre} (${c.filas.length} solventes a ${c.temperaturaK} K; ${c.fuente.cita} DOI ${c.fuente.doi}; ${c.fuente.tabla})`
  ).join('; ');
  const medido = validacion
    .map((r) => {
      const c = CONJUNTOS.find((x) => x.id === r.conjunto);
      const peores = r.peoresCasos.map((p) => `${p.solvente} (${p.smiles}): puesto experimental ${p.puestoExperimental}, calculado ${p.puestoCalculado}`).join('; ');
      return `${c?.soluto.nombre ?? r.conjunto}: Spearman ${r.spearman}, Kendall ${r.kendall} (n = ${r.n})${peores ? `; peores casos: ${peores}` : ''}`;
    })
    .join('. ');
  return (
    `Dominio validado: ${CONJUNTOS.length} solutos neutros, ${solutos}. ` +
    `Elementos del soluto: ${ELEMENTOS_VALIDADOS.join(', ')}; solventes: los de esas tablas; un confórmero por molécula (MMFF94). ` +
    `Orden calculado frente al experimental, con este motor y esta configuración (${DEFINICION_CORRELACION}): ${medido}. ` +
    `El orden es relativo entre solventes, para este soluto y esta temperatura; ${CONJUNTOS.length} solutos no son una validación general.`
  );
}

/** Arma el ordenamiento o se niega (S4, S6: `OrdenamientoRechazado`; menos de dos resultados: `OrdenamientoImposible`). */
export function armarOrdenamiento(o: {
  experimento: Pick<Experimento, 'muestra' | 'pasos'>;
  pasos: number[];
  salidas: Map<number, SalidaDePaso>;
  referencia: readonly ResultadoDeReferencia[];
  motoresVigentes: readonly MotorRegistrado[];
  criterios: Criterios;
  ahora: string;
}): Ordenamiento {
  const v = (regla: 'S4' | 'S5' | 'S6' | 'S7', estado: 'pasa' | 'bloquea', motivo: string) => veredicto(regla, estado, motivo, o.criterios, o.ahora);
  const rechazar = (regla: 'S4' | 'S6', motivo: string, paso?: number, campo?: string): never => {
    throw new OrdenamientoRechazado(v(regla, 'bloquea', motivo), paso, campo);
  };

  // Entradas: cada número tiene que ser un paso solvation del experimento.
  o.pasos.forEach((n, i) => {
    const p = o.experimento.pasos[n - 1];
    if (!Number.isInteger(n) || !p || p.herramienta !== 'solvation') {
      throw new Error(`No se puede ordenar: el paso ${n} no es un paso solvation del experimento (tiene ${o.experimento.pasos.length} pasos).`);
    }
    if (o.pasos.indexOf(n) !== i) throw new Error(`No se puede ordenar: el paso ${n} está dos veces en la lista.`);
  });

  const sinResultado: SinResultado[] = [];
  const conResultado: ConResultado[] = [];
  for (const n of o.pasos) {
    const paso = o.experimento.pasos[n - 1];
    const solvente = { solvente: paso.solvente?.nombre ?? '(sin solvente)', smiles: paso.solvente?.smiles ?? '', paso: n };
    if (paso.estado !== 'ok') {
      sinResultado.push({ ...solvente, motivo: paso.estado, detalle: `el paso está en estado ${paso.estado}: no dejó ningún número` });
      continue;
    }
    if (!paso.salida) {
      sinResultado.push({ ...solvente, motivo: 'salida_ausente', detalle: 'el paso está en estado ok pero no registra su archivo de salida: no hay de dónde leer su número' });
      continue;
    }
    const registrada = paso.salida;
    const archivo = o.salidas.get(n);
    if (!archivo) {
      sinResultado.push({ ...solvente, motivo: 'salida_ausente', detalle: `no está en la campaña el archivo de salida ${registrada.nombre} (SHA-256 ${registrada.sha256})` });
      continue;
    }
    if (archivo.sha256 !== registrada.sha256) {
      sinResultado.push({
        ...solvente,
        motivo: 'salida_alterada',
        detalle: `el archivo ${archivo.nombre} tiene SHA-256 ${archivo.sha256} y el paso registró ${registrada.sha256}: cambió desde que se calculó`,
      });
      continue;
    }
    try {
      conResultado.push({ n, paso, s: leerSalidaSolvatacion(archivo.texto, archivo.nombre) });
    } catch (e) {
      if (!(e instanceof ErrorDeFormato)) throw e;
      sinResultado.push({ ...solvente, motivo: 'salida_ilegible', detalle: e.message });
    }
  }

  // S4, dentro de cada paso: el registro y la salida dicen lo mismo.
  for (const c of conResultado) {
    for (const [campo, registro, salida] of coherenciaDelPaso(c)) {
      if (registro !== salida) {
        rechazar(
          'S4',
          `S4: en el paso ${c.n}, el registro del paso y su salida (${c.paso.salida!.nombre}) no dicen lo mismo en «${campo}» (registro: ${registro}; salida: ${salida}). No se ordenó.`,
          c.n,
          campo
        );
      }
    }
  }
  // S4, entre pasos: todos iguales al primero.
  const [primero] = conResultado;
  if (primero) {
    const ref = camposS4(primero);
    for (const c of conResultado.slice(1)) {
      camposS4(c).forEach(([campo, valor], i) => {
        if (valor !== ref[i][1]) {
          rechazar(
            'S4',
            `S4: el paso ${c.n} difiere del paso ${primero.n} en «${campo}» (paso ${primero.n}: ${ref[i][1]}; paso ${c.n}: ${valor}). Un ordenamiento sólo compara pasos con el mismo soluto, temperatura, configuración, semilla, tope de iteraciones y motores. No se ordenó.`,
            c.n,
            campo
          );
        }
      });
    }
  }

  // S4: el soluto de cada paso es la muestra del experimento.
  for (const c of conResultado) {
    if (c.s.soluto.archivo.sha256 !== o.experimento.muestra.sha256) {
      rechazar(
        'S4',
        `S4: el soluto del paso ${c.n} (${textoArchivo(c.s.soluto.archivo)}) no es la muestra del experimento (${textoArchivo(o.experimento.muestra)}). No se ordenó.`,
        c.n,
        'soluto'
      );
    }
  }
  // Repetidos: por SMILES canónico del solvente; entra el de número de paso mayor.
  const porSolvente = new Map<string, ConResultado[]>();
  for (const c of conResultado) {
    const k = c.s.solvente.smiles_canonico;
    porSolvente.set(k, [...(porSolvente.get(k) ?? []), c]);
  }
  const usados: ConResultado[] = [];
  const repetidos: Repetido[] = [];
  for (const [smiles, grupo] of porSolvente) {
    const ordenado = [...grupo].sort((x, y) => x.n - y.n);
    const usado = ordenado[ordenado.length - 1];
    usados.push(usado);
    if (ordenado.length > 1) {
      repetidos.push({ solvente: usado.s.solvente.nombre, smiles, pasoUsado: usado.n, pasosDescartados: ordenado.slice(0, -1).map((c) => ({ paso: c.n, rt_ln_gamma: c.s.rt_ln_gamma })) });
    }
  }
  if (usados.length < 2) {
    const con = usados.map((c) => `«${c.s.solvente.nombre}» (paso ${c.n})`).join(', ') || 'ninguno';
    const sin = sinResultado.map((s) => `paso ${s.paso} «${s.solvente}» (${s.motivo}: ${s.detalle})`).join('; ');
    const rep = repetidos.map((r) => `pasos ${r.pasosDescartados.map((d) => d.paso).join(', ')} repiten «${r.solvente}» del paso ${r.pasoUsado}`).join('; ');
    throw new OrdenamientoImposible(
      v(
        'S4',
        'bloquea',
        `S4: un ordenamiento compara al menos dos solventes distintos con resultado y hay ${usados.length} (${con}).${rep ? ` Repetidos: ${rep}.` : ''}${sin ? ` Sin resultado: ${sin}.` : ''} No se ordenó.`
      )
    );
  }

  // S6: motor, configuración y parámetros de los pasos contra los del caso de referencia.
  const s0 = primero!.s;
  const corre = {
    motores: s0.harness.motores ?? [],
    configuracion: s0.configuracion,
    parametros: { semilla: s0.harness.parametros!.semilla!, max_iteraciones: s0.harness.parametros!.max_iteraciones! },
  };
  const huellaCorre = huellaDeCalculo(corre);
  if (o.referencia.length === 0) {
    rechazar(
      'S6',
      `S6: no hay ningún resultado del caso de referencia calculado (la app no trae ninguno en ${ARCHIVO_RESULTADO_CALCULADO}); los pasos corrieron con ${huellaCorre}. Sin un caso de referencia calculado con ese motor y esa configuración, el ordenamiento no se ofrece. No se ordenó.`
    );
  }
  if (textoMotores(corre.motores) !== textoMotores(o.motoresVigentes)) {
    rechazar(
      'S6',
      `S6: los pasos se calcularon con ${textoMotores(corre.motores)} y la app tiene instalado ${textoMotores(o.motoresVigentes)}: el motor que corre no es el de los pasos. No se ordenó.`
    );
  }
  const coinciden = o.referencia.filter((r) => huellaDeCalculo(r) === huellaCorre);
  const faltan = CONJUNTOS.filter((c) => !coinciden.some((r) => r.conjunto === c.id));
  if (faltan.length > 0) {
    const validado = o.referencia.map((r) => `${r.conjunto}: ${huellaDeCalculo(r)}`).join(' | ');
    rechazar(
      'S6',
      `S6: el caso de referencia no está calculado con el motor y la configuración de los pasos para ${faltan.map((c) => c.id).join(', ')}. Se validó: ${validado}. Corre: ${huellaCorre}. No se ordenó.`
    );
  }
  const validacion = CONJUNTOS.map((c) => coinciden.find((r) => r.conjunto === c.id)!);

  // Filas: de menor a mayor rt_ln_gamma; los iguales comparten el puesto.
  const listaDeReferencia = new Set(SOLVENTES_DE_LISTA.map((x) => smilesCanonico(x.smiles)));
  const enOrden = [...usados].sort((x, y) => x.s.rt_ln_gamma - y.s.rt_ln_gamma || x.n - y.n);
  const filas: FilaOrdenamiento[] = enOrden.map((c) => ({
    puesto: 1 + enOrden.filter((d) => d.s.rt_ln_gamma < c.s.rt_ln_gamma).length,
    solvente: c.s.solvente.nombre,
    smiles: c.s.solvente.smiles_canonico,
    rt_ln_gamma: c.s.rt_ln_gamma,
    paso: c.n,
    enTablasDeReferencia: listaDeReferencia.has(c.s.solvente.smiles_canonico),
  }));

  // S7: dominio validado y lo que queda fuera (una línea cada cosa; no bloquea).
  const fueraDeDominio: string[] = [];
  const elementos = elementosFuera(s0.soluto.smiles_canonico);
  if (elementos.length > 0) {
    fueraDeDominio.push(
      `Fuera del dominio validado: el soluto ${s0.soluto.archivo.nombre} (${s0.soluto.smiles_canonico}) tiene ${elementos.join(', ')}, fuera de ${ELEMENTOS_VALIDADOS.join(', ')}.`
    );
  }
  for (const f of filas) {
    if (!f.enTablasDeReferencia) fueraDeDominio.push(`Fuera del dominio validado: el solvente «${f.solvente}» (${f.smiles}) no está en las tablas de referencia.`);
  }
  const dominio = { texto: textoDominio(validacion), fueraDeDominio };

  const conformeros = textoConformeros(corre.parametros);
  const numeros = conResultado.map((c) => c.n).join(', ');
  const veredictos = [
    v('S4', 'pasa', `S4: los pasos con resultado (${numeros}) tienen el mismo soluto, temperatura (${s0.temperatura_k} K), configuración, semilla, tope de iteraciones y motores.`),
    v('S5', 'pasa', `S5: ${conformeros}.`),
    v('S6', 'pasa', `S6: los pasos corrieron con lo que se validó (${huellaCorre}); ${validacion.map((r) => `${r.conjunto}: Spearman ${r.spearman}, Kendall ${r.kendall} (n = ${r.n})`).join('; ')} (${DEFINICION_CORRELACION}).`),
    v('S7', 'pasa', fueraDeDominio.length > 0 ? `S7: ${fueraDeDominio.join(' ')}` : `S7: el soluto (${ELEMENTOS_VALIDADOS.join(', ')}) y los solventes están dentro del dominio validado.`),
  ];

  return {
    soluto: { nombre: s0.soluto.archivo.nombre, sha256: s0.soluto.archivo.sha256, smiles: s0.soluto.smiles_canonico },
    temperaturaK: s0.temperatura_k,
    configuracion: { ...s0.configuracion },
    metodo: s0.metodo,
    motores: corre.motores.map((m) => ({ ...m })),
    parametros: corre.parametros,
    conformeros,
    filas,
    sinResultado,
    repetidos,
    entradas: conResultado.map((c) => ({ paso: c.n, salida: { nombre: c.paso.salida!.nombre, sha256: c.paso.salida!.sha256 } })),
    validacion,
    dominio,
    veredictos,
  };
}
