import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  type Connection,
  EdgeLabelRenderer,
  type EdgeProps,
  getBezierPath,
  Handle,
  MarkerType,
  type NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useViewport,
} from '@xyflow/react';
import {
  Add16Regular,
  ArrowClockwise16Regular,
  ArrowEnterLeftRegular,
  ArrowExit16Regular,
  FullScreenMaximize16Regular,
  GridDots16Regular,
  Subtract16Regular,
  Timer16Regular,
  Warning16Regular,
} from '@fluentui/react-icons';
import type {
  DrcProblem,
  FsmStateNode,
  FsmTransition,
} from '../types/fsm.ts';

interface StateNodeData extends Record<string, unknown> {
  fsmNode: FsmStateNode;
  isActiveSim: boolean;
  activeElapsedMs: number;
  hasDrcError: boolean;
}

const EntryNodeComponent: React.FC<NodeProps> = ({ selected }) => {
  return (
    <div
      className={`w-7 h-7 rounded-full flex items-center justify-center bg-white border-2 transition-shadow ${
        selected ? 'border-[#008272] shadow-sm' : 'border-[#424242]'
      }`}
      title="Entry Point (Boot Vector)"
    >
      <div className="w-3.5 h-3.5 rounded-full bg-[#424242]" />
      <Handle
        type="source"
        position={Position.Bottom}
        className="!bg-[#008272] !w-2 !h-2"
      />
    </div>
  );
};

