import React, { useRef, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { WorkspaceFile } from '../types/workspace';
import type { EstadoPropuesta, Propuesta } from '../lib/propuestas';
import { accionesDisponibles, loAplicadoHoy, ordenarPropuestas } from '../lib/propuestasUi';

// Panel de propuestas de la IA (issue #23). La IA sólo registra; acá decide el
// usuario. La lista es el HISTORIAL de la campaña: «aceptada» dice qué hizo el
// usuario con la propuesta, no qué está aplicado hoy; eso se lee de los archivos
// (línea «Hoy…» de cada propuesta).

const TIPO: Record<Propuesta['tipo'], string> = {
  ionizacion: 'Ionización',
  criterio: 'Cambio de criterio',
  regla: 'Regla nueva',
};

function estadoTexto(p: Propuesta): string {
  const e: EstadoPropuesta = p.estado;
  if (e === 'pendiente') return 'pendiente';
  if (e === 'rechazada') return 'rechazada por el usuario';
  if (e === 'invalida') return 'inválida';
  if (p.tipo === 'regla') return 'tomada como pedido de desarrollo';
  if (p.tipo === 'ionizacion' && p.modificadaPorUsuario) return 'aceptada por el usuario, con cambios';
  return 'aceptada por el usuario';
}

function fecha(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('es-AR');
}

interface PropuestasPanelProps {
  open: boolean;
  propuestas: Propuesta[];
  files: WorkspaceFile[];
  onClose: () => void;
  /** Ionización: abre la ventana de S1 completada con lo propuesto. */
  onRevisar: (p: Propuesta) => Promise<void> | void;
  /** Criterio o regla. La nota puede ir vacía. */
  onAceptar: (p: Propuesta, nota: string) => Promise<void> | void;
  /** Devuelve un error si no procede (p. ej. sin nota). */
  onRechazar: (p: Propuesta, nota: string) => Promise<string | null> | string | null;
}

const FilaPropuesta: React.FC<{
  p: Propuesta;
  files: WorkspaceFile[];
  onRevisar: PropuestasPanelProps['onRevisar'];
  onAceptar: PropuestasPanelProps['onAceptar'];
  onRechazar: PropuestasPanelProps['onRechazar'];
}> = ({ p, files, onRevisar, onAceptar, onRechazar }) => {
  const [nota, setNota] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Mientras hay una decisión en curso sobre esta propuesta, las tres acciones
  // quedan deshabilitadas. La ref corta también un segundo clic que llegue antes
  // de que React vuelva a dibujar la fila.
  const [ocupado, setOcupado] = useState(false);
  const enCurso = useRef(false);
  const decidir = async (accion: () => Promise<void> | void) => {
    if (enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    try {
      await accion();
    } finally {
      enCurso.current = false;
      setOcupado(false);
    }
  };
  const acciones = accionesDisponibles(p);
  const idNota = `nota-${p.id}`;

  return (
    <li className="border border-[#e2dfd5] p-3 space-y-2 text-xs" data-testid={`propuesta-${p.id}`} data-estado={p.estado}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-[#15130f]">{TIPO[p.tipo]}</span>
        <span className={p.estado === 'pendiente' ? 'text-[#684d5e] font-medium' : 'text-[#6a665e]'} data-testid="estado">
          {estadoTexto(p)}
        </span>
      </div>

      {p.tipo === 'ionizacion' && (
        <p className="text-[#15130f]">
          <span className="font-mono">{p.fileName || p.fileId}</span> a pH {p.ph}:{' '}
          {Object.entries(p.decisions).map(([g, e]) => `${g} ${e}`).join(', ') || 'sin estados válidos'}
        </p>
      )}
      {p.tipo === 'criterio' && (
        <table className="text-[11px] font-mono">
          <tbody>
            <tr>
              <td className="pr-3 text-[#6a665e]">Clave</td>
              <td className="text-[#15130f]">{p.clave}</td>
            </tr>
            <tr>
              <td className="pr-3 text-[#6a665e]">Valor al proponer</td>
              <td className="text-[#15130f]" data-testid="valor-actual">{p.valorActual || '—'}</td>
            </tr>
            <tr>
              <td className="pr-3 text-[#6a665e]">Valor propuesto</td>
              <td className="text-[#15130f]" data-testid="valor-propuesto">{p.valorPropuesto || '—'}</td>
            </tr>
          </tbody>
        </table>
      )}
      {p.tipo === 'regla' && (
        <div className="space-y-0.5 text-[#15130f]">
          <p className="font-medium">{p.titulo || '(sin título)'}</p>
          <p>Qué controlar: {p.queControlar || '—'}</p>
          <p>Qué error evitaría: {p.errorQueEvita || '—'}</p>
        </div>
      )}

      <p className="text-[#6a665e]">Motivo de la IA: {p.motivo || 'sin motivo'}</p>
      <p className="text-[11px] text-[#6a665e]">
        Propuesta el {fecha(p.creadaEn)}
        {p.resueltaEn && <> · resuelta el {fecha(p.resueltaEn)}</>}
      </p>
      {p.estado !== 'pendiente' && p.notaResolucion && (
        <p className="text-[11px] text-[#15130f]">
          {p.estado === 'invalida' ? 'Motivo de invalidez' : 'Nota del usuario'}: {p.notaResolucion}
        </p>
      )}
      <p className="text-[11px] text-[#6a665e] italic" data-testid="hoy">{loAplicadoHoy(p, files)}</p>

      {acciones.length > 0 && (
        <div className="space-y-1.5 border-t border-[#e2dfd5] pt-2">
          <label className="block text-[11px] text-[#15130f]" htmlFor={idNota}>
            Nota (obligatoria para rechazar{acciones.includes('aceptar') ? '; opcional para aceptar' : ''})
          </label>
          <textarea
            id={idNota}
            rows={2}
            value={nota}
            onChange={(e) => {
              setNota(e.target.value);
              setError(null);
            }}
            className="w-full bg-[#f3f1e8] border border-[#e2dfd5] p-2 text-xs text-[#15130f] focus:outline-none focus:border-[#684d5e]"
          />
          {error && (
            <p className="text-[11px] text-[#a0523a]" role="alert">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {acciones.includes('revisar') && (
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void decidir(() => onRevisar(p))}
                className="px-3 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40"
              >
                Revisar
              </button>
            )}
            {acciones.includes('aceptar') && (
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void decidir(() => onAceptar(p, nota))}
                className="px-3 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40"
              >
                {p.tipo === 'regla' ? 'Tomar como pedido de desarrollo' : 'Aceptar y cambiar el archivo de criterios'}
              </button>
            )}
            <button
              type="button"
              disabled={ocupado}
              onClick={() =>
                void decidir(async () => {
                  setError(await onRechazar(p, nota));
                })
              }
              className="px-3 py-1.5 text-xs text-[#a0523a] border border-[#a0523a] hover:bg-[#f3f1e8] disabled:opacity-40"
            >
              Rechazar
            </button>
          </div>
        </div>
      )}
    </li>
  );
};

export const PropuestasPanel: React.FC<PropuestasPanelProps> = ({
  open,
  propuestas,
  files,
  onClose,
  onRevisar,
  onAceptar,
  onRechazar,
}) => {
  if (!open) return null;
  const lista = ordenarPropuestas(propuestas);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#15130f]/40 p-4">
      <div className="w-full max-w-2xl bg-[#ffffff] border border-[#d8d5cc] max-h-[92vh] flex flex-col" role="dialog" aria-label="Propuestas de la IA">
        <div className="px-5 py-3.5 border-b border-[#e2dfd5] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-display text-xs text-[#15130f]">
            <Sparkles className="w-4 h-4 text-[#684d5e]" />
            Propuestas de la IA
          </div>
          <button type="button" onClick={onClose} className="text-[#6a665e] hover:text-[#15130f]" aria-label="Cerrar propuestas">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-3 overflow-y-auto">
          <p className="text-[11px] text-[#6a665e] leading-relaxed">
            La IA del chat sólo registra propuestas: no aplica ninguna. Las decidís vos. Una de ionización se revisa en
            la ventana de S1; una de criterio, si la aceptás, cambia el archivo de criterios (versión y SHA-256
            nuevos); una de regla queda como pedido de desarrollo y no cambia ningún comportamiento. Esta lista es el
            registro completo, con lo rechazado y lo inválido.
          </p>
          {lista.length === 0 ? (
            <p className="text-xs text-[#6a665e]">Todavía no hay propuestas en esta campaña.</p>
          ) : (
            <ul className="space-y-2">
              {lista.map((p) => (
                <FilaPropuesta key={p.id} p={p} files={files} onRevisar={onRevisar} onAceptar={onAceptar} onRechazar={onRechazar} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
