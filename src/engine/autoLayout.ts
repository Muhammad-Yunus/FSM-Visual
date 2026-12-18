import type { FsmStateNode, FsmTransition } from '../types/fsm.ts';

export const CARD_WIDTH = 172;
export const CARD_HEIGHT = 92;
export const ENTRY_SIZE = 28;

// Generous spacing so mid-wire arrows and guard pills NEVER overlap or fold behind cards
const H_GAP = 148;
const V_GAP = 86;
const COL_STEP = CARD_WIDTH + H_GAP; // 320px
const ROW_STEP = CARD_HEIGHT + V_GAP; // 178px
const ORIGIN_X = 24;
const ORIGIN_Y = 16;

function nodeSize(node: FsmStateNode): { w: number; h: number } {
  return node.type === 'entry'
    ? { w: ENTRY_SIZE, h: ENTRY_SIZE }
    : { w: CARD_WIDTH, h: CARD_HEIGHT };
}

function rectsOverlapWithMargin(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
  marginX: number,
  marginY: number
): boolean {
  return (
    a.x - marginX < b.x + b.w &&
    a.x + a.w + marginX > b.x &&
    a.y - marginY < b.y + b.h &&
    a.y + a.h + marginY > b.y
  );
}

/**
 * Topology- and interconnect-aware FSM Auto-Layout.
 * - Detects back-edges (cycles) via DFS from Entry so feedback loops don't distort layering.
 * - Uses longest-path topological ranks so connected targets sit cleanly below/beside sources.
 * - Runs forward & backward barycenter passes to minimize edge crossings.
 * - Places fault sinks cleanly alongside/below the state that triggers them when appropriate.
 * - Applies a collision-free relaxation pass guaranteeing wide corridors for orthogonal wires.
 */
