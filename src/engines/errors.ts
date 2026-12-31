/**
 * Error de un motor de cálculo. Nunca se reemplaza por el resultado de otro
 * método: quien llama muestra `engine` y `cause` tal cual.
 */
export type EngineName = 'ocl' | 'xtb';

export class EngineError extends Error {
  readonly engine: EngineName;
  cause: string;
  /** El motor corrió pero no convergió (interlock S3: sin convergencia no hay número). */
  readonly noConvergio: boolean;

  constructor(engine: EngineName, cause: string, opts: { noConvergio?: boolean } = {}) {
    super(`[${engine}] ${cause}`);
    this.name = 'EngineError';
    this.engine = engine;
    this.cause = cause;
    this.noConvergio = opts.noConvergio ?? false;
  }
}
