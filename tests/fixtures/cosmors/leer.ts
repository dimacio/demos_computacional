/**
 * Lectores de los fixtures de openCOSMO-RS, sin `node:fs` para que sirvan en Node
 * y en el navegador. Reciben el texto del archivo.
 */
import type { Geometry3D } from '../../../src/engines/ocl3d';
import type { TerminosCosmoRs } from '../../../src/engines/cosmors';

const NUMERO_ATOMICO: Record<string, number> = { H: 1, C: 6, O: 8, Fe: 26 };

/** Un .xyz en ångström, neutro. */
export function leerXyz(texto: string): Geometry3D {
  const lineas = texto.split('\n');
  const n = Number(lineas[0].trim());
  const atomicNumbers: number[] = [];
  const xyz: number[] = [];
  for (const l of lineas.slice(2, 2 + n)) {
    const [el, x, y, z] = l.trim().split(/\s+/);
    if (!(el in NUMERO_ATOMICO)) throw new Error(`elemento sin número atómico en el lector del test: ${el}`);
    atomicNumbers.push(NUMERO_ATOMICO[el]);
    xyz.push(Number(x), Number(y), Number(z));
  }
  return { atomicNumbers, xyz, molfile: '', smiles: '', formalCharge: 0 };
}

const NOMBRES: Record<string, keyof TerminosCosmoRs> = {
  dielectric: 'dielectric',
  residual: 'residual',
  combinatorial: 'combinatorial',
  'van der Waals': 'vdw',
  ring: 'ring',
  'reference state': 'referenceState',
  eta: 'eta',
  total: 'total',
};

/** Los ocho términos que imprime `occ cosmo-rs` (kJ/mol), con la temperatura y los anillos del encabezado. */
export function leerCli(texto: string): { temperaturaK: number; anillos: number; terminos: Partial<Record<keyof TerminosCosmoRs, number>> } {
  const lineas = texto.split('\n');
  const i = lineas.findIndex((l) => l.startsWith('openCOSMO-RS 24a solvation free energy'));
  if (i < 0) throw new Error('la salida no tiene el bloque de términos de la línea de comandos');
  const cab = /at ([\d.]+) K \((\d+) ring/.exec(lineas[i]);
  if (!cab) throw new Error(`encabezado sin temperatura ni anillos: ${lineas[i]}`);
  const terminos: Partial<Record<keyof TerminosCosmoRs, number>> = {};
  for (const l of lineas.slice(i + 1, i + 9)) {
    const m = /^\s+([a-zA-Z ]+?)\s+(-?\d+\.\d{3})\b/.exec(l);
    if (!m || !(m[1] in NOMBRES)) throw new Error(`línea de término inesperada: ${l}`);
    terminos[NOMBRES[m[1]]] = Number(m[2]);
  }
  if (Object.keys(terminos).length !== 8) throw new Error('faltan términos en la salida de la línea de comandos');
  return { temperaturaK: Number(cab[1]), anillos: Number(cab[2]), terminos };
}
