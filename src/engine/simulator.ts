import type { FsmProject, FsmStateNode, FsmTransition } from '../types/fsm.ts';

export interface SimContext {
  currentStateId: string;
  lastHistoryStateId: string;
  stateEnteredAtMs: number;
  stateTimerUs: number;
  vars: Record<string, number | boolean>;
  pinStates: Record<string, number>;
  logs: Array<{ text: string; tone: 'normal' | 'success' | 'warn' | 'error' }>;
}

export function createInitialSimContext(project: FsmProject): SimContext {
  const entry = project.nodes.find((n) => n.type === 'entry');
  const entryEdge = entry
    ? project.transitions.find((t) => t.source === entry.id)
    : undefined;
  const initial =
    project.nodes.find((n) => n.id === entryEdge?.target) ??
    project.nodes.find((n) => n.type !== 'entry');

  const vars: Record<string, number | boolean> = {
    sys_ready: true,
    dma_complete: false,
    buffer_ready: true,
    process_complete: false,
    fault_flag: 0,
    poll_interval: 0,
    sampleIndex: 0,
    retry_count: 0,
    gpio_edge_flag: false,
    adc_raw_value: 1024,
    pwm_duty: 2048,
    i2c_rx_byte: 0,
    spi_rx_byte: 0,
    uart_rx_byte: 0,
    packet_ready: false,
    can_rx_ready: false,
    pit_tick_flag: false,
    pit_tick_count: 0,
    ping_active: false,
    sd_logged: false,
    fs_ready: false,
    qdec_pos: 0,
    event_ready: false,
  };

  for (const tr of project.transitions) {
    const idents = tr.guard.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) ?? [];
    for (const id of idents) {
      if (
        id !== 'true' &&
        id !== 'false' &&
        id !== 'stateTimer' &&
        !(id in vars)
      ) {
        vars[id] = false;
      }
    }
  }

  const ctx: SimContext = {
    currentStateId: initial?.id ?? '',
    lastHistoryStateId: initial?.id ?? '',
    stateEnteredAtMs: performance.now(),
    stateTimerUs: 0,
    vars,
    pinStates: {},
    logs: [],
  };

  if (initial) {
    executeActionBlock(initial.onEntry, ctx);
    ctx.logs.push({
      text: `[FSM] Booted -> ${initial.name} (${initial.hexId})`,
      tone: 'success',
    });
  }

  return ctx;
}

function resolveOperand(
  token: string,
  ctx: SimContext
): number | boolean | string {
  const t = token.trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'HIGH') return 1;
  if (t === 'LOW') return 0;
  if (t === 'stateTimer') return ctx.stateTimerUs;
  if (/^\d+(\.\d+)?(UL|ul|U|u|L|l)?$/.test(t)) {
    return Number(t.replace(/[ULul]+$/, ''));
  }
  if (/^0x[0-9A-Fa-f]+$/.test(t)) {
    return Number.parseInt(t, 16);
  }
  if (/^".*"$/.test(t)) {
    return t.slice(1, -1);
  }
  if (t in ctx.vars) return ctx.vars[t];
  return 0;
}

function evalAtomicClause(clause: string, ctx: SimContext): boolean {
  let expr = clause.trim();
  if (!expr) return false;

  while (expr.startsWith('(') && expr.endsWith(')')) {
    expr = expr.slice(1, -1).trim();
  }

  if (expr.startsWith('!')) {
    return !evalAtomicClause(expr.slice(1), ctx);
  }

  const compMatch = expr.match(/^(.+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$/);
  if (compMatch) {
    const left = resolveOperand(compMatch[1], ctx);
    const op = compMatch[2];
    const right = resolveOperand(compMatch[3], ctx);
    const lNum = typeof left === 'boolean' ? (left ? 1 : 0) : Number(left);
    const rNum = typeof right === 'boolean' ? (right ? 1 : 0) : Number(right);
    switch (op) {
      case '==':
        return lNum === rNum;
      case '!=':
        return lNum !== rNum;
      case '>=':
        return lNum >= rNum;
      case '<=':
        return lNum <= rNum;
      case '>':
        return lNum > rNum;
      case '<':
        return lNum < rNum;
    }
  }

  const val = resolveOperand(expr, ctx);
  return Boolean(val);
}

export function evaluateGuardExpression(guard: string, ctx: SimContext): boolean {
  const trimmed = guard.trim();
  if (!trimmed) return false;
  const orParts = trimmed.split('||');
  return orParts.some((orPart) => {
    const andParts = orPart.split('&&');
    return andParts.every((clause) => evalAtomicClause(clause, ctx));
  });
}

export function executeActionBlock(actionCode: string, ctx: SimContext): void {
  const lines = actionCode
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('//'));

  for (const rawLine of lines) {
    const line = rawLine.endsWith(';') ? rawLine.slice(0, -1).trim() : rawLine;

    const incMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\+\+$/);
    if (incMatch) {
      const v = incMatch[1];
      ctx.vars[v] = Number(ctx.vars[v] ?? 0) + 1;
      continue;
    }

    const assignMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
    if (assignMatch) {
      const targetVar = assignMatch[1];
      const val = resolveOperand(assignMatch[2], ctx);
      if (targetVar === 'stateTimer') {
        ctx.stateTimerUs = Number(val) || 0;
        ctx.stateEnteredAtMs = performance.now();
      } else {
        ctx.vars[targetVar] = typeof val === 'string' ? 0 : val;
      }
      continue;
    }

    const serialMatch = line.match(/^Serial\.println\s*\(\s*"([^"]*)"\s*\)$/);
    if (serialMatch) {
      ctx.logs.push({ text: serialMatch[1], tone: 'normal' });
      continue;
    }

    const dwMatch = line.match(
      /^digitalWriteFast\s*\(\s*([^,]+)\s*,\s*(HIGH|LOW|1|0)\s*\)$/
    );
    if (dwMatch) {
      ctx.pinStates[dwMatch[1].trim()] =
        dwMatch[2] === 'HIGH' || dwMatch[2] === '1' ? 1 : 0;
    }
  }
}

