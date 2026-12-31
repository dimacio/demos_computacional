import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as $3DmolModule from '3dmol';
import type { GLModel, GLViewer } from '3dmol';
import { Atom3D } from '../types/workspace';
import { RotateCcw, Maximize2 } from 'lucide-react';

const $3Dmol = (($3DmolModule as unknown as { default?: typeof $3DmolModule }).default ??
  $3DmolModule) as typeof $3DmolModule;

/** Molécula a mostrar: átomos ya parseados y, si está, su texto original. */
export interface Ligand3D {
  label: string;
  atoms: Atom3D[];
  rawText?: string;
  format?: 'pdb' | 'sdf' | 'mol2';
}

interface Molecular3DViewerProps {
  ligand: Ligand3D;
}

// Element colors calibrated for crisp legibility on warm paper (#f3f1e8)
const LIGAND_ELEMENT_COLORS: Record<string, string> = {
  C: '#3a3630',
  N: '#2b5cb8',
  O: '#c9332b',
  S: '#c4961a',
  F: '#2e9e5b',
  Cl: '#1e8744',
  CL: '#1e8744',
  Br: '#8c2f23',
  BR: '#8c2f23',
  I: '#70328a',
  P: '#d46f1c',
  H: '#d8d5cc',
};

/**
 * Fix 3Dmol.js 3.0.0 WebGL INVALID_OPERATION spam:
 * SpritePlugin.render() calls gl.enableVertexAttribArray() directly without updating
 * WebGLRenderer._enabledAttributes or disabling the attributes afterward. Subsequent
 * drawArrays/drawElements calls (and viewer.clear buffer teardown) then trigger
 * "no buffer is bound to enabled attribute" on every frame.
 */
function install3DmolWebGLGuard(viewer: GLViewer): void {
  const vAny = viewer as unknown as {
    renderer?: {
      _gl?: WebGLRenderingContext;
      context?: WebGLRenderingContext;
      _enabledAttributes?: Record<number, number>;
      _currentGeometryGroupHash?: number;
      disableAttributes?: () => void;
      sprites?: {
        render?: (...args: unknown[]) => unknown;
      };
    };
    clear?: (...args: unknown[]) => unknown;
    __webglGuardInstalled?: boolean;
  };
  if (vAny.__webglGuardInstalled) return;
  vAny.__webglGuardInstalled = true;

  const renderer = vAny.renderer;
  const gl = renderer?._gl ?? renderer?.context ?? null;
  if (!renderer || !gl) return;

  const maxAttribs = Math.min(
    Math.max(8, Number(gl.getParameter(gl.MAX_VERTEX_ATTRIBS)) || 8),
    16
  );

  const disableAllVertexAttribs = () => {
    try {
      for (let i = 0; i < maxAttribs; i++) {
        gl.disableVertexAttribArray(i);
      }
      if (renderer._enabledAttributes) {
        for (const key of Object.keys(renderer._enabledAttributes)) {
          renderer._enabledAttributes[Number(key)] = 0;
        }
      }
      renderer._currentGeometryGroupHash = -1;
    } catch {
      // Ignore if context is already lost
    }
  };

  if (typeof renderer.disableAttributes === 'function') {
    const origDisable = renderer.disableAttributes.bind(renderer);
    renderer.disableAttributes = () => {
      origDisable();
      disableAllVertexAttribs();
    };
  }

  if (renderer.sprites && typeof renderer.sprites.render === 'function') {
    const origSpriteRender = renderer.sprites.render.bind(renderer.sprites);
    renderer.sprites.render = (...args: unknown[]) => {
      const res = origSpriteRender(...args);
      disableAllVertexAttribs();
      return res;
    };
  }

  if (typeof vAny.clear === 'function') {
    const origClear = vAny.clear.bind(viewer);
    vAny.clear = (...args: unknown[]) => {
      disableAllVertexAttribs();
      return origClear(...args);
    };
  }
}

