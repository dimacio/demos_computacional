import { parse, stringify, TomlError } from 'smol-toml';
import type { ParametrosPaso } from '../../engines/parametros';
import type { MotorRegistrado } from '../../engines/versiones';
import type { ProtonationDeclaration } from '../../types/workspace';
import type { RegistroIonizacion, VeredictoInterlock } from '../harnessContenido';

// Formato en disco de un experimento (lo que se hizo, paso por paso) y de un
// método (lo que se haría sobre otra muestra), en TOML. La lectura es estricta:
// clave desconocida, faltante o de tipo equivocado es un error que nombra
// archivo, clave y qué se esperaba; nunca se rellena con un valor por defecto.
// La librería sólo interpreta el TOML: la validación de claves es de este módulo.

export const FORMATO_VIGENTE = 1;

export type IdHerramienta = 'descriptors' | 'geometry_3d' | 'minimize' | 'electronic' | 'solvation' | 'solvent_order';
/** De dónde sale la entrada de un paso. `pasos` (una lista de pasos anteriores) sólo existe en `solvent_order`. */
export type EntradaPaso = { tipo: 'muestra' } | { tipo: 'paso'; numero: number } | { tipo: 'pasos'; numeros: number[] };
export interface ArchivoRef {
  nombre: string;
  sha256: string;
}
/** El solvente de un paso `solvation` tal como lo dice la receta: nombre y SMILES canónico (la identidad es el SMILES). */
export interface SolventeReceta {
  nombre: string;
  smiles: string;
}
/** El solvente de un paso registrado: además, el archivo de la campaña con el que se corrió (nombre y huella). */
export interface SolventeRegistrado extends SolventeReceta {
  archivo: ArchivoRef;
}
export interface PasoMetodo {
  herramienta: IdHerramienta;
  entrada: EntradaPaso;
  parametros: Partial<ParametrosPaso>;
  /** Obligatorio en `solvation`, prohibido en las demás herramientas. */
  solvente?: SolventeReceta;
}
export interface PasoRegistrado extends PasoMetodo {
  solvente?: SolventeRegistrado;
  estado: 'ok' | 'bloqueado' | 'no_corrido' | 'cancelado';
  fecha: string;
  entradaArchivo?: ArchivoRef;
  motores: MotorRegistrado[];
  criterios: ArchivoRef;
  ionizacion?: RegistroIonizacion;
  veredictos: VeredictoInterlock[];
  salida?: ArchivoRef & { valores: Record<string, number> };
  /**
   * Valor por valor contra el original. Una clave que falta de un lado (la repetición
   * no la produjo, o sólo ella la produjo) lleva sólo el valor que hay e `identico: false`.
   */
  comparacion?: Array<{ clave: string; original?: number; nuevo?: number; identico: boolean }>;
}
export type OrigenExperimento =
  | { tipo: 'suelto' }
  | { tipo: 'repeticion'; de: ArchivoRef }
  | { tipo: 'metodo'; metodo: ArchivoRef };
export interface DiferenciaR1 {
  que: 'criterios' | 'motor' | 'muestra' | 'ionizacion' | 'origen' | 'solvente';
  paso?: number;
  registrado: string;
  vigente: string;
}
export interface Experimento {
  formato: number;
  creado: string;
  muestra: ArchivoRef & { tipo: 'smiles' | 'mol3d' };
  origen: OrigenExperimento;
  constanciaR1?: { fecha: string; diferencias: DiferenciaR1[] };
  pasos: PasoRegistrado[];
}
export interface Metodo {
  formato: number;
  creado: string;
  derivadoDe?: ArchivoRef;
  tipoMuestra: Array<'smiles' | 'mol3d'>;
  pasos: PasoMetodo[];
}

export class ErrorDeFormato extends Error {
  constructor(
    public archivo: string,
    public clave: string,
    public esperado: string
  ) {
    super(`${archivo}: clave «${clave}»: se esperaba ${esperado}.`);
    this.name = 'ErrorDeFormato';
  }
}

// ───────────────────────── lectura ─────────────────────────

const HERRAMIENTAS: readonly IdHerramienta[] = ['descriptors', 'geometry_3d', 'minimize', 'electronic', 'solvation', 'solvent_order'];
const TIPOS_MUESTRA = ['smiles', 'mol3d'] as const;
const GRUPOS = [
  'amina_primaria', 'amina_secundaria', 'amina_terciaria', 'amidina', 'guanidina',
  'acido_carboxilico', 'fosfato', 'sulfonamida_acida', 'tetrazol', 'fenol_ewg',
] as const;
const ESTADOS_PROT = ['protonado', 'desprotonado', 'neutro'] as const;
const HEX64 = /^[0-9a-f]{64}$/;
const CLAVES_PASO_REGISTRADO = [
  'estado', 'fecha', 'entradaArchivo', 'motores', 'criterios', 'ionizacion', 'veredictos', 'salida', 'comparacion',
];

type Obj = Record<string, unknown>;

/** Claves que no se admiten en un conjunto abierto de claves (`salida.valores`): un objeto de JS no las guarda como un valor más. */
const CLAVES_PROHIBIDAS = ['__proto__', 'constructor', 'prototype'];

/** Dónde se admite `comparacion`: sólo en un paso `ok` de un experimento que es una repetición. */
function comparacionNoAdmitida(estado: PasoRegistrado['estado'], origen: OrigenExperimento['tipo']): string | null {
  if (estado === 'ok' && origen === 'repeticion') return null;
  return `ninguna clave \`comparacion\` (sólo la lleva un paso en estado ok de una repetición; este paso está en estado ${estado} y el experimento es de origen ${origen})`;
}

