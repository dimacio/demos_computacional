import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, X } from 'lucide-react';
import type {
  IonizableGroupHit,
  IonizableGroupType,
  ProtonationDeclaration,
  ProtonationStateChoice,
} from '../types/workspace';
import {
  cargaImplicadaPorProtonacion,
  construirConstanciaCarga,
  construirDeclaracion,
  construirOmision,
  discrepanciaDeDeclaracion,
} from '../lib/interlocks';

// Ventana de declaración del interlock S1 (harness, I-019). El usuario declara el
// estado de ionización de cada grupo detectado o deja constancia, con motivo, de
// que lo omite. No hay tercera salida: cerrar la ventana no calcula.

const TIPOS_BASE: ReadonlySet<IonizableGroupType> = new Set<IonizableGroupType>([
  'amina_primaria',
  'amina_secundaria',
  'amina_terciaria',
  'amidina',
  'guanidina',
]);

export interface PedidoDeclaracionIonizacion {
  fileName: string;
  smiles: string;
  cargaEstructura: number;
  grupos: IonizableGroupHit[];
  /** Carga formal y ningún grupo detectado: se pide constancia de la carga total, sin decisiones por grupo. */
  requiereConstanciaCarga?: boolean;
  ph: number;
  criteriosArchivo: string | null;
  criteriosSha256: string | null;
  /** Por qué se abre: el motivo del bloqueo de S1. */
  motivo: string;
  inicial?: ProtonationDeclaration;
}

interface DeclaracionIonizacionModalProps {
  pedido: PedidoDeclaracionIonizacion | null;
  onClose: () => void;
  onDeclarar: (declaracion: ProtonationDeclaration) => void;
}

