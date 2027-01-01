/// <reference lib="webworker" />
/**
 * Worker de openCOSMO-RS: recibe una `EntradaCosmoRs`, calcula una sola vez y
 * responde con los términos o con la causa del `EngineError` (y su marca de
 * falta de convergencia). La fachada crea un worker nuevo por cálculo y lo
 * termina al responder o al cancelar.
 */
import { EngineError } from './errors';
import { calcularCosmoRs, type EntradaCosmoRs } from './cosmors-core';

self.onmessage = async (ev: MessageEvent<EntradaCosmoRs>) => {
  try {
    const result = await calcularCosmoRs(ev.data);
    self.postMessage({ ok: true, result });
  } catch (e) {
    if (e instanceof EngineError) self.postMessage({ ok: false, cause: e.cause, noConvergio: e.noConvergio });
    else self.postMessage({ ok: false, cause: `openCOSMO-RS falló: ${e instanceof Error ? e.message : String(e)}`, noConvergio: false });
  }
};