/** Reglas de una entrada de `comparacion`, iguales al leer y al escribir. */
function problemaDeComparacion(c: { clave: string; original?: number; nuevo?: number; identico: boolean }): { donde: string; esperado: string } | null {
  const hayO = c.original !== undefined;
  const hayN = c.nuevo !== undefined;
  if (!hayO && !hayN) return { donde: '', esperado: 'al menos uno de `original` o `nuevo` (la clave «' + c.clave + '» no trae ninguno)' };
  if (hayO !== hayN) {
    return c.identico ? { donde: 'identico', esperado: `identico = false (a la clave «${c.clave}» le falta ${hayO ? 'nuevo' : 'original'})` } : null;
  }
  if (c.identico !== (c.original === c.nuevo)) {
    return { donde: 'identico', esperado: `identico = ${String(c.original === c.nuevo)} (clave «${c.clave}»: original ${c.original}, nuevo ${c.nuevo})` };
  }
  return null;
}

/**
 * Reglas de un paso que dependen de su herramienta y de los pasos anteriores, iguales al
 * leer y al escribir. Devuelve la clave (relativa al paso) y lo esperado, o null si cumple.
 * `previas` son las herramientas de los pasos anteriores (índice 0 = paso 1).
 */
function problemaDeReglasDePaso(p: PasoMetodo, previas: readonly IdHerramienta[]): { clave: string; esperado: string } | null {
  const propio = previas.length + 1;
  if (p.herramienta === 'solvation') {
    if (p.solvente === undefined) return { clave: 'solvente', esperado: 'la clave, que falta (un paso solvation lleva el solvente: nombre y SMILES)' };
  } else if (p.solvente !== undefined) {
    return { clave: 'solvente', esperado: `ninguna clave \`solvente\` (sólo la lleva solvation; este paso es ${p.herramienta})` };
  }
  if (p.entrada.tipo === 'pasos') {
    if (p.herramienta !== 'solvent_order') {
      return { clave: 'entrada', esperado: `una entrada de tipo muestra o paso (la lista de pasos es sólo de solvent_order; este paso es ${p.herramienta})` };
    }
    const numeros = p.entrada.numeros;
    if (numeros.length < 2) return { clave: 'entrada.numeros', esperado: 'al menos dos números de pasos anteriores (un ordenamiento compara dos solventes o más)' };
    for (const [i, n] of numeros.entries()) {
      const r = `entrada.numeros[${i + 1}]`;
      if (!Number.isInteger(n) || n < 1 || n >= propio) {
        return { clave: r, esperado: `el número de un paso anterior (entero entre 1 y ${propio - 1}; llegó ${String(n)})` };
      }
      if (numeros.indexOf(n) !== i) return { clave: r, esperado: `un número que no se repita (el paso ${n} ya está en la lista)` };
      if (previas[n - 1] !== 'solvation') return { clave: r, esperado: `el número de un paso solvation (el paso ${n} es ${previas[n - 1]})` };
    }
  } else if (p.herramienta === 'solvent_order') {
    return { clave: 'entrada', esperado: 'una entrada de tipo pasos con la lista de pasos solvation que se ordenan (solvent_order no admite otra entrada)' };
  }
  if (p.parametros.temperatura !== undefined) {
    if (p.herramienta !== 'solvation') {
      return { clave: 'parametros.temperatura', esperado: `ninguna clave \`temperatura\` (sólo la usa solvation; este paso es ${p.herramienta})` };
    }
    const t = p.parametros.temperatura;
    if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0) {
      return { clave: 'parametros.temperatura', esperado: `un número finito mayor que cero (kelvin; llegó ${String(t)})` };
    }
  }
  return null;
}

/** Reglas del estado `cancelado` (no lleva salida, ionización ni comparación), iguales al leer y al escribir. */
/** Un paso solvation ok sin su temperatura dejaría un resultado sin su condición: se rechaza al leer y al escribir. */
function problemaDeTemperaturaFaltante(p: PasoRegistrado): { clave: string; esperado: string } | null {
  if (p.estado !== 'ok' || p.herramienta !== 'solvation' || p.parametros.temperatura !== undefined) return null;
  return { clave: 'parametros.temperatura', esperado: 'la clave, que falta (un paso solvation en estado ok registra la temperatura, en kelvin, a la que se calculó)' };
}

function problemaDeCancelado(p: PasoRegistrado): { clave: string; esperado: string } | null {
  if (p.estado !== 'cancelado') return null;
  for (const k of ['salida', 'ionizacion', 'comparacion'] as const) {
    if (p[k] !== undefined) return { clave: k, esperado: `ninguna clave \`${k}\` (el paso está en estado cancelado: no deja salida, ionización ni comparación)` };
  }
  return null;
}

/** Reglas cuyos veredictos registra un paso de cálculo; las de un paso `solvent_order` son otras (S4–S7). */
const REGLAS_DE_CALCULO = ['S1', 'S2', 'S3'] as const;
export const REGLAS_DE_ORDENAMIENTO = ['S4', 'S5', 'S6', 'S7'] as const;

/** Herramientas que no registran ionización: no parten de una estructura que S1 tenga que mirar. */
const sinIonizacion = (h: IdHerramienta) => h === 'descriptors' || h === 'solvent_order';

