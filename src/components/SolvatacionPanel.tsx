import React, { useEffect, useMemo, useState } from 'react';
import type { WorkspaceFile } from '../types/workspace';
import { leerSolvente, motivoTipoNoAdmitido } from '../lib/experimentos/ejecutor';
import { SOLVENTES_DE_LISTA, smilesCanonico } from '../lib/solvatacion/referencia';
import type { EstadoCola, SolventeElegido } from '../lib/solvatacion/cola';
import { Loader2, X } from 'lucide-react';

// Panel de solvatación: elegir el soluto (una muestra smiles), la temperatura en K
// (obligatoria, sin valor precargado) y los solventes (de la lista de la app o
// archivos smiles propios); «Calcular en estos solventes» encola un paso
// `solvation` por solvente (los corre `solvatacion/cola.ts`, de a uno);
// avance con el solvente en curso y el tiempo transcurrido MEDIDO; «Cancelar»;
// «Ordenar» arma el ordenamiento sobre el experimento del soluto. El panel no
// calcula nada.

export interface PedidoSolvatacion {
  solutoId: string;
  temperaturaK: number;
  solventes: SolventeElegido[];
}

interface SolvatacionPanelProps {
  files: WorkspaceFile[];
  estadoCola: EstadoCola;
  /** Reloj para el tiempo transcurrido (por defecto, el del navegador, que se actualiza cada segundo). */
  ahoraMs?: number;
  ordenando?: boolean;
  /** Último resultado o negativa que la app quiere mostrar acá (p. ej. la de S6 al ordenar). */
  mensaje?: string | null;
  onCalcular: (pedido: PedidoSolvatacion) => void;
  onCancelar: () => void;
  onOrdenar: (solutoId: string, temperaturaK: number) => void;
  onCerrar?: () => void;
}