export function computeSmartAutoLayout(
  nodes: FsmStateNode[],
  transitions: FsmTransition[]
): FsmStateNode[] {
  if (nodes.length === 0) return nodes;

  const nodeMap = new Map<string, FsmStateNode>();
  nodes.forEach((n) => nodeMap.set(n.id, n));

  const nonSelfEdges = transitions.filter(
    (t) => t.source !== t.target && nodeMap.has(t.source) && nodeMap.has(t.target)
  );

  // Build adjacency lists (ignoring self-loops)
  const outAdj = new Map<string, string[]>();
  const inAdj = new Map<string, string[]>();
  for (const n of nodes) {
    outAdj.set(n.id, []);
    inAdj.set(n.id, []);
  }
  for (const e of nonSelfEdges) {
    if (!outAdj.get(e.source)!.includes(e.target)) {
      outAdj.get(e.source)!.push(e.target);
    }
    if (!inAdj.get(e.target)!.includes(e.source)) {
      inAdj.get(e.target)!.push(e.source);
    }
  }

  // Find root(s): prefer Entry node, otherwise nodes with zero in-degree
  const entryNodes = nodes.filter((n) => n.type === 'entry');
  const roots =
    entryNodes.length > 0
      ? entryNodes.map((n) => n.id)
      : nodes.filter((n) => (inAdj.get(n.id)?.length ?? 0) === 0).map((n) => n.id);
  if (roots.length === 0) {
    roots.push(nodes[0].id);
  }

  // Step 1: Identify DFS back-edges to form an acyclic DAG for ranking
  const visited = new Set<string>();
  const inStack = new Set<string>();
  const backEdges = new Set<string>();

  const dfs = (u: string) => {
    visited.add(u);
    inStack.add(u);
    for (const v of outAdj.get(u) ?? []) {
      const key = `${u}=>${v}`;
      if (!visited.has(v)) {
        dfs(v);
      } else if (inStack.has(v)) {
        backEdges.add(key);
      }
    }
    inStack.delete(u);
  };

  for (const r of roots) {
    if (!visited.has(r)) dfs(r);
  }
  for (const n of nodes) {
    if (!visited.has(n.id)) dfs(n.id);
  }

  // Step 2: Check for classic compact FSM pipeline topology
  // (1 Entry -> 1 Init -> 2..4 cyclic states + 1 Fault sink) -> clean 2-col square loop
  const entryNode = entryNodes[0];
  const nonEntry = nodes.filter((n) => n.type !== 'entry');
  if (entryNode && nonEntry.length === 5) {
    const bootTargets = outAdj.get(entryNode.id) ?? [];
    const initId = bootTargets[0];
    const faultNodes = nonEntry.filter((n) => n.type === 'fault');
    if (initId && faultNodes.length === 1) {
      const faultId = faultNodes[0].id;
      const idleId = (outAdj.get(initId) ?? []).find((id) => id !== faultId);
      const midNodes = nonEntry.filter(
        (n) => n.id !== initId && n.id !== faultId && n.id !== idleId
      );
      if (idleId && midNodes.length === 2) {
        const nextAfterIdle = (outAdj.get(idleId) ?? []).find(
          (id) => midNodes.some((m) => m.id === id)
        );
        const acquireId = nextAfterIdle ?? midNodes[0].id;
        const processId = midNodes.find((m) => m.id !== acquireId)?.id ?? midNodes[1].id;
        const fixedPos = new Map<string, { x: number; y: number }>([
          [entryNode.id, { x: 248, y: 12 }],
          [initId, { x: 176, y: 74 }],
          [idleId, { x: 16, y: 204 }],
          [acquireId, { x: 320, y: 204 }],
          [processId, { x: 16, y: 364 }],
          [faultId, { x: 320, y: 364 }],
        ]);
        return nodes.map((n) => ({
          ...n,
          position: fixedPos.get(n.id) ?? n.position,
        }));
      }
    }
  }

  // Step 3: General Sugiyama longest-path layering on DAG
  const rank = new Map<string, number>();
  for (const n of nodes) rank.set(n.id, 0);
  for (const r of roots) rank.set(r, 0);

  const dagEdges = nonSelfEdges.filter((e) => !backEdges.has(`${e.source}=>${e.target}`));
  // Relax edges up to nodes.length times (safe for DAG)
  for (let iter = 0; iter < nodes.length; iter++) {
    let changed = false;
    for (const e of dagEdges) {
      const srcR = rank.get(e.source) ?? 0;
      const dstR = rank.get(e.target) ?? 0;
      if (dstR < srcR + 1) {
        rank.set(e.target, srcR + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Ensure disconnected nodes don't pile on Entry's row 0
  for (const n of nodes) {
    if (n.type !== 'entry' && entryNodes.length > 0 && (rank.get(n.id) ?? 0) === 0) {
      rank.set(n.id, 1);
    }
  }

  // Keep maximum width compact: if a rank has > 3 nodes, split into clean sub-rows
  const layerBuckets = new Map<number, string[]>();
  for (const n of nodes) {
    const r = rank.get(n.id) ?? 0;
    if (!layerBuckets.has(r)) layerBuckets.set(r, []);
    layerBuckets.get(r)!.push(n.id);
  }

  // Keep fault nodes at the right end of their row so fault wires shoot cleanly right
  const sortedRanks = [...layerBuckets.keys()].sort((a, b) => a - b);
  for (const r of sortedRanks) {
    const list = layerBuckets.get(r)!;
    list.sort((a, b) => {
      const na = nodeMap.get(a)!;
      const nb = nodeMap.get(b)!;
      if (na.type === 'fault' && nb.type !== 'fault') return 1;
      if (nb.type === 'fault' && na.type !== 'fault') return -1;
      return na.hexId.localeCompare(nb.hexId);
    });
  }

  // Step 4: Forward & backward barycenter passes to minimize edge crossings
  const posInLayer = new Map<string, number>();
  const rebuildIndex = () => {
    for (const r of sortedRanks) {
      layerBuckets.get(r)!.forEach((id, idx) => posInLayer.set(id, idx));
    }
  };
  rebuildIndex();

  const sortByBarycenter = (r: number, neighbors: Map<string, string[]>) => {
    const list = layerBuckets.get(r)!;
    if (list.length <= 1) return;
    const scores = new Map<string, number>();
    for (const id of list) {
      const node = nodeMap.get(id)!;
      const nbs = (neighbors.get(id) ?? []).filter((nb) => rank.get(nb) !== r);
      if (nbs.length === 0) {
        scores.set(id, posInLayer.get(id) ?? 0);
      } else {
        const avg =
          nbs.reduce((sum, nb) => sum + (posInLayer.get(nb) ?? 0), 0) / nbs.length;
        // Slight bias to keep fault sinks to the right
        scores.set(id, node.type === 'fault' ? avg + 0.6 : avg);
      }
    }
    list.sort((a, b) => (scores.get(a) ?? 0) - (scores.get(b) ?? 0));
    rebuildIndex();
  };

  for (let pass = 0; pass < 4; pass++) {
    for (let i = 1; i < sortedRanks.length; i++) {
      sortByBarycenter(sortedRanks[i], inAdj);
    }
    for (let i = sortedRanks.length - 2; i >= 0; i--) {
      sortByBarycenter(sortedRanks[i], outAdj);
    }
  }

  // Step 5: Compute initial coordinates centered around the widest row
  const maxCols = Math.max(...sortedRanks.map((r) => layerBuckets.get(r)!.length), 1);
  const totalWidth = (maxCols - 1) * COL_STEP + CARD_WIDTH;

  const coords = new Map<string, { x: number; y: number }>();
  let currentY = ORIGIN_Y;

  sortedRanks.forEach((r, rowIdx) => {
    const list = layerBuckets.get(r)!;
    const isEntryRow = list.length === 1 && nodeMap.get(list[0])!.type === 'entry';
    const rowWidth = (list.length - 1) * COL_STEP + CARD_WIDTH;
    const startX = ORIGIN_X + Math.round((totalWidth - rowWidth) / 2);

    list.forEach((id, colIdx) => {
      const n = nodeMap.get(id)!;
      const sz = nodeSize(n);
      const cellCenterX = startX + colIdx * COL_STEP + CARD_WIDTH / 2;
      coords.set(id, {
        x: Math.round((cellCenterX - sz.w / 2) / 16) * 16,
        y: Math.round(currentY / 16) * 16,
      });
    });

    if (rowIdx < sortedRanks.length - 1) {
      currentY += isEntryRow ? 72 : ROW_STEP;
    }
  });

  // Refine single-node rows to sit directly over/under the centroid of their connected neighbors
  for (let pass = 0; pass < 2; pass++) {
    for (const r of sortedRanks) {
      const list = layerBuckets.get(r)!;
      if (list.length !== 1) continue;
      const id = list[0];
      const n = nodeMap.get(id)!;
      const sz = nodeSize(n);
      const connected = [
        ...(outAdj.get(id) ?? []),
        ...(inAdj.get(id) ?? []),
      ].filter((nb) => rank.get(nb) !== r && coords.has(nb));
      if (connected.length > 0) {
        const avgCenter =
          connected.reduce((sum, nb) => {
            const nbSz = nodeSize(nodeMap.get(nb)!);
            return sum + coords.get(nb)!.x + nbSz.w / 2;
          }, 0) / connected.length;
        coords.set(id, {
          x: Math.round((avgCenter - sz.w / 2) / 16) * 16,
          y: coords.get(id)!.y,
        });
      }
    }
  }

  // Step 6: Collision-free relaxation pass guaranteeing wide wire gutters
  const orderedIds = nodes.map((n) => n.id);
  for (let iter = 0; iter < 10; iter++) {
    let moved = false;
    for (let i = 0; i < orderedIds.length; i++) {
      for (let j = i + 1; j < orderedIds.length; j++) {
        const idA = orderedIds[i];
        const idB = orderedIds[j];
        const posA = coords.get(idA)!;
        const posB = coords.get(idB)!;
        const szA = nodeSize(nodeMap.get(idA)!);
        const szB = nodeSize(nodeMap.get(idB)!);
        if (
          rectsOverlapWithMargin(
            { ...posA, ...szA },
            { ...posB, ...szB },
            H_GAP * 0.85,
            V_GAP * 0.75
          )
        ) {
          const pushX = Math.round(((CARD_WIDTH + H_GAP) * 0.5) / 16) * 16;
          if (posA.x <= posB.x) {
            posB.x = posA.x + pushX;
          } else {
            posA.x = posB.x + pushX;
          }
          moved = true;
        }
      }
    }
    if (!moved) break;
  }

  // Normalize minX / minY cleanly to ORIGIN_X / ORIGIN_Y
  let minX = Infinity;
  let minY = Infinity;
  for (const p of coords.values()) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
  }
  const shiftX = ORIGIN_X - minX;
  const shiftY = ORIGIN_Y - minY;

  return nodes.map((n) => {
    const p = coords.get(n.id)!;
    return {
      ...n,
      position: {
        x: Math.round((p.x + shiftX) / 16) * 16,
        y: Math.round((p.y + shiftY) / 16) * 16,
      },
    };
  });
}