/** Lector estricto de tablas (también lo usa el lector de la salida de solvatación). */
export class Lector {
  constructor(private archivo: string) {}

  falla(clave: string, esperado: string): never {
    throw new ErrorDeFormato(this.archivo, clave, esperado);
  }

  tabla(v: unknown, ruta: string, req: readonly string[], opt: readonly string[] = [], extra?: (k: string) => string | null): Obj {
    if (typeof v !== 'object' || v === null || Array.isArray(v) || v instanceof Date) this.falla(ruta, 'una tabla');
    const o = v as Obj;
    for (const k of Object.keys(o)) {
      if (!req.includes(k) && !opt.includes(k)) {
        this.falla(`${ruta ? ruta + '.' : ''}${k}`, extra?.(k) ?? `ninguna clave más (permitidas: ${[...req, ...opt].join(', ')})`);
      }
    }
    for (const k of req) if (!(k in o)) this.falla(`${ruta ? ruta + '.' : ''}${k}`, 'la clave, que falta');
    return o;
  }

  cadena(o: Obj, k: string, ruta: string): string {
    const v = o[k];
    if (typeof v !== 'string') this.falla(`${ruta ? ruta + '.' : ''}${k}`, 'un texto');
    return v;
  }

  numero(o: Obj, k: string, ruta: string): number {
    const v = o[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) this.falla(`${ruta ? ruta + '.' : ''}${k}`, 'un número finito');
    return v;
  }

  entero(o: Obj, k: string, ruta: string): number {
    const v = o[k];
    if (typeof v !== 'number' || !Number.isInteger(v)) this.falla(`${ruta ? ruta + '.' : ''}${k}`, 'un número entero');
    return v;
  }

  booleano(o: Obj, k: string, ruta: string): boolean {
    const v = o[k];
    if (typeof v !== 'boolean') this.falla(`${ruta ? ruta + '.' : ''}${k}`, 'verdadero o falso');
    return v;
  }

  uno<T extends string>(o: Obj, k: string, ruta: string, validos: readonly T[]): T {
    const v = o[k];
    if (typeof v !== 'string' || !validos.includes(v as T)) this.falla(`${ruta ? ruta + '.' : ''}${k}`, `uno de: ${validos.join(', ')}`);
    return v as T;
  }

  lista(v: unknown, ruta: string): unknown[] {
    if (!Array.isArray(v)) this.falla(ruta, 'una lista');
    return v;
  }

  archivoRef(v: unknown, ruta: string): ArchivoRef {
    const o = this.tabla(v, ruta, ['nombre', 'sha256']);
    const sha256 = this.cadena(o, 'sha256', ruta);
    if (!HEX64.test(sha256)) this.falla(`${ruta}.sha256`, 'un SHA-256 de 64 caracteres hexadecimales en minúscula');
    return { nombre: this.cadena(o, 'nombre', ruta), sha256 };
  }

  formato(o: Obj): number {
    const f = o.formato;
    if (f !== FORMATO_VIGENTE) this.falla('formato', `formato = ${FORMATO_VIGENTE} (este archivo trae ${String(f)})`);
    return FORMATO_VIGENTE;
  }

  entrada(v: unknown, ruta: string, propio: number): EntradaPaso {
    const o = this.tabla(v, ruta, ['tipo'], ['numero', 'numeros']);
    const tipo = this.uno(o, 'tipo', ruta, ['muestra', 'paso', 'pasos'] as const);
    if (tipo === 'pasos') {
      if ('numero' in o) this.falla(`${ruta}.numero`, 'ninguna clave `numero` (la entrada es una lista de pasos: usa `numeros`)');
      if (!('numeros' in o)) this.falla(`${ruta}.numeros`, 'la clave, que falta (lista de números de pasos anteriores)');
      const numeros = this.lista(o.numeros, `${ruta}.numeros`).map((n, i) => {
        if (typeof n !== 'number' || !Number.isInteger(n)) this.falla(`${ruta}.numeros[${i + 1}]`, 'un número entero');
        return n;
      });
      return { tipo, numeros };
    }
    if ('numeros' in o) this.falla(`${ruta}.numeros`, 'ninguna clave `numeros` (sólo la lleva una entrada de tipo pasos)');
    if (tipo === 'muestra') {
      if ('numero' in o) this.falla(`${ruta}.numero`, 'ninguna clave `numero` (la entrada es la muestra)');
      return { tipo };
    }
    if (!('numero' in o)) this.falla(`${ruta}.numero`, 'la clave, que falta (número del paso de entrada)');
    const numero = this.entero(o, 'numero', ruta);
    if (numero < 1 || numero >= propio) this.falla(`${ruta}.numero`, `el número de un paso anterior (entre 1 y ${propio - 1})`);
    return { tipo, numero };
  }

  parametros(v: unknown, ruta: string): Partial<ParametrosPaso> {
    const o = this.tabla(v, ruta, [], ['temperatura', 'semilla', 'max_iteraciones']);
    const res: Partial<ParametrosPaso> = {};
    // Acá sólo se lee el tipo; que sea de solvation y un número finito > 0 lo dicen las reglas del paso.
    if ('temperatura' in o) {
      if (typeof o.temperatura !== 'number') this.falla(`${ruta}.temperatura`, 'un número real (kelvin)');
      res.temperatura = o.temperatura;
    }
    for (const k of ['semilla', 'max_iteraciones'] as const) {
      if (!(k in o)) continue;
      const x = o[k];
      if (typeof x !== 'number' || !Number.isSafeInteger(x) || x <= 0) this.falla(`${ruta}.${k}`, 'un entero positivo');
      res[k] = x;
    }
    return res;
  }