/** La temperatura escrita, en K, o null si no es un número mayor que cero. Admite coma decimal. */
function leerTemperatura(texto: string): number | null {
  const t = texto.trim().replace(',', '.');
  if (t === '' || !/^[0-9]*\.?[0-9]+$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Por qué no se puede calcular todavía, o null si se puede. */
export function puedeCalcular(o: { solutoId: string; temperaturaTexto: string; solventes: number }): string | null {
  if (!o.solutoId) return 'Elegí el soluto (un archivo .smi de la campaña).';
  if (leerTemperatura(o.temperaturaTexto) === null) return 'Escribí la temperatura en K (un número mayor que cero): no hay temperatura por defecto.';
  if (o.solventes === 0) return 'Elegí al menos un solvente.';
  return null;
}

/** Por qué no se puede ordenar todavía, o null si se puede: «Ordenar» toma los pasos a la temperatura escrita. */
export function puedeOrdenar(o: { solutoId: string; temperaturaTexto: string }): string | null {
  if (!o.solutoId) return 'Elegí el soluto (un archivo .smi de la campaña).';
  if (leerTemperatura(o.temperaturaTexto) === null) return 'Escribí la temperatura en K para ordenar: Ordenar toma los pasos a esa temperatura.';
  return null;
}

const claveLista = (canonico: string) => `lista:${canonico}`;
const claveArchivo = (id: string) => `archivo:${id}`;

export const SolvatacionPanel: React.FC<SolvatacionPanelProps> = ({
  files,
  estadoCola,
  ahoraMs,
  ordenando = false,
  mensaje,
  onCalcular,
  onCancelar,
  onOrdenar,
  onCerrar,
}) => {
  const solutos = useMemo(() => files.filter((f) => f.kind === 'smiles'), [files]);
  const tresD = useMemo(() => files.filter((f) => f.kind === 'mol3d'), [files]);
  const lista = useMemo(() => SOLVENTES_DE_LISTA.map((s) => ({ ...s, canonico: smilesCanonico(s.smiles) })), []);
  const [solutoId, setSolutoId] = useState(() => solutos.find((f) => f.selectedForContext)?.id ?? solutos[0]?.id ?? '');
  const [temperaturaTexto, setTemperaturaTexto] = useState('');
  // En el orden en que se tildan: así se encolan.
  const [elegidos, setElegidos] = useState<string[]>([]);
  const [reloj, setReloj] = useState(() => Date.now());

  const enMarcha = Boolean(estadoCola.enCurso) || estadoCola.pendientes.length > 0;
  useEffect(() => {
    if (!estadoCola.enCurso || ahoraMs !== undefined) return;
    setReloj(Date.now());
    const t = setInterval(() => setReloj(Date.now()), 1000);
    return () => clearInterval(t);
  }, [estadoCola.enCurso, ahoraMs]);
  const ahora = ahoraMs ?? reloj;

  const soluto = solutos.find((f) => f.id === solutoId);
  const propios = useMemo(
    () =>
      solutos
        .filter((f) => f.id !== solutoId)
        .map((f) => {
          try {
            const l = leerSolvente(f);
            return { archivo: f, smiles: l.smiles, nombre: l.titulo || f.name, error: null as string | null };
          } catch (e) {
            return { archivo: f, smiles: '', nombre: f.name, error: e instanceof Error ? e.message : String(e) };
          }
        }),
    [solutos, solutoId]
  );

  const alternar = (clave: string) => setElegidos((prev) => (prev.includes(clave) ? prev.filter((k) => k !== clave) : [...prev, clave]));
  const vigentes = elegidos.filter((k) => lista.some((s) => claveLista(s.canonico) === k) || propios.some((p) => !p.error && claveArchivo(p.archivo.id) === k));
  const motivo = puedeCalcular({ solutoId: soluto ? solutoId : '', temperaturaTexto, solventes: vigentes.length });
  const motivoOrden = puedeOrdenar({ solutoId: soluto ? solutoId : '', temperaturaTexto });

  const calcular = () => {
    const temperaturaK = leerTemperatura(temperaturaTexto);
    if (motivo || temperaturaK === null || !soluto) return;
    const solventes: SolventeElegido[] = vigentes.map((k) => {
      const l = lista.find((s) => claveLista(s.canonico) === k);
      if (l) return { nombre: l.nombre, smiles: l.smiles, conjuntos: [...l.conjuntos] };
      const p = propios.find((x) => claveArchivo(x.archivo.id) === k)!;
      return { nombre: p.nombre, smiles: p.smiles, archivoId: p.archivo.id };
    });
    onCalcular({ solutoId: soluto.id, temperaturaK, solventes });
  };

  const segundos = (s: number) => `${Math.round(s * 10) / 10} s`;

  return (
    <div className="h-full flex flex-col bg-[#f3f1e8] text-[#15130f] overflow-y-auto" data-testid="panel-solvatacion">
      <div className="px-4 py-3 border-b border-[#e2dfd5] bg-[#ffffff] flex items-center justify-between gap-2">
        <h2 className="font-display text-sm">Solvatación y ordenamiento de solventes</h2>
        {onCerrar && (
          <button type="button" onClick={onCerrar} className="inline-flex items-center gap-1 text-xs text-[#6a665e] hover:text-[#684d5e]">
            <X className="w-3.5 h-3.5" />
            Cerrar
          </button>
        )}
      </div>

      <div className="p-4 space-y-4 text-xs">
        <p className="text-[#6a665e] leading-relaxed">
          Cada solvente es un paso del experimento del soluto: openCOSMO-RS calcula RT ln γ (residual + combinatorial, kJ/mol) con un confórmero MMFF94 por molécula. Sirve para ordenar solventes entre sí para este soluto a esta temperatura (menor valor, antes); no es un valor absoluto.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label htmlFor="solv-soluto" className="block text-[11px] text-[#6a665e] mb-1">
              Soluto
            </label>
            <select
              id="solv-soluto"
              value={solutoId}
              onChange={(e) => setSolutoId(e.target.value)}
              className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2 py-1.5 font-mono focus:outline-none focus:border-[#684d5e]"
            >
              {solutos.length === 0 && <option value="">Sin archivos .smi</option>}
              {solutos.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="solv-temperatura" className="block text-[11px] text-[#6a665e] mb-1">
              Temperatura (K)
            </label>
            <input
              id="solv-temperatura"
              type="text"
              inputMode="decimal"
              value={temperaturaTexto}
              onChange={(e) => setTemperaturaTexto(e.target.value)}
              className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2 py-1.5 font-mono focus:outline-none focus:border-[#684d5e]"
            />
          </div>
        </div>

        {tresD.length > 0 && (
          <div className="border border-[#e2dfd5] bg-[#ffffff] p-2 text-[11px] text-[#6a665e]">
            No se ofrecen como soluto: <span className="font-mono">{tresD.map((f) => f.name).join(', ')}</span>. {motivoTipoNoAdmitido('solvation', 'mol3d')}
          </div>
        )}

        <fieldset className="border border-[#e2dfd5] bg-[#ffffff] p-3">
          <legend className="px-1 text-[11px] text-[#6a665e]">Solventes de la lista (los de los dos conjuntos de referencia)</legend>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1 max-h-64 overflow-y-auto">
            {lista.map((s) => (
              <label key={s.canonico} className="flex items-center gap-2">
                <input type="checkbox" checked={elegidos.includes(claveLista(s.canonico))} onChange={() => alternar(claveLista(s.canonico))} />
                <span>
                  {s.nombre} · <span className="font-mono">{s.canonico}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="border border-[#e2dfd5] bg-[#ffffff] p-3">
          <legend className="px-1 text-[11px] text-[#6a665e]">Archivos SMILES propios de la campaña</legend>
          {propios.length === 0 ? (
            <p className="text-[#6a665e]">No hay otros archivos .smi en la campaña (podés crear uno con «Dibujar / pegar SMILES»).</p>
          ) : (
            <div className="space-y-1">
              {propios.map((p) => (
                <label key={p.archivo.id} className="flex items-center gap-2">
                  <input type="checkbox" disabled={Boolean(p.error)} checked={elegidos.includes(claveArchivo(p.archivo.id))} onChange={() => alternar(claveArchivo(p.archivo.id))} />
                  <span>
                    <span className="font-mono">{p.archivo.name}</span>
                    {p.error ? ` — ${p.error}` : ` · ${p.smiles}`}
                  </span>
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(motivo) || enMarcha}
            onClick={calcular}
            className="px-3 py-1.5 font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40"
          >
            Calcular en estos solventes
          </button>
          {enMarcha && (
            <button type="button" onClick={onCancelar} className="px-3 py-1.5 font-medium border border-[#a0523a] text-[#a0523a] hover:bg-[#fbf3ef]">
              Cancelar
            </button>
          )}
          <button
            type="button"
            disabled={Boolean(motivoOrden) || enMarcha || ordenando}
            onClick={() => {
              const t = leerTemperatura(temperaturaTexto);
              if (soluto && t !== null) onOrdenar(soluto.id, t);
            }}
            className="px-3 py-1.5 font-medium bg-[#f3f1e8] border border-[#684d5e] text-[#684d5e] hover:bg-[#e2dfd5] disabled:opacity-40"
          >
            Ordenar
          </button>
          {motivo && !enMarcha && <span className="text-[11px] text-[#6a665e]">{motivo}</span>}
        </div>
        <p className="text-[11px] text-[#6a665e]">
          Ordenar toma los pasos a la temperatura escrita, en estado ok y calculados con el motor y la configuración instalados; los demás pasos del experimento no entran y se nombran con su motivo.
          {motivoOrden && !enMarcha ? ` ${motivoOrden}` : ''}
        </p>

        {(enMarcha || estadoCola.terminados.length > 0) && (
          <div className="border border-[#e2dfd5] bg-[#ffffff] p-3 space-y-1" data-testid="avance-solvatacion">
            {estadoCola.enCurso && (
              <p className="flex items-center gap-1.5 text-[#15130f]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#684d5e]" />
                <span>
                  En curso: {estadoCola.enCurso.solvente} · Transcurrido: {Math.max(0, Math.floor((ahora - estadoCola.enCurso.inicioMs) / 1000))} s
                </span>
              </p>
            )}
            {estadoCola.pendientes.length > 0 && <p className="text-[#6a665e]">En cola: {estadoCola.pendientes.join(', ')}</p>}
            {estadoCola.terminados.length > 0 && (
              <ul className="space-y-0.5">
                {estadoCola.terminados.map((t, i) => (
                  <li key={i} className={t.estado === 'ok' ? 'text-[#15130f]' : 'text-[#a0523a]'}>
                    {t.solvente} · {t.estado === 'ok' ? 'ok' : t.estado === 'bloqueado' ? 'bloqueado (sin número)' : t.estado === 'cancelado' ? 'cancelado (sin número)' : 'error (sin número)'} · {segundos(t.segundos)}
                    {t.detalle ? ` — ${t.detalle}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {ordenando && <p className="text-[#6a665e]">Ordenando…</p>}
        {mensaje && (
          <div className="border border-[#e2dfd5] bg-[#ffffff] p-3 text-[#15130f] whitespace-pre-wrap" data-testid="mensaje-solvatacion">
            {mensaje}
          </div>
        )}
      </div>
    </div>
  );
};
