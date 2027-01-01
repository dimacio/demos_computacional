import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, Sparkles, X } from 'lucide-react';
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
import type { PropuestaIonizacion } from '../lib/propuestas';
import type { DiferenciaR1 } from '../lib/experimentos/formato';

// Ventana de declaración del interlock S1 (harness, I-019). El usuario declara el
// estado de ionización de cada grupo detectado o deja constancia, con motivo, de
// que lo omite. No hay tercera salida: cerrar la ventana no calcula.
//
// Con `propuesta` (issue #23) la ventana se abre desde el panel de propuestas:
// viene completada con lo que propuso la IA y lo dice, el usuario confirma o
// cambia, y confirmar sólo guarda la declaración (no corre ningún cálculo).
// Sin `propuesta` se comporta exactamente como antes.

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
  /** `nota` sólo llega cuando la ventana se abrió desde una propuesta. */
  onDeclarar: (declaracion: ProtonationDeclaration, nota?: string) => void;
  /** Propuesta de la IA que se está revisando; sin ella la ventana es la de siempre. */
  propuesta?: PropuestaIonizacion;
}

export const DeclaracionIonizacionModal: React.FC<DeclaracionIonizacionModalProps> = ({
  pedido,
  onClose,
  onDeclarar,
  propuesta,
}) => {
  const [decisiones, setDecisiones] = useState<Partial<Record<IonizableGroupType, ProtonationStateChoice>>>({});
  const [motivoOmision, setMotivoOmision] = useState('');
  const [notaUsuario, setNotaUsuario] = useState('');

  useEffect(() => {
    if (!pedido) return;
    const inicial: Partial<Record<IonizableGroupType, ProtonationStateChoice>> = {};
    for (const g of pedido.grupos) {
      const propuesto = propuesta?.decisions[g.type];
      const previa = pedido.inicial?.decisions[g.type];
      if (propuesto) inicial[g.type] = propuesto;
      else if (previa) inicial[g.type] = previa;
      else if (!g.ambiguo) inicial[g.type] = g.suggestedState;
    }
    setDecisiones(inicial);
    setMotivoOmision('');
    setNotaUsuario('');
  }, [pedido, propuesta]);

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

          {propuesta && (
            <div className="border border-[#684d5e] bg-[#ffffff] p-3 flex items-start gap-2 text-xs" data-testid="propuesta-ia">
              <Sparkles className="w-4 h-4 text-[#684d5e] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-medium text-[#684d5e]">Propuesta por la IA</p>
                <p className="text-[#15130f] leading-relaxed">Motivo de la IA: {propuesta.motivo || 'sin motivo'}</p>
                <p className="text-[11px] text-[#6a665e]">
                  Los estados vienen completados con lo propuesto. Revisalos: lo que confirmes queda registrado como
                  propuesto por la IA y confirmado por vos (o modificado, si cambiás algo).
                </p>
              </div>
            </div>
          )}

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

          {propuesta && (
            <div className="space-y-1.5">
              <label className="block text-xs text-[#15130f]" htmlFor="nota-propuesta">
                Nota para el registro (opcional)
              </label>
              <textarea
                id="nota-propuesta"
                rows={2}
                value={notaUsuario}
                onChange={(e) => setNotaUsuario(e.target.value)}
                className="w-full bg-[#f3f1e8] border border-[#e2dfd5] p-2 text-xs text-[#15130f] focus:outline-none focus:border-[#684d5e]"
              />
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
            onClick={() => {
              const omision = construirOmision({ ph: pedido.ph, grupos: pedido.grupos, motivo: motivoOmision });
              if (propuesta) onDeclarar(omision, notaUsuario);
              else onDeclarar(omision);
            }}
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
              {propuesta ? 'Cerrar (la propuesta queda pendiente)' : 'Cancelar (no calcula)'}
            </button>
            <button
              type="button"
              disabled={!completa || discrepancia !== null}
              onClick={() => {
                const decl = esConstancia
                  ? construirConstanciaCarga({ ph: pedido.ph, carga: pedido.cargaEstructura })
                  : construirDeclaracion({ ph: pedido.ph, grupos: pedido.grupos, decisiones });
                if (propuesta) onDeclarar(decl, notaUsuario);
                else onDeclarar(decl);
              }}
              className="px-4 py-2 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40"
            >
              {propuesta
                ? 'Confirmar la declaración'
                : esConstancia
                ? 'Confirmar la carga y calcular'
                : 'Declarar y calcular'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// Ventana de la regla R1 (repetición con diferencias). Lista TODAS las diferencias con
// el valor registrado y el vigente; «Confirmar y repetir» devuelve esa misma lista
// (la que el usuario vio) y «Cancelar» no corre nada. Con `error` no hay nada que
// confirmar (p. ej. la muestra ya no está): sólo se cierra.

export interface PedidoRepeticionR1 {
  archivoNombre: string;
  diferencias: DiferenciaR1[];
  /** Si está, no se puede repetir: se muestra el motivo y no hay confirmación posible. */
  error?: string;
}

interface RepeticionR1ModalProps {
  pedido: PedidoRepeticionR1 | null;
  onCancelar: () => void;
  onConfirmar: (diferencias: DiferenciaR1[]) => void;
}

const ROTULO_DIFERENCIA: Record<DiferenciaR1['que'], string> = {
  criterios: 'Archivo de criterios',
  motor: 'Motor',
  muestra: 'Muestra',
  ionizacion: 'Declaración de ionización',
  origen: 'Origen del experimento',
  solvente: 'Archivo del solvente',
};

export const RepeticionR1Modal: React.FC<RepeticionR1ModalProps> = ({ pedido, onCancelar, onConfirmar }) => {
  if (!pedido) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#15130f]/40 p-4" data-testid="ventana-r1">
      <div className="w-full max-w-2xl bg-[#ffffff] border border-[#d8d5cc] max-h-[92vh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-[#e2dfd5] flex items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xs text-[#15130f]">
              {pedido.error ? 'No se puede repetir' : 'Regla R1 — Repetición con diferencias'}
            </h3>
            <p className="text-[11px] text-[#6a665e] font-mono mt-0.5 truncate">{pedido.archivoNombre}</p>
          </div>
          <button type="button" onClick={onCancelar} className="text-[#6a665e] hover:text-[#15130f]" aria-label="Cerrar">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-3 overflow-y-auto">
          {pedido.error ? (
            <div className="border border-[#a0523a] bg-[#f3f1e8] p-3 flex items-start gap-2 text-xs">
              <ShieldAlert className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
              <p className="text-[#15130f] leading-relaxed">{pedido.error}</p>
            </div>
          ) : (
            <>
              <div className="border border-[#a0523a] bg-[#f3f1e8] p-3 flex items-start gap-2 text-xs">
                <ShieldAlert className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
                <p className="text-[#15130f] leading-relaxed">
                  Desde la corrida original {pedido.diferencias.length === 1 ? 'cambió 1 cosa' : `cambiaron ${pedido.diferencias.length} cosas`}. No corrió ningún
                  paso. Si repetís, los resultados pueden diferir por estas causas, y la lista queda escrita como
                  constancia en el experimento nuevo.
                </p>
              </div>
              <ol className="space-y-2" data-testid="lista-diferencias-r1">
                {pedido.diferencias.map((d, i) => (
                  <li key={i} className="border border-[#e2dfd5] p-2.5 text-xs space-y-1">
                    <div className="font-medium text-[#15130f]">
                      {i + 1}. {ROTULO_DIFERENCIA[d.que]}
                      {d.paso !== undefined ? ` (paso ${d.paso})` : ''}
                    </div>
                    <div className="text-[11px] text-[#6a665e]">Registrado:</div>
                    <div className="font-mono text-[11px] text-[#15130f] break-all">{d.registrado}</div>
                    <div className="text-[11px] text-[#6a665e]">Vigente:</div>
                    <div className="font-mono text-[11px] text-[#15130f] break-all">{d.vigente}</div>
                  </li>
                ))}
              </ol>
              <p className="text-[11px] text-[#6a665e]">
                «Escrito por esta app» detecta ediciones a mano y archivos de otra campaña, pero no es una firma.
              </p>
            </>
          )}
        </div>
        <div className="px-5 py-3 border-t border-[#e2dfd5] bg-[#f3f1e8] flex items-center justify-end gap-2">
          <button type="button" onClick={onCancelar} className="px-3 py-2 text-xs text-[#6a665e] hover:text-[#15130f]">
            {pedido.error ? 'Cerrar' : 'Cancelar (no repite)'}
          </button>
          {!pedido.error && (
            <button
              type="button"
              onClick={() => onConfirmar(pedido.diferencias)}
              className="px-4 py-2 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c]"
            >
              Confirmar y repetir
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
