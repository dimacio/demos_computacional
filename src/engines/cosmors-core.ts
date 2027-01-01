/**
 * Núcleo de openCOSMO-RS con occjs (WebAssembly): energía libre de solvatación
 * de un soluto en un solvente dado por su geometría. Corre en el hilo que lo
 * importe: en Node (tests) directamente; en el navegador lo importa
 * `cosmors.worker.ts`. La API pública es `cosmors.ts`.
 *
 * Reglas: sin método sustituto y sin número si algo falló.
 * - Entrada inválida (temperatura, anillos, geometría, carga) → `EngineError`
 *   antes de cargar occjs.
 * - occjs 0.9.7 NO avisa por excepción ni por bandera cuando un SCF interno no
 *   converge: devuelve el total igual (medido con Fe2 en agua, issue #18). Lo
 *   único que hace es escribir un mensaje de log de nivel ERROR
 *   («... SCF did not converge after 100 iterations ...», `scf_impl.h` de occ
 *   v0.9.7). Por eso, durante cada cálculo se registra un callback de log y
 *   CUALQUIER mensaje de nivel ERROR o más descarta el resultado: sale
 *   `EngineError('cosmors', …)`, con `noConvergio: true` si el mensaje es el de
 *   falta de convergencia. El texto del mensaje viaja en el error.
 * - Las excepciones de C++ llegan a JS como un número (puntero); se traducen con
 *   `getExceptionMessage` a `EngineError('cosmors', …)`.
 */
import { EngineError } from './errors';
import type { Geometry3D } from './ocl3d';

/** Configuración fija de esta versión (se registra en cada salida). */
export const CONFIGURACION_COSMORS = {
  metodo: 'b3lyp',
  base: 'def2-svp',
  puntos_angulares: 590,
  radio_sonda: 0,
  volumen_liquido: 0,
} as const satisfies { metodo: 'b3lyp'; base: 'def2-svp'; puntos_angulares: 590; radio_sonda: 0; volumen_liquido: 0 };

export interface EntradaCosmoRs {
  soluto: Geometry3D;
  solvente: Geometry3D;
  /** Kelvin. Sin valor por defecto. */
  temperaturaK: number;
  /** Anillos del soluto, pasados explícitos a occjs (quien llama los cuenta: `anillosDe`, número ciclomático con OpenChemLib). */
  anillosSoluto: number;
}

/** Términos de openCOSMO-RS en kJ/mol; área en Å², volumen en Å³. */
export interface TerminosCosmoRs {
  dielectric: number;
  residual: number;
  combinatorial: number;
  vdw: number;
  ring: number;
  referenceState: number;
  eta: number;
  total: number;
  cavityArea: number;
  cavityVolume: number;
  numRings: number;
}


type Borrable = { delete?(): void };
type Mat = Borrable & { set(row: number, col: number, v: number): void };
type Ajustes = Borrable & {
  method: string;
  basis: string;
  probeRadius: number;
  angularPoints: number;
  temperature: number;
  liquidVolume: number;
  numRings: number;
};
type ResultadoOcc = {
  energy: Record<'dielectric' | 'residual' | 'combinatorial' | 'vdw' | 'ring' | 'referenceState' | 'eta' | 'total', number>;
  cavityArea: number;
  cavityVolume: number;
  numRings: number;
  total: number;
};
/** Enum de embind: cada nivel es un objeto con su `value` numérico (el que entrega el callback). */
type NivelLog = { value: number };
type OccCosmo = {
  LogLevel?: { WARN?: NivelLog; ERROR?: NivelLog };
  setLogLevel(nivel: number): void;
  registerLogCallback(cb: (nivel: number, mensaje: string) => void): void;
  clearLogCallbacks(): void;
  getExceptionMessage?(e: unknown): [string, string] | string;
  decrementExceptionRefcount?(e: unknown): void;
  Mat3N: { create(n: number): Mat };
  IVec: { fromArray(a: number[]): Borrable };
  Molecule: new (z: Borrable, pos: Mat) => Borrable;
  CosmoRSSettings: new () => Ajustes;
  cosmoRsSolvationFreeEnergyInSolventGeometry(soluto: Borrable, solvente: Borrable, ajustes: Ajustes): ResultadoOcc;
};

let occ: Promise<OccCosmo> | null = null;

