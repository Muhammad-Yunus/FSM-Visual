import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  type Connection,
  EdgeLabelRenderer,
  type EdgeProps,
  getSmoothStepPath,
  Handle,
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
  ArrowRedo16Regular,
  ArrowUndo16Regular,
  Delete16Regular,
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
  parentName?: string;
}

const EntryNodeComponent: React.FC<NodeProps> = ({ selected }) => {
  return (
    <div
      className={`group w-7 h-7 rounded-full flex items-center justify-center bg-white border-2 transition-shadow ${
        selected ? 'border-[#008272] shadow-sm' : 'border-[#424242]'
      }`}
      title="Entry Point (Boot Vector)"
    >
      <div className="w-3.5 h-3.5 rounded-full bg-[#424242]" />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom"
        className="!bg-[#008272] !w-2 !h-2 !opacity-0 group-hover:!opacity-100 transition-opacity"
      />
    </div>
  );
};

const StateCardNodeComponent: React.FC<NodeProps> = ({ data, selected }) => {
  const { fsmNode, isActiveSim, activeElapsedMs, hasDrcError, parentName } =
    data as StateNodeData;

  const isFault = fsmNode.type === 'fault';
  const isIsr = fsmNode.type === 'isr';
  const isComposite = fsmNode.type === 'composite';
  const isJunction = fsmNode.type === 'junction';
  const isHistory = fsmNode.type === 'history';

  const cardBg = isFault
    ? '#FFF5F5'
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
    : '#B8C4C2';

  const borderWidth = isActiveSim || selected ? '2px' : '1.25px';

  return (
    <div
      className="group w-[172px] min-h-[88px] rounded-[8px] px-2.5 py-2 transition-shadow select-none relative flex flex-col justify-between"
      style={{
        backgroundColor: cardBg,
        borderStyle: isComposite ? 'dashed' : 'solid',
        borderWidth,
        borderColor,
        boxShadow:
          isActiveSim || selected
            ? '0 2px 8px rgba(0, 130, 114, 0.14)'
            : '0 1px 2px rgba(0, 0, 0, 0.05)',
      }}
    >
      {/* Hidden-until-hover handles on all 4 sides for clean zero-crossing orthogonal wires */}
      <Handle
        type="target"
        position={Position.Top}
        id="top"
        className="!bg-[#008272] !w-2 !h-2 !opacity-0 group-hover:!opacity-100 transition-opacity"
      />
      <Handle
        type="source"
        position={Position.Top}
        id="top-out"
        className="!bg-[#008272] !w-2 !h-2 !opacity-0 group-hover:!opacity-100 transition-opacity"
      />
      <Handle
        type="target"
        position={Position.Left}
        id="left"
        style={{ top: '50%' }}
        className="!bg-[#008272] !w-2 !h-2 !opacity-0 group-hover:!opacity-100 transition-opacity"
      />
      <Handle
        type="source"
        position={Position.Left}
        id="left-out"
        style={{ top: '50%' }}
        className="!bg-[#008272] !w-2 !h-2 !opacity-0 group-hover:!opacity-100 transition-opacity"
      />
      <Handle
        type="target"
        position={Position.Bottom}
        id="bottom-in"
        className="!bg-[#008272] !w-2 !h-2 !opacity-0 group-hover:!opacity-100 transition-opacity"
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom"
        className="!bg-[#008272] !w-2 !h-2 !opacity-0 group-hover:!opacity-100 transition-opacity"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="right"
        style={{ top: '38%' }}
        className="!bg-[#008272] !w-2 !h-2 !opacity-0 group-hover:!opacity-100 transition-opacity"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="right-mid"
        style={{ top: '50%' }}
        className="!bg-[#008272] !w-2 !h-2 !opacity-0 group-hover:!opacity-100 transition-opacity"
      />
      <Handle
        type="target"
        position={Position.Right}
        id="right-top-in"
        style={{ top: '26%' }}
        className="!bg-[#008272] !w-2 !h-2 !opacity-0 group-hover:!opacity-100 transition-opacity"
      />
      <Handle
        type="target"
        position={Position.Right}
        id="right-in"
        style={{ top: '62%' }}
        className="!bg-[#008272] !w-2 !h-2 !opacity-0 group-hover:!opacity-100 transition-opacity"
      />

      {/* Row 1: State Name + Hex ID / Type Badge */}
      <div className="flex items-center justify-between gap-1.5">
        <span className="text-[11.5px] font-semibold text-[#242424] truncate">
          {fsmNode.name}
        </span>
        <span
          className={`px-1.5 py-[1px] rounded-[4px] font-mono-code text-[9.5px] font-semibold shrink-0 ${
            isFault
              ? 'bg-[#FAD1D4] text-[#A4262C]'
              : isIsr || isJunction
              ? 'bg-[#FFF4E5] text-[#C87D0A]'
              : 'bg-[#E6F4F1] text-[#008272]'
          }`}
        >
          {isHistory ? 'H*' : isJunction ? 'IF' : fsmNode.hexId}
        </span>
      </div>

      {/* Active Simulation Pill */}
      {isActiveSim && (
        <div className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] bg-[#E6F4F1] border border-[#B2DFD8] text-[8.5px] font-semibold text-[#008272] font-mono-code">
          <span className="w-1.5 h-1.5 rounded-full bg-[#008272]" />
          <span>ACTIVE • {activeElapsedMs.toFixed(0)} ms</span>
        </div>
      )}

      {/* Subtitle / Mode + Peripheral Tag */}
      <div className="mt-0.5 flex items-center justify-between gap-1 text-[10.5px] text-[#424242]">
        <span className="truncate">{fsmNode.subtitle || 'Normal Mode'}</span>
        {fsmNode.peripheralTag && (
          <span className="px-1 py-0 rounded-[3px] bg-[#F5F5F5] border border-[#E1DFDD] font-mono-code text-[8.5px] text-[#424242] shrink-0">
            {fsmNode.peripheralTag}
          </span>
        )}
        {isFault && <Warning16Regular className="text-[#D13438] w-3.5 h-3.5 shrink-0" />}
      </div>

      {/* HSM Parent Composite Tag */}
      {parentName && (
        <div
          className="mt-0.5 text-[8.5px] text-[#008272] font-mono-code truncate"
          title={`Child of composite state ${parentName}`}
        >
          ↳ in {parentName}
        </div>
      )}

      {/* Timer hook line when configured */}
      {!isFault && fsmNode.timerHook && fsmNode.timerHook !== 'none' && (
        <div className="mt-0.5 text-[9px] text-[#616161] font-mono-code truncate">
          {fsmNode.timerHook}
        </div>
      )}

      {/* Subtle Hook Icons (entry, during, exit, timer) */}
      {(fsmNode.onEntry.trim() || fsmNode.onDuring.trim() || fsmNode.onExit.trim()) && (
        <div className="mt-1 flex items-center gap-1.5 text-[#7A7A7A]">
          {fsmNode.onEntry.trim() && (
            <span title="Has On Entry hook" className="inline-flex items-center">
              <ArrowEnterLeftRegular className="w-3 h-3" />
            </span>
          )}
          {fsmNode.onDuring.trim() && (
            <span title="Has On During hook" className="inline-flex items-center">
              <ArrowClockwise16Regular className="w-3 h-3" />
            </span>
          )}
          {fsmNode.onExit.trim() && (
            <span title="Has On Exit hook" className="inline-flex items-center">
              <ArrowExit16Regular className="w-3 h-3" />
            </span>
          )}
          {fsmNode.timeoutFallbackEnabled && (
            <span title="Has Timer Fallback" className="inline-flex items-center text-[#C87D0A]">
              <Timer16Regular className="w-3 h-3" />
            </span>
          )}
        </div>
      )}
    </div>
  );
};

