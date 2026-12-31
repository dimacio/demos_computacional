/// <reference lib="webworker" />
/**
 * Worker de GFN2-xTB: recibe `{ id, geometry }` y responde con el resultado o
 * con la causa del `EngineError`. occjs se carga en el primer mensaje.
 */
import { EngineError } from './errors';
import { calcularGfn2 } from './xtb-core';

self.onmessage = async (ev: MessageEvent<{ id: number; geometry: Parameters<typeof calcularGfn2>[0] }>) => {
  const { id, geometry } = ev.data;
  try {
    const result = await calcularGfn2(geometry);
    self.postMessage({ id, ok: true, result });
  } catch (e) {
    const cause = e instanceof EngineError ? e.cause : e instanceof Error ? e.message : String(e);
    self.postMessage({ id, ok: false, cause });
  }
};
