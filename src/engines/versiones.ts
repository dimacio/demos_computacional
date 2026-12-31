/**
 * Qué librería (y qué versión) corre cada cálculo. La versión se lee del
 * `package.json` del paquete instalado, no se escribe a mano. Se importa por
 * ruta relativa porque los dos paquetes limitan sus `exports` y no publican
 * `package.json`; la importación de JSON la resuelven igual Vitest (node y
 * browser) y `vite build`.
 */
import openchemlibPackage from '../../node_modules/openchemlib/package.json';
import occjsPackage from '../../node_modules/@peterspackman/occjs/package.json';

export interface MotorRegistrado {
  nombre: string;
  version: string;
}

export const MOTORES: { openchemlib: MotorRegistrado; occjs: MotorRegistrado } = {
  openchemlib: { nombre: openchemlibPackage.name, version: openchemlibPackage.version },
  occjs: { nombre: occjsPackage.name, version: occjsPackage.version },
};