function formatPdbAtomName(name: string, element: string): string {
  const clean = (name || element || 'C').trim().slice(0, 4);
  if (clean.length === 4) return clean;
  if (element.length === 2) return clean.padEnd(4, ' ');
  return ` ${clean}`.padEnd(4, ' ');
}

function atomsToPdbString(atoms: Atom3D[]): string {
  const lines: string[] = [];
  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i];
    const serial = String((i + 1) % 100000).padStart(5, ' ');
    const elem = (a.element || 'C').trim().slice(0, 2);
    const atomName = formatPdbAtomName(a.name || elem, elem);
    const resName = (a.resName || 'LIG').trim().slice(0, 3).padStart(3, ' ');
    const chain = (a.chain || 'L').trim().slice(0, 1) || 'L';
    const resSeq = String((a.resSeq || 1) % 10000).padStart(4, ' ');
    const x = a.x.toFixed(3).padStart(8, ' ');
    const y = a.y.toFixed(3).padStart(8, ' ');
    const z = a.z.toFixed(3).padStart(8, ' ');
    const elemCol = elem.padStart(2, ' ');
    lines.push(
      `HETATM${serial} ${atomName} ${resName} ${chain}${resSeq}    ${x}${y}${z}  1.00 20.00          ${elemCol}`
    );
  }
  lines.push('END');
  return lines.join('\n') + '\n';
}

function computeSceneSpan(atoms: Atom3D[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const a of atoms) {
    if (a.x < minX) minX = a.x;
    if (a.x > maxX) maxX = a.x;
    if (a.y < minY) minY = a.y;
    if (a.y > maxY) maxY = a.y;
    if (a.z < minZ) minZ = a.z;
    if (a.z > maxZ) maxZ = a.z;
  }

  if (!Number.isFinite(minX)) return 30;
  return Math.max(30, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ));
}