  /** El solvente de un paso: nombre y SMILES; si es de un paso registrado, además la huella de su archivo. */
  solvente(v: unknown, ruta: string, registrado: boolean): SolventeReceta | SolventeRegistrado {
    const o = this.tabla(v, ruta, registrado ? ['nombre', 'smiles', 'archivo'] : ['nombre', 'smiles']);
    const texto = (k: string) => {
      const t = this.cadena(o, k, ruta);
      if (t.trim() === '') this.falla(`${ruta}.${k}`, 'un texto que no esté vacío');
      return t;
    };
    const res: SolventeReceta = { nombre: texto('nombre'), smiles: texto('smiles') };
    return registrado ? { ...res, archivo: this.archivoRef(o.archivo, `${ruta}.archivo`) } : res;
  }

  /**
   * `previas`: herramientas de los pasos anteriores (para la lista de pasos de un ordenamiento).
   * `registrado`: el paso es de un experimento (su solvente lleva la huella del archivo y admite las claves
   * de `extraPermitidas`); si no, es de un método. `solvente` se admite siempre.
   */
  pasoMetodo(
    v: unknown,
    ruta: string,
    previas: readonly IdHerramienta[],
    registrado: boolean,
    extraPermitidas: readonly string[],
    extra?: (k: string) => string | null
  ): { o: Obj; paso: PasoMetodo } {
    const o = this.tabla(v, ruta, ['herramienta', 'entrada', 'parametros'], ['solvente', ...extraPermitidas], extra);
    const paso: PasoMetodo = {
      herramienta: this.uno(o, 'herramienta', ruta, HERRAMIENTAS),
      entrada: this.entrada(o.entrada, `${ruta}.entrada`, previas.length + 1),
      parametros: this.parametros(o.parametros, `${ruta}.parametros`),
    };
    if ('solvente' in o) paso.solvente = this.solvente(o.solvente, `${ruta}.solvente`, registrado);
    const problema = problemaDeReglasDePaso(paso, previas);
    if (problema) this.falla(`${ruta}.${problema.clave}`, problema.esperado);
    return { o, paso };
  }

  /** `reglas`: las que admite este lugar (por defecto las de un cálculo, S1–S3; un ordenamiento, S4–S7). */
  veredicto(v: unknown, ruta: string, reglas: readonly VeredictoInterlock['regla'][] = REGLAS_DE_CALCULO): VeredictoInterlock {
    const o = this.tabla(v, ruta, ['regla', 'estado', 'motivo', 'evaluadoEn'], ['criteriosArchivo', 'criteriosSha256']);
    return {
      regla: this.uno(o, 'regla', ruta, reglas),
      estado: this.uno(o, 'estado', ruta, ['pasa', 'bloquea', 'omitida'] as const),
      motivo: this.cadena(o, 'motivo', ruta),
      criteriosArchivo: 'criteriosArchivo' in o ? this.cadena(o, 'criteriosArchivo', ruta) : null,
      criteriosSha256: 'criteriosSha256' in o ? this.cadena(o, 'criteriosSha256', ruta) : null,
      evaluadoEn: this.cadena(o, 'evaluadoEn', ruta),
    };
  }

  declaracion(v: unknown, ruta: string): ProtonationDeclaration {
    const o = this.tabla(
      v, ruta,
      ['ph', 'groupsDetected', 'decisions', 'declared', 'declaredAt'],
      ['bypassed', 'bypassReason', 'cargaConfirmada']
    );
    const grupos = this.lista(o.groupsDetected, `${ruta}.groupsDetected`).map((g, i) => {
      const r = `${ruta}.groupsDetected[${i + 1}]`;
      const t = this.tabla(g, r, ['type', 'label', 'count', 'approxPka', 'suggestedState', 'ambiguo', 'note'], ['estadosDibujados']);
      const hit: ProtonationDeclaration['groupsDetected'][number] = {
        type: this.uno(t, 'type', r, GRUPOS),
        label: this.cadena(t, 'label', r),
        count: this.entero(t, 'count', r),
        approxPka: this.numero(t, 'approxPka', r),
        suggestedState: this.uno(t, 'suggestedState', r, ESTADOS_PROT),
        ambiguo: this.booleano(t, 'ambiguo', r),
        note: this.cadena(t, 'note', r),
      };
      if ('estadosDibujados' in t) {
        hit.estadosDibujados = this.lista(t.estadosDibujados, `${r}.estadosDibujados`).map((e, j) => {
          if (typeof e !== 'string' || !ESTADOS_PROT.includes(e as (typeof ESTADOS_PROT)[number])) {
            this.falla(`${r}.estadosDibujados[${j + 1}]`, `uno de: ${ESTADOS_PROT.join(', ')}`);
          }
          return e as (typeof ESTADOS_PROT)[number];
        });
      }
      return hit;
    });
    const dec = this.tabla(o.decisions, `${ruta}.decisions`, [], GRUPOS);
    const decisions: ProtonationDeclaration['decisions'] = {};
    for (const g of GRUPOS) if (g in dec) decisions[g] = this.uno(dec, g, `${ruta}.decisions`, ESTADOS_PROT);
    const res: ProtonationDeclaration = {
      ph: this.numero(o, 'ph', ruta),
      groupsDetected: grupos,
      decisions,
      declared: this.booleano(o, 'declared', ruta),
      declaredAt: this.cadena(o, 'declaredAt', ruta),
    };
    if ('bypassed' in o) res.bypassed = this.booleano(o, 'bypassed', ruta);
    if ('bypassReason' in o) res.bypassReason = this.cadena(o, 'bypassReason', ruta);
    if ('cargaConfirmada' in o) res.cargaConfirmada = this.numero(o, 'cargaConfirmada', ruta);
    return res;
  }

