/**
 * Error de un motor de cálculo. Nunca se reemplaza por el resultado de otro
 * método: quien llama muestra `engine` y `cause` tal cual.
 */
export type EngineName = 'ocl' | 'xtb' | 'obabel' | 'vina';

export class EngineError extends Error {
  readonly engine: EngineName;
  cause: string;

  constructor(engine: EngineName, cause: string) {
    super(`[${engine}] ${cause}`);
    this.name = 'EngineError';
    this.engine = engine;
    this.cause = cause;
  }
}