const StateCardNodeComponent: React.FC<NodeProps> = ({ data, selected }) => {
  const { fsmNode, isActiveSim, activeElapsedMs, hasDrcError } =
    data as StateNodeData;

  const isFault = fsmNode.type === 'fault';
  const isIsr = fsmNode.type === 'isr';
  const isComposite = fsmNode.type === 'composite';
  const isJunction = fsmNode.type === 'junction';
  const isHistory = fsmNode.type === 'history';

  const cardBg = isFault
    ? '#FDE7E9'
    : isJunction
    ? '#FFFDF7'
    : '#FFFFFF';
  const borderColor = hasDrcError
    ? '#D13438'
    : isActiveSim || selected
    ? isFault
      ? '#D13438'
      : '#008272'
    : isFault
    ? '#E89295'
    : isJunction
    ? '#C87D0A'
    : '#C8C6C4';

  const borderWidth = isActiveSim || selected ? '2px' : '1px';

  return (
    <div
      className="min-w-[178px] max-w-[225px] rounded-[8px] px-3 py-2.5 transition-shadow select-none relative"
      style={{
        backgroundColor: cardBg,
        borderStyle: isComposite ? 'dashed' : 'solid',
        borderWidth,
        borderColor,
        boxShadow:
          isActiveSim || selected
            ? '0 2px 6px rgba(0, 130, 114, 0.14)'
            : '0 1px 3px rgba(0, 0, 0, 0.06)',
      }}
    >
      <Handle
        type="target"
        position={Position.Top}
        id="top"
        className="!bg-[#008272]"
      />
      <Handle
        type="target"
        position={Position.Left}
        id="left"
        className="!bg-[#008272]"
      />

      {/* Row 1: State Name + Hex ID / Type Badge */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-[#242424] truncate">
          {fsmNode.name}
        </span>
        <span
          className={`px-1.5 py-0.5 rounded-[4px] font-mono-code text-[10.5px] font-medium shrink-0 ${
            isFault
              ? 'bg-[#FAD1D4] text-[#A4262C]'
              : isIsr || isJunction
              ? 'bg-[#FFF4E5] text-[#C87D0A]'
              : 'bg-[#E6F4F1] text-[#008272]'
          }`}
        >
          {isHistory ? 'H*' : isJunction ? 'IF/ELSE' : fsmNode.hexId}
        </span>
      </div>

      {/* Active Simulation Pill */}
      {isActiveSim && (
        <div className="mt-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] bg-[#E6F4F1] border border-[#B2DFD8] text-[9.5px] font-semibold text-[#008272] font-mono-code">
          <span className="w-1.5 h-1.5 rounded-full bg-[#008272]" />
          <span>ACTIVE STATE • {activeElapsedMs.toFixed(1)} ms</span>
        </div>
      )}

      {/* Subtitle / Mode + Peripheral Tag */}
      <div className="mt-1 flex items-center justify-between gap-1.5 text-[11.5px] text-[#424242]">
        <span className="truncate">{fsmNode.subtitle || 'Normal Mode'}</span>
        {fsmNode.peripheralTag && (
          <span className="px-1 py-0 rounded-[3px] bg-[#F5F5F5] border border-[#E1DFDD] font-mono-code text-[9.5px] text-[#424242] shrink-0">
            {fsmNode.peripheralTag}
          </span>
        )}
        {isFault && <Warning16Regular className="text-[#D13438] shrink-0" />}
      </div>

      {/* Timer hook line when configured */}
      {!isFault && fsmNode.timerHook && fsmNode.timerHook !== 'none' && (
        <div className="mt-1 text-[10px] text-[#616161] font-mono-code truncate">
          {fsmNode.timerHook}
        </div>
      )}

      {/* Tiny Hook Icons (entry, during, exit, timer) */}
      {(fsmNode.onEntry.trim() || fsmNode.onDuring.trim() || fsmNode.onExit.trim()) && (
        <div className="mt-1.5 flex items-center gap-1.5 text-[#616161]">
          {fsmNode.onEntry.trim() && (
            <span title="Has On Entry hook" className="inline-flex items-center">
              <ArrowEnterLeftRegular className="w-3.5 h-3.5" />
            </span>
          )}
          {fsmNode.onDuring.trim() && (
            <span title="Has On During hook" className="inline-flex items-center">
              <ArrowClockwise16Regular className="w-3.5 h-3.5" />
            </span>
          )}
          {fsmNode.onExit.trim() && (
            <span title="Has On Exit hook" className="inline-flex items-center">
              <ArrowExit16Regular className="w-3.5 h-3.5" />
            </span>
          )}
          {fsmNode.timeoutFallbackEnabled && (
            <span title="Has Timer Fallback" className="inline-flex items-center text-[#C87D0A]">
              <Timer16Regular className="w-3.5 h-3.5" />
            </span>
          )}
        </div>
      )}

      <Handle
        type="target"
        position={Position.Right}
        id="right-in"
        style={{ top: '62%' }}
        className="!bg-[#008272] !opacity-0"
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom"
        className="!bg-[#008272]"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="right"
        style={{ top: '38%' }}
        className="!bg-[#008272]"
      />
    </div>
  );
};

interface TransitionEdgeData extends Record<string, unknown> {
  transition: FsmTransition;
  hasError: boolean;
}

const TransitionEdgeComponent: React.FC<EdgeProps> = ({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
  markerEnd,
}) => {
  const edgeData = data as TransitionEdgeData | undefined;
  const tr = edgeData?.transition;
  const kind = tr?.kind ?? 'normal';

  const strokeColor =
    edgeData?.hasError || kind === 'fault'
      ? '#D13438'
      : kind === 'timeout'
      ? '#C87D0A'
      : selected
      ? '#008272'
      : '#605E5C';

  // Self-loop curved path on right side of node
  let edgePath = '';
  let labelX = (sourceX + targetX) / 2;
  let labelY = (sourceY + targetY) / 2;

  if (source === target) {
    const loopX = sourceX + 54;
    edgePath = `M ${sourceX} ${sourceY - 12} C ${loopX} ${sourceY - 38}, ${loopX} ${sourceY + 38}, ${sourceX} ${sourceY + 12}`;
    labelX = sourceX + 44;
    labelY = sourceY;
  } else {
    const [path, lx, ly] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
      curvature: 0.28,
    });
    edgePath = path;
    labelX = lx;
    labelY = ly;
  }

  const labelText =
    tr?.pillLabel || (tr?.guard ? `[${tr.guard}]` : '');

  const pillBorder =
    kind === 'fault'
      ? '#F1BBBC'
      : kind === 'timeout'
      ? '#F2D09B'
      : selected
      ? '#008272'
      : '#D1D1D1';
  const pillBg =
    kind === 'fault'
      ? '#FFF5F5'
      : kind === 'timeout'
      ? '#FFF9EE'
      : '#FFFFFF';
  const pillText =
    kind === 'fault'
      ? '#A4262C'
      : kind === 'timeout'
      ? '#9A5B00'
      : '#242424';

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        style={{
          stroke: strokeColor,
          strokeWidth: selected ? 2.2 : 1.5,
        }}
      />
      {labelText && kind !== 'entry' && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'all',
              borderColor: pillBorder,
              backgroundColor: pillBg,
              color: pillText,
            }}
            className="px-2 py-0.5 rounded-[4px] border text-[10.5px] font-mono-code shadow-2xs cursor-pointer hover:brightness-95 whitespace-nowrap"
          >
            {labelText}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
};