export function stepFsmSimulation(
  project: FsmProject,
  ctx: SimContext,
  dtMs: number
): SimContext {
  const next: SimContext = {
    ...ctx,
    stateTimerUs: ctx.stateTimerUs + Math.round(dtMs * 1000),
    vars: { ...ctx.vars },
    pinStates: { ...ctx.pinStates },
    logs: [],
  };

  const currentNode: FsmStateNode | undefined = project.nodes.find(
    (n) => n.id === next.currentStateId
  );
  if (!currentNode) return next;

  // History node automatically restores lastHistoryStateId
  if (currentNode.type === 'history') {
    const restoreNode = project.nodes.find((n) => n.id === next.lastHistoryStateId);
    if (restoreNode && restoreNode.id !== currentNode.id) {
      next.currentStateId = restoreNode.id;
      next.stateTimerUs = 0;
      executeActionBlock(restoreNode.onEntry, next);
      next.logs.push({
        text: `[HISTORY] Restored -> ${restoreNode.name}`,
        tone: 'success',
      });
    }
    return next;
  }

  // Composite state automatically enters internal sub-state if configured
  if (currentNode.type === 'composite' && currentNode.internalEntryTargetId) {
    const subNode = project.nodes.find(
      (n) => n.id === currentNode.internalEntryTargetId
    );
    if (subNode) {
      executeActionBlock(currentNode.onDuring, next);
      next.currentStateId = subNode.id;
      next.stateTimerUs = 0;
      executeActionBlock(subNode.onEntry, next);
      next.logs.push({
        text: `[COMPOSITE] ${currentNode.name} -> ${subNode.name}`,
        tone: 'success',
      });
      return next;
    }
  }

  if (currentNode.type !== 'junction') {
    executeActionBlock(currentNode.onDuring, next);
  }
  next.vars.poll_interval = Number(next.vars.poll_interval ?? 0) + 1;

  const outgoing: FsmTransition[] = project.transitions
    .filter((t) => t.source === currentNode.id)
    .sort((a, b) => a.priority - b.priority);

  for (const tr of outgoing) {
    if (!evaluateGuardExpression(tr.guard, next)) continue;

    if (tr.target === currentNode.id) {
      if (/\bpoll_interval\b/.test(tr.guard)) {
        next.vars.poll_interval = 0;
      }
      if (/\bstateTimer\b/.test(tr.guard)) {
        next.stateTimerUs = 0;
        next.stateEnteredAtMs = performance.now();
      }
      return next;
    }

    const targetNode = project.nodes.find((n) => n.id === tr.target);
    if (targetNode) {
      if (
        currentNode.type === 'normal' ||
        currentNode.type === 'composite' ||
        currentNode.type === 'isr'
      ) {
        next.lastHistoryStateId = currentNode.id;
      }
      executeActionBlock(currentNode.onExit, next);
      next.currentStateId = targetNode.id;
      next.stateTimerUs = 0;
      next.stateEnteredAtMs = performance.now();
      executeActionBlock(targetNode.onEntry, next);
      next.logs.push({
        text: `[FSM] ${currentNode.name} -> ${targetNode.name} (${tr.pillLabel || tr.guard})`,
        tone: targetNode.type === 'fault' ? 'error' : 'success',
      });
      return next;
    }
  }

  // Watchdog / Timeout fallback check (respects watchdogBound !== 'WDT_OFF')
  if (
    currentNode.timeoutFallbackEnabled &&
    currentNode.timeoutFallbackMs > 0 &&
    currentNode.watchdogBound !== 'WDT_OFF' &&
    next.stateTimerUs >= currentNode.timeoutFallbackMs * 1000
  ) {
    const faultNode = project.nodes.find(
      (n) => n.name === project.globalWatchdogTarget || n.type === 'fault'
    );
    if (faultNode && faultNode.id !== currentNode.id) {
      executeActionBlock(currentNode.onExit, next);
      next.currentStateId = faultNode.id;
      next.stateTimerUs = 0;
      next.stateEnteredAtMs = performance.now();
      executeActionBlock(faultNode.onEntry, next);
      next.logs.push({
        text: `[WDT] Timeout (${currentNode.timeoutFallbackMs} ms) -> ${faultNode.name}`,
        tone: 'error',
      });
    }
  }

  return next;
}

export function extractQuickTriggersFromProject(project: FsmProject): string[] {
  const found = new Set<string>();
  for (const tr of project.transitions) {
    if (tr.kind === 'entry') continue;
    const g = tr.guard.trim();
    if (!g) continue;
    // Extract boolean or comparison variable triggers
    const matches = g.match(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g) ?? [];
    for (const m of matches) {
      if (m === 'stateTimer' || m === 'true' || m === 'false' || m === 'poll_interval') {
        continue;
      }
      if (m === 'fault_flag') {
        found.add('fault_flag=1');
      } else {
        found.add(m);
      }
    }
  }
  return Array.from(found).slice(0, 5);
}
