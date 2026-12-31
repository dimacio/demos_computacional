import React, { useEffect, useMemo, useState } from 'react';
import {
  Campaign,
  CatalyticResidueDeclaration,
  PositiveControlConfig,
} from '../types/workspace';
import {
  buildMdSelectionReport,
  exportMdSelectionJson,
  exportMdSelectionMarkdown,
  MdSelectionRow,
} from '../lib/interlocks';
import {
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FilePlus2,
  Play,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';

interface MdSelectionViewProps {
  campaign: Campaign;
  onInspectFile: (fileId: string, lineNumber?: number, tab?: 'visual' | 'source' | 'audit') => void;
  onUpdateCatalyticResidue: (decl: CatalyticResidueDeclaration) => void;
  onUpdatePositiveControlConfig: (cfg: PositiveControlConfig) => void;
  onUpdateDeltaThreshold: (threshold: number) => void;
  onSaveExportToWorkspace: (fileName: string, content: string, kind: 'notebook_doc' | 'raw') => void;
  onRunNullControl?: () => void;
}

export const MdSelectionView: React.FC<MdSelectionViewProps> = ({
  campaign,
  onInspectFile,
  onUpdateCatalyticResidue,
  onUpdatePositiveControlConfig,
  onUpdateDeltaThreshold,
  onSaveExportToWorkspace,
  onRunNullControl,
}) => {
  const report = useMemo(() => buildMdSelectionReport(campaign), [campaign]);

  const [sortBy, setSortBy] = useState<'deltaG' | 'le'>(report.sizeBiasAlert ? 'le' : 'deltaG');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [showConfig, setShowConfig] = useState(false);

  // Encargo parameters local state
  const [catResName, setCatResName] = useState(campaign.catalyticResidue?.resName ?? 'CYS');
  const [catResSeq, setCatResSeq] = useState(
    campaign.catalyticResidue?.resSeq ? String(campaign.catalyticResidue.resSeq) : ''
  );
  const [catChain, setCatChain] = useState(campaign.catalyticResidue?.chain ?? 'A');
  const [catAtom, setCatAtom] = useState(campaign.catalyticResidue?.atomName ?? 'SG');

  const dlgFiles = useMemo(() => campaign.files.filter((f) => f.kind === 'dlg'), [campaign.files]);
  const [pcDlgId, setPcDlgId] = useState(
    campaign.positiveControlConfig?.dlgFileId ??
      dlgFiles.find((f) => f.interlockMetadata?.positiveControl)?.id ??
      dlgFiles[0]?.id ??
      ''
  );
  const [pcType, setPcType] = useState<'IC50' | 'Ki' | 'Kd'>(
    campaign.positiveControlConfig?.activityType ?? 'IC50'
  );
  const [pcValue, setPcValue] = useState(
    campaign.positiveControlConfig?.activityValue ? String(campaign.positiveControlConfig.activityValue) : ''
  );
  const [pcUnit, setPcUnit] = useState<'nM' | 'uM' | 'mM' | 'M'>(
    campaign.positiveControlConfig?.activityUnit ?? 'uM'
  );
  const [pcRmsd, setPcRmsd] = useState(
    campaign.positiveControlConfig?.rmsdCrystalAngstrom !== undefined
      ? String(campaign.positiveControlConfig.rmsdCrystalAngstrom)
      : '0.85'
  );

  const [deltaThresholdInput, setDeltaThresholdInput] = useState(
    String(report.mdDeltaThreshold)
  );

  useEffect(() => {
    setCatResName(campaign.catalyticResidue?.resName ?? 'CYS');
    setCatResSeq(campaign.catalyticResidue?.resSeq ? String(campaign.catalyticResidue.resSeq) : '');
    setCatChain(campaign.catalyticResidue?.chain ?? 'A');
    setCatAtom(campaign.catalyticResidue?.atomName ?? 'SG');
    setDeltaThresholdInput(String(report.mdDeltaThreshold));
    if (campaign.positiveControlConfig) {
      if (campaign.positiveControlConfig.dlgFileId) setPcDlgId(campaign.positiveControlConfig.dlgFileId);
      setPcType(campaign.positiveControlConfig.activityType);
      setPcValue(String(campaign.positiveControlConfig.activityValue));
      setPcUnit(campaign.positiveControlConfig.activityUnit);
      if (campaign.positiveControlConfig.rmsdCrystalAngstrom !== undefined) {
        setPcRmsd(String(campaign.positiveControlConfig.rmsdCrystalAngstrom));
      }
    }
  }, [campaign.id, campaign.catalyticResidue, report.mdDeltaThreshold, campaign.positiveControlConfig]);

  useEffect(() => {
    if (report.sizeBiasAlert) setSortBy('le');
  }, [report.sizeBiasAlert]);

  const sortedRows = useMemo(() => {
    const copy = [...report.rows];
    if (sortBy === 'le') {
      // LE = ΔG / HA (more negative = better efficiency)
      copy.sort((a, b) => (a.le ?? Infinity) - (b.le ?? Infinity));
    } else {
      copy.sort((a, b) => a.deltaG - b.deltaG);
    }
    return copy;
  }, [report.rows, sortBy]);

  const triggerDownload = (content: string, fileName: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const slug = campaign.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'campana';

  const handleExportMd = () => {
    const md = exportMdSelectionMarkdown(report);
    triggerDownload(md, `seleccion_md_${slug}.md`, 'text/markdown;charset=utf-8');
  };

  const handleExportJson = () => {
    const json = exportMdSelectionJson(report);
    triggerDownload(json, `seleccion_md_${slug}.json`, 'application/json;charset=utf-8');
  };

  const handleSaveToSources = () => {
    const md = exportMdSelectionMarkdown(report);
    onSaveExportToWorkspace(`seleccion_para_md_${slug}.md`, md, 'notebook_doc');
  };

  const handleSaveEncargo = () => {
    const seqNum = parseInt(catResSeq, 10);
    if (Number.isFinite(seqNum) && seqNum > 0) {
      onUpdateCatalyticResidue({
        resName: (catResName.trim() || 'CYS').toUpperCase(),
        resSeq: seqNum,
        chain: (catChain.trim() || 'A').toUpperCase(),
        atomName: (catAtom.trim() || 'SG').toUpperCase(),
        declaredAt: new Date().toISOString(),
      });
    }
    const val = parseFloat(pcValue);
    const rmsdVal = parseFloat(pcRmsd);
    if (pcDlgId && Number.isFinite(val) && val > 0) {
      onUpdatePositiveControlConfig({
        dlgFileId: pcDlgId,
        activityType: pcType,
        activityValue: val,
        activityUnit: pcUnit,
        rmsdCrystalAngstrom: Number.isFinite(rmsdVal) && rmsdVal >= 0 ? rmsdVal : 0,
        declaredAt: new Date().toISOString(),
      });
    }
    const thr = parseFloat(deltaThresholdInput);
    if (Number.isFinite(thr)) {
      onUpdateDeltaThreshold(thr);
    }
    setShowConfig(false);
  };

  const renderVerdictCell = (row: MdSelectionRow) => {
    if (row.verdictStatus === 'listo_para_md') {
      return (
        <span className="inline-flex items-center gap-1 font-medium text-[#684d5e]">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{row.verdictText}</span>
        </span>
      );
    }
    if (row.verdictStatus === 'frenado') {
      return (
        <span className="text-[#a0523a] font-medium leading-snug block">
          {row.verdictText}
        </span>
      );
    }
    return (
      <span className="text-[#6a665e] font-medium leading-snug block">
        {row.verdictText}
      </span>
    );
  };

  return (
    <main className="flex-1 overflow-y-auto p-5 max-w-[1440px] w-full mx-auto space-y-4">
      {/* Header & Export bar */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#e2dfd5] pb-3.5">
        <div>
          <h1 className="font-display text-sm text-[#15130f]">Selección para MD</h1>
          <p className="text-xs text-[#6a665e] mt-1 max-w-3xl">
            Filtro previo a dinámica molecular con los nueve interlocks activos. Un compuesto queda listo para MD sólo si pasa todos los controles y supera el umbral Δ contra la caja nula; si falta un dato, figura «no evaluable», nunca «apto».
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowConfig((v) => !v)}
            className="px-3 py-1.5 text-xs border border-[#d8d5cc] bg-[#ffffff] text-[#15130f] hover:border-[#684d5e] transition-colors"
          >
            {showConfig ? 'Ocultar encargo' : 'Parámetros del encargo'}
          </button>
          <button
            type="button"
            onClick={handleSaveToSources}
            disabled={report.rows.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs border border-[#d8d5cc] bg-[#ffffff] text-[#15130f] hover:border-[#684d5e] disabled:opacity-40 transition-colors"
          >
            <FilePlus2 className="w-3.5 h-3.5 text-[#684d5e]" />
            Guardar en Fuentes
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            disabled={report.rows.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs border border-[#d8d5cc] bg-[#ffffff] text-[#15130f] hover:border-[#684d5e] disabled:opacity-40 transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-[#6a665e]" />
            JSON
          </button>
          <button
            type="button"
            onClick={handleExportMd}
            disabled={report.rows.length === 0}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar tabla (.md)
          </button>
        </div>
      </div>

      {/* Active TOML Criteria Provenance Bar (criterios_campana.toml + SHA-256 + temporal order) */}
      <div
        className={`bg-[#ffffff] border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
          !report.criteriaValid || report.criteriaEditedAfterData
            ? 'border-2 border-[#a0523a]'
            : 'border-[#e2dfd5]'
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
          <SlidersHorizontal
            className={`w-3.5 h-3.5 shrink-0 ${
              !report.criteriaValid || report.criteriaEditedAfterData
                ? 'text-[#a0523a]'
                : 'text-[#684d5e]'
            }`}
          />
          <span className="font-mono font-medium text-[#15130f]">
            {report.criteriaFileName} <span className="text-[#6a665e]">v{report.criteriaVersion}</span>
          </span>
          <span className="text-[#d8d5cc]">·</span>
          <span
            className="font-mono text-[11px] text-[#6a665e] tabular-nums"
            title={`SHA-256 completo: ${report.criteriaSha256 ?? 'sin archivo'}`}
          >
            SHA-256: {report.criteriaSha256 ? `${report.criteriaSha256.slice(0, 16)}…` : 'predeterminado'}
          </span>
          <span className="text-[#d8d5cc]">·</span>
          <span
            className={`font-mono text-[11px] font-medium ${
              report.criteriaEditedAfterData ? 'text-[#a0523a]' : 'text-[#684d5e]'
            }`}
            title={
              report.criteriaUpdatedAt
                ? `Última modificación de criterios (UTC): ${report.criteriaUpdatedAt}`
                : 'Criterios predeterminados'
            }
          >
            {report.criteriaEditedAfterData ? 'Editado post-hoc' : 'Predeclarado'}
            {report.criteriaUpdatedAt
              ? ` (${new Date(report.criteriaUpdatedAt).toLocaleString('es-AR', {
                  day: '2-digit',
                  month: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                })})`
              : ''}
          </span>
          <span className="text-[#d8d5cc]">·</span>
          <span className="font-mono text-[11px] text-[#6a665e] tabular-nums">
            rmstol {report.criteria.pose.rmstol.toFixed(1)} Å · pob ≥ {(report.criteria.pose.poblacion_minima * 100).toFixed(0)}% · pesados ≥ {report.criteria.geometria.distancia_minima_pesados.toFixed(1)} Å · Δ ≤ {report.mdDeltaThreshold.toFixed(2)}
          </span>
          {!report.criteriaValid && (
            <span className="text-[#a0523a] font-semibold">
              — TOML inválido ({report.criteriaErrors[0] ?? 'revisar archivo'})
            </span>
          )}
        </div>
        {report.criteriaFileId && (
          <button
            type="button"
            onClick={() => onInspectFile(report.criteriaFileId!, 1, 'visual')}
            className="text-xs font-medium text-[#684d5e] border-b border-[#63b4db] hover:text-[#15130f] shrink-0"
          >
            Editar criterios (.toml)
          </button>
        )}
      </div>

      {/* Temporal Order Control Banner when criterios_campana.toml was edited AFTER data ingestion */}
      {report.criteriaEditedAfterData && (
        <div className="border-2 border-[#a0523a] bg-[#ffffff] p-3.5 flex items-start gap-2.5 text-xs">
          <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold text-[#a0523a]">
              Orden temporal — criterio editado después de los datos (post-hoc)
            </div>
            <p className="text-[11px] text-[#15130f] leading-relaxed">
              <span className="font-mono">{report.criteriaFileName}</span> (v{report.criteriaVersion}, modificado el{' '}
              <span className="font-mono">
                {report.criteriaUpdatedAt ? new Date(report.criteriaUpdatedAt).toLocaleString('es-AR') : 'N/D'}
              </span>
              , SHA <span className="font-mono">{report.criteriaSha256?.slice(0, 12) ?? 'N/D'}</span>) es posterior al ingreso de{' '}
              <strong className="font-mono">{report.postHocAffectedFiles.length}</strong> archivo(s) de datos:{' '}
              <span className="font-mono">{report.postHocAffectedFiles.join(', ')}</span>. Esas filas quedan frenadas como evaluación post-hoc y no pueden emitirse como «Listo para MD» limpio.
            </p>
          </div>
        </div>
      )}

      {/* Collapsible Encargo Parameters Editor (I3, I4, Δ threshold) */}
      {showConfig && (
        <div className="bg-[#ffffff] border border-[#d8d5cc] p-4 space-y-3 text-xs">
          <div className="font-semibold text-[#15130f]">
            Parámetros del encargo (evaluados en I3, I4 y filtro Δ)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* I3: Catalytic residue */}
            <div className="space-y-1.5 border border-[#e2dfd5] bg-[#f3f1e8]/50 p-3">
              <div className="text-[11px] font-semibold text-[#15130f]">
                I3 · Residuo catalítico (ej. CYS145.SG / CYS111.SG)
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                <div>
                  <label className="block text-[10px] text-[#6a665e]">Residuo</label>
                  <input
                    type="text"
                    value={catResName}
                    onChange={(e) => setCatResName(e.target.value)}
                    placeholder="CYS"
                    className="w-full bg-[#ffffff] border border-[#e2dfd5] px-1.5 py-1 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#6a665e]">N.º</label>
                  <input
                    type="number"
                    value={catResSeq}
                    onChange={(e) => setCatResSeq(e.target.value)}
                    placeholder="145"
                    className="w-full bg-[#ffffff] border border-[#e2dfd5] px-1.5 py-1 font-mono text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#6a665e]">Cadena</label>
                  <input
                    type="text"
                    value={catChain}
                    onChange={(e) => setCatChain(e.target.value)}
                    placeholder="A"
                    className="w-full bg-[#ffffff] border border-[#e2dfd5] px-1.5 py-1 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#6a665e]">Átomo</label>
                  <input
                    type="text"
                    value={catAtom}
                    onChange={(e) => setCatAtom(e.target.value)}
                    placeholder="SG"
                    className="w-full bg-[#ffffff] border border-[#e2dfd5] px-1.5 py-1 font-mono text-xs"
                  />
                </div>
              </div>
            </div>

            {/* I4: Positive control */}
            <div className="space-y-1.5 border border-[#e2dfd5] bg-[#f3f1e8]/50 p-3">
              <div className="text-[11px] font-semibold text-[#15130f]">
                I4 · Actividad del control positivo (Kᵢ = exp(ΔG/RT))
              </div>
              <select
                value={pcDlgId}
                onChange={(e) => setPcDlgId(e.target.value)}
                className="w-full bg-[#ffffff] border border-[#e2dfd5] px-2 py-1 font-mono text-[11px]"
              >
                <option value="">— Elegir .dlg de redocking —</option>
                {dlgFiles.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-4 gap-1.5">
                <select
                  value={pcType}
                  onChange={(e) => setPcType(e.target.value as 'IC50' | 'Ki' | 'Kd')}
                  className="bg-[#ffffff] border border-[#e2dfd5] px-1.5 py-1 font-mono text-xs"
                >
                  <option value="IC50">IC₅₀</option>
                  <option value="Ki">Kᵢ</option>
                  <option value="Kd">Kd</option>
                </select>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={pcValue}
                  onChange={(e) => setPcValue(e.target.value)}
                  placeholder="2.8"
                  className="bg-[#ffffff] border border-[#e2dfd5] px-1.5 py-1 font-mono text-xs tabular-nums"
                />
                <select
                  value={pcUnit}
                  onChange={(e) => setPcUnit(e.target.value as 'nM' | 'uM' | 'mM' | 'M')}
                  className="bg-[#ffffff] border border-[#e2dfd5] px-1.5 py-1 font-mono text-xs"
                >
                  <option value="nM">nM</option>
                  <option value="uM">µM</option>
                  <option value="mM">mM</option>
                  <option value="M">M</option>
                </select>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={pcRmsd}
                  onChange={(e) => setPcRmsd(e.target.value)}
                  placeholder="RMSD"
                  title="RMSD cristalográfico (Å)"
                  className="bg-[#ffffff] border border-[#e2dfd5] px-1.5 py-1 font-mono text-xs tabular-nums"
                />
              </div>
            </div>

            {/* Δ threshold */}
            <div className="space-y-1.5 border border-[#e2dfd5] bg-[#f3f1e8]/50 p-3 flex flex-col justify-between">
              <div>
                <div className="text-[11px] font-semibold text-[#15130f]">
                  Umbral Δ (real − nulo) para pasar a MD
                </div>
                <p className="text-[10.5px] text-[#6a665e] mt-0.5">
                  Un compuesto supera el filtro sólo si Δ ≤ umbral (ej. −1,00 kcal/mol).
                </p>
              </div>
              <div className="flex items-center gap-2 mt-1">
                <input
                  type="number"
                  step="0.1"
                  value={deltaThresholdInput}
                  onChange={(e) => setDeltaThresholdInput(e.target.value)}
                  className="w-28 bg-[#ffffff] border border-[#e2dfd5] px-2 py-1 font-mono text-xs tabular-nums"
                />
                <span className="text-[11px] font-mono text-[#6a665e]">kcal/mol</span>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowConfig(false)}
              className="px-3 py-1.5 text-xs text-[#6a665e] hover:text-[#15130f]"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSaveEncargo}
              className="px-3.5 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c]"
            >
              Aplicar al encargo
            </button>
          </div>
        </div>
      )}

      {/* Campaign-level Interlock Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
        <div className="bg-[#ffffff] border border-[#e2dfd5] p-3">
          <div className="text-[11px] text-[#6a665e]">I6 · Spearman ρ(ΔG, HA)</div>
          <div
            className={`text-sm font-mono font-semibold tabular-nums mt-0.5 ${
              report.sizeBiasAlert ? 'text-[#a0523a]' : 'text-[#15130f]'
            }`}
          >
            {report.spearmanRhoSize !== null
              ? report.spearmanRhoSize.toFixed(3)
              : `N = ${report.rows.length} (< 3)`}
          </div>
          <div className="text-[10.5px] text-[#6a665e] mt-0.5">
            {report.spearmanRhoSize !== null
              ? report.sizeBiasAlert
                ? `|ρ| > ${report.criteria.scoring.rho_tamano_alerta} — ordenar por LE`
                : `|ρ| ≤ ${report.criteria.scoring.rho_tamano_alerta} — sin dominio de tamaño`
              : 'Requiere ≥ 3 ligandos'}
          </div>
        </div>

        <div className="bg-[#ffffff] border border-[#e2dfd5] p-3">
          <div className="text-[11px] text-[#6a665e]">I3 · Residuo catalítico</div>
          <div className="text-sm font-mono font-semibold text-[#15130f] mt-0.5">
            {report.catalyticResidueLabel ?? 'No declarado'}
          </div>
          <div className="text-[10.5px] text-[#6a665e] mt-0.5">
            Corte d = ‖c − r‖ ≤ {report.criteria.sitio.distancia_maxima_catalitico.toFixed(1)} Å ·{' '}
            <button
              type="button"
              onClick={() => setShowConfig(true)}
              className="text-[#684d5e] hover:underline"
            >
              editar
            </button>
          </div>
        </div>

        <div className="bg-[#ffffff] border border-[#e2dfd5] p-3">
          <div className="text-[11px] text-[#6a665e]">I4 · Control positivo</div>
          <div
            className={`text-sm font-mono font-semibold mt-0.5 ${
              report.positiveControlStatus === 'falla'
                ? 'text-[#a0523a]'
                : report.positiveControlStatus === 'pasa'
                ? 'text-[#684d5e]'
                : 'text-[#6a665e]'
            }`}
          >
            {report.positiveControlStatus === 'pasa'
              ? `Coherente (${report.positiveControlEval?.estimatedKiFormatted})`
              : report.positiveControlStatus === 'falla'
              ? `Incoherente (~${Math.round(report.positiveControlEval?.foldFactor ?? 0)}×)`
              : 'No evaluable'}
          </div>
          <div className="text-[10.5px] text-[#6a665e] mt-0.5 truncate" title={report.positiveControlSummary}>
            {report.positiveControlStatus === 'no_evaluable' ? (
              <button
                type="button"
                onClick={() => setShowConfig(true)}
                className="text-[#684d5e] hover:underline"
              >
                Declarar actividad del control positivo
              </button>
            ) : (
              report.positiveControlSummary
            )}
          </div>
        </div>

        <div className="bg-[#ffffff] border border-[#e2dfd5] p-3">
          <div className="text-[11px] text-[#6a665e]">Decisiones (umbral Δ ≤ {report.mdDeltaThreshold.toFixed(2)})</div>
          <div className="text-sm font-mono font-semibold tabular-nums mt-0.5 flex items-center gap-2">
            <span className="text-[#684d5e]">{report.readyCount} MD</span>
            <span className="text-[#d8d5cc]">·</span>
            <span className="text-[#a0523a]">{report.blockedCount} frenado</span>
            <span className="text-[#d8d5cc]">·</span>
            <span className="text-[#6a665e]">{report.nonEvaluableCount} N/E</span>
          </div>
          <div className="text-[10.5px] text-[#6a665e] mt-0.5">
            {report.rows.length} ligando(s) evaluado(s)
          </div>
        </div>
      </div>

      {/* I6 Size bias warning banner ABOVE the table when |ρ| > 0.5 */}
      {report.sizeBiasAlert && report.spearmanRhoSize !== null && (
        <div className="border-2 border-[#a0523a] bg-[#ffffff] p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 flex-1 min-w-[240px]">
            <AlertTriangle className="w-4 h-4 text-[#a0523a] shrink-0 mt-0.5" />
            <div className="text-xs text-[#15130f]">
              <div className="font-semibold text-[#a0523a]">
                I6 — el ranking está dominado por el tamaño; ordenar por LE
              </div>
              <p className="text-[11px] text-[#6a665e] mt-0.5">
                Spearman ρ(ΔG, HA) ={' '}
                <strong className="font-mono text-[#15130f]">{report.spearmanRhoSize.toFixed(3)}</strong> (|ρ| &gt; {report.criteria.scoring.rho_tamano_alerta}).
                Compará por Eficiencia de Ligando (LE = ΔG / HA) para no premiar moléculas grandes por suma aditiva de contactos.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSortBy(sortBy === 'le' ? 'deltaG' : 'le')}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] shrink-0"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            {sortBy === 'le' ? 'Ordenado por LE (ver por ΔG)' : 'Ordenar por LE'}
          </button>
        </div>
      )}

      {/* Sort & action bar above the 9-column decision table */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-[#6a665e] text-[11px]">Orden de tabla:</span>
          <button
            type="button"
            onClick={() => setSortBy('deltaG')}
            className={`px-2.5 py-1 text-xs border transition-colors ${
              sortBy === 'deltaG'
                ? 'bg-[#684d5e] text-white border-[#684d5e]'
                : 'bg-[#ffffff] text-[#6a665e] border-[#e2dfd5] hover:text-[#15130f]'
            }`}
          >
            ΔG cluster
          </button>
          <button
            type="button"
            onClick={() => setSortBy('le')}
            className={`px-2.5 py-1 text-xs border transition-colors ${
              sortBy === 'le'
                ? 'bg-[#684d5e] text-white border-[#684d5e]'
                : 'bg-[#ffffff] text-[#6a665e] border-[#e2dfd5] hover:text-[#15130f]'
            }`}
          >
            LE (ΔG / HA)
          </button>
        </div>

        {onRunNullControl && report.rows.some((r) => r.nullDeltaG === null) && (
          <button
            type="button"
            onClick={onRunNullControl}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs border border-[#a0523a] bg-[#ffffff] text-[#a0523a] hover:bg-[#f3f1e8]"
          >
            <Play className="w-3 h-3" />
            Correr control nulo faltante
          </button>
        )}
      </div>

      {/* The 9-column «Selección para MD» table */}
      {sortedRows.length === 0 ? (
        <div className="bg-[#ffffff] border border-[#e2dfd5] p-8 text-center text-xs text-[#6a665e]">
          Todavía no hay archivos <span className="font-mono">.dlg</span> de sitio activo en esta campaña para evaluar la selección a MD.
        </div>
      ) : (
        <div className="bg-[#ffffff] border border-[#e2dfd5] overflow-x-auto">
          <table className="w-full text-xs border-collapse text-left">
            <thead>
              <tr className="bg-[#f3f1e8] border-b border-[#e2dfd5] text-[11px] text-[#6a665e]">
                <th className="px-2 py-2.5 w-7" aria-label="Detalle" />
                <th className="px-3 py-2.5 font-medium">Ligando</th>
                <th className="px-3 py-2.5 font-medium text-right whitespace-nowrap">ΔG cluster</th>
                <th className="px-3 py-2.5 font-medium text-right whitespace-nowrap">% del cluster</th>
                <th className="px-3 py-2.5 font-medium text-right">HA</th>
                <th className="px-3 py-2.5 font-medium text-right whitespace-nowrap">LE (ΔG/HA)</th>
                <th className="px-3 py-2.5 font-medium text-right whitespace-nowrap">ΔG nulo</th>
                <th className="px-3 py-2.5 font-medium text-right whitespace-nowrap">Δ (real − nulo)</th>
                <th className="px-3 py-2.5 font-medium whitespace-nowrap">Protonación</th>
                <th className="px-3 py-2.5 font-medium min-w-[260px]">Veredicto</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e2dfd5]">
              {sortedRows.map((row) => {
                const isExpanded = expandedRowId === row.fileId;
                return (
                  <React.Fragment key={row.fileId}>
                    <tr className="hover:bg-[#f3f1e8]/60 align-top">
                      <td className="px-2 py-2.5 text-[#6a665e]">
                        <button
                          type="button"
                          onClick={() => setExpandedRowId(isExpanded ? null : row.fileId)}
                          className="p-0.5 hover:text-[#15130f]"
                          title="Ver los 9 controles y hashes de esta fila"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </td>
                      {/* Col 1: Ligando */}
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() => onInspectFile(row.fileId, row.activeDlgLineNumber, 'visual')}
                          className="font-mono text-[#15130f] hover:text-[#684d5e] hover:underline text-left break-all"
                        >
                          {row.ligandName}
                        </button>
                        <div className="text-[10px] font-mono text-[#6a665e] mt-0.5">
                          SHA {row.activeDlgSha256.slice(0, 8)} · C{row.clusterRank}
                        </div>
                      </td>
                      {/* Col 2: ΔG cluster */}
                      <td className="px-3 py-2.5 font-mono tabular-nums text-right text-[#15130f] whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onInspectFile(row.fileId, row.activeDlgLineNumber, 'source')}
                          className="border-b border-[#63b4db] hover:text-[#684d5e]"
                          title={`Ir a línea L${row.activeDlgLineNumber}`}
                        >
                          {row.deltaG.toFixed(2)}
                        </button>
                      </td>
                      {/* Col 3: % del cluster */}
                      <td className="px-3 py-2.5 font-mono tabular-nums text-right whitespace-nowrap">
                        <span className={row.meetsMinPopulation ? 'text-[#15130f]' : 'text-[#a0523a] font-semibold'}>
                          {row.clusterPopPct.toFixed(1)}%
                        </span>
                        <div className="text-[10px] text-[#6a665e]">
                          {row.clusterSize}/{row.totalPoses}
                        </div>
                      </td>
                      {/* Col 4: HA */}
                      <td className="px-3 py-2.5 font-mono tabular-nums text-right text-[#15130f]">
                        {row.heavyAtoms || '—'}
                      </td>
                      {/* Col 5: LE (= ΔG / HA) */}
                      <td className="px-3 py-2.5 font-mono tabular-nums text-right font-semibold text-[#15130f] whitespace-nowrap">
                        {row.le !== null ? row.le.toFixed(3) : '—'}
                      </td>
                      {/* Col 6: ΔG nulo */}
                      <td className="px-3 py-2.5 font-mono tabular-nums text-right whitespace-nowrap">
                        {row.nullDeltaG !== null ? (
                          <div>
                            <button
                              type="button"
                              onClick={() => row.nullDlgFileId && onInspectFile(row.nullDlgFileId, 1, 'visual')}
                              className={
                                row.nullConverged === false
                                  ? 'text-[#a0523a] border-b border-[#a0523a] hover:text-[#15130f]'
                                  : 'text-[#15130f] border-b border-[#63b4db] hover:text-[#684d5e]'
                              }
                            >
                              {row.nullDeltaG.toFixed(2)}
                            </button>
                            {row.nullClusterPopPct !== null && (
                              <div
                                className={`text-[10px] ${
                                  row.nullConverged === false ? 'text-[#a0523a]' : 'text-[#6a665e]'
                                }`}
                              >
                                {row.nullClusterPopPct.toFixed(1)}%{row.nullConverged === false ? ` (<${(report.criteria.pose.poblacion_minima * 100).toFixed(0)}%)` : ''}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[#6a665e]">—</span>
                        )}
                      </td>
                      {/* Col 7: Δ (real - nulo) */}
                      <td className="px-3 py-2.5 font-mono tabular-nums text-right whitespace-nowrap">
                        {row.deltaRealMinusNull !== null && row.nullConverged !== false ? (
                          <span
                            className={
                              row.deltaRealMinusNull <= report.mdDeltaThreshold
                                ? 'text-[#15130f] font-semibold'
                                : 'text-[#a0523a] font-semibold'
                            }
                          >
                            {row.deltaRealMinusNull > 0 ? '+' : ''}
                            {row.deltaRealMinusNull.toFixed(2)}
                          </span>
                        ) : row.deltaRealMinusNull !== null ? (
                          <span className="text-[#a0523a] line-through" title="Control nulo sin convergencia: no utilizable">
                            {row.deltaRealMinusNull.toFixed(2)}
                          </span>
                        ) : (
                          <span className="text-[#6a665e]">—</span>
                        )}
                      </td>
                      {/* Col 8: Protonación */}
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={
                            row.protonationStatus === 'no declarada'
                              ? 'text-[#a0523a] font-medium'
                              : row.protonationStatus === 'declarada'
                              ? 'text-[#15130f]'
                              : 'text-[#6a665e]'
                          }
                        >
                          {row.protonationStatus}
                        </span>
                        {row.protonationQTotal !== null && (
                          <div className="text-[10px] font-mono text-[#6a665e]">
                            q = {row.protonationQTotal.toFixed(2)}
                          </div>
                        )}
                      </td>
                      {/* Col 9: Veredicto */}
                      <td className="px-3 py-2.5 text-[11.5px]">{renderVerdictCell(row)}</td>
                    </tr>

                    {/* Expanded row audit breakdown */}
                    {isExpanded && (
                      <tr className="bg-[#f3f1e8]/55">
                        <td colSpan={10} className="px-4 py-3 border-t border-[#e2dfd5]">
                          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-[11px]">
                            <div className="lg:col-span-8 space-y-1.5">
                              <div className="font-semibold text-[#15130f] mb-1">
                                Controles evaluados en «{row.ligandName}»
                              </div>
                              {row.controls.map((c) => (
                                <div key={c.id} className="flex items-start gap-2">
                                  <span
                                    className={`font-mono font-semibold w-12 shrink-0 ${
                                      c.status === 'falla'
                                        ? 'text-[#a0523a]'
                                        : c.status === 'pasa'
                                        ? 'text-[#684d5e]'
                                        : 'text-[#6a665e]'
                                    }`}
                                  >
                                    {c.id}
                                  </span>
                                  <span
                                    className={`font-mono uppercase text-[10px] w-24 shrink-0 ${
                                      c.status === 'falla'
                                        ? 'text-[#a0523a] font-semibold'
                                        : c.status === 'pasa'
                                        ? 'text-[#684d5e]'
                                        : 'text-[#6a665e]'
                                    }`}
                                  >
                                    [{c.status === 'no_evaluable' ? 'no eval.' : c.status}]
                                  </span>
                                  <span className="text-[#15130f]">{c.detail}</span>
                                </div>
                              ))}
                            </div>

                            <div className="lg:col-span-4 space-y-1.5 border-t lg:border-t-0 lg:border-l border-[#e2dfd5] pt-2 lg:pt-0 lg:pl-4 font-mono">
                              <div className="font-sans font-semibold text-[#15130f]">
                                Procedencia SHA-256
                              </div>
                              <div className="text-[10.5px] text-[#6a665e] break-all">
                                <span className="text-[#15130f]">Activo:</span> {row.ligandName} · {row.activeDlgSha256.slice(0, 16)}…
                              </div>
                              {row.nullDlgName && row.nullDlgSha256 && (
                                <div className="text-[10.5px] text-[#6a665e] break-all">
                                  <span className="text-[#15130f]">Nulo:</span> {row.nullDlgName} · {row.nullDlgSha256.slice(0, 16)}…
                                </div>
                              )}
                              {row.pdbqtFileName && row.pdbqtSha256 && (
                                <div className="text-[10.5px] text-[#6a665e] break-all">
                                  <span className="text-[#15130f]">PDBQT:</span> {row.pdbqtFileName} · {row.pdbqtSha256.slice(0, 16)}…
                                </div>
                              )}
                              <div className="text-[10.5px] text-[#6a665e] break-all">
                                <span className="text-[#15130f]">Criterios:</span> {report.criteriaFileName} v{report.criteriaVersion} ·{' '}
                                {report.criteriaSha256 ? `${report.criteriaSha256.slice(0, 16)}…` : 'predeterminado'}
                              </div>
                              <div className="text-[10.5px] text-[#6a665e]">
                                <span className="text-[#15130f]">Ingreso datos:</span>{' '}
                                {new Date(row.dataIngestedAt).toLocaleString('es-AR')}
                              </div>
                              {row.criteriaUpdatedAt && (
                                <div
                                  className={`text-[10.5px] ${
                                    row.criteriaEditedAfterData ? 'text-[#a0523a] font-semibold' : 'text-[#6a665e]'
                                  }`}
                                >
                                  <span className={row.criteriaEditedAfterData ? 'text-[#a0523a]' : 'text-[#15130f]'}>
                                    Fecha criterios:
                                  </span>{' '}
                                  {new Date(row.criteriaUpdatedAt).toLocaleString('es-AR')}
                                  {row.criteriaEditedAfterData ? ' (post-hoc)' : ' (predeclarado)'}
                                </div>
                              )}
                              {row.stericClash?.hasClash && (
                                <div className="mt-2 p-2 bg-[#ffffff] border border-[#a0523a] text-[#a0523a] font-sans">
                                  <div className="font-semibold flex items-center gap-1">
                                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                                    I9: {row.stericClash.clashCount} choques &lt; {report.criteria.geometria.distancia_minima_pesados.toFixed(2)} Å
                                  </div>
                                  <div className="text-[10.5px] font-mono mt-0.5">
                                    {row.stericClash.clashes
                                      .slice(0, 3)
                                      .map((cl) => `${cl.ligandAtom}–${cl.receptorResidue}.${cl.receptorAtom} (${cl.distance.toFixed(2)} Å)`)
                                      .join(', ')}
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
};