const mensaje = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Carga occjs recién al primer uso (unos 34 MB de .wasm + .data). */
async function cargarOcc(): Promise<OccCosmo> {
  if (!occ) {
    occ = (async () => {
      try {
        const env = { print: () => {}, printErr: () => {} };
        const enNavegador =
          typeof window !== 'undefined' ||
          typeof (globalThis as { importScripts?: unknown }).importScripts === 'function';
        if (enNavegador) {
          const [{ loadOCC }, wasm, data] = await Promise.all([
            import('@peterspackman/occjs'),
            import('@peterspackman/occjs/wasm?url'),
            import('@peterspackman/occjs/data?url'),
          ]);
          return (await (loadOCC as (o: object) => Promise<unknown>)({ wasmPath: wasm.default, dataPath: data.default, env })) as OccCosmo;
        }
        const { loadOCC } = await import('@peterspackman/occjs');
        return (await (loadOCC as (o: object) => Promise<unknown>)({ env })) as OccCosmo;
      } catch (e) {
        occ = null; // permite reintentar
        throw new EngineError('cosmors', `No se pudo cargar occjs (openCOSMO-RS en WebAssembly): ${mensaje(e)}`);
      }
    })();
  }
  return occ;
}

function validarGeometria(g: Geometry3D, rol: 'soluto' | 'solvente') {
  const n = g?.atomicNumbers?.length ?? 0;
  if (n === 0) throw new EngineError('cosmors', `El ${rol} no tiene átomos.`);
  if (!Array.isArray(g.xyz) || g.xyz.length !== 3 * n) {
    throw new EngineError('cosmors', `La geometría del ${rol} es inconsistente: ${n} átomos y ${g.xyz?.length ?? 0} coordenadas.`);
  }
  if (!g.xyz.every(Number.isFinite)) throw new EngineError('cosmors', `La geometría del ${rol} tiene coordenadas que no son números finitos.`);
  const z = g.atomicNumbers.find((v) => !Number.isInteger(v) || v < 1);
  if (z !== undefined) throw new EngineError('cosmors', `El ${rol} tiene un número atómico inválido: ${String(z)}.`);
  if (g.formalCharge !== 0) {
    throw new EngineError('cosmors', `El ${rol} tiene carga formal ${String(g.formalCharge)}: openCOSMO-RS se calcula sólo con especies neutras.`);
  }
}

function validar(e: EntradaCosmoRs) {
  const t = e?.temperaturaK;
  if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0) {
    throw new EngineError('cosmors', `Temperatura inválida: se esperaba un número finito mayor que cero (kelvin) y llegó ${String(t)}.`);
  }
  const r = e.anillosSoluto;
  if (typeof r !== 'number' || !Number.isSafeInteger(r) || r < 0) {
    throw new EngineError('cosmors', `Cantidad de anillos del soluto inválida: se esperaba un entero mayor o igual a cero y llegó ${String(r)}.`);
  }
  validarGeometria(e.soluto, 'soluto');
  validarGeometria(e.solvente, 'solvente');
}

/** Texto de una excepción de C++ (llega como número) o de JS. */
function textoExcepcion(OCC: OccCosmo, e: unknown): string {
  if (e instanceof Error) return e.message;
  // Sólo un número puede ser el puntero de una excepción de C++ (emscripten).
  if (typeof e !== 'number') return String(e);
  try {
    const m = OCC.getExceptionMessage?.(e);
    if (Array.isArray(m)) return m.filter(Boolean).join(': ');
    if (typeof m === 'string' && m) return m;
  } catch {
    /* no era una excepción de C++ */
  } finally {
    try {
      OCC.decrementExceptionRefcount?.(e);
    } catch {
      /* no aplica */
    }
  }
  return String(e);
}

const liberar = (...xs: Array<Borrable | null | undefined>) => {
  for (const x of xs) {
    try {
      x?.delete?.();
    } catch {
      /* ya liberado */
    }
  }
};

