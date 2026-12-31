import React, { useMemo, useState } from 'react';
import {
  ExternalReplicateDeclaration,
  ExternalStatisticType,
  WorkspaceFile,
} from '../types/workspace';
import { buildExternalReplicateDeclaration } from '../lib/interlocks';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';

interface ExternalReplicatesModalProps {
  open: boolean;
  fileName: string;
  initialDeclaration?: ExternalReplicateDeclaration;
  existingFiles: WorkspaceFile[];
  allowIncompleteImport?: boolean;
  onClose: () => void;
  onConfirm: (declaration: ExternalReplicateDeclaration | null) => void;
}

export const ExternalReplicatesModal: React.FC<ExternalReplicatesModalProps> = ({
  open,
  fileName,
  initialDeclaration,
  existingFiles,
  allowIncompleteImport = true,
  onClose,
  onConfirm,
}) => {
  const [nReplicates, setNReplicates] = useState<string>(
    initialDeclaration?.nReplicates ? String(initialDeclaration.nReplicates) : ''
  );
  const [statistic, setStatistic] = useState<ExternalStatisticType>(
    initialDeclaration?.statistic ?? 'promedio'
  );
  const [lengthNs, setLengthNs] = useState<string>(
    initialDeclaration?.lengthNs ? String(initialDeclaration.lengthNs) : ''
  );
  const [role, setRole] = useState<'sitio_activo' | 'control_nulo' | 'otro'>(
    initialDeclaration?.role ?? 'sitio_activo'
  );

  const parsedN = parseInt(nReplicates, 10);
  const parsedLen = parseFloat(lengthNs);
  const isValid = Number.isFinite(parsedN) && parsedN >= 1 && Number.isFinite(parsedLen) && parsedLen > 0;
  const isSingleReplicate = Number.isFinite(parsedN) && parsedN === 1;

  // Check > 20% duration asymmetry against existing declared external results
  const asymmetryWarnings = useMemo(() => {
    if (!Number.isFinite(parsedLen) || parsedLen <= 0) return [];
    const warnings: string[] = [];
    for (const f of existingFiles) {
      if (f.name === fileName) continue;
      const rep = f.interlockMetadata?.externalReplicates;
      if (!rep?.complete) continue;
      const maxLen = Math.max(parsedLen, rep.lengthNs);
      if (maxLen <= 0) continue;
      const diffPct = Math.round((Math.abs(parsedLen - rep.lengthNs) / maxLen) * 100);
      if (diffPct > 20) {
        warnings.push(
          `Comparación asimétrica con «${f.name}» (${rep.lengthNs} ns vs ${parsedLen} ns: diferencia de ${diffPct}%, > 20 %). Simetrizá la duración antes de comparar.`
        );
      }
    }
    return warnings;
  }, [existingFiles, fileName, parsedLen]);

  if (!open) return null;

  const handleSaveComplete = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) return;
    const decl = buildExternalReplicateDeclaration({
      nReplicates: parsedN,
      statistic: isSingleReplicate ? 'unica_replica' : statistic,
      lengthNs: parsedLen,
      role,
    });
    onConfirm(decl);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#15130f]/40 p-4">
      <div className="w-full max-w-lg bg-[#ffffff] border border-[#d8d5cc]">
        <div className="px-5 py-3.5 border-b border-[#e2dfd5] flex items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xs text-[#15130f]">Interlock #8 — Estadístico sobre réplicas</h3>
            <p className="text-[11px] text-[#6a665e] font-mono mt-0.5 truncate">{fileName}</p>
          </div>
          <button type="button" onClick={onClose} className="text-[#6a665e] hover:text-[#15130f]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSaveComplete} className="p-5 space-y-4">
          <p className="text-xs text-[#6a665e] leading-relaxed">
            Todo resultado externo (dinámica molecular o MM-GBSA) requiere declarar <strong>número de réplicas (n)</strong>,{' '}
            <strong>estadístico reportado</strong> y <strong>longitud en nanosegundos (ns)</strong>. Sin estos tres campos el archivo queda bloqueado para citas y comparaciones en el chat.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#15130f] mb-1">Número de réplicas (n) *</label>
              <input
                type="number"
                min={1}
                step={1}
                value={nReplicates}
                onChange={(e) => {
                  setNReplicates(e.target.value);
                  if (e.target.value === '1') setStatistic('unica_replica');
                  else if (statistic === 'unica_replica') setStatistic('promedio');
                }}
                placeholder="Ej. 3"
                className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2.5 py-2 text-xs font-mono tabular-nums text-[#15130f] focus:outline-none focus:border-[#684d5e]"
              />
            </div>

            <div>
              <label className="block text-xs text-[#15130f] mb-1">Longitud por réplica (ns) *</label>
              <input
                type="number"
                min={0.1}
                step="0.5"
                value={lengthNs}
                onChange={(e) => setLengthNs(e.target.value)}
                placeholder="Ej. 50"
                className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2.5 py-2 text-xs font-mono tabular-nums text-[#15130f] focus:outline-none focus:border-[#684d5e]"
              />
            </div>

            <div>
              <label className="block text-xs text-[#15130f] mb-1">Estadístico reportado *</label>
              <select
                value={isSingleReplicate ? 'unica_replica' : statistic}
                disabled={isSingleReplicate}
                onChange={(e) => setStatistic(e.target.value as ExternalStatisticType)}
                className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2.5 py-2 text-xs text-[#15130f] focus:outline-none focus:border-[#684d5e] disabled:opacity-70"
              >
                <option value="promedio">Promedio entre réplicas</option>
                <option value="mediana">Mediana entre réplicas</option>
                <option value="peor_caso">Peor caso (cota conservadora)</option>
                <option value="unica_replica">Única réplica (n = 1)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-[#15130f] mb-1">Condición simulada</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as 'sitio_activo' | 'control_nulo' | 'otro')}
                className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-2.5 py-2 text-xs text-[#15130f] focus:outline-none focus:border-[#684d5e]"
              >
                <option value="sitio_activo">Sitio activo</option>
                <option value="control_nulo">Control nulo / referencia</option>
                <option value="otro">Otro</option>
              </select>
            </div>
          </div>

          {isSingleReplicate && (
            <div className="border border-[#a0523a] bg-[#f3f1e8] p-3 flex items-start gap-2 text-xs">
              <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-[#a0523a]">
                  Alarma automática: n = 1 — muestra de tamaño uno, no resultado estadístico
                </div>
                <p className="text-[11px] text-[#6a665e] mt-0.5">
                  Podés guardar este archivo para explorarlo, pero quedará marcado como muestra única. Qué hacer: corré al menos 3 réplicas independientes antes de concluir estabilidad o energía.
                </p>
              </div>
            </div>
          )}

          {asymmetryWarnings.length > 0 && (
            <div className="border border-[#a0523a] bg-[#f3f1e8] p-3 space-y-1 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[#a0523a]">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                Asimetría de duración (&gt; 20 %)
              </div>
              {asymmetryWarnings.map((w, i) => (
                <p key={i} className="text-[11px] text-[#6a665e]">
                  {w}
                </p>
              ))}
            </div>
          )}

          {isValid && !isSingleReplicate && asymmetryWarnings.length === 0 && (
            <div className="border border-[#e2dfd5] bg-[#f3f1e8] p-2.5 flex items-center gap-2 text-[11px] text-[#6a665e]">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#684d5e] shrink-0" />
              <span>
                Declaración completa: n = {parsedN}, {statistic}, {parsedLen} ns. Quedará registrada en el linaje del archivo.
              </span>
            </div>
          )}

          <div className="pt-2 border-t border-[#e2dfd5] flex flex-wrap items-center justify-between gap-2">
            {allowIncompleteImport ? (
              <button
                type="button"
                onClick={() => onConfirm(null)}
                className="text-[11px] text-[#a0523a] hover:underline"
              >
                Guardar incompleto (bloqueado para cita)
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-2 text-xs text-[#6a665e] hover:text-[#15130f]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={!isValid}
                className="px-4 py-2 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40"
              >
                Declarar y habilitar cita
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