  ionizacion(v: unknown, ruta: string): RegistroIonizacion {
    const o = this.tabla(v, ruta, ['estado', 'ph', 'cargaEstructura', 'cargaUsada'], ['cargaDeclarada', 'declaracion']);
    const res: RegistroIonizacion = {
      estado: this.uno(o, 'estado', ruta, ['declarada', 'omitida', 'sin_grupos', 'carga_confirmada'] as const),
      ph: this.numero(o, 'ph', ruta),
      cargaEstructura: this.numero(o, 'cargaEstructura', ruta),
      cargaDeclarada: 'cargaDeclarada' in o ? this.numero(o, 'cargaDeclarada', ruta) : null,
      cargaUsada: this.numero(o, 'cargaUsada', ruta),
    };
    if ('declaracion' in o) res.declaracion = this.declaracion(o.declaracion, `${ruta}.declaracion`);
    return res;
  }

  pasoRegistrado(v: unknown, ruta: string, previas: readonly IdHerramienta[], origen: OrigenExperimento['tipo']): PasoRegistrado {
    const { o, paso } = this.pasoMetodo(v, ruta, previas, true, CLAVES_PASO_REGISTRADO);
    for (const k of ['estado', 'fecha', 'motores', 'criterios', 'veredictos']) {
      if (!(k in o)) this.falla(`${ruta}.${k}`, 'la clave, que falta');
    }
    const estado = this.uno(o, 'estado', ruta, ['ok', 'bloqueado', 'no_corrido', 'cancelado'] as const);
    const res: PasoRegistrado = {
      ...(paso as Omit<PasoRegistrado, 'estado' | 'fecha' | 'motores' | 'criterios' | 'veredictos'>),
      estado,
      fecha: this.cadena(o, 'fecha', ruta),
      motores: this.lista(o.motores, `${ruta}.motores`).map((m, i) => {
        const r = `${ruta}.motores[${i + 1}]`;
        const t = this.tabla(m, r, ['nombre', 'version']);
        return { nombre: this.cadena(t, 'nombre', r), version: this.cadena(t, 'version', r) };
      }),
      criterios: this.archivoRef(o.criterios, `${ruta}.criterios`),
      veredictos: this.lista(o.veredictos, `${ruta}.veredictos`).map((x, i) =>
        this.veredicto(x, `${ruta}.veredictos[${i + 1}]`, paso.herramienta === 'solvent_order' ? REGLAS_DE_ORDENAMIENTO : REGLAS_DE_CALCULO)
      ),
    };
    const sinTemperatura = problemaDeTemperaturaFaltante(res);
    if (sinTemperatura) this.falla(`${ruta}.${sinTemperatura.clave}`, sinTemperatura.esperado);
    if (estado === 'no_corrido') {
      if ('entradaArchivo' in o) this.falla(`${ruta}.entradaArchivo`, 'ninguna clave `entradaArchivo` (el paso no se corrió)');
    } else {
      if (!('entradaArchivo' in o)) this.falla(`${ruta}.entradaArchivo`, 'la clave, que falta (el paso se corrió o se bloqueó)');
      res.entradaArchivo = this.archivoRef(o.entradaArchivo, `${ruta}.entradaArchivo`);
    }
    if (estado === 'ok' && !sinIonizacion(res.herramienta) && !('ionizacion' in o)) {
      this.falla(`${ruta}.ionizacion`, 'la clave, que falta (un paso ok de geometry_3d, minimize, electronic o solvation registra la ionización)');
    }
    if ('ionizacion' in o) {
      if (sinIonizacion(res.herramienta) || estado === 'no_corrido' || estado === 'cancelado') {
        this.falla(`${ruta}.ionizacion`, 'ninguna clave `ionizacion` (no aplica a descriptors ni a solvent_order, ni a un paso no corrido o cancelado)');
      }
      res.ionizacion = this.ionizacion(o.ionizacion, `${ruta}.ionizacion`);
    }
    if (estado === 'ok') {
      if (!('salida' in o)) this.falla(`${ruta}.salida`, 'la clave, que falta (un paso en estado ok trae su salida)');
      const s = this.tabla(o.salida, `${ruta}.salida`, ['nombre', 'sha256', 'valores']);
      const ref = this.archivoRef({ nombre: s.nombre, sha256: s.sha256 }, `${ruta}.salida`);
      const vt = this.tabla(s.valores, `${ruta}.salida.valores`, [], Object.keys(s.valores as Obj));
      const valores: Record<string, number> = {};
      for (const k of Object.keys(vt)) {
        if (CLAVES_PROHIBIDAS.includes(k)) this.falla(`${ruta}.salida.valores.${k}`, `un nombre de valor que no sea ${CLAVES_PROHIBIDAS.join(', ')}`);
        valores[k] = this.numero(vt, k, `${ruta}.salida.valores`);
      }
      res.salida = { ...ref, valores };
    } else if ('salida' in o) {
      this.falla(`${ruta}.salida`, `ninguna clave \`salida\` (el paso está en estado ${estado})`);
    }
    if ('comparacion' in o) {
      res.comparacion = this.lista(o.comparacion, `${ruta}.comparacion`).map((c, i) => {
        const r = `${ruta}.comparacion[${i + 1}]`;
        const t = this.tabla(c, r, ['clave', 'identico'], ['original', 'nuevo']);
        const entrada: NonNullable<PasoRegistrado['comparacion']>[number] = {
          clave: this.cadena(t, 'clave', r),
          identico: this.booleano(t, 'identico', r),
        };
        if ('original' in t) entrada.original = this.numero(t, 'original', r);
        if ('nuevo' in t) entrada.nuevo = this.numero(t, 'nuevo', r);
        const problema = problemaDeComparacion(entrada);
        if (problema) this.falla(problema.donde ? `${r}.${problema.donde}` : r, problema.esperado);
        return entrada;
      });
      const noAdmitida = comparacionNoAdmitida(estado, origen);
      if (noAdmitida) this.falla(`${ruta}.comparacion`, noAdmitida);
    }
    return res;
  }
}