interface TransitionEdgeData extends Record<string, unknown> {
  transition: FsmTransition;
  hasError: boolean;
  bypass?: 'above' | 'below' | 'right';
}

interface MidArrowMeta {
  x: number;
  y: number;
  angle: number;
  labelX: number;
  labelY: number;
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
}) => {
  const edgeData = data as TransitionEdgeData | undefined;
  const tr = edgeData?.transition;
  const kind = tr?.kind ?? 'normal';
  const pathRef = useRef<SVGPathElement | null>(null);

  const strokeColor =
    edgeData?.hasError || kind === 'fault'
      ? '#D13438'
      : kind === 'timeout'
      ? '#C87D0A'
      : selected
      ? '#008272'
      : '#5C6B69';

  const isSelf = source === target;

  // Crisp rounded orthogonal smooth-step wire path (matching Mockup Gambar 2)
  let edgePath = '';
  let fallbackMidX = (sourceX + targetX) / 2;
  let fallbackMidY = (sourceY + targetY) / 2;
  let fallbackAngle =
    (Math.atan2(targetY - sourceY, targetX - sourceX) * 180) / Math.PI;
  let forcedMid: MidArrowMeta | null = null;

  const isSameRowHorizontal =
    !isSelf &&
    tr?.kind !== 'entry' &&
    Math.abs(targetX - sourceX) > 8 &&
    Math.abs(targetY - sourceY) < 28 &&
    ((sourcePosition === Position.Right && targetPosition === Position.Left && targetX >= sourceX) ||
      (sourcePosition === Position.Left && targetPosition === Position.Right && sourceX >= targetX));

  const isSameColVertical =
    !isSelf &&
    Math.abs(targetX - sourceX) < 12 &&
    ((sourcePosition === Position.Bottom && targetPosition === Position.Top && targetY >= sourceY) ||
      (sourcePosition === Position.Top && targetPosition === Position.Bottom && sourceY >= targetY));

  const isMonotonicVerticalStep =
    !isSelf &&
    !isSameColVertical &&
    ((sourcePosition === Position.Bottom && targetPosition === Position.Top && targetY > sourceY) ||
      (sourcePosition === Position.Top && targetPosition === Position.Bottom && sourceY > targetY));

  const isCorridorDropLeft =
    !isSelf &&
    sourcePosition === Position.Bottom &&
    targetPosition === Position.Right &&
    targetX < sourceX - 40 &&
    targetY > sourceY + 20;

  const isBypassAbove = !isSelf && edgeData?.bypass === 'above';
  const isBypassRight = !isSelf && edgeData?.bypass === 'right';

  if (isSelf) {
    const loopW = 24;
    const r = 7;
    const topY = sourceY;
    const botY = targetY;
    edgePath = [
      `M ${sourceX} ${topY}`,
      `L ${sourceX + loopW - r} ${topY}`,
      `Q ${sourceX + loopW} ${topY} ${sourceX + loopW} ${topY + r}`,
      `L ${sourceX + loopW} ${botY - r}`,
      `Q ${sourceX + loopW} ${botY} ${sourceX + loopW - r} ${botY}`,
      `L ${targetX} ${botY}`,
    ].join(' ');
    fallbackMidX = sourceX + loopW;
    fallbackMidY = (topY + botY) / 2;
    fallbackAngle = 90;
    forcedMid = {
      x: fallbackMidX,
      y: fallbackMidY,
      angle: 90,
      labelX: fallbackMidX + 24,
      labelY: fallbackMidY,
    };
  } else if (isBypassAbove) {
    const archY = Math.min(sourceY, targetY) - 42;
    const r = 10;
    const dir = targetX >= sourceX ? 1 : -1;
    edgePath = [
      `M ${sourceX} ${sourceY}`,
      `L ${sourceX} ${archY + r}`,
      `Q ${sourceX} ${archY} ${sourceX + dir * r} ${archY}`,
      `L ${targetX - dir * r} ${archY}`,
      `Q ${targetX} ${archY} ${targetX} ${archY + r}`,
      `L ${targetX} ${targetY}`,
    ].join(' ');
    const midX = (sourceX + targetX) / 2;
    const angle = dir >= 0 ? 0 : 180;
    forcedMid = { x: midX, y: archY, angle, labelX: midX, labelY: archY - 16 };
  } else if (isBypassRight) {
    const archX = Math.max(sourceX, targetX) + 48;
    const r = 10;
    const dir = targetY >= sourceY ? 1 : -1;
    edgePath = [
      `M ${sourceX} ${sourceY}`,
      `L ${archX - r} ${sourceY}`,
      `Q ${archX} ${sourceY} ${archX} ${sourceY + dir * r}`,
      `L ${archX} ${targetY - dir * r}`,
      `Q ${archX} ${targetY} ${archX - r} ${targetY}`,
      `L ${targetX} ${targetY}`,
    ].join(' ');
    const midY = (sourceY + targetY) / 2;
    const angle = dir >= 0 ? 90 : -90;
    forcedMid = { x: archX, y: midY, angle, labelX: archX + 46, labelY: midY };
  } else if (isSameRowHorizontal) {
    // Razor-straight horizontal wire across the open gutter (zero micro-jogs!)
    const midX = (sourceX + targetX) / 2;
    const y = (sourceY + targetY) / 2;
    edgePath = `M ${sourceX} ${y} L ${targetX} ${y}`;
    const angle = targetX >= sourceX ? 0 : 180;
    fallbackMidX = midX;
    fallbackMidY = y;
    fallbackAngle = angle;
    forcedMid = {
      x: midX,
      y,
      angle,
      labelX: midX,
      labelY: kind === 'fault' ? y + 16 : y - 16,
    };
  } else if (isSameColVertical) {
    // Razor-straight vertical wire (prevents getSmoothStepPath 180° foldback on close vertical nodes like Entry -> STATE_INIT)
    const x = (sourceX + targetX) / 2;
    const midY = (sourceY + targetY) / 2;
    const angle = targetY >= sourceY ? 90 : -90;
    edgePath = `M ${x} ${sourceY} L ${x} ${targetY}`;
    fallbackMidX = x;
    fallbackMidY = midY;
    fallbackAngle = angle;
    forcedMid = {
      x,
      y: midY,
      angle,
      labelX: tr?.kind === 'entry' ? x : x + 48,
      labelY: midY,
    };
  } else if (isMonotonicVerticalStep) {
    // Strictly monotonic orthogonal S-bend for vertical flows (never folds backward even when gap is tight)
    const midY = (sourceY + targetY) / 2;
    const dirX = targetX >= sourceX ? 1 : -1;
    const dirY = targetY >= sourceY ? 1 : -1;
    const r = Math.min(10, Math.abs(targetX - sourceX) / 2, Math.abs(targetY - sourceY) / 2);
    edgePath = [
      `M ${sourceX} ${sourceY}`,
      `L ${sourceX} ${midY - dirY * r}`,
      `Q ${sourceX} ${midY} ${sourceX + dirX * r} ${midY}`,
      `L ${targetX - dirX * r} ${midY}`,
      `Q ${targetX} ${midY} ${targetX} ${midY + dirY * r}`,
      `L ${targetX} ${targetY}`,
    ].join(' ');
    const horizLen = Math.abs(targetX - sourceX) - 2 * r;
    const midX = (sourceX + targetX) / 2;
    const angle = dirX >= 0 ? 0 : 180;
    fallbackMidX = midX;
    fallbackMidY = midY;
    fallbackAngle = horizLen >= 6 ? angle : dirY >= 0 ? 90 : -90;
    if (horizLen >= 6) {
      forcedMid = {
        x: midX,
        y: midY,
        angle,
        labelX: midX,
        labelY: midY - 16,
      };
    }
  } else if (isCorridorDropLeft) {
    // Route cleanly through the open horizontal corridor between rows (above STATE_FAULT!)
    const corridorY = sourceY + 34;
    const turnX = targetX + 66; // middle of the 132px gutter
    const r = 10;
    edgePath = [
      `M ${sourceX} ${sourceY}`,
      `L ${sourceX} ${corridorY - r}`,
      `Q ${sourceX} ${corridorY} ${sourceX - r} ${corridorY}`,
      `L ${turnX + r} ${corridorY}`,
      `Q ${turnX} ${corridorY} ${turnX} ${corridorY + r}`,
      `L ${turnX} ${targetY - r}`,
      `Q ${turnX} ${targetY} ${turnX - r} ${targetY}`,
      `L ${targetX} ${targetY}`,
    ].join(' ');
    const midX = (sourceX + turnX) / 2;
    fallbackMidX = midX;
    fallbackMidY = corridorY;
    fallbackAngle = 180;
    forcedMid = {
      x: midX,
      y: corridorY,
      angle: 180,
      labelX: midX,
      labelY: corridorY - 16,
    };
  } else {
    const primarySpan =
      sourcePosition === Position.Top || sourcePosition === Position.Bottom
        ? Math.abs(targetY - sourceY)
        : Math.abs(targetX - sourceX);
    const safeOffset = Math.min(18, Math.max(4, Math.floor(Math.max(8, primarySpan) / 2) - 2));
    const safeRadius = Math.min(12, safeOffset);
    const [path, lx, ly] = getSmoothStepPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
      borderRadius: safeRadius,
      offset: safeOffset,
    });
    edgePath = path;
    fallbackMidX = lx;
    fallbackMidY = ly;
  }

  const hasMealyAction = Boolean(tr?.action?.trim());
  const baseLabel = tr?.isDefault
    ? '[else]'
    : tr?.pillLabel || (tr?.guard ? `[${tr.guard}]` : '');
  const labelText = baseLabel;

  const [arrowMeta, setArrowMeta] = useState<MidArrowMeta>(
    forcedMid ?? {
      x: fallbackMidX,
      y: fallbackMidY,
      angle: fallbackAngle,
      labelX: fallbackMidX,
      labelY: fallbackMidY - 14,
    }
  );

  useLayoutEffect(() => {
    const sameMeta = (a: MidArrowMeta, b: MidArrowMeta) =>
      Math.abs(a.x - b.x) < 0.25 &&
      Math.abs(a.y - b.y) < 0.25 &&
      Math.abs(a.angle - b.angle) < 0.25 &&
      Math.abs(a.labelX - b.labelX) < 0.25 &&
      Math.abs(a.labelY - b.labelY) < 0.25;

    if (forcedMid) {
      setArrowMeta((prev) => (sameMeta(prev, forcedMid) ? prev : forcedMid));
      return;
    }
    const el = pathRef.current;
    if (!el) return;
    try {
      const total = el.getTotalLength();
      if (!Number.isFinite(total) || total <= 1) return;
      const midLen = total * 0.5;
      const pMid = el.getPointAtLength(midLen);
      const pBefore = el.getPointAtLength(Math.max(0, midLen - 3));
      const pAfter = el.getPointAtLength(Math.min(total, midLen + 3));
      const dx = pAfter.x - pBefore.x;
      const dy = pAfter.y - pBefore.y;
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;

      // Offset guard label pill cleanly away from the mid-wire arrow so arrow is always 100% visible
      let lx = pMid.x;
      let ly = pMid.y;
      if (Math.abs(dx) >= Math.abs(dy)) {
        ly = pMid.y - 16;
      } else if (tr?.kind === 'entry') {
        lx = pMid.x;
      } else if (sourceY > targetY) {
        lx = pMid.x + 56;
      } else if (sourceX > targetX) {
        lx = pMid.x - 42;
      } else {
        lx = pMid.x + 48;
      }
      const nextMeta: MidArrowMeta = { x: pMid.x, y: pMid.y, angle, labelX: lx, labelY: ly };
      setArrowMeta((prev) => (sameMeta(prev, nextMeta) ? prev : nextMeta));
    } catch {
      // ignore SVG measurement fallback
    }
  }, [
    edgePath,
    sourceX,
    targetX,
    sourceY,
    targetY,
    tr?.kind,
    forcedMid?.x,
    forcedMid?.y,
    forcedMid?.angle,
    forcedMid?.labelX,
    forcedMid?.labelY,
  ]);

  const pillBorder =
    kind === 'fault'
      ? '#F1BBBC'
      : kind === 'timeout'
      ? '#F2D09B'
      : kind === 'self'
      ? '#B2DFD8'
      : selected
      ? '#008272'
      : '#D1D1D1';
  const pillBg =
    kind === 'fault'
      ? '#FFF5F5'
      : kind === 'timeout'
      ? '#FFF9EE'
      : kind === 'self'
      ? '#F0FAF8'
      : '#FFFFFF';
  const pillText =
    kind === 'fault'
      ? '#A4262C'
      : kind === 'timeout'
      ? '#9A5B00'
      : kind === 'self'
      ? '#008272'
      : '#242424';

  return (
    <>
      <g className="react-flow__edge-path-group">
        {/* Invisible wide click target */}
        <path
          d={edgePath}
          fill="none"
          stroke="transparent"
          strokeWidth={14}
          className="react-flow__edge-interaction"
        />
        {/* Visible orthogonal smooth-step wire (no endpoint marker!) */}
        <path
          ref={pathRef}
          id={id}
          d={edgePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth={selected ? 2.2 : 1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Mid-wire directional arrowhead right at geometric center of the wire */}
        <g
          transform={`translate(${arrowMeta.x}, ${arrowMeta.y}) rotate(${arrowMeta.angle})`}
          style={{ pointerEvents: 'none' }}
        >
          <polygon
            points="-5,-4.2 5.5,0 -5,4.2 -2.8,0"
            fill={strokeColor}
            stroke="#FFFFFF"
            strokeWidth={0.9}
            strokeLinejoin="round"
          />
        </g>
      </g>

      {labelText && kind !== 'entry' && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${arrowMeta.labelX}px, ${arrowMeta.labelY}px)`,
              pointerEvents: 'all',
              borderColor: pillBorder,
              backgroundColor: pillBg,
              color: pillText,
              zIndex: 20,
            }}
            title={
              hasMealyAction
                ? `${labelText} / ${tr?.action?.trim()}`
                : tr?.isDefault
                ? 'Default fallback branch (else)'
                : labelText
            }
            className="px-1.5 py-[1px] rounded-[4px] border text-[9.5px] font-mono-code shadow-2xs cursor-pointer hover:brightness-95 whitespace-nowrap"
          >
            <span>{labelText}</span>
            {hasMealyAction && (
              <span className="ml-1 text-[#008272] font-semibold">/ fx</span>
            )}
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

function computeSmartHandles(
  src: FsmStateNode | undefined,
  tgt: FsmStateNode | undefined,
  isSelf: boolean,
  allNodes: FsmStateNode[]
): { sourceHandle: string; targetHandle: string; bypass?: 'above' | 'below' | 'right' } {
  if (isSelf) {
    return { sourceHandle: 'right', targetHandle: 'right-in' };
  }
  if (!src || !tgt) {
    return { sourceHandle: 'bottom', targetHandle: 'top' };
  }
  if (src.type === 'entry') {
    return { sourceHandle: 'bottom', targetHandle: 'top' };
  }

  const dx = tgt.position.x - src.position.x;
  const dy = tgt.position.y - src.position.y;

  // Detect if another card sits directly between src and tgt horizontally
  const hasHorizontalBlocker =
    Math.abs(dy) < 90 &&
    Math.abs(dx) > 220 &&
    allNodes.some((n) => {
      if (n.id === src.id || n.id === tgt.id || n.type === 'entry') return false;
      const minX = Math.min(src.position.x, tgt.position.x) + 120;
      const maxX = Math.max(src.position.x, tgt.position.x) - 20;
      const sameRow = Math.abs(n.position.y - (src.position.y + tgt.position.y) / 2) < 76;
      return sameRow && n.position.x > minX && n.position.x < maxX;
    });

  if (hasHorizontalBlocker) {
    return {
      sourceHandle: 'top-out',
      targetHandle: 'top',
      bypass: 'above',
    };
  }

  // Detect if another card sits directly between src and tgt vertically
  const hasVerticalBlocker =
    Math.abs(dx) < 120 &&
    Math.abs(dy) > 200 &&
    allNodes.some((n) => {
      if (n.id === src.id || n.id === tgt.id || n.type === 'entry') return false;
      const minY = Math.min(src.position.y, tgt.position.y) + 60;
      const maxY = Math.max(src.position.y, tgt.position.y) - 20;
      const sameCol = Math.abs(n.position.x - (src.position.x + tgt.position.x) / 2) < 120;
      return sameCol && n.position.y > minY && n.position.y < maxY;
    });

  if (hasVerticalBlocker) {
    return {
      sourceHandle: 'right-mid',
      targetHandle: 'right-in',
      bypass: 'right',
    };
  }

  // Target significantly to the right (same row) -> dead-straight horizontal wire
  if (dx > 90 && Math.abs(dy) < 110) {
    return { sourceHandle: 'right-mid', targetHandle: 'left' };
  }
  // Target significantly to the left (same row) -> dead-straight horizontal wire
  if (dx < -90 && Math.abs(dy) < 110) {
    return { sourceHandle: 'left-out', targetHandle: 'right-in' };
  }
  // Going back upward (e.g. STATE_PROCESS -> STATE_IDLE)
  if (dy < -40) {
    return { sourceHandle: 'top-out', targetHandle: 'bottom-in' };
  }
  // Diagonal down-left from top row (e.g. STATE_INIT -> STATE_IDLE)
  if (src.position.y < 140 && dx < -80) {
    return { sourceHandle: 'left-out', targetHandle: 'top' };
  }
  // Diagonal down-right from top row -> right column
  if (src.position.y < 140 && dx > 80) {
    return { sourceHandle: 'right-mid', targetHandle: 'top' };
  }
  // Diagonal down-left in main grid (e.g. STATE_ACQUIRE -> STATE_PROCESS)
  if (dx < -120) {
    return { sourceHandle: 'bottom', targetHandle: 'right-top-in' };
  }
  if (dx > 120) {
    return { sourceHandle: 'bottom', targetHandle: 'left' };
  }
  return { sourceHandle: 'bottom', targetHandle: 'top' };
}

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
  canUndo: boolean;
  canRedo: boolean;
  canDelete: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onDeleteSelected: () => void;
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
  canUndo,
  canRedo,
  canDelete,
  onUndo,
  onRedo,
  onDeleteSelected,
  onToggleSnapGrid,
  onAutoLayout,
  onSelectNode,
  onSelectTransition,
  onNodePositionChange,
  onConnectTransition,
  onDropPaletteData,
}) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const { fitBounds, zoomIn, zoomOut, zoomTo, screenToFlowPosition } =
    useReactFlow();
  const { zoom } = useViewport();

  const fitDiagramWithLoops = useCallback(
    (duration = 0) => {
      if (fsmNodes.length === 0) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const hasSelfLoop = transitions.some((t) => t.source === t.target);
      for (const n of fsmNodes) {
        const w = n.type === 'entry' ? 28 : 172;
        const h = n.type === 'entry' ? 28 : 92;
        minX = Math.min(minX, n.position.x);
        minY = Math.min(minY, n.position.y);
        maxX = Math.max(maxX, n.position.x + w);
        maxY = Math.max(maxY, n.position.y + h);
      }
      // Reserve extra right gutter so self-loop [poll] pill is never clipped in Split View
      if (hasSelfLoop) {
        maxX += 84;
      }
      fitBounds(
        {
          x: minX - 24,
          y: minY - 36,
          width: maxX - minX + 48,
          height: maxY - minY + 72,
        },
        { padding: 0.08, duration }
      );
    },
    [fsmNodes, transitions, fitBounds]
  );

  // Initial fit once canvas mounts so Split View immediately shows full diagram + [poll]
  useEffect(() => {
    const id = requestAnimationFrame(() => fitDiagramWithLoops(0));
    return () => cancelAnimationFrame(id);
  }, []);

  const errorTargets = useMemo(() => {
    const set = new Set<string>();
    for (const p of problems) {
      if (p.severity === 'error' && p.targetId) set.add(p.targetId);
    }
    return set;
  }, [problems]);

  const nodeMap = useMemo(() => {
    const m = new Map<string, FsmStateNode>();
    for (const n of fsmNodes) m.set(n.id, n);
    return m;
  }, [fsmNodes]);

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
          parentName: n.parentId ? nodeMap.get(n.parentId)?.name : undefined,
        },
      })),
    [fsmNodes, nodeMap, selectedNodeId, activeSimStateId, activeElapsedMs, errorTargets]
  );

  const rfEdges = useMemo(
    () =>
      transitions.map((t) => {
        const isSelf = t.source === t.target;
        const { sourceHandle, targetHandle, bypass } = computeSmartHandles(
          nodeMap.get(t.source),
          nodeMap.get(t.target),
          isSelf,
          fsmNodes
        );
        return {
          id: t.id,
          source: t.source,
          target: t.target,
          type: 'fsmEdge',
          selected: t.id === selectedTransitionId,
          sourceHandle,
          targetHandle,
          data: {
            transition: t,
            hasError: errorTargets.has(t.id),
            bypass,
          },
        };
      }),
    [transitions, nodeMap, fsmNodes, selectedTransitionId, errorTargets]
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
      {/* Slim Canvas Toolbar — clean, no duplicate zoom label */}
      <div className="h-[34px] px-3 flex items-center justify-between gap-2 border-b border-[#E1DFDD] bg-white shrink-0">
        <span className="text-[13px] font-semibold text-[#242424] truncate">
          Statechart Diagram — {projectName.replace(/\./g, '_')}
        </span>
        <div className="flex items-center gap-1 text-[11.5px] text-[#424242] shrink-0">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="p-1 rounded-[4px] hover:bg-[#F5F5F5] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          >
            <ArrowUndo16Regular />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="p-1 rounded-[4px] hover:bg-[#F5F5F5] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          >
            <ArrowRedo16Regular />
          </button>
          <button
            type="button"
            disabled={!canDelete}
            onClick={onDeleteSelected}
            title="Delete selected block or transition (Delete)"
            aria-label="Delete selected block"
            className="p-1 rounded-[4px] hover:bg-[#FDE7E9] hover:text-[#D13438] disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-[#424242] cursor-pointer"
          >
            <Delete16Regular />
          </button>
          <span className="w-[1px] h-4 bg-[#E1DFDD] mx-1" />
          <button
            type="button"
            onClick={() => {
              onAutoLayout();
              setTimeout(() => fitDiagramWithLoops(220), 60);
            }}
            title="Interconnect-aware Auto-Layout"
            className="flex items-center gap-1 px-2 py-1 rounded-[4px] hover:bg-[#F5F5F5] cursor-pointer whitespace-nowrap"
          >
            <ArrowClockwise16Regular />
            <span>Auto-Layout</span>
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
        </div>
      </div>

      {/* React Flow Viewport */}
      <div
        ref={wrapperRef}
        data-theme="light"
        className="relative flex-1 min-h-0 min-w-0 w-full bg-white overflow-hidden"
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
          minZoom={0.35}
          maxZoom={2.0}
          className="light"
          defaultEdgeOptions={{ type: 'fsmEdge' }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={16}
            size={1}
            color="#D2D0CE"
            bgColor="#FFFFFF"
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
          className="absolute top-3 right-3 z-10 flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] bg-[#FAFAFA] border border-[#E1DFDD] text-[10.5px] font-medium text-[#424242] shadow-xs hover:border-[#D13438] cursor-pointer"
        >
          <Warning16Regular className="text-[#C87D0A] w-3.5 h-3.5" />
          <span>Global: Watchdog — {globalWatchdogTarget}</span>
        </button>

        {/* Floating Bottom-Right Horizontal Zoom & Fit-to-Page Pill */}
        <div className="absolute bottom-3 right-3 z-10 flex items-center rounded-[4px] bg-white border border-[#E1DFDD] shadow-xs overflow-hidden text-[11.5px]">
          <button
            type="button"
            onClick={() => zoomOut({ duration: 140 })}
            aria-label="Zoom out"
            title="Zoom out"
            className="px-2 py-1 text-[#424242] hover:bg-[#F5F5F5] cursor-pointer"
          >
            <Subtract16Regular />
          </button>
          <button
            type="button"
            onClick={() => zoomTo(1, { duration: 140 })}
            title="Reset zoom to 100%"
            className="px-2.5 py-1 border-x border-[#E1DFDD] font-mono-code text-[#242424] hover:bg-[#F5F5F5] cursor-pointer"
          >
            {zoomPercent}%
          </button>
          <button
            type="button"
            onClick={() => zoomIn({ duration: 140 })}
            aria-label="Zoom in"
            title="Zoom in"
            className="px-2 py-1 text-[#424242] hover:bg-[#F5F5F5] cursor-pointer"
          >
            <Add16Regular />
          </button>
          <button
            type="button"
            onClick={() => fitDiagramWithLoops(200)}
            aria-label="Fit to page"
            title="Fit diagram to page"
            className="px-2 py-1 border-l border-[#E1DFDD] text-[#424242] hover:bg-[#E6F4F1] hover:text-[#008272] cursor-pointer flex items-center gap-1"
          >
            <FullScreenMaximize16Regular />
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
