/**
 * Núcleo de GFN2-xTB con occjs (WebAssembly). Corre en el hilo que lo importe:
 * en Node (tests) directamente; en el navegador lo importa `xtb.worker.ts`
 * para que la interfaz no se cuelgue. La API pública es `xtb.ts`.
 *
 * Reglas (ver Global Constraints del plan): sin método sustituto. Si occjs no
 * carga o falla, `EngineError('xtb', causa)`. Si el SCF no converge, se
 * devuelve `converged: false` y HOMO/LUMO/gap/dipolo en NaN: nunca un número
 * de otro método.
 */
import { EngineError } from './errors';
import type { Geometry3D } from './ocl3d';
import type { Gfn2Result } from './xtb';

const HARTREE_EV = 27.211386245988;
const AU_A_DEBYE = 2.541746473; // e·bohr → D
/** GFN2-xTB parametriza los elementos 1–86 (H–Rn). */
const Z_MAX_GFN2 = 86;
/**
 * Distancia mínima entre dos átomos, Å. El enlace más corto que existe es el de
 * H2 (0,74 Å): por debajo de 0,5 Å la geometría es un error aguas arriba. GFN2
 * igual converge el SCF a esas distancias, y daría un HOMO/LUMO «convergido»
 * de una estructura imposible; por eso se rechaza antes de calcular.
 */
const DISTANCIA_MINIMA_A = 0.5;

/** Lo mínimo de occjs que se usa (el .d.ts de la versión instalada, ver `MOTORES`, no tipa XtbCalculator). */
type Vec = { size(): number; get(i: number): number; delete?(): void };
type Mat = { get(row: number, col: number): number; set(row: number, col: number, v: number): void; delete?(): void };
type Borrable = { delete?(): void };
type Resultado = Borrable & {
  totalEnergy: number;
  converged: boolean;
  nIterations: number;
  orbitalEnergies: Vec;
  orbitalOccupations: Vec;
  atomicCharges: Vec;
  atomicDipoles: Mat;
};
type Molecula = Borrable & { setCharge(q: number): void };
type Calculador = Borrable & {
  readonly charge: number;
  singlePoint(): Resultado;
  positions(): Mat;
};
type OccXtb = {
  LogLevel?: { OFF?: number };
  setLogLevel?(nivel: number): void;
  Mat3N: { create(n: number): Mat };
  IVec: { fromArray(a: number[]): Borrable };
  Molecule: new (z: Borrable, pos: Mat) => Molecula;
  XtbMethod: { GFN2: unknown };
  XtbCalculator: { fromMolecule(m: Molecula, method: unknown): Calculador };
};

let occ: Promise<OccXtb> | null = null;

const mensaje = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Carga occjs recién al primer uso (son unos 34 MB de .wasm + .data). */
async function cargarOcc(): Promise<OccXtb> {
  if (!occ) {
    occ = (async () => {
      try {
        const enNavegador =
          typeof window !== 'undefined' ||
          typeof (globalThis as { importScripts?: unknown }).importScripts === 'function';
        if (enNavegador) {
          // Los binarios se sirven desde la propia app (Vite los emite como assets).
          const [{ loadOCC }, wasm, data] = await Promise.all([
            import('@peterspackman/occjs'),
            import('@peterspackman/occjs/wasm?url'),
            import('@peterspackman/occjs/data?url'),
          ]);
          return silenciar(
            (await (loadOCC as (o: object) => Promise<unknown>)({
              wasmPath: wasm.default,
              dataPath: data.default,
              env: { print: () => {} },
            })) as OccXtb,
          );
        }
        const { loadOCC } = await import('@peterspackman/occjs');
        return silenciar((await (loadOCC as (o: object) => Promise<unknown>)({ env: { print: () => {} } })) as OccXtb);
      } catch (e) {
        occ = null; // permite reintentar
        throw new EngineError('xtb', `No se pudo cargar occjs (GFN2-xTB en WebAssembly): ${mensaje(e)}`);
      }
    })();
  }
  return occ;
}

/** occjs imprime cada iteración del SCF por stdout (se acalla con `print`); además se baja el registro del motor. */
function silenciar(o: OccXtb): OccXtb {
  const off = o.LogLevel?.OFF;
  if (off !== undefined) o.setLogLevel?.(off);
  return o;
}

const aArray = (v: Vec): number[] => Array.from({ length: v.size() }, (_, i) => v.get(i));
const liberar = (...xs: Array<Borrable | null | undefined>) => {
  for (const x of xs) {
    try {
      x?.delete?.();
    } catch {
      /* ya liberado */
    }
  }
};