function interpretar(texto: string, archivo: string): unknown {
  try {
    return parse(texto);
  } catch (e) {
    if (e instanceof TomlError) throw new ErrorDeFormato(archivo, 'sintaxis', `TOML válido (${e.message.split('\n')[0]})`);
    throw e;
  }
}

export function leerExperimento(texto: string, nombreArchivo: string): Experimento {
  const L = new Lector(nombreArchivo);
  const raiz = L.tabla(interpretar(texto, nombreArchivo), '', ['formato', 'creado', 'muestra', 'origen', 'pasos'], ['constanciaR1']);
  const formato = L.formato(raiz);
  const m = L.tabla(raiz.muestra, 'muestra', ['nombre', 'sha256', 'tipo']);
  const muestra = { ...L.archivoRef({ nombre: m.nombre, sha256: m.sha256 }, 'muestra'), tipo: L.uno(m, 'tipo', 'muestra', TIPOS_MUESTRA) };

  const o = L.tabla(raiz.origen, 'origen', ['tipo'], ['de', 'metodo']);
  const tipoOrigen = L.uno(o, 'tipo', 'origen', ['suelto', 'repeticion', 'metodo'] as const);
  let origen: OrigenExperimento;
  if (tipoOrigen === 'suelto') {
    for (const k of ['de', 'metodo']) if (k in o) L.falla(`origen.${k}`, 'ninguna clave más (el origen es suelto)');
    origen = { tipo: 'suelto' };
  } else {
    const clave = tipoOrigen === 'repeticion' ? 'de' : 'metodo';
    const otra = clave === 'de' ? 'metodo' : 'de';
    if (otra in o) L.falla(`origen.${otra}`, `ninguna clave \`${otra}\` (el origen es ${tipoOrigen})`);
    if (!(clave in o)) L.falla(`origen.${clave}`, 'la clave, que falta (archivo de origen)');
    const ref = L.archivoRef(o[clave], `origen.${clave}`);
    origen = tipoOrigen === 'repeticion' ? { tipo: 'repeticion', de: ref } : { tipo: 'metodo', metodo: ref };
  }

  const res: Experimento = {
    formato,
    creado: L.cadena(raiz, 'creado', ''),
    muestra,
    origen,
    pasos: [],
  };
  for (const [i, p] of L.lista(raiz.pasos, 'pasos').entries()) {
    res.pasos.push(L.pasoRegistrado(p, `pasos[${i + 1}]`, res.pasos.map((x) => x.herramienta), origen.tipo));
  }
  if ('constanciaR1' in raiz) {
    const c = L.tabla(raiz.constanciaR1, 'constanciaR1', ['fecha', 'diferencias']);
    res.constanciaR1 = {
      fecha: L.cadena(c, 'fecha', 'constanciaR1'),
      diferencias: L.lista(c.diferencias, 'constanciaR1.diferencias').map((d, i) => {
        const r = `constanciaR1.diferencias[${i + 1}]`;
        const t = L.tabla(d, r, ['que', 'registrado', 'vigente'], ['paso']);
        const dif: DiferenciaR1 = {
          que: L.uno(t, 'que', r, ['criterios', 'motor', 'muestra', 'ionizacion', 'origen', 'solvente'] as const),
          registrado: L.cadena(t, 'registrado', r),
          vigente: L.cadena(t, 'vigente', r),
        };
        if ('paso' in t) dif.paso = L.entero(t, 'paso', r);
        return dif;
      }),
    };
  }
  return res;
}

