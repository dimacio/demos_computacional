import React, { useState } from 'react';
import { MindMapData, WorkspaceFile } from '../types/workspace';
import { FileSearch } from 'lucide-react';

interface MindMapViewerProps {
  data: MindMapData;
  files: WorkspaceFile[];
  onOpenFile: (fileId: string) => void;
}

const GROUP_STROKE: Record<string, string> = {
  target: '#684d5e',
  ligand: '#63b4db',
  descriptor: '#684d5e',
  electronic: '#63b4db',
  audit: '#a0523a',
  design: '#684d5e',
};

export const MindMapViewer: React.FC<MindMapViewerProps> = ({ data, files, onOpenFile }) => {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(data.nodes[0]?.id ?? null);

  const cx = 360;
  const cy = 220;
  const radiusX = 245;
  const radiusY = 155;

  const positions = new Map<string, { x: number; y: number }>();
  data.nodes.forEach((node, idx) => {
    const angle = (idx / Math.max(1, data.nodes.length)) * Math.PI * 2 - Math.PI / 2;
    positions.set(node.id, {
      x: cx + Math.cos(angle) * radiusX,
      y: cy + Math.sin(angle) * radiusY,
    });
  });

  const selectedNode = data.nodes.find((n) => n.id === selectedNodeId);
  const linkedFile = selectedNode?.sourceFile
    ? files.find(
        (f) =>
          f.name.toLowerCase() === selectedNode.sourceFile?.toLowerCase() ||
          f.name.toLowerCase().includes(selectedNode.sourceFile?.toLowerCase() ?? '')
      )
    : undefined;

  return (
    <div className="space-y-3">
      <div className="border border-[#e2dfd5] bg-[#ffffff] overflow-x-auto">
        <svg viewBox="0 0 720 440" className="w-full h-[360px] min-w-[560px]">
          {/* Radial lines from central topic */}
          {data.nodes.map((node) => {
            const pos = positions.get(node.id);
            if (!pos) return null;
            return (
              <line
                key={`hub_${node.id}`}
                x1={cx}
                y1={cy}
                x2={pos.x}
                y2={pos.y}
                stroke="#d8d5cc"
                strokeWidth={1.2}
                strokeDasharray="3 3"
              />
            );
          })}

          {/* Explicit conceptual edges */}
          {data.edges.map((edge, idx) => {
            const from = positions.get(edge.from);
            const to = positions.get(edge.to);
            if (!from || !to) return null;
            const mx = (from.x + to.x) / 2;
            const my = (from.y + to.y) / 2;
            return (
              <g key={`edge_${idx}`}>
                <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="#6a665e" strokeWidth={1.2} />
                <text
                  x={mx}
                  y={my - 4}
                  textAnchor="middle"
                  fill="#6a665e"
                  fontSize="9"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {edge.relation.slice(0, 22)}
                </text>
              </g>
            );
          })}

          {/* Central hub */}
          <g>
            <rect
              x={cx - 88}
              y={cy - 24}
              width={176}
              height={48}
              rx={2}
              fill="#f3f1e8"
              stroke="#684d5e"
              strokeWidth={1.8}
            />
            <text
              x={cx}
              y={cy + 4}
              textAnchor="middle"
              fill="#15130f"
              fontSize="12"
              fontWeight="600"
              fontFamily="Tahoma, Verdana, sans-serif"
            >
              {data.centralTopic.slice(0, 26)}
            </text>
          </g>

          {/* Concept nodes */}
          {data.nodes.map((node) => {
            const pos = positions.get(node.id);
            if (!pos) return null;
            const stroke = GROUP_STROKE[node.group] ?? '#684d5e';
            const active = node.id === selectedNodeId;
            return (
              <g
                key={node.id}
                onClick={() => setSelectedNodeId(node.id)}
                className="cursor-pointer"
              >
                <rect
                  x={pos.x - 74}
                  y={pos.y - 20}
                  width={148}
                  height={40}
                  rx={2}
                  fill={active ? '#f3f1e8' : '#ffffff'}
                  stroke={active ? '#684d5e' : stroke}
                  strokeWidth={active ? 2 : 1.1}
                />
                <text
                  x={pos.x}
                  y={pos.y + 4}
                  textAnchor="middle"
                  fill="#15130f"
                  fontSize="11"
                  fontWeight={active ? '600' : '400'}
                  fontFamily="Tahoma, Verdana, sans-serif"
                >
                  {node.label.slice(0, 22)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {selectedNode && (
        <div className="border border-[#e2dfd5] bg-[#ffffff] p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-semibold text-[#15130f]">{selectedNode.label}</div>
            <div className="text-xs font-mono text-[#6a665e]">{selectedNode.group}</div>
          </div>
          <p className="text-xs text-[#15130f] leading-relaxed">{selectedNode.detail}</p>
          {linkedFile && (
            <button
              type="button"
              onClick={() => onOpenFile(linkedFile.id)}
              className="inline-flex items-center gap-1.5 text-xs font-mono text-[#684d5e] border-b border-[#63b4db] hover:text-[#15130f]"
            >
              <FileSearch className="w-3.5 h-3.5 text-[#63b4db]" />
              Abrir fuente: {linkedFile.name} ({linkedFile.sha256.slice(0, 8)})
            </button>
          )}
        </div>
      )}
    </div>
  );
};
