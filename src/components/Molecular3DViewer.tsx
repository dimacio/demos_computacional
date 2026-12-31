import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as $3DmolModule from '3dmol';
import type { GLModel, GLViewer } from '3dmol';
import {
  Atom3D,
  CatalyticResidueDeclaration,
  DockingBox,
  MolecularInteraction,
} from '../types/workspace';
import { ChevronDown, ChevronUp, Focus, Layers, Box, RotateCcw, Maximize2 } from 'lucide-react';

const $3Dmol = (($3DmolModule as unknown as { default?: typeof $3DmolModule }).default ??
  $3DmolModule) as typeof $3DmolModule;

export interface LigandPose3D {
  label: string;
  atoms: Atom3D[];
  rawText?: string;
  format?: 'pdb' | 'pdbqt' | 'sdf' | 'mol2';
  primary?: boolean;
}

export interface ReceptorHighlightRegion {
  kind: 'arm162' | 'catalytic';
  label: string;
  resi: number[];
}

interface Molecular3DViewerProps {
  receptorId?: string;
  receptorName?: string;
  receptorText?: string;
  receptorFormat?: 'pdb' | 'pdbqt';
  receptorAtoms: Atom3D[];
  ligandPoses: LigandPose3D[];
  interactions: MolecularInteraction[];
  boxes: DockingBox[];
  catalyticResidue?: CatalyticResidueDeclaration;
  initialMode?: 'site' | 'boxes' | 'ligand3d';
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

// Muted element colors for binding-site sidechains (visible, clearly secondary to ligand)
const SITE_ELEMENT_COLORS: Record<string, string> = {
  C: '#8c877c',
  N: '#4a7294',
  O: '#b86858',
  S: '#a68c46',
  P: '#b07b4a',
  H: '#d8d5cc',
};

const INTERACTION_COLORS: Record<string, string> = {
  hbond: '#63b4db',
  salt_bridge: '#a0523a',
  pi_stacking: '#684d5e',
  halogen: '#3b6e8c',
  hydrophobic: '#6a665e',
};

/**
 * Determine whether a receptor has the Mpro 162–167 target strand or another
 * declared catalytic region. Never hardcodes "Brazo 162–167" for unrelated PDBs (e.g. 7LBR PLpro).
 */
export function detectReceptorHighlightRegion(
  receptorText: string | undefined,
  receptorAtoms: Atom3D[],
  receptorName?: string,
  catalyticResidue?: CatalyticResidueDeclaration
): ReceptorHighlightRegion | null {
  if (receptorAtoms.length === 0) return null;

  // Check for true Mpro signature: Met162 / His163 / Glu166 present + Mpro metadata/filename or CYS145 catalytic
  const resNameBySeq = new Map<number, string>();
  for (const a of receptorAtoms) {
    if (!resNameBySeq.has(a.resSeq)) {
      resNameBySeq.set(a.resSeq, (a.resName || '').toUpperCase());
    }
  }

  const hasMproTriad =
    resNameBySeq.get(162) === 'MET' &&
    resNameBySeq.get(163) === 'HIS' &&
    resNameBySeq.get(166) === 'GLU';
  const mentionsMpro =
    /mpro|6lu7|162[-–]167|main protease/i.test(receptorName ?? '') ||
    /mpro|6lu7|162[-–]167|proteasa principal/i.test((receptorText ?? '').slice(0, 1200));

  if (hasMproTriad && (mentionsMpro || catalyticResidue?.resSeq === 145)) {
    return {
      kind: 'arm162',
      label: 'Brazo 162–167',
      resi: [162, 163, 164, 165, 166, 167],
    };
  }

  if (catalyticResidue && Number.isFinite(catalyticResidue.resSeq)) {
    const seq = catalyticResidue.resSeq;
    const foundResName = resNameBySeq.get(seq);
    const expectedName = (catalyticResidue.resName || '').toUpperCase();
    if (foundResName && (!expectedName || foundResName === expectedName)) {
      const windowResi = [seq - 2, seq - 1, seq, seq + 1, seq + 2].filter((r) =>
        resNameBySeq.has(r)
      );
      return {
        kind: 'catalytic',
        label: `Sitio ${foundResName}${seq}`,
        resi: windowResi.length > 0 ? windowResi : [seq],
      };
    }
  }

  return null;
}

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

function atomsToPdbString(atoms: Atom3D[], asHetatm: boolean): string {
  const lines: string[] = [];
  const recType = asHetatm ? 'HETATM' : 'ATOM  ';
  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i];
    const serial = String((i + 1) % 100000).padStart(5, ' ');
    const elem = (a.element || 'C').trim().slice(0, 2);
    const atomName = formatPdbAtomName(a.name || elem, elem);
    const resName = (a.resName || (asHetatm ? 'LIG' : 'UNK')).trim().slice(0, 3).padStart(3, ' ');
    const chain = (a.chain || (asHetatm ? 'L' : 'A')).trim().slice(0, 1) || 'A';
    const resSeq = String((a.resSeq || 1) % 10000).padStart(4, ' ');
    const x = a.x.toFixed(3).padStart(8, ' ');
    const y = a.y.toFixed(3).padStart(8, ' ');
    const z = a.z.toFixed(3).padStart(8, ' ');
    const elemCol = elem.padStart(2, ' ');
    lines.push(
      `${recType}${serial} ${atomName} ${resName} ${chain}${resSeq}    ${x}${y}${z}  1.00 20.00          ${elemCol}`
    );
  }
  lines.push('END');
  return lines.join('\n') + '\n';
}