export async function calcularCosmoRs(e: EntradaCosmoRs): Promise<TerminosCosmoRs> {
  validar(e);
  const OCC = await cargarOcc();
  // Niveles leídos del propio módulo: sin ellos no se podría reconocer un mensaje
  // de error, y sin eso no se sabe si el cálculo convergió.
  const nivelWarn = OCC.LogLevel?.WARN?.value;
  const nivelError = OCC.LogLevel?.ERROR?.value;
  if (!Number.isInteger(nivelWarn) || !Number.isInteger(nivelError)) {
    throw new EngineError('cosmors', 'occjs no expone los niveles de registro (LogLevel.WARN/ERROR): no se podría detectar un SCF sin convergencia.');
  }
  const creados: Borrable[] = [];
  const molecula = (g: Geometry3D): Borrable => {
    const n = g.atomicNumbers.length;
    const pm = OCC.Mat3N.create(n);
    creados.push(pm);
    for (let i = 0; i < n; i++) {
      pm.set(0, i, g.xyz[3 * i]);
      pm.set(1, i, g.xyz[3 * i + 1]);
      pm.set(2, i, g.xyz[3 * i + 2]);
    }
    const zv = OCC.IVec.fromArray(g.atomicNumbers);
    creados.push(zv);
    const m = new OCC.Molecule(zv, pm); // ångström
    creados.push(m);
    return m;
  };

  const errores: string[] = [];
  let res: ResultadoOcc | null = null;
  let excepcion: string | null = null;
  try {
    const soluto = molecula(e.soluto);
    const solvente = molecula(e.solvente);
    const ajustes = new OCC.CosmoRSSettings();
    creados.push(ajustes);
    ajustes.method = CONFIGURACION_COSMORS.metodo;
    ajustes.basis = CONFIGURACION_COSMORS.base;
    ajustes.angularPoints = CONFIGURACION_COSMORS.puntos_angulares;
    ajustes.probeRadius = CONFIGURACION_COSMORS.radio_sonda;
    ajustes.liquidVolume = CONFIGURACION_COSMORS.volumen_liquido;
    ajustes.temperature = e.temperaturaK;
    ajustes.numRings = e.anillosSoluto;
    // La instancia del módulo es única por hilo y otro adaptador puede haberle
    // apagado el registro (xtb lo pone en OFF): sin registro no se vería la falta
    // de convergencia. Se fija en WARN en cada cálculo; nunca en OFF.
    OCC.setLogLevel(nivelWarn as number);
    OCC.registerLogCallback((nivel, texto) => {
      if (nivel >= (nivelError as number)) errores.push(String(texto).trim());
    });
    try {
      res = OCC.cosmoRsSolvationFreeEnergyInSolventGeometry(soluto, solvente, ajustes);
    } catch (x) {
      excepcion = textoExcepcion(OCC, x);
    } finally {
      OCC.clearLogCallbacks();
    }
  } catch (x) {
    if (x instanceof EngineError) throw x;
    throw new EngineError('cosmors', `openCOSMO-RS falló al preparar el cálculo: ${textoExcepcion(OCC, x)}`);
  } finally {
    liberar(...creados.reverse());
  }

  const noConvergio = errores.some((m) => m.includes('did not converge'));
  if (excepcion !== null || errores.length > 0) {
    const partes = [
      ...(excepcion !== null ? [`excepción: ${excepcion}`] : []),
      ...(errores.length > 0 ? [`occjs registró ${errores.length} mensaje(s) de error: ${errores.join(' | ')}`] : []),
    ];
    const que = noConvergio ? 'openCOSMO-RS no convergió' : 'openCOSMO-RS falló';
    throw new EngineError('cosmors', `${que} (se descarta el resultado). ${partes.join('; ')}`, { noConvergio });
  }
  if (!res) throw new EngineError('cosmors', 'openCOSMO-RS no devolvió resultado.');
  if (res.numRings !== e.anillosSoluto) {
    throw new EngineError('cosmors', `occjs usó ${String(res.numRings)} anillos y se le pidieron ${e.anillosSoluto}.`);
  }
  const t: TerminosCosmoRs = {
    dielectric: res.energy?.dielectric,
    residual: res.energy?.residual,
    combinatorial: res.energy?.combinatorial,
    vdw: res.energy?.vdw,
    ring: res.energy?.ring,
    referenceState: res.energy?.referenceState,
    eta: res.energy?.eta,
    total: res.energy?.total,
    cavityArea: res.cavityArea,
    cavityVolume: res.cavityVolume,
    numRings: res.numRings,
  };
  const noFinitos = Object.entries(t).filter(([, v]) => typeof v !== 'number' || !Number.isFinite(v));
  if (noFinitos.length > 0) {
    throw new EngineError('cosmors', `openCOSMO-RS devolvió valores que no son números finitos: ${noFinitos.map(([k]) => k).join(', ')}.`);
  }
  return t;
}
