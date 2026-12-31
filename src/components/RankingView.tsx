import React, { useMemo, useState } from 'react';
import { RankingInterlockReport } from '../lib/interlocks';
import { AlertTriangle, ArrowUpDown, CheckCircle2, Play } from 'lucide-react';

interface RankingViewProps {
  report: RankingInterlockReport;
  onInspectFile: (fileId: string, lineNumber?: number) => void;
  onRunNullControl?: () => void;
}

export const RankingView: React.FC<RankingViewProps> = ({
  report,
  onInspectFile,
  onRunNullControl,
}) => {
  const [sortBy, setSortBy] = useState<'deltaG' | 'le'>(report.sizeBiasAlert ? 'le' : 'deltaG');

  const sortedRows = useMemo(() => {
    const copy = [...report.rows];
    if (sortBy === 'le') {
      // LE = ΔG / HA (more negative = better efficiency)
      copy.sort((a, b) => (a.ligandEfficiency ?? Infinity) - (b.ligandEfficiency ?? Infinity));
    } else {
      copy.sort((a, b) => a.deltaG - b.deltaG);
    }
    return copy;
  }, [report.rows, sortBy]);

  return (
    <div className="space-y-3">
      {/* INTERLOCK #7(a)/(b): Missing or non-convergent null control — prominent band ABOVE the ranking table */}
      {report.missingNullControl && (
        <div className="border-2 border-[#a0523a] bg-[#ffffff] p-3.5 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 flex-1 min-w-[220px]">
            <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
            <div className="text-xs text-[#15130f]">
              <div className="font-semibold text-[#a0523a]">
                {report.nonConvergentNullFiles && report.nonConvergentNullFiles.length > 0
                  ? 'Interlock #7(b) — control nulo no evaluable: el docking no converge ahí'
                  : 'Interlock #7(a) — Sin control de sitio: ninguna cifra de este ranking es interpretable como reconocimiento'}
              </div>
              <p className="text-[11px] text-[#6a665e] mt-1 leading-relaxed">
                {report.nonConvergentNullFiles && report.nonConvergentNullFiles.length > 0
                  ? `Ningún cluster alcanza el 10 % de las corridas en el control nulo (${report.nonConvergentNullFiles.join(', ')}). Ese ΔG es ruido y NO cuenta como aprobado.`
                  : `Hay ${report.activeCount} archivo(s) .dlg en sitio activo y 0 controles nulos convergentes. Sin caja nula verificada, un ΔG favorable puede reflejar pegajosidad inespecífica.`}
              </p>
              <p className="text-[11px] text-[#15130f] mt-1">
                <strong>Qué hacer:</strong> definí una caja señuelo alejada (&gt; 20 Å) que converja con población ≥ 10 % antes de pasar a MD.
              </p>
            </div>
          </div>
          {onRunNullControl && (
            <button
              type="button"
              onClick={onRunNullControl}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              Correr control nulo
            </button>
          )}
        </div>
      )}

      {/* INTERLOCK #6: Size bias banner ABOVE the table when |ρ| > 0.5 */}
      {report.sizeBiasAlert && report.spearmanRhoSize !== null && (
        <div className="border border-[#a0523a] bg-[#f3f1e8] p-3 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2 flex-1 min-w-[220px]">
            <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
            <div className="text-xs text-[#15130f]">
              <div className="font-semibold text-[#a0523a]">
                Interlock #6 — el ranking está dominado por el tamaño; ordenar por LE (ρ = {report.spearmanRhoSize.toFixed(3)}, |ρ| &gt; 0,5)
              </div>
              <p className="text-[11px] text-[#6a665e] mt-0.5 leading-relaxed">
                El orden por ΔG está dominado por el número de átomos pesados (HA).{' '}
                <strong className="text-[#15130f]">Qué hacer:</strong> ordená por Eficiencia de Ligando (LE = ΔG / HA) para comparar afinidad por átomo pesado.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSortBy(sortBy === 'le' ? 'deltaG' : 'le')}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-[#ffffff] border border-[#684d5e] text-[#684d5e] font-medium hover:bg-[#684d5e] hover:text-white transition-colors shrink-0"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            {sortBy === 'le' ? 'Viendo por LE (cambiar a ΔG)' : 'Ordenar por LE'}
          </button>
        </div>
      )}

      {/* Always-visible Interlock #6 & #7 summary strip right beside the ranking */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <div className="bg-[#ffffff] border border-[#e2dfd5] p-3">
          <div className="text-[11px] text-[#6a665e]">Spearman ρ(ΔG, HA) — Interlock #6</div>
          <div
            className={`text-sm font-mono font-semibold tabular-nums mt-0.5 ${
              report.sizeBiasAlert ? 'text-[#a0523a]' : 'text-[#15130f]'
            }`}
          >
            {report.spearmanRhoSize !== null
              ? report.spearmanRhoSize.toFixed(3)
              : `N = ${report.rows.length} (< 3)`}
          </div>
          <div className="text-[10px] text-[#6a665e] mt-0.5">
            {report.spearmanRhoSize !== null
              ? report.sizeBiasAlert
                ? 'Dominado por tamaño (|ρ| > 0,5): ordenar por LE'
                : 'Sin dominio de tamaño (|ρ| ≤ 0,5)'
              : 'Se calcula con ≥ 3 ligandos'}
          </div>
        </div>

        <div className="bg-[#ffffff] border border-[#e2dfd5] p-3">
          <div className="text-[11px] text-[#6a665e]">Control nulo — Interlock #7</div>
          <div
            className={`text-sm font-mono font-semibold tabular-nums mt-0.5 ${
              report.missingNullControl ? 'text-[#a0523a]' : 'text-[#15130f]'
            }`}
          >
            {(report.convergentNullCount ?? report.nullCount) > 0
              ? `${report.convergentNullCount ?? report.nullCount} convergente(s)`
              : report.nullCount > 0
              ? `No converge (${report.nullCount})`
              : 'Ausente (0)'}
          </div>
          <div className="text-[10px] text-[#6a665e] mt-0.5 flex items-center gap-1">
            {!report.missingNullControl && (report.convergentNullCount ?? report.nullCount) > 0 && (
              <CheckCircle2 className="w-3 h-3 text-[#684d5e] shrink-0" />
            )}
            <span>{report.activeCount} docking(s) en sitio activo</span>
          </div>
        </div>

        <div className="bg-[#ffffff] border border-[#e2dfd5] p-3 flex flex-col justify-between">
          <div className="text-[11px] text-[#6a665e]">Criterio de orden</div>
          <div className="flex items-center gap-1 mt-1">
            <button
              type="button"
              onClick={() => setSortBy('deltaG')}
              className={`flex-1 py-1 text-xs border transition-colors ${
                sortBy === 'deltaG'
                  ? 'bg-[#684d5e] text-white border-[#684d5e]'
                  : 'bg-[#f3f1e8] text-[#6a665e] border-[#e2dfd5] hover:text-[#15130f]'
              }`}
            >
              ΔG
            </button>
            <button
              type="button"
              onClick={() => setSortBy('le')}
              className={`flex-1 py-1 text-xs border transition-colors ${
                sortBy === 'le'
                  ? 'bg-[#684d5e] text-white border-[#684d5e]'
                  : 'bg-[#f3f1e8] text-[#6a665e] border-[#e2dfd5] hover:text-[#15130f]'
              }`}
            >
              LE (ΔG/HA)
            </button>
          </div>
        </div>
      </div>

      {/* Ranking table */}
      {sortedRows.length === 0 ? (
        <div className="bg-[#ffffff] border border-[#e2dfd5] p-6 text-center text-xs text-[#6a665e]">
          Todavía no hay archivos <span className="font-mono">.dlg</span> de sitio activo en esta campaña para construir un ranking.
        </div>
      ) : (
        <div className="bg-[#ffffff] border border-[#e2dfd5] overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-[#f3f1e8] border-b border-[#e2dfd5] text-left text-[11px] text-[#6a665e]">
                <th className="px-3 py-2 font-medium">#</th>
                <th className="px-3 py-2 font-medium">Archivo (.dlg)</th>
                <th className="px-3 py-2 font-medium text-right">ΔG (kcal/mol)</th>
                <th className="px-3 py-2 font-medium text-right">HA</th>
                <th className="px-3 py-2 font-medium text-right">LE (ΔG/HA)</th>
                <th className="px-3 py-2 font-medium">Cluster / Pob.</th>
                <th className="px-3 py-2 font-medium">Alertas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e2dfd5]">
              {sortedRows.map((row, idx) => (
                <tr key={row.fileId} className="hover:bg-[#f3f1e8]/60">
                  <td className="px-3 py-2 font-mono tabular-nums text-[#6a665e]">{idx + 1}</td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => onInspectFile(row.fileId, row.lineNumber)}
                      className="font-mono text-[#15130f] hover:text-[#684d5e] hover:underline text-left"
                    >
                      {row.fileName}
                    </button>
                  </td>
                  <td className="px-3 py-2 font-mono tabular-nums text-right text-[#15130f]">
                    <button
                      type="button"
                      onClick={() => onInspectFile(row.fileId, row.lineNumber)}
                      className="hover:text-[#684d5e] hover:underline"
                      title={`Ir a línea L${row.lineNumber}`}
                    >
                      {row.deltaG.toFixed(2)}
                    </button>
                  </td>
                  <td className="px-3 py-2 font-mono tabular-nums text-right text-[#6a665e]">
                    {row.heavyAtoms || '—'}
                  </td>
                  <td className="px-3 py-2 font-mono tabular-nums text-right font-medium text-[#15130f]">
                    {row.ligandEfficiency !== null ? row.ligandEfficiency.toFixed(3) : '—'}
                  </td>
                  <td className="px-3 py-2 font-mono tabular-nums text-[11px] text-[#6a665e]">
                    C{row.clusterRank} · {row.clusterSize}/{row.totalPoses} ({row.populationPct.toFixed(1)}%)
                  </td>
                  <td className="px-3 py-2 text-[11px]">
                    <div className="flex flex-wrap gap-1.5">
                      {!row.meetsMinPopulation && (
                        <span className="text-[#a0523a]">sin población suficiente</span>
                      )}
                      {row.positiveControlInvalid && (
                        <span className="text-[#a0523a] font-semibold">ΔG incoherente con la actividad conocida</span>
                      )}
                      {row.verdict === 'rechaza' && (
                        <span className="text-[#a0523a] font-semibold">rechaza auditoría</span>
                      )}
                      {row.meetsMinPopulation && !row.positiveControlInvalid && row.verdict === 'acepta' && (
                        <span className="text-[#6a665e]">OK</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