export function leerMetodo(texto: string, nombreArchivo: string): Metodo {
  const L = new Lector(nombreArchivo);
  const raiz = L.tabla(interpretar(texto, nombreArchivo), '', ['formato', 'creado', 'tipoMuestra', 'pasos'], ['derivadoDe']);
  const formato = L.formato(raiz);
  const tipos = L.lista(raiz.tipoMuestra, 'tipoMuestra').map((t, i): 'smiles' | 'mol3d' => {
    if (t !== 'smiles' && t !== 'mol3d') L.falla(`tipoMuestra[${i + 1}]`, `uno de: ${TIPOS_MUESTRA.join(', ')}`);
    return t as 'smiles' | 'mol3d';
  });
  if (tipos.length === 0) L.falla('tipoMuestra', 'al menos un tipo de muestra');
  const noLleva = (k: string) => (CLAVES_PASO_REGISTRADO.includes(k) ? `ninguna clave \`${k}\`: un método no lleva declaración ni resultados` : null);
  const pasos = L.lista(raiz.pasos, 'pasos');
  if (pasos.length === 0) L.falla('pasos', 'al menos un paso (un método sin pasos no hace nada)');
  const res: Metodo = {
    formato,
    creado: L.cadena(raiz, 'creado', ''),
    tipoMuestra: tipos,
    pasos: [],
  };
  for (const [i, p] of pasos.entries()) {
    res.pasos.push(L.pasoMetodo(p, `pasos[${i + 1}]`, res.pasos.map((x) => x.herramienta), false, [], noLleva).paso);
  }
  if ('derivadoDe' in raiz) res.derivadoDe = L.archivoRef(raiz.derivadoDe, 'derivadoDe');
  return res;
}

// ───────────────────────── escritura ─────────────────────────
// Las claves se arman a mano, en orden fijo, y las opcionales ausentes (o null,
// que TOML no tiene) no se escriben: dos escrituras del mismo contenido dan el
// mismo texto, sin depender del orden de claves del objeto de entrada.

const ref = (a: ArchivoRef): Obj => ({ nombre: a.nombre, sha256: a.sha256 });

function parametrosOrdenados(p: Partial<ParametrosPaso>): Obj {
  const o: Obj = {};
  if (p.temperatura !== undefined) o.temperatura = p.temperatura;
  if (p.semilla !== undefined) o.semilla = p.semilla;
  if (p.max_iteraciones !== undefined) o.max_iteraciones = p.max_iteraciones;
  return o;
}

function entradaPlana(e: EntradaPaso): Obj {
  if (e.tipo === 'muestra') return { tipo: 'muestra' };
  return e.tipo === 'paso' ? { tipo: 'paso', numero: e.numero } : { tipo: 'pasos', numeros: [...e.numeros] };
}

function declaracionPlana(d: ProtonationDeclaration): Obj {
  const decisions: Obj = {};
  for (const g of GRUPOS) if (d.decisions[g] !== undefined) decisions[g] = d.decisions[g];
  const o: Obj = {
    ph: d.ph,
    groupsDetected: d.groupsDetected.map((g) => ({
      type: g.type,
      label: g.label,
      count: g.count,
      approxPka: g.approxPka,
      suggestedState: g.suggestedState,
      ambiguo: g.ambiguo,
      ...(g.estadosDibujados ? { estadosDibujados: [...g.estadosDibujados] } : {}),
      note: g.note,
    })),
    decisions,
    declared: d.declared,
  };
  if (d.bypassed !== undefined) o.bypassed = d.bypassed;
  if (d.bypassReason !== undefined) o.bypassReason = d.bypassReason;
  if (d.cargaConfirmada !== undefined) o.cargaConfirmada = d.cargaConfirmada;
  o.declaredAt = d.declaredAt;
  return o;
}

function ionizacionPlana(r: RegistroIonizacion): Obj {
  const o: Obj = { estado: r.estado, ph: r.ph, cargaEstructura: r.cargaEstructura };
  if (r.cargaDeclarada !== null) o.cargaDeclarada = r.cargaDeclarada;
  o.cargaUsada = r.cargaUsada;
  if (r.declaracion) o.declaracion = declaracionPlana(r.declaracion);
  return o;
}

function solventePlano(s: SolventeReceta | SolventeRegistrado): Obj {
  const o: Obj = { nombre: s.nombre, smiles: s.smiles };
  if ('archivo' in s) o.archivo = ref(s.archivo);
  return o;
}

function pasoMetodoPlano(p: PasoMetodo): Obj {
  const o: Obj = { herramienta: p.herramienta, entrada: entradaPlana(p.entrada), parametros: parametrosOrdenados(p.parametros) };
  // Del método se escribe sólo la receta del solvente (nombre y SMILES), aunque llegue con la huella de un experimento.
  if (p.solvente) o.solvente = solventePlano({ nombre: p.solvente.nombre, smiles: p.solvente.smiles });
  return o;
}

function pasoRegistradoPlano(p: PasoRegistrado): Obj {
  const o: Obj = { herramienta: p.herramienta, estado: p.estado, fecha: p.fecha, entrada: entradaPlana(p.entrada), parametros: parametrosOrdenados(p.parametros) };
  if (p.solvente) o.solvente = solventePlano(p.solvente);
  if (p.entradaArchivo) o.entradaArchivo = ref(p.entradaArchivo);
  o.motores = p.motores.map((m) => ({ nombre: m.nombre, version: m.version }));
  o.criterios = ref(p.criterios);
  if (p.ionizacion) o.ionizacion = ionizacionPlana(p.ionizacion);
  o.veredictos = p.veredictos.map((v) => {
    const x: Obj = { regla: v.regla, estado: v.estado, motivo: v.motivo };
    if (v.criteriosArchivo !== null) x.criteriosArchivo = v.criteriosArchivo;
    if (v.criteriosSha256 !== null) x.criteriosSha256 = v.criteriosSha256;
    x.evaluadoEn = v.evaluadoEn;
    return x;
  });
  if (p.salida) o.salida = { ...ref(p.salida), valores: { ...p.salida.valores } };
  if (p.comparacion) {
    o.comparacion = p.comparacion.map((c) => ({
      clave: c.clave,
      ...(c.original !== undefined ? { original: c.original } : {}),
      ...(c.nuevo !== undefined ? { nuevo: c.nuevo } : {}),
      identico: c.identico,
    }));
  }
  return o;
}

