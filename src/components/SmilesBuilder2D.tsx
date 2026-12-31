import React, { useMemo, useState } from 'react';
import { validateAndDepictSmiles } from '../lib/chemistry';
import { Check, AlertTriangle, Plus } from 'lucide-react';

interface SmilesBuilder2DProps {
  initialSmiles?: string;
  initialName?: string;
  onSave?: (name: string, smiles: string) => void;
  readOnly?: boolean;
}

const MEDICINAL_TEMPLATES: Array<{ label: string; smiles: string; note: string }> = [
  {
    label: 'Quinolina-carboxamida',
    smiles: 'O=C(Nc1ccc(F)cc1)c1ccnc2ccccc12',
    note: 'Andamiaje aromático con una amida y un flúor',
  },
  {
    label: 'Quinolina-carboxamida con extensión hidroxiamida',
    smiles: 'O=C(Nc1ccc(F)c(NC(=O)CCO)c1)c1ccnc2ccccc12',
    note: 'Suma un dador y un aceptor de puente de hidrógeno',
  },
  {
    label: 'Pirrolidona-peptidomimético',
    smiles: 'O=C1CCNC1CC(NC(=O)c1ccnc2ccccc12)C(=O)NC(C)C',
    note: 'Cadena peptidomimética con lactama',
  },
  {
    label: 'Bencimidazol-sulfonamida',
    smiles: 'CS(=O)(=O)Nc1ccc(-c2nc3ccccc3[nH]2)cc1',
    note: 'Andamiaje polar alternativo',
  },
];

const QUICK_GROUPS: Array<{ label: string; transform: (s: string) => string }> = [
  { label: '+ –OH fenólico', transform: (s) => (s.includes('c1)') ? s.replace('c1)', 'c(O)1)') : `${s}O`) },
  { label: '+ –F', transform: (s) => (s.endsWith('cc1') ? s.replace(/cc1$/, 'c(F)c1') : `${s}F`) },
  { label: '+ –C(=O)NH2', transform: (s) => `${s}C(=O)N` },
  { label: '+ cadena propilo', transform: (s) => `${s}CCC` },
];

export const SmilesBuilder2D: React.FC<SmilesBuilder2DProps> = ({
  initialSmiles = 'O=C(Nc1ccc(F)cc1)c1ccnc2ccccc12',
  initialName = 'ligando_disenado',
  onSave,
  readOnly = false,
}) => {
  const [smiles, setSmiles] = useState(initialSmiles);
  const [name, setName] = useState(initialName);

  const depicted = useMemo(() => validateAndDepictSmiles(smiles), [smiles]);

  return (
    <div className="space-y-4">
      {!readOnly && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-[#6a665e] mb-1">Nombre del archivo (.smi)</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-3 py-2 text-xs font-mono text-[#15130f] focus:outline-none focus:border-[#684d5e]"
              placeholder="ligando_analogo_1"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs text-[#6a665e] mb-1">Notación SMILES (edición en vivo)</label>
            <input
              type="text"
              value={smiles}
              onChange={(e) => setSmiles(e.target.value)}
              className="w-full bg-[#f3f1e8] border border-[#e2dfd5] px-3 py-2 text-xs font-mono text-[#15130f] focus:outline-none focus:border-[#684d5e]"
              placeholder="Pegá o editá un SMILES..."
            />
          </div>
        </div>
      )}

      {!readOnly && (
        <div className="space-y-2">
          <div className="text-[11px] text-[#6a665e]">Plantillas de química medicinal y sustituyentes rápidos</div>
          <div className="flex flex-wrap gap-1.5">
            {MEDICINAL_TEMPLATES.map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                onClick={() => setSmiles(tpl.smiles)}
                className="px-2.5 py-1 text-[11px] bg-[#ffffff] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] hover:text-[#684d5e] transition-colors"
                title={tpl.note}
              >
                {tpl.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_GROUPS.map((g) => (
              <button
                key={g.label}
                type="button"
                onClick={() => setSmiles((prev) => g.transform(prev))}
                className="px-2 py-0.5 text-[11px] font-mono bg-[#f3f1e8] border border-[#e2dfd5] text-[#6a665e] hover:text-[#684d5e] hover:border-[#684d5e] transition-colors"
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 2D Depiction Canvas */}
      <div className="border border-[#e2dfd5] bg-[#ffffff] p-4 flex flex-col items-center justify-center min-h-[220px]">
        {depicted.valid ? (
          <>
            <div
              className="mol-svg-light w-full flex items-center justify-center"
              dangerouslySetInnerHTML={{ __html: depicted.svg }}
            />
            <div className="mt-3 pt-2.5 w-full border-t border-[#e2dfd5] flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#6a665e] tabular-nums">
              <div className="flex items-center gap-2 text-[#15130f]">
                <Check className="w-3.5 h-3.5 text-[#63b4db]" />
                <span>Estructura válida</span>
                <span className="text-[#d8d5cc]">·</span>
                <span className="text-[#15130f] font-medium">{depicted.formula}</span>
                <span className="text-[#d8d5cc]">·</span>
                <span className="text-[#6a665e]">{depicted.heavyAtoms} átomos pesados</span>
              </div>
              <span className="truncate max-w-[320px] text-[#6a665e]" title={depicted.canonicalSmiles}>
                {depicted.canonicalSmiles}
              </span>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 text-xs text-[#a0523a]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{depicted.error || 'SMILES no reconocido por OpenChemLib.'}</span>
          </div>
        )}
      </div>

      {!readOnly && onSave && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={!depicted.valid}
            onClick={() => onSave(name.trim() || 'ligando_nuevo', depicted.canonicalSmiles)}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Guardar .smi en el árbol de archivos
          </button>
        </div>
      )}
    </div>
  );
};