const NODE_TYPES = {
  entryNode: EntryNodeComponent,
  stateCard: StateCardNodeComponent,
};

const EDGE_TYPES = {
  fsmEdge: TransitionEdgeComponent,
};

interface StatechartCanvasInnerProps {
  projectName: string;
  globalWatchdogTarget: string;
  fsmNodes: FsmStateNode[];
  transitions: FsmTransition[];
  selectedNodeId: string | null;
  selectedTransitionId: string | null;
  activeSimStateId: string | null;
  activeElapsedMs: number;
  problems: DrcProblem[];
  snapToGrid: boolean;
  onToggleSnapGrid: () => void;
  onAutoLayout: () => void;
  onSelectNode: (nodeId: string | null) => void;
  onSelectTransition: (transitionId: string | null) => void;
  onNodePositionChange: (nodeId: string, pos: { x: number; y: number }) => void;
  onConnectTransition: (source: string, target: string) => void;
  onDropPaletteData: (rawJson: string, position: { x: number; y: number }) => void;
}

const StatechartCanvasInner: React.FC<StatechartCanvasInnerProps> = ({
  projectName,
  globalWatchdogTarget,
  fsmNodes,
  transitions,
  selectedNodeId,
  selectedTransitionId,
  activeSimStateId,
  activeElapsedMs,
  problems,
  snapToGrid,
  onToggleSnapGrid,
  onAutoLayout,
  onSelectNode,
  onSelectTransition,
  onNodePositionChange,
  onConnectTransition,
  onDropPaletteData,
}) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const { fitView, zoomIn, zoomOut, zoomTo, screenToFlowPosition } =
    useReactFlow();
  const { zoom } = useViewport();

  const errorTargets = useMemo(() => {
    const set = new Set<string>();
    for (const p of problems) {
      if (p.severity === 'error' && p.targetId) set.add(p.targetId);
    }
    return set;
  }, [problems]);

  const rfNodes = useMemo(
    () =>
      fsmNodes.map((n) => ({
        id: n.id,
        type: n.type === 'entry' ? 'entryNode' : 'stateCard',
        position: n.position,
        selected: n.id === selectedNodeId,
        data: {
          fsmNode: n,
          isActiveSim: n.id === activeSimStateId,
          activeElapsedMs,
          hasDrcError: errorTargets.has(n.id),
        },
      })),
    [fsmNodes, selectedNodeId, activeSimStateId, activeElapsedMs, errorTargets]
  );

  const rfEdges = useMemo(
    () =>
      transitions.map((t) => {
        const markerColor =
          t.kind === 'fault'
            ? '#D13438'
            : t.kind === 'timeout'
            ? '#C87D0A'
            : t.id === selectedTransitionId
            ? '#008272'
            : '#605E5C';

        return {
          id: t.id,
          source: t.source,
          target: t.target,
          type: 'fsmEdge',
          selected: t.id === selectedTransitionId,
          sourceHandle: t.source === t.target ? 'right' : undefined,
          targetHandle: t.source === t.target ? 'right-in' : undefined,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 14,
            height: 14,
            color: markerColor,
          },
          data: {
            transition: t,
            hasError: errorTargets.has(t.id),
          },
        };
      }),
    [transitions, selectedTransitionId, errorTargets]
  );

  const [nodes, setNodes, onNodesChange] = useNodesState(rfNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(rfEdges);

  useEffect(() => {
    setNodes(rfNodes);
  }, [rfNodes, setNodes]);

  useEffect(() => {
    setEdges(rfEdges);
  }, [rfEdges, setEdges]);

  const handleConnect = useCallback(
    (conn: Connection) => {
      if (conn.source && conn.target) {
        onConnectTransition(conn.source, conn.target);
      }
    },
    [onConnectTransition]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const raw = e.dataTransfer.getData('application/fsm-palette');
      if (!raw) return;
      const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      onDropPaletteData(raw, {
        x: Math.round(pos.x / 16) * 16,
        y: Math.round(pos.y / 16) * 16,
      });
    },
    [screenToFlowPosition, onDropPaletteData]
  );

  const faultNode = fsmNodes.find((n) => n.name === globalWatchdogTarget);
  const zoomPercent = Math.round(zoom * 100);

  return (
    <div className="h-full w-full flex flex-col bg-white overflow-hidden">
      {/* Slim Canvas Toolbar */}
      <div className="h-[34px] px-3 flex items-center justify-between border-b border-[#E1DFDD] bg-white shrink-0">
        <span className="text-[13px] font-semibold text-[#242424] truncate">
          Statechart Diagram - {projectName.replace(/\./g, '_')}
        </span>
        <div className="flex items-center gap-2 text-[11.5px] text-[#424242]">
          <button
            type="button"
            onClick={onAutoLayout}
            className="flex items-center gap-1 px-2 py-1 rounded-[4px] hover:bg-[#F5F5F5] cursor-pointer whitespace-nowrap"
          >
            <ArrowClockwise16Regular />
            <span>Auto-Layout</span>
          </button>
          <button
            type="button"
            onClick={() => fitView({ padding: 0.18, duration: 200 })}
            className="flex items-center gap-1 px-2 py-1 rounded-[4px] hover:bg-[#F5F5F5] cursor-pointer whitespace-nowrap"
          >
            <FullScreenMaximize16Regular />
            <span>Fit View</span>
          </button>
          <button
            type="button"
            onClick={onToggleSnapGrid}
            className={`flex items-center gap-1 px-2 py-1 rounded-[4px] cursor-pointer whitespace-nowrap ${
              snapToGrid
                ? 'bg-[#E6F4F1] text-[#008272] font-medium'
                : 'hover:bg-[#F5F5F5]'
            }`}
          >
            <GridDots16Regular />
            <span>Snap Grid</span>
          </button>
          <button
            type="button"
            onClick={() => zoomTo(1, { duration: 150 })}
            className="px-2 py-1 rounded-[4px] hover:bg-[#F5F5F5] font-mono-code cursor-pointer whitespace-nowrap"
            title="Reset zoom to 100%"
          >
            Zoom {zoomPercent}%
          </button>
        </div>
      </div>

      {/* React Flow Viewport */}
      <div
        ref={wrapperRef}
        className="relative flex-1 w-full bg-white"
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={handleConnect}
          onNodeDragStop={(_, node) => {
            onNodePositionChange(node.id, node.position);
          }}
          onNodeClick={(_, node) => {
            onSelectTransition(null);
            onSelectNode(node.id);
          }}
          onEdgeClick={(_, edge) => {
            onSelectNode(null);
            onSelectTransition(edge.id);
          }}
          onPaneClick={() => {
            onSelectTransition(null);
          }}
          snapToGrid={snapToGrid}
          snapGrid={[16, 16]}
          fitView
          fitViewOptions={{ padding: 0.18 }}
          minZoom={0.35}
          maxZoom={2.0}
          defaultEdgeOptions={{ type: 'fsmEdge' }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={16}
            size={1}
            color="#D2D0CE"
          />
        </ReactFlow>

        {/* Floating Top-Right Watchdog Badge */}
        <button
          type="button"
          onClick={() => {
            if (faultNode) {
              onSelectTransition(null);
              onSelectNode(faultNode.id);
            }
          }}
          className="absolute top-3 right-3 z-10 flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] bg-[#FAFAFA] border border-[#E1DFDD] text-[11px] font-medium text-[#424242] shadow-xs hover:border-[#D13438] cursor-pointer"
        >
          <Warning16Regular className="text-[#C87D0A]" />
          <span>Global: Watchdog — {globalWatchdogTarget}</span>
        </button>

        {/* Floating Bottom-Right Horizontal Zoom Pill */}
        <div className="absolute bottom-3 right-3 z-10 flex items-center rounded-[4px] bg-white border border-[#E1DFDD] shadow-xs overflow-hidden text-[11.5px]">
          <button
            type="button"
            onClick={() => zoomOut({ duration: 140 })}
            aria-label="Zoom out"
            className="px-2 py-1 text-[#424242] hover:bg-[#F5F5F5] cursor-pointer"
          >
            <Subtract16Regular />
          </button>
          <button
            type="button"
            onClick={() => zoomTo(1, { duration: 140 })}
            className="px-2.5 py-1 border-x border-[#E1DFDD] font-mono-code text-[#242424] hover:bg-[#F5F5F5] cursor-pointer"
          >
            {zoomPercent}%
          </button>
          <button
            type="button"
            onClick={() => zoomIn({ duration: 140 })}
            aria-label="Zoom in"
            className="px-2 py-1 text-[#424242] hover:bg-[#F5F5F5] cursor-pointer"
          >
            <Add16Regular />
          </button>
        </div>
      </div>
    </div>
  );
};

export const StatechartCanvas: React.FC<StatechartCanvasInnerProps> = (
  props
) => {
  return (
    <ReactFlowProvider>
      <StatechartCanvasInner {...props} />
    </ReactFlowProvider>
  );
};
