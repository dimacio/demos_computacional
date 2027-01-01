/**
 * Comandos del lado de Node para la corrida del caso de referencia (los registra
 * `vitest.config.ts` en el proyecto `referencia`; el generador los llama desde
 * Chromium con `commands` de `vitest/browser`). Sólo tocan el archivo de avance
 * (`.referencia/pares.jsonl`, fuera de `src/`, ignorado por git) y leen git.
 */
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { BrowserCommand } from 'vitest/node';

const RAIZ = resolve(import.meta.dirname, '..', '..');
const ARCHIVO = resolve(RAIZ, '.referencia', 'pares.jsonl');

const git = (...args: string[]) => execFileSync('git', args, { cwd: RAIZ, encoding: 'utf8' });

/** Texto del archivo de avance, o null si todavía no existe. */
export const referenciaLeerAvance: BrowserCommand<[]> = () => (existsSync(ARCHIVO) ? readFileSync(ARCHIVO, 'utf8') : null);

/**
 * Agrega UNA línea (un par terminado) y la baja a disco (fsync) antes de
 * responder: si la corrida se corta después, esa línea ya está. Rechaza texto
 * con saltos de línea (una línea = un par).
 */
export const referenciaAgregarPar: BrowserCommand<[linea: string]> = (_ctx, linea: string) => {
  if (typeof linea !== 'string' || linea.includes('\n') || linea.trim() === '') throw new Error('referenciaAgregarPar: se espera una sola línea JSON no vacía.');
  JSON.parse(linea);
  mkdirSync(dirname(ARCHIVO), { recursive: true });
  const fd = openSync(ARCHIVO, 'a');
  try {
    writeSync(fd, linea + '\n');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return readFileSync(ARCHIVO, 'utf8').split('\n').filter(Boolean).length;
};

/**
 * Commit (`git rev-parse HEAD`), subconjunto pedido y cambios sin commitear (`git status --porcelain`,
 * sin lo ignorado): el generador se niega a correr con el árbol sucio, porque
 * entonces el commit no diría con qué código se calculó.
 */
export const referenciaContexto: BrowserCommand<[]> = () => ({
  commit: git('rev-parse', 'HEAD').trim(),
  cambios: git('status', '--porcelain').trim(),
  archivo: ARCHIVO,
  /** Subconjunto pedido (`REFERENCIA_SOLO`), tal cual; lo interpreta `paresPedidos`. */
  solo: process.env.REFERENCIA_SOLO ?? null,
});