function computeSceneSpan(receptorAtoms: Atom3D[], ligandPoses: LigandPose3D[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const visit = (list: Atom3D[]) => {
    for (const a of list) {
      if (a.x < minX) minX = a.x;
      if (a.x > maxX) maxX = a.x;
      if (a.y < minY) minY = a.y;
      if (a.y > maxY) maxY = a.y;
      if (a.z < minZ) minZ = a.z;
      if (a.z > maxZ) maxZ = a.z;
    }
  };
  visit(receptorAtoms);
  for (const p of ligandPoses) visit(p.atoms);

  if (!Number.isFinite(minX)) return 60;
  const dx = maxX - minX;
  const dy = maxY - minY;
  const dz = maxZ - minZ;
  return Math.max(30, Math.hypot(dx, dy, dz));
}

function computeBindingSiteResidues(
  receptorAtoms: Atom3D[],
  primaryLigandAtoms: Atom3D[],
  interactions: MolecularInteraction[],
  boxes: DockingBox[],
  highlightRegion: ReceptorHighlightRegion | null
): number[] {
  const resSet = new Set<number>();

  // 1. Always include residues participating in detected interactions
  for (const inter of interactions) {
    if (Number.isFinite(inter.residueSeq)) {
      resSet.add(inter.residueSeq);
    }
  }

  // 2. Include receptor residues with any heavy atom within 5.0 Å of the primary ligand
  if (primaryLigandAtoms.length > 0 && receptorAtoms.length > 0) {
    const cutoffSq = 5.0 * 5.0;
    for (const r of receptorAtoms) {
      if (r.element === 'H') continue;
      if (resSet.has(r.resSeq)) continue;
      for (const l of primaryLigandAtoms) {
        if (l.element === 'H') continue;
        const dx = r.x - l.x;
        const dy = r.y - l.y;
        const dz = r.z - l.z;
        if (dx * dx + dy * dy + dz * dz <= cutoffSq) {
          resSet.add(r.resSeq);
          break;
        }
      }
    }
  }

  // 3. Fallback when viewing receptor/boxes without a ligand: highlight residues near active box or catalytic region
  if (resSet.size === 0 && receptorAtoms.length > 0) {
    const uniqueRes = new Set(receptorAtoms.map((a) => a.resSeq));
    if (uniqueRes.size <= 35) {
      for (const r of uniqueRes) resSet.add(r);
    } else {
      const activeBox = boxes.find((b) => b.role === 'sitio_activo') || boxes[0];
      if (activeBox) {
        const [cx, cy, cz] = activeBox.center;
        const rSq = 7.0 * 7.0;
        for (const a of receptorAtoms) {
          const dx = a.x - cx;
          const dy = a.y - cy;
          const dz = a.z - cz;
          if (dx * dx + dy * dy + dz * dz <= rSq) {
            resSet.add(a.resSeq);
          }
        }
      }
      if (resSet.size === 0 && highlightRegion) {
        for (const r of highlightRegion.resi) resSet.add(r);
      }
    }
  }

  return Array.from(resSet).sort((a, b) => a - b);
}

function drawWireframeBox(viewer: GLViewer, box: DockingBox): void {
  const [cx, cy, cz] = box.center;
  const hx = box.size[0] / 2;
  const hy = box.size[1] / 2;
  const hz = box.size[2] / 2;
  const isNull = box.role === 'control_nulo';
  const color = isNull ? '#a0523a' : '#684d5e';

  const corners = [
    { x: cx - hx, y: cy - hy, z: cz - hz }, // 0
    { x: cx + hx, y: cy - hy, z: cz - hz }, // 1
    { x: cx + hx, y: cy + hy, z: cz - hz }, // 2
    { x: cx - hx, y: cy + hy, z: cz - hz }, // 3
    { x: cx - hx, y: cy - hy, z: cz + hz }, // 4
    { x: cx + hx, y: cy - hy, z: cz + hz }, // 5
    { x: cx + hx, y: cy + hy, z: cz + hz }, // 6
    { x: cx - hx, y: cy + hy, z: cz + hz }, // 7
  ];

  const edges: Array<[number, number]> = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  for (const [i, j] of edges) {
    viewer.addCylinder({
      start: corners[i],
      end: corners[j],
      radius: 0.085,
      color,
      fromCap: 1,
      toCap: 1,
      opacity: 0.9,
    });
  }

  viewer.addLabel(isNull ? 'Control nulo' : 'Sitio activo', {
    position: { x: cx, y: cy + hy + 0.9, z: cz },
    font: 'IBM Plex Mono, monospace',
    fontSize: 11,
    fontColor: color,
    backgroundColor: '#ffffff',
    backgroundOpacity: 0.94,
    borderColor: color,
    borderThickness: 1,
    padding: 3,
    inFront: true,
    alignment: 'bottomCenter',
  });
}

type CameraFocusMode = 'protein' | 'active' | 'region' | 'all_boxes' | 'ligand';

export const Molecular3DViewer: React.FC<Molecular3DViewerProps> = ({
  receptorId,
  receptorName,
  receptorText,
  receptorFormat = 'pdb',
  receptorAtoms,
  ligandPoses,
  interactions,
  boxes,
  catalyticResidue,
  initialMode = 'site',
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<GLViewer | null>(null);
  const modelsRef = useRef<{ recModel: GLModel | null; primaryLigModel: GLModel | null }>({
    recModel: null,
    primaryLigModel: null,
  });
  const lastDatasetKeyRef = useRef<string>('');
  const surfaceActiveRef = useRef<boolean>(false);

  const highlightRegion = useMemo(
    () =>
      detectReceptorHighlightRegion(receptorText, receptorAtoms, receptorName, catalyticResidue),
    [receptorText, receptorAtoms, receptorName, catalyticResidue]
  );

  const hasLigand = ligandPoses.length > 0 && ligandPoses[0].atoms.length > 0;
  const defaultFocusForMode: CameraFocusMode =
    initialMode === 'boxes'
      ? 'all_boxes'
      : initialMode === 'ligand3d'
      ? 'ligand'
      : hasLigand
      ? 'active'
      : 'protein';

  const [showReceptor, setShowReceptor] = useState(initialMode !== 'ligand3d');
  const [showRegionHighlight, setShowRegionHighlight] = useState(true);
  const [showSurface, setShowSurface] = useState(false);
  const [showWater, setShowWater] = useState(false);
  const [showInteractions, setShowInteractions] = useState(initialMode === 'site');
  const [showBoxes, setShowBoxes] = useState(initialMode === 'boxes');
  const [showAllPoses, setShowAllPoses] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [cameraFocus, setCameraFocus] = useState<CameraFocusMode>(defaultFocusForMode);

  useEffect(() => {
    if (initialMode === 'boxes') {
      setShowBoxes(true);
      setShowReceptor(true);
      setCameraFocus('all_boxes');
    } else if (initialMode === 'ligand3d') {
      setShowReceptor(false);
      setShowBoxes(false);
      setShowInteractions(false);
      setCameraFocus('ligand');
    } else {
      setShowReceptor(true);
      setShowInteractions(true);
      setCameraFocus(hasLigand ? 'active' : 'protein');
    }
  }, [initialMode, hasLigand]);

  const applyCameraFocus = useCallback(
    (mode: CameraFocusMode) => {
      const viewer = viewerRef.current;
      if (!viewer) return;
      const { recModel, primaryLigModel } = modelsRef.current;

      // IMPORTANT: Use synchronous duration=0 so zoomTo() and zoom() execute cleanly in sequence.
      // Calling zoom(..., 260) immediately after zoomTo(..., 260) in 3Dmol.js overwrites the animation
      // target with the stale pre-zoomTo position and cancels the reset!
      if (mode === 'protein') {
        if (recModel) {
          viewer.zoomTo({ model: recModel }, 0);
        } else {
          viewer.zoomTo({}, 0);
        }
        viewer.zoom(0.9, 0);
      } else if (mode === 'ligand' && primaryLigModel) {
        viewer.zoomTo({ model: primaryLigModel }, 0);
        viewer.zoom(0.85, 0);
      } else if (mode === 'region' && recModel && highlightRegion) {
        const regAtoms = recModel.selectedAtoms({ hetflag: false, resi: highlightRegion.resi });
        if (regAtoms.length > 0) {
          viewer.zoomTo({ model: recModel, hetflag: false, resi: highlightRegion.resi }, 0);
          viewer.zoom(0.82, 0);
        } else {
          viewer.zoomTo({ model: recModel }, 0);
          viewer.zoom(0.9, 0);
        }
      } else if (mode === 'all_boxes') {
        viewer.zoomTo({}, 0);
        viewer.zoom(0.86, 0);
      } else if (primaryLigModel) {
        viewer.zoomTo({ model: primaryLigModel }, 0);
        viewer.zoom(0.68, 0);
      } else if (recModel) {
        viewer.zoomTo({ model: recModel }, 0);
        viewer.zoom(0.9, 0);
      } else {
        viewer.zoomTo({}, 0);
      }
      viewer.render();
    },
    [highlightRegion]
  );

  // Initialize persistent 3Dmol GLViewer instance once per mount
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    // Force synchronous molecular surface computation so SES never fails silently on iframe blob workers
    const molExt = $3Dmol as unknown as { setSyncSurface?: (sync: boolean) => void };
    if (typeof molExt.setSyncSurface === 'function') {
      molExt.setSyncSurface(true);
    }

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
        ev.deltaMode === 1
          ? ev.deltaY * 18
          : ev.deltaMode === 2
          ? ev.deltaY * 320
          : ev.deltaY;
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
      modelsRef.current = { recModel: null, primaryLigModel: null };
    };
  }, []);

  // Populate molecular models, 3Dmol styles, interactions, boxes & contact-only labels
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    const recFingerprint = receptorText
      ? `${receptorText.length}:${receptorText.slice(0, 48)}:${receptorText.slice(-48)}`
      : String(receptorAtoms.length);

    const datasetKey = [
      initialMode,
      receptorId ?? '',
      receptorName ?? '',
      recFingerprint,
      ligandPoses[0]?.label ?? '',
      ligandPoses[0]?.atoms.length ?? 0,
      boxes.length,
    ].join('|');

    const datasetChanged = lastDatasetKeyRef.current !== datasetKey;
    const savedView = !datasetChanged && lastDatasetKeyRef.current ? viewer.getView() : null;
    lastDatasetKeyRef.current = datasetKey;

    viewer.clear();
    surfaceActiveRef.current = false;
    viewer.setBackgroundColor('#f3f1e8', 1);

    const span = computeSceneSpan(receptorAtoms, ligandPoses);
    viewer.setZoomLimits(1.5, Math.max(450, span * 7));
    const slabExtent = Math.max(220, span * 3.5);
    viewer.setSlab(-slabExtent, slabExtent);

    let recModel: GLModel | null = null;
    let primaryLigModel: GLModel | null = null;

    const primaryPose = ligandPoses[0];
    const primaryLigandAtoms = primaryPose?.atoms ?? [];

    // 1. RECEPTOR MODEL (native PDB / PDBQT parsed directly by 3Dmol.js)
    const effectiveReceptorText =
      receptorText && receptorText.trim().length > 0
        ? receptorText
        : receptorAtoms.length > 0
        ? atomsToPdbString(receptorAtoms, false)
        : '';

    if (showReceptor && effectiveReceptorText) {
      recModel = viewer.addModel(effectiveReceptorText, receptorFormat);

      // Clear any default styling first
      recModel.setStyle({}, {});

      // Protein chain: light-gray cartoon at full opacity
      recModel.setStyle(
        { hetflag: false },
        {
          cartoon: {
            color: '#b8b3a8',
            opacity: 1.0,
          },
        }
      );

      // Optional dynamic highlight for Mpro arm 162–167 or declared catalytic region
      if (showRegionHighlight && highlightRegion) {
        recModel.setStyle(
          { hetflag: false, resi: highlightRegion.resi },
          {
            cartoon: {
              color: '#a0523a',
              opacity: 1.0,
            },
          }
        );
      }

      // Non-water heteroatoms (cofactors / ions / co-crystallized ligands):
      // CRITICAL: use { hetflag: true, not: { resn: 'HOH' } } — NEVER invert: true!
      recModel.setStyle(
        { hetflag: true, not: { resn: 'HOH' } },
        {
          stick: {
            radius: 0.14,
            colorscheme: { prop: 'elem', map: LIGAND_ELEMENT_COLORS },
            showNonBonded: true,
          },
        }
      );

      // Water (HOH / WAT / DOD): hidden by default; optional toggle
      recModel.setStyle(
        { hetflag: true, resn: ['HOH', 'WAT', 'DOD'] },
        showWater
          ? {
              sphere: {
                radius: 0.26,
                color: '#63b4db',
                opacity: 0.72,
              },
            }
          : {}
      );

      // Binding site residues: thin sticks added on top of cartoon, visible yet secondary to the ligand
      const siteResi = computeBindingSiteResidues(
        receptorAtoms,
        primaryLigandAtoms,
        interactions,
        boxes,
        highlightRegion
      );
      if (siteResi.length > 0) {
        viewer.addStyle(
          { model: recModel, hetflag: false, resi: siteResi },
          {
            stick: {
              radius: 0.11,
              colorscheme: { prop: 'elem', map: SITE_ELEMENT_COLORS },
            },
          }
        );
      }
    }

    // 2. LIGAND POSES (primary stick colored by element + optional superimposed poses)
    const posesToRender = showAllPoses ? ligandPoses : ligandPoses.slice(0, 1);
    posesToRender.forEach((pose, idx) => {
      const isPrimary = idx === 0;
      const modelData =
        pose.rawText && pose.format
          ? pose.rawText
          : pose.atoms.length > 0
          ? atomsToPdbString(pose.atoms, true)
          : '';
      if (!modelData) return;

      const format = pose.rawText && pose.format ? pose.format : 'pdb';
      const ligModel = viewer.addModel(modelData, format);
      if (isPrimary) {
        primaryLigModel = ligModel;
        ligModel.setStyle(
          {},
          {
            stick: {
              radius: 0.22,
              colorscheme: { prop: 'elem', map: LIGAND_ELEMENT_COLORS },
              showNonBonded: true,
            },
          }
        );
      } else {
        ligModel.setStyle(
          {},
          {
            stick: {
              radius: 0.12,
              color: '#684d5e',
              opacity: 0.42,
            },
          }
        );
      }
    });

    modelsRef.current = { recModel, primaryLigModel };

    // 3. NON-COVALENT INTERACTIONS (dashed cylinders)
    if (showInteractions && interactions.length > 0) {
      for (const inter of interactions.slice(0, 24)) {
        const color = INTERACTION_COLORS[inter.type] ?? '#63b4db';
        viewer.addCylinder({
          start: {
            x: inter.ligandCoords[0],
            y: inter.ligandCoords[1],
            z: inter.ligandCoords[2],
          },
          end: {
            x: inter.receptorCoords[0],
            y: inter.receptorCoords[1],
            z: inter.receptorCoords[2],
          },
          radius: 0.055,
          dashed: true,
          dashLength: 0.22,
          gapLength: 0.16,
          color,
        });
      }
    }

    // 4. RESIDUE LABELS — STRICTLY ONLY ON CONTACTING RESIDUES
    if (showLabels && showReceptor && interactions.length > 0) {
      const highlightResiSet = new Set(highlightRegion?.resi ?? []);
      const labeledResidues = new Map<
        string,
        { label: string; isHighlighted: boolean; pos: { x: number; y: number; z: number } }
      >();

      for (const inter of interactions) {
        const key = `${inter.residueName}${inter.residueSeq}`;
        if (labeledResidues.has(key)) continue;

        const caAtom = receptorAtoms.find(
          (a) => a.resSeq === inter.residueSeq && a.name === 'CA'
        );
        const pos = caAtom
          ? { x: caAtom.x, y: caAtom.y + 0.65, z: caAtom.z }
          : {
              x: inter.receptorCoords[0],
              y: inter.receptorCoords[1] + 0.65,
              z: inter.receptorCoords[2],
            };

        labeledResidues.set(key, {
          label: key,
          isHighlighted: highlightResiSet.has(inter.residueSeq),
          pos,
        });
      }

      for (const item of labeledResidues.values()) {
        viewer.addLabel(item.label, {
          position: item.pos,
          font: 'IBM Plex Mono, monospace',
          fontSize: 11,
          fontColor: item.isHighlighted ? '#a0523a' : '#15130f',
          backgroundColor: '#ffffff',
          backgroundOpacity: 0.92,
          borderColor: item.isHighlighted ? '#a0523a' : '#e2dfd5',
          borderThickness: 1,
          padding: 3,
          inFront: true,
          alignment: 'bottomCenter',
        });
      }
    }

    // 5. DOCKING BOXES
    if (showBoxes && boxes.length > 0) {
      for (const box of boxes) {
        drawWireframeBox(viewer, box);
      }
    }

    // 6. MOLECULAR SURFACE (synchronous SES with visible stone tint against warm paper)
    if (showSurface && showReceptor && recModel) {
      const proteinAtoms = recModel.selectedAtoms({ hetflag: false });
      if (proteinAtoms.length > 0) {
        const molExt = $3Dmol as unknown as { setSyncSurface?: (sync: boolean) => void };
        if (typeof molExt.setSyncSurface === 'function') {
          molExt.setSyncSurface(true);
        }
        const surfResult = viewer.addSurface(
          $3Dmol.SurfaceType.SES,
          { opacity: 0.48, color: '#c9c4b8' },
          { hetflag: false, model: recModel }
        );
        surfaceActiveRef.current = true;
        Promise.resolve(surfResult)
          .then(() => {
            if (viewerRef.current === viewer) viewer.render();
          })
          .catch(() => {
            // Surface generation fallback ignored if model disposed mid-render
          });
      }
    }

    if (savedView) {
      viewer.setView(savedView);
      viewer.render();
    } else {
      const nextFocus: CameraFocusMode =
        initialMode === 'boxes'
          ? 'all_boxes'
          : initialMode === 'ligand3d'
          ? 'ligand'
          : primaryLigModel
          ? 'active'
          : 'protein';
      setCameraFocus(nextFocus);
      applyCameraFocus(nextFocus);
    }
  }, [
    receptorId,
    receptorName,
    receptorText,
    receptorFormat,
    receptorAtoms,
    ligandPoses,
    interactions,
    boxes,
    highlightRegion,
    initialMode,
    showReceptor,
    showRegionHighlight,
    showSurface,
    showWater,
    showInteractions,
    showBoxes,
    showAllPoses,
    showLabels,
    applyCameraFocus,
  ]);

  return (
    <div className="relative h-full w-full min-h-[360px] bg-[#f3f1e8] overflow-hidden select-none">
      {/* Dedicated isolated 3Dmol.js WebGL canvas mount */}
      <div ref={mountRef} className="relative h-full w-full cursor-grab active:cursor-grabbing" />

      {/* Minimal top-left legend (solid white surface, receptor-dynamic) */}
      <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-wrap items-center gap-x-4 gap-y-1 bg-[#ffffff]/95 border border-[#e2dfd5] px-3 py-1.5 text-[11px] font-mono text-[#15130f]">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 bg-[#b8b3a8]" />
          Receptor
        </span>
        {hasLigand && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 bg-[#3a3630]" />
            Ligando (CPK)
          </span>
        )}
        {interactions.length > 0 && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 bg-[#63b4db]" />
            Puente H
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 bg-[#a0523a]" />
          {highlightRegion ? `${highlightRegion.label} / Nulo` : 'Control nulo'}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 bg-[#684d5e]" />
          {interactions.length > 0 ? 'π–π / Sitio activo' : 'Sitio activo'}
        </span>
      </div>

      {/* Collapsible unified bottom control dock */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 max-w-[96%] flex flex-col items-center">
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          className="flex items-center gap-1.5 bg-[#ffffff] border border-b-0 border-[#e2dfd5] px-3 py-1 text-[11px] text-[#6a665e] hover:text-[#15130f] transition-colors whitespace-nowrap"
        >
          {dockCollapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          {dockCollapsed ? 'Mostrar controles 3D' : 'Ocultar controles'}
        </button>

        {!dockCollapsed && (
          <div className="flex flex-wrap items-center justify-center gap-2 bg-[#ffffff]/95 border border-[#e2dfd5] px-3 py-2 text-xs">
            <div className="flex items-center gap-1 pr-2 border-r border-[#e2dfd5]">
              {receptorAtoms.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setShowReceptor(true);
                    setCameraFocus('protein');
                    applyCameraFocus('protein');
                  }}
                  className={`px-2 py-1 text-[11px] transition-colors whitespace-nowrap ${
                    cameraFocus === 'protein'
                      ? 'bg-[#684d5e] text-white'
                      : 'text-[#6a665e] hover:text-[#15130f] hover:bg-[#f3f1e8]'
                  }`}
                >
                  <Maximize2 className="inline w-3 h-3 mr-1" />
                  Proteína completa
                </button>
              )}
              {hasLigand && (
                <button
                  type="button"
                  onClick={() => {
                    setCameraFocus('active');
                    applyCameraFocus('active');
                  }}
                  className={`px-2 py-1 text-[11px] transition-colors whitespace-nowrap ${
                    cameraFocus === 'active'
                      ? 'bg-[#684d5e] text-white'
                      : 'text-[#6a665e] hover:text-[#15130f] hover:bg-[#f3f1e8]'
                  }`}
                >
                  <Focus className="inline w-3 h-3 mr-1" />
                  Sitio activo
                </button>
              )}
              {highlightRegion && (
                <button
                  type="button"
                  onClick={() => {
                    setShowReceptor(true);
                    setCameraFocus('region');
                    applyCameraFocus('region');
                  }}
                  className={`px-2 py-1 text-[11px] transition-colors whitespace-nowrap ${
                    cameraFocus === 'region'
                      ? 'bg-[#684d5e] text-white'
                      : 'text-[#6a665e] hover:text-[#15130f] hover:bg-[#f3f1e8]'
                  }`}
                >
                  {highlightRegion.label}
                </button>
              )}
              {boxes.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setShowBoxes(true);
                    setCameraFocus('all_boxes');
                    applyCameraFocus('all_boxes');
                  }}
                  className={`px-2 py-1 text-[11px] transition-colors whitespace-nowrap ${
                    cameraFocus === 'all_boxes'
                      ? 'bg-[#684d5e] text-white'
                      : 'text-[#6a665e] hover:text-[#15130f] hover:bg-[#f3f1e8]'
                  }`}
                >
                  <Box className="inline w-3 h-3 mr-1" />
                  Ver cajas
                </button>
              )}
              <button
                type="button"
                onClick={() => applyCameraFocus(cameraFocus)}
                className="p-1 text-[#6a665e] hover:text-[#15130f] transition-colors"
                title="Reiniciar encuadre"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <Layers className="w-3.5 h-3.5 text-[#6a665e] mr-0.5" />
              <label className="flex items-center gap-1 cursor-pointer text-[#15130f]">
                <input
                  type="checkbox"
                  checked={showReceptor}
                  onChange={(e) => setShowReceptor(e.target.checked)}
                  className="accent-[#684d5e]"
                />
                Receptor
              </label>
              <label className="flex items-center gap-1 cursor-pointer text-[#15130f]">
                <input
                  type="checkbox"
                  checked={showSurface}
                  onChange={(e) => setShowSurface(e.target.checked)}
                  className="accent-[#684d5e]"
                />
                Superficie
              </label>
              {highlightRegion && (
                <label className="flex items-center gap-1 cursor-pointer text-[#15130f]">
                  <input
                    type="checkbox"
                    checked={showRegionHighlight}
                    onChange={(e) => setShowRegionHighlight(e.target.checked)}
                    className="accent-[#a0523a]"
                  />
                  {highlightRegion.label}
                </label>
              )}
              {interactions.length > 0 && (
                <label className="flex items-center gap-1 cursor-pointer text-[#15130f]">
                  <input
                    type="checkbox"
                    checked={showInteractions}
                    onChange={(e) => setShowInteractions(e.target.checked)}
                    className="accent-[#684d5e]"
                  />
                  Interacciones
                </label>
              )}
              {boxes.length > 0 && (
                <label className="flex items-center gap-1 cursor-pointer text-[#15130f]">
                  <input
                    type="checkbox"
                    checked={showBoxes}
                    onChange={(e) => setShowBoxes(e.target.checked)}
                    className="accent-[#684d5e]"
                  />
                  Cajas
                </label>
              )}
              <label className="flex items-center gap-1 cursor-pointer text-[#15130f]">
                <input
                  type="checkbox"
                  checked={showWater}
                  onChange={(e) => setShowWater(e.target.checked)}
                  className="accent-[#63b4db]"
                />
                Agua
              </label>
              {ligandPoses.length > 1 && (
                <label className="flex items-center gap-1 cursor-pointer text-[#15130f]">
                  <input
                    type="checkbox"
                    checked={showAllPoses}
                    onChange={(e) => setShowAllPoses(e.target.checked)}
                    className="accent-[#684d5e]"
                  />
                  Superponer ({ligandPoses.length})
                </label>
              )}
              {interactions.length > 0 && (
                <label className="flex items-center gap-1 cursor-pointer text-[#15130f]">
                  <input
                    type="checkbox"
                    checked={showLabels}
                    onChange={(e) => setShowLabels(e.target.checked)}
                    className="accent-[#684d5e]"
                  />
                  Etiquetas
                </label>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