export async function calcularGfn2(g: Geometry3D): Promise<Omit<Gfn2Result, 'method'>> {
  const n = g.atomicNumbers.length;
  if (n === 0) throw new EngineError('xtb', 'No hay átomos para calcular.');
  if (g.xyz.length !== 3 * n) {
    throw new EngineError('xtb', `La geometría es inconsistente: ${n} átomos y ${g.xyz.length} coordenadas.`);
  }
  const fuera = g.atomicNumbers.find((z) => !Number.isInteger(z) || z < 1 || z > Z_MAX_GFN2);
  if (fuera !== undefined) {
    throw new EngineError('xtb', `GFN2-xTB no parametriza el elemento de número atómico ${fuera} (sólo 1–${Z_MAX_GFN2}).`);
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = Math.hypot(
        g.xyz[3 * i] - g.xyz[3 * j],
        g.xyz[3 * i + 1] - g.xyz[3 * j + 1],
        g.xyz[3 * i + 2] - g.xyz[3 * j + 2],
      );
      if (!(d >= DISTANCIA_MINIMA_A)) {
        throw new EngineError(
          'xtb',
          `Geometría imposible: los átomos ${i + 1} y ${j + 1} están a ${Number.isFinite(d) ? d.toFixed(2) : 'NaN'} Å (mínimo admitido ${DISTANCIA_MINIMA_A} Å).`,
        );
      }
    }
  }
  const carga = g.formalCharge;
  const nElectrones = g.atomicNumbers.reduce((s, z) => s + z, 0) - carga;
  if (nElectrones % 2 !== 0) {
    throw new EngineError(
      'xtb',
      `Número impar de electrones (${nElectrones}, carga ${carga}): este cálculo es de capa cerrada y no resuelve especies de capa abierta.`,
    );
  }

  const OCC = await cargarOcc();
  const pm = OCC.Mat3N.create(n);
  const zv = OCC.IVec.fromArray(g.atomicNumbers);
  let mol: Molecula | null = null;
  let calc: Calculador | null = null;
  let res: Resultado | null = null;
  let pos: Mat | null = null;
  try {
    // Molecule toma ångström; positions() del calculador devuelve bohr.
    for (let i = 0; i < n; i++) {
      pm.set(0, i, g.xyz[3 * i]);
      pm.set(1, i, g.xyz[3 * i + 1]);
      pm.set(2, i, g.xyz[3 * i + 2]);
    }
    mol = new OCC.Molecule(zv, pm);
    mol.setCharge(carga);
    calc = OCC.XtbCalculator.fromMolecule(mol, OCC.XtbMethod.GFN2);
    if (calc.charge !== carga) {
      throw new EngineError('xtb', `occjs tomó la carga ${calc.charge} y se le pidió ${carga}.`);
    }
    res = calc.singlePoint();
    const converged = Boolean(res.converged);
    const iterations = res.nIterations;
    if (!converged) {
      return {
        energyHartree: res.totalEnergy,
        homoEv: NaN,
        lumoEv: NaN,
        gapEv: NaN,
        dipoleDebye: NaN,
        converged: false,
        iterations,
        charge: carga,
      };
    }
    const en = aArray(res.orbitalEnergies);
    const oc = aArray(res.orbitalOccupations);
    let iHomo = -1;
    oc.forEach((o, i) => {
      if (o > 0.5) iHomo = i;
    });
    if (iHomo < 0 || iHomo + 1 >= en.length) {
      throw new EngineError('xtb', 'No se pudo identificar el HOMO y el LUMO en la salida de GFN2-xTB.');
    }
    const homoEv = en[iHomo] * HARTREE_EV;
    const lumoEv = en[iHomo + 1] * HARTREE_EV;

    // μ = Σ q_i r_i + Σ μ_i (cargas atómicas y dipolos atómicos del CAMM), en u.a.
    const q = aArray(res.atomicCharges);
    const ad = res.atomicDipoles;
    pos = calc.positions();
    const mu = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) mu[k] += q[i] * pos.get(k, i) + ad.get(k, i);
    }
    const dipoleDebye = Math.hypot(mu[0], mu[1], mu[2]) * AU_A_DEBYE;
    const energyHartree = res.totalEnergy;
    if (![energyHartree, homoEv, lumoEv, dipoleDebye].every(Number.isFinite)) {
      throw new EngineError('xtb', 'GFN2-xTB devolvió valores que no son números finitos.');
    }
    return { energyHartree, homoEv, lumoEv, gapEv: lumoEv - homoEv, dipoleDebye, converged: true, iterations, charge: carga };
  } catch (e) {
    if (e instanceof EngineError) throw e;
    throw new EngineError('xtb', `GFN2-xTB falló: ${mensaje(e)}`);
  } finally {
    liberar(res, pos, calc, mol, zv, pm);
  }
}