function exigirFinito(valor: number, archivo: string, clave: string): void {
  if (!Number.isFinite(valor)) throw new ErrorDeFormato(archivo, clave, `un número finito (llegó ${String(valor)})`);
}

/**
 * Las reglas de los pasos que dependen de su herramienta (solvente, lista de pasos, temperatura)
 * y del estado `cancelado`, aplicadas al escribir igual que al leer.
 */
function exigirReglasDePasos(pasos: PasoMetodo[], archivo: string, registrado: boolean): void {
  pasos.forEach((p, i) => {
    const r = `pasos[${i + 1}]`;
    const problema = problemaDeReglasDePaso(p, pasos.slice(0, i).map((x) => x.herramienta));
    if (problema) throw new ErrorDeFormato(archivo, `${r}.${problema.clave}`, problema.esperado);
    if (p.solvente) {
      for (const k of ['nombre', 'smiles'] as const) {
        if (typeof p.solvente[k] !== 'string' || p.solvente[k].trim() === '') {
          throw new ErrorDeFormato(archivo, `${r}.solvente.${k}`, 'un texto que no esté vacío');
        }
      }
      const archivoSolvente = (p.solvente as Partial<SolventeRegistrado>).archivo;
      if (registrado && !archivoSolvente) throw new ErrorDeFormato(archivo, `${r}.solvente.archivo`, 'la clave, que falta (nombre y SHA-256 del archivo del solvente)');
    }
    if (registrado) {
      const cancelado = problemaDeCancelado(p as PasoRegistrado) ?? problemaDeTemperaturaFaltante(p as PasoRegistrado);
      if (cancelado) throw new ErrorDeFormato(archivo, `${r}.${cancelado.clave}`, cancelado.esperado);
    }
  });
}

// TOML sabe escribir nan e inf, pero un experimento con un valor no finito no
// se puede comparar ni repetir: se rechaza al escribir, igual que al leer.
function exigirNumerosFinitos(e: Experimento): void {
  exigirReglasDePasos(e.pasos, 'experimento', true);
  e.pasos.forEach((p, i) => {
    const r = `pasos[${i + 1}]`;
    for (const [k, v] of Object.entries(p.salida?.valores ?? {})) {
      if (CLAVES_PROHIBIDAS.includes(k)) {
        throw new ErrorDeFormato('experimento', `${r}.salida.valores.${k}`, `un nombre de valor que no sea ${CLAVES_PROHIBIDAS.join(', ')}`);
      }
      exigirFinito(v, 'experimento', `${r}.salida.valores.${k}`);
    }
    if (p.comparacion) {
      const noAdmitida = comparacionNoAdmitida(p.estado, e.origen.tipo);
      if (noAdmitida) throw new ErrorDeFormato('experimento', `${r}.comparacion`, noAdmitida);
    }
    (p.comparacion ?? []).forEach((c, j) => {
      const rc = `${r}.comparacion[${j + 1}]`;
      if (c.original !== undefined) exigirFinito(c.original, 'experimento', `${rc}.original`);
      if (c.nuevo !== undefined) exigirFinito(c.nuevo, 'experimento', `${rc}.nuevo`);
      const problema = problemaDeComparacion(c);
      if (problema) throw new ErrorDeFormato('experimento', problema.donde ? `${rc}.${problema.donde}` : rc, problema.esperado);
    });
    if (p.ionizacion) {
      exigirFinito(p.ionizacion.ph, 'experimento', `${r}.ionizacion.ph`);
      if (p.ionizacion.declaracion) exigirFinito(p.ionizacion.declaracion.ph, 'experimento', `${r}.ionizacion.declaracion.ph`);
    }
  });
}

export function serializarExperimento(e: Experimento): string {
  exigirNumerosFinitos(e);
  const o: Obj = { formato: e.formato, creado: e.creado, muestra: { ...ref(e.muestra), tipo: e.muestra.tipo } };
  o.origen =
    e.origen.tipo === 'suelto'
      ? { tipo: 'suelto' }
      : e.origen.tipo === 'repeticion'
        ? { tipo: 'repeticion', de: ref(e.origen.de) }
        : { tipo: 'metodo', metodo: ref(e.origen.metodo) };
  if (e.constanciaR1) {
    o.constanciaR1 = {
      fecha: e.constanciaR1.fecha,
      diferencias: e.constanciaR1.diferencias.map((d) => ({
        que: d.que,
        ...(d.paso !== undefined ? { paso: d.paso } : {}),
        registrado: d.registrado,
        vigente: d.vigente,
      })),
    };
  }
  o.pasos = e.pasos.map(pasoRegistradoPlano);
  return stringify(o) + '\n';
}

export function serializarMetodo(m: Metodo): string {
  if (m.pasos.length === 0) throw new ErrorDeFormato('método', 'pasos', 'al menos un paso (un método sin pasos no hace nada)');
  exigirReglasDePasos(m.pasos, 'método', false);
  const o: Obj = { formato: m.formato, creado: m.creado, tipoMuestra: [...m.tipoMuestra] };
  if (m.derivadoDe) o.derivadoDe = ref(m.derivadoDe);
  o.pasos = m.pasos.map(pasoMetodoPlano);
  return stringify(o) + '\n';
}