/** Visor 3D de una molécula sola (confórmero o geometría minimizada). */
export const Molecular3DViewer: React.FC<Molecular3DViewerProps> = ({ ligand }) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<GLViewer | null>(null);
  const modelRef = useRef<GLModel | null>(null);
  const lastDatasetKeyRef = useRef<string>('');
  const [showHydrogens, setShowHydrogens] = useState(true);

  const hasAtoms = ligand.atoms.length > 0 || Boolean(ligand.rawText);
  const span = useMemo(() => computeSceneSpan(ligand.atoms), [ligand.atoms]);

  const resetCamera = useCallback(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (modelRef.current) {
      viewer.zoomTo({ model: modelRef.current }, 0);
    } else {
      viewer.zoomTo({}, 0);
    }
    viewer.zoom(0.85, 0);
    viewer.render();
  }, []);

  // Initialize persistent 3Dmol GLViewer instance once per mount
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const viewer = $3Dmol.createViewer(container, {
      backgroundColor: '#f3f1e8',
      antialias: true,
    });
    install3DmolWebGLGuard(viewer);
    viewer.setZoomLimits(1.5, 900);
    viewer.setSlab(-320, 320);
    viewerRef.current = viewer;

    // Capture-phase wheel zoom handler: replaces 3Dmol 3.0's buggy wheelDelta*600/(wheelDelta+600)
    // formula which flips sign and bounces back when zooming out rapidly on trackpads/mice.
    const handleWheel = (ev: WheelEvent) => {
      const v = viewerRef.current;
      if (!v) return;
      ev.preventDefault();
      ev.stopPropagation();
      const rawDelta =
        ev.deltaMode === 1 ? ev.deltaY * 18 : ev.deltaMode === 2 ? ev.deltaY * 320 : ev.deltaY;
      const clamped = Math.max(-180, Math.min(180, rawDelta));
      const factor = Math.exp(-clamped * 0.0022);
      v.zoom(factor, 0);
      v.render();
    };
    container.addEventListener('wheel', handleWheel, { passive: false, capture: true });

    const resizeObserver = new ResizeObserver(() => {
      if (!viewerRef.current) return;
      viewerRef.current.resize();
      viewerRef.current.render();
    });
    resizeObserver.observe(container);

    return () => {
      container.removeEventListener('wheel', handleWheel, true);
      resizeObserver.disconnect();
      if (viewerRef.current) {
        try {
          viewerRef.current.destroy();
        } catch {
          // Ignore teardown errors if WebGL context already lost
        }
        viewerRef.current = null;
      }
      modelRef.current = null;
    };
  }, []);

  // Populate the molecular model and its style
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    const datasetKey = [ligand.label, ligand.atoms.length, ligand.rawText?.length ?? 0].join('|');
    const datasetChanged = lastDatasetKeyRef.current !== datasetKey;
    const savedView = !datasetChanged && lastDatasetKeyRef.current ? viewer.getView() : null;
    lastDatasetKeyRef.current = datasetKey;

    viewer.clear();
    viewer.setBackgroundColor('#f3f1e8', 1);
    viewer.setZoomLimits(1.5, Math.max(450, span * 7));
    const slabExtent = Math.max(220, span * 3.5);
    viewer.setSlab(-slabExtent, slabExtent);

    const modelData =
      ligand.rawText && ligand.format
        ? ligand.rawText
        : ligand.atoms.length > 0
        ? atomsToPdbString(ligand.atoms)
        : '';

    if (modelData) {
      const format = ligand.rawText && ligand.format ? ligand.format : 'pdb';
      const model = viewer.addModel(modelData, format);
      modelRef.current = model;
      model.setStyle(
        {},
        {
          stick: {
            radius: 0.22,
            colorscheme: { prop: 'elem', map: LIGAND_ELEMENT_COLORS },
            showNonBonded: true,
          },
        }
      );
      if (!showHydrogens) {
        model.setStyle({ elem: 'H' }, {});
      }
    } else {
      modelRef.current = null;
    }

    if (savedView) {
      viewer.setView(savedView);
      viewer.render();
    } else {
      resetCamera();
    }
  }, [ligand, span, showHydrogens, resetCamera]);

  return (
    <div className="relative h-full w-full min-h-[360px] bg-[#f3f1e8] overflow-hidden select-none">
      {/* Dedicated isolated 3Dmol.js WebGL canvas mount */}
      <div ref={mountRef} className="relative h-full w-full cursor-grab active:cursor-grabbing" />

      <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-wrap items-center gap-x-4 gap-y-1 bg-[#ffffff]/95 border border-[#e2dfd5] px-3 py-1.5 text-[11px] font-mono text-[#15130f]">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 bg-[#3a3630]" />
          {hasAtoms ? `${ligand.label} (CPK)` : 'Sin átomos legibles'}
        </span>
      </div>

      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 max-w-[96%]">
        <div className="flex flex-wrap items-center justify-center gap-2 bg-[#ffffff]/95 border border-[#e2dfd5] px-3 py-2 text-xs">
          <button
            type="button"
            onClick={resetCamera}
            className="px-2 py-1 text-[11px] text-[#6a665e] hover:text-[#15130f] hover:bg-[#f3f1e8] transition-colors whitespace-nowrap"
          >
            <Maximize2 className="inline w-3 h-3 mr-1" />
            Encuadrar molécula
          </button>
          <button
            type="button"
            onClick={resetCamera}
            className="p-1 text-[#6a665e] hover:text-[#15130f] transition-colors"
            title="Reiniciar encuadre"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <label className="flex items-center gap-1 cursor-pointer text-[#15130f] text-[11px]">
            <input
              type="checkbox"
              checked={showHydrogens}
              onChange={(e) => setShowHydrogens(e.target.checked)}
              className="accent-[#684d5e]"
            />
            Hidrógenos
          </label>
        </div>
      </div>
    </div>
  );
};