export const DeclaracionIonizacionModal: React.FC<DeclaracionIonizacionModalProps> = ({
  pedido,
  onClose,
  onDeclarar,
}) => {
  const [decisiones, setDecisiones] = useState<Partial<Record<IonizableGroupType, ProtonationStateChoice>>>({});
  const [motivoOmision, setMotivoOmision] = useState('');

  useEffect(() => {
    if (!pedido) return;
    const inicial: Partial<Record<IonizableGroupType, ProtonationStateChoice>> = {};
    for (const g of pedido.grupos) {
      const previa = pedido.inicial?.decisions[g.type];
      if (previa) inicial[g.type] = previa;
      else if (!g.ambiguo) inicial[g.type] = g.suggestedState;
    }
    setDecisiones(inicial);
    setMotivoOmision('');
  }, [pedido]);

  const esConstancia = Boolean(pedido?.requiereConstanciaCarga);
  const completa = pedido ? pedido.grupos.every((g) => Boolean(decisiones[g.type])) : false;
  // Mismo chequeo que el interlock S1 (grupo por grupo y carga total): una
  // declaración que va a bloquear no se puede guardar (corrección I5).
  const { cargaImplicada, discrepancia } = useMemo(() => {
    if (!pedido || !completa || esConstancia) return { cargaImplicada: null, discrepancia: null };
    const decl = construirDeclaracion({ ph: pedido.ph, grupos: pedido.grupos, decisiones });
    return {
      cargaImplicada: cargaImplicadaPorProtonacion(decl),
      discrepancia: discrepanciaDeDeclaracion({
        grupos: pedido.grupos,
        cargaEstructura: pedido.cargaEstructura,
        declaracion: decl,
      }),
    };
  }, [pedido, completa, esConstancia, decisiones]);

  if (!pedido) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#15130f]/40 p-4">
      <div className="w-full max-w-xl bg-[#ffffff] border border-[#d8d5cc] max-h-[92vh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-[#e2dfd5] flex items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xs text-[#15130f]">
              {esConstancia
                ? 'Interlock S1 — Constancia de carga'
                : `Interlock S1 — Estado de ionización a pH ${pedido.ph}`}
            </h3>
            <p className="text-[11px] text-[#6a665e] font-mono mt-0.5 truncate">
              {pedido.fileName} · {pedido.smiles}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-[#6a665e] hover:text-[#15130f]" aria-label="Cerrar">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="border border-[#a0523a] bg-[#f3f1e8] p-3 flex items-start gap-2 text-xs">
            <ShieldAlert className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
            <p className="text-[#15130f] leading-relaxed">{pedido.motivo}</p>
          </div>

          {esConstancia ? (
            <p className="text-xs text-[#6a665e] leading-relaxed">
              La estructura tiene carga formal y el catálogo no detecta ningún grupo ionizable (por ejemplo un
              piridinio o un amonio cuaternario). Confirmá que la especie dibujada, con su carga total{' '}
              {pedido.cargaEstructura > 0 ? '+' : ''}
              {pedido.cargaEstructura}, es la que querés calcular: esa es la carga que reciben MMFF94 y GFN2-xTB.
              La constancia queda registrada en el archivo y en cada resultado, y el criterio es el del archivo{' '}
              <span className="font-mono text-[#15130f]">{pedido.criteriosArchivo ?? 'sin archivo'}</span>.
            </p>
          ) : (
          <p className="text-xs text-[#6a665e] leading-relaxed">
            Declarás el estado de cada grupo a pH {pedido.ph}, el del archivo{' '}
            <span className="font-mono text-[#15130f]">{pedido.criteriosArchivo ?? 'sin archivo'}</span>
            {pedido.criteriosSha256 && (
              <>
                {' '}
                (SHA-256 <span className="font-mono">{pedido.criteriosSha256.slice(0, 12)}…</span>)
              </>
            )}
            . La carga que reciben MMFF94 y GFN2-xTB sale de los átomos tal como están dibujados: tiene que
            coincidir con la que implica tu declaración. La declaración queda registrada en el archivo y en cada
            resultado.
          </p>
          )}

          <div className="space-y-2">
            {pedido.grupos.map((g) => {
              const opciones: ProtonationStateChoice[] = TIPOS_BASE.has(g.type)
                ? ['protonado', 'neutro']
                : ['desprotonado', 'neutro'];
              return (
                <div key={g.type} className="border border-[#e2dfd5] p-2.5 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#15130f] font-medium">
                      {g.label}
                      {g.count > 1 ? ` ×${g.count}` : ''}
                    </span>
                    <select
                      value={decisiones[g.type] ?? ''}
                      onChange={(e) =>
                        setDecisiones((prev) => ({ ...prev, [g.type]: e.target.value as ProtonationStateChoice }))
                      }
                      className="bg-[#f3f1e8] border border-[#e2dfd5] px-2 py-1 text-xs text-[#15130f] focus:outline-none focus:border-[#684d5e]"
                      aria-label={`Estado de ${g.label}`}
                    >
                      <option value="" disabled>
                        Elegí el estado
                      </option>
                      {opciones.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="text-[11px] text-[#6a665e]">
                    {g.ambiguo
                      ? 'Su pKa de catálogo cae dentro de la ventana [pka_min, pka_max] del archivo de criterios: no se preselecciona ningún estado.'
                      : `Sugerido a pH ${pedido.ph}: ${g.suggestedState}.`}{' '}
                    Dibujado: {(g.estadosDibujados ?? []).join(', ') || '—'}. {g.note}
                  </div>
                </div>
              );
            })}
          </div>

          {!esConstancia && (
          <p className="text-[11px] text-[#6a665e]">
            La sugerencia sale de un pKa de catálogo aproximado, sin fuente verificada: decidí vos.
          </p>
          )}

          <div className="text-xs font-mono tabular-nums text-[#15130f]">
            Carga de la estructura: {pedido.cargaEstructura}
            {!esConstancia && <> · carga implicada por la declaración: {cargaImplicada ?? '—'}</>}
          </div>

          {completa && discrepancia !== null && (
            <div className="border border-[#a0523a] bg-[#f3f1e8] p-3 flex items-start gap-2 text-xs">
              <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
              <p className="text-[#15130f] leading-relaxed">
                No coinciden: {discrepancia} Para dibujarla usá «Dibujar / pegar SMILES».
              </p>
            </div>
          )}
          {completa && discrepancia === null && (
            <div className="border border-[#e2dfd5] bg-[#f3f1e8] p-2.5 flex items-center gap-2 text-[11px] text-[#6a665e]">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#684d5e] shrink-0" />
              <span>La carga de la estructura coincide con la declarada ({cargaImplicada}).</span>
            </div>
          )}

          <div className="border-t border-[#e2dfd5] pt-3 space-y-1.5">
            <label className="block text-xs text-[#15130f]" htmlFor="motivo-omision">
              Omitir la declaración (queda constancia en el resultado y el auditor lo rechaza)
            </label>
            <textarea
              id="motivo-omision"
              rows={2}
              value={motivoOmision}
              onChange={(e) => setMotivoOmision(e.target.value)}
              placeholder="Motivo de la omisión"
              className="w-full bg-[#f3f1e8] border border-[#e2dfd5] p-2 text-xs text-[#15130f] focus:outline-none focus:border-[#684d5e]"
            />
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[#e2dfd5] bg-[#f3f1e8] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={!motivoOmision.trim()}
            onClick={() =>
              onDeclarar(construirOmision({ ph: pedido.ph, grupos: pedido.grupos, motivo: motivoOmision }))
            }
            className="text-[11px] text-[#a0523a] hover:underline disabled:opacity-40 disabled:no-underline"
          >
            Omitir dejando constancia
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 text-xs text-[#6a665e] hover:text-[#15130f]"
            >
              Cancelar (no calcula)
            </button>
            <button
              type="button"
              disabled={!completa || discrepancia !== null}
              onClick={() =>
                onDeclarar(
                  esConstancia
                    ? construirConstanciaCarga({ ph: pedido.ph, carga: pedido.cargaEstructura })
                    : construirDeclaracion({ ph: pedido.ph, grupos: pedido.grupos, decisiones })
                )
              }
              className="px-4 py-2 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40"
            >
              {esConstancia ? 'Confirmar la carga y calcular' : 'Declarar y calcular'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
