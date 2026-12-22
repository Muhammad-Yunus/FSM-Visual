import type { FsmProject, FsmStateNode, FsmTransition } from '../types/fsm.ts';

export interface SimContext {
  currentStateId: string;
  previousStateId: string;
  prevStateDurationUs: number;
  lastHistoryStateId: string;
  historyByParent: Record<string, string>;
  stateEnteredAtMs: number;
  stateTimerUs: number;
  vars: Record<string, number | boolean>;
  eventQueue: string[];
  lastEvent: string;
  pinStates: Record<string, number>;
  logs: Array<{ text: string; tone: 'normal' | 'success' | 'warn' | 'error' }>;
}

function parseInitValue(raw: string, type: string): number | boolean {
  const t = raw.trim();
  if (type === 'bool') {
    return t === 'true' || t === '1';
  }
  if (/^0x[0-9A-Fa-f]+$/i.test(t)) return Number.parseInt(t, 16);
  const cleaned = t.replace(/[ULulFf]+$/, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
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

  for (const v of project.variables ?? []) {
    vars[v.name] = parseInitValue(v.initialValue, v.type);
  }

  for (const tr of project.transitions) {
    const idents = tr.guard.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) ?? [];
    for (const id of idents) {
      if (
        id !== 'true' &&
        id !== 'false' &&
        id !== 'stateTimer' &&
        id !== 'stateTimerMs' &&
        id !== 'lastEvent' &&
        !id.startsWith('EVT_') &&
        !(id in vars)
      ) {
        vars[id] = false;
      }
    }
  }

  const ctx: SimContext = {
    currentStateId: initial?.id ?? '',
    previousStateId: initial?.id ?? '',
    prevStateDurationUs: 0,
    lastHistoryStateId: initial?.id ?? '',
    historyByParent: {},
    stateEnteredAtMs: performance.now(),
    stateTimerUs: 0,
    vars,
    eventQueue: [],
    lastEvent: 'EVT_NONE',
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

// ---------- Safe Recursive-Descent Expression Evaluator (handles nested parens, &&, ||, !, comparisons, arithmetic) ----------

type TokKind = 'num' | 'ident' | 'op' | 'lparen' | 'rparen' | 'eof';
interface Token {
  kind: TokKind;
  value: string;
}

function tokenizeExpr(input: string): Token[] {
  const cleaned = input.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
  const tokens: Token[] = [];
  let i = 0;
  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', value: ')' });
      i++;
      continue;
    }
    const two = cleaned.slice(i, i + 2);
    if (['&&', '||', '==', '!=', '>=', '<='].includes(two)) {
      tokens.push({ kind: 'op', value: two });
      i += 2;
      continue;
    }
    if (['!', '>', '<', '+', '-', '*', '/', '%', '&'].includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i++;
      continue;
    }
    if (/^0x[0-9A-Fa-f]+/i.test(cleaned.slice(i))) {
      const m = cleaned.slice(i).match(/^0x[0-9A-Fa-f]+[ULul]*/i)!;
      tokens.push({ kind: 'num', value: m[0] });
      i += m[0].length;
      continue;
    }
    if (/^\d/.test(ch)) {
      const m = cleaned.slice(i).match(/^\d+(\.\d+)?[ULulFf]*/)!;
      tokens.push({ kind: 'num', value: m[0] });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = cleaned.slice(i).match(/^[A-Za-z_][A-Za-z0-9_.:]*/)!;
      tokens.push({ kind: 'ident', value: m[0] });
      i += m[0].length;
      continue;
    }
    i++;
  }
  tokens.push({ kind: 'eof', value: '' });
  return tokens;
}

function toNum(v: number | boolean | string): number {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  return 0;
}

function evalCppExpr(expr: string, ctx: SimContext): number | boolean | string {
  const tokens = tokenizeExpr(expr);
  let pos = 0;

  const peek = () => tokens[pos] ?? { kind: 'eof', value: '' };
  const consume = () => tokens[pos++] ?? { kind: 'eof', value: '' };

  const parseOr = (): number | boolean | string => {
    let left = parseAnd();
    while (peek().kind === 'op' && peek().value === '||') {
      consume();
      const right = parseAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  };

  const parseAnd = (): number | boolean | string => {
    let left = parseEq();
    while (peek().kind === 'op' && peek().value === '&&') {
      consume();
      const right = parseEq();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  };

  const parseEq = (): number | boolean | string => {
    let left = parseRel();
    while (peek().kind === 'op' && (peek().value === '==' || peek().value === '!=')) {
      const op = consume().value;
      const right = parseRel();
      if (typeof left === 'string' || typeof right === 'string') {
        left = op === '==' ? String(left) === String(right) : String(left) !== String(right);
      } else {
        left = op === '==' ? toNum(left) === toNum(right) : toNum(left) !== toNum(right);
      }
    }
    return left;
  };

  const parseRel = (): number | boolean | string => {
    let left = parseAdd();
    while (
      peek().kind === 'op' &&
      (peek().value === '>=' || peek().value === '<=' || peek().value === '>' || peek().value === '<')
    ) {
      const op = consume().value;
      const right = parseAdd();
      const l = toNum(left);
      const r = toNum(right);
      if (op === '>=') left = l >= r;
      else if (op === '<=') left = l <= r;
      else if (op === '>') left = l > r;
      else left = l < r;
    }
    return left;
  };

  const parseAdd = (): number | boolean | string => {
    let left = parseMul();
    while (peek().kind === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseMul();
      left = op === '+' ? toNum(left) + toNum(right) : toNum(left) - toNum(right);
    }
    return left;
  };

  const parseMul = (): number | boolean | string => {
    let left = parseUnary();
    while (
      peek().kind === 'op' &&
      (peek().value === '*' || peek().value === '/' || peek().value === '%' || peek().value === '&')
    ) {
      const op = consume().value;
      const right = parseUnary();
      const l = toNum(left);
      const r = toNum(right);
      if (op === '*') left = l * r;
      else if (op === '/') left = r === 0 ? 0 : l / r;
      else if (op === '%') left = r === 0 ? 0 : l % r;
      else left = Math.trunc(l) & Math.trunc(r);
    }
    return left;
  };

  const parseUnary = (): number | boolean | string => {
    if (peek().kind === 'op' && peek().value === '!') {
      consume();
      return !Boolean(parseUnary());
    }
    if (peek().kind === 'op' && peek().value === '-') {
      consume();
      return -toNum(parseUnary());
    }
    return parsePrimary();
  };

  const parsePrimary = (): number | boolean | string => {
    const tok = peek();
    if (tok.kind === 'lparen') {
      consume();
      const inner = parseOr();
      if (peek().kind === 'rparen') consume();
      return inner;
    }
    if (tok.kind === 'num') {
      consume();
      if (/^0x/i.test(tok.value)) return Number.parseInt(tok.value.replace(/[ULul]+$/, ''), 16);
      return Number(tok.value.replace(/[ULulFf]+$/, '')) || 0;
    }
    if (tok.kind === 'ident') {
      consume();
      const name = tok.value;
      if (name === 'true') return true;
      if (name === 'false') return false;
      if (name === 'HIGH') return 1;
      if (name === 'LOW') return 0;
      if (name === 'stateTimer') return ctx.stateTimerUs;
      if (name === 'stateTimerMs') return Math.floor(ctx.stateTimerUs / 1000);
      if (name === 'lastEvent') return ctx.lastEvent;
      if (name.startsWith('FSM_Event::')) return name.slice('FSM_Event::'.length);
      if (name.startsWith('EVT_')) return name;
      if (name in ctx.vars) return ctx.vars[name];
      return 0;
    }
    return 0;
  };

  try {
    return parseOr();
  } catch {
    return false;
  }
}

export function evaluateGuardExpression(guard: string, ctx: SimContext): boolean {
  const trimmed = guard.trim();
  if (!trimmed) return false;
  return Boolean(evalCppExpr(trimmed, ctx));
}

function executeSimpleStatement(stmt: string, ctx: SimContext): void {
  const s = stmt.replace(/;+$/, '').trim();
  if (!s || s.startsWith('//')) return;

  // Handle inline `if (cond) { body }`
  const ifMatch = s.match(/^if\s*\(([\s\S]+?)\)\s*\{([\s\S]*)\}$/);
  if (ifMatch) {
    if (evaluateGuardExpression(ifMatch[1], ctx)) {
      for (const inner of ifMatch[2].split(';')) {
        executeSimpleStatement(inner, ctx);
      }
    }
    return;
  }

  // Push event from action/ISR simulation
  const pushEvtMatch = s.match(/^pushEventISR\s*\(\s*(?:FSM_Event::)?([A-Za-z0-9_]+)\s*\)$/);
  if (pushEvtMatch) {
    if (ctx.eventQueue.length < 16) ctx.eventQueue.push(pushEvtMatch[1]);
    return;
  }

  // ++ / --
  const incMatch = s.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*\+\+$/);
  if (incMatch) {
    const v = incMatch[1];
    ctx.vars[v] = toNum(ctx.vars[v] ?? 0) + 1;
    return;
  }
  const decMatch = s.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*--$/);
  if (decMatch) {
    const v = decMatch[1];
    ctx.vars[v] = toNum(ctx.vars[v] ?? 0) - 1;
    return;
  }

  // Compound assignments (+=, -=, *=, /=)
  const compAssign = s.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(\+|-|\*|\/)=\s*(.+)$/);
  if (compAssign) {
    const [, targetVar, op, rhs] = compAssign;
    const cur = toNum(ctx.vars[targetVar] ?? 0);
    const val = toNum(evalCppExpr(rhs, ctx));
    if (op === '+') ctx.vars[targetVar] = cur + val;
    else if (op === '-') ctx.vars[targetVar] = cur - val;
    else if (op === '*') ctx.vars[targetVar] = cur * val;
    else if (op === '/') ctx.vars[targetVar] = val === 0 ? cur : cur / val;
    return;
  }

  // Simple assignment (=)
  const assignMatch = s.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
  if (assignMatch) {
    const targetVar = assignMatch[1];
    const rhs = assignMatch[2].trim();
    if (rhs.includes('analogRead')) {
      ctx.vars[targetVar] = Number(ctx.vars.adc_raw_value ?? 1024);
      return;
    }
    const val = evalCppExpr(rhs, ctx);
    if (targetVar === 'stateTimer') {
      ctx.stateTimerUs = toNum(val);
      ctx.stateEnteredAtMs = performance.now();
    } else if (targetVar === 'stateTimerMs') {
      ctx.stateTimerUs = toNum(val) * 1000;
      ctx.stateEnteredAtMs = performance.now();
    } else {
      ctx.vars[targetVar] = typeof val === 'string' ? 0 : val;
    }
    return;
  }

  const serialMatch = s.match(/^Serial\.println\s*\(\s*"([^"]*)"\s*\)$/);
  if (serialMatch) {
    ctx.logs.push({ text: serialMatch[1], tone: 'normal' });
    return;
  }

  const dwMatch = s.match(/^digitalWriteFast\s*\(\s*([^,]+)\s*,\s*(HIGH|LOW|1|0)\s*\)$/);
  if (dwMatch) {
    ctx.pinStates[dwMatch[1].trim()] = dwMatch[2] === 'HIGH' || dwMatch[2] === '1' ? 1 : 0;
  }
}

export function executeActionBlock(actionCode: string, ctx: SimContext): void {
  const cleaned = actionCode.replace(/\/\*[\s\S]*?\*\//g, '');
  // Preserve multi-line if (...) { ... } while handling semicolon-separated statements
  const statements: string[] = [];
  let buffer = '';
  let braceDepth = 0;

  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    buffer = buffer ? `${buffer} ${line}` : line;
    for (const ch of line) {
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    }
    if (braceDepth === 0) {
      if (buffer.includes('if') && buffer.includes('{')) {
        statements.push(buffer);
      } else {
        for (const part of buffer.split(';')) {
          if (part.trim()) statements.push(part.trim());
        }
      }
      buffer = '';
    }
  }
  if (buffer.trim()) statements.push(buffer.trim());

  for (const stmt of statements) {
    executeSimpleStatement(stmt, ctx);
  }
}

function getParentChain(project: FsmProject, stateId: string): FsmStateNode[] {
  const map = new Map(project.nodes.map((n) => [n.id, n]));
  const chain: FsmStateNode[] = [];
  const seen = new Set<string>([stateId]);
  let curr = map.get(stateId);
  while (curr?.parentId && !seen.has(curr.parentId)) {
    const p = map.get(curr.parentId);
    if (!p) break;
    chain.push(p);
    seen.add(p.id);
    curr = p;
  }
  return chain;
}

function performTransition(
  project: FsmProject,
  ctx: SimContext,
  targetNode: FsmStateNode,
  action: string | undefined,
  logText: string,
  tone: 'normal' | 'success' | 'warn' | 'error'
) {
  const srcNode = project.nodes.find((n) => n.id === ctx.currentStateId);
  if (!srcNode || srcNode.id === targetNode.id) return;

  ctx.previousStateId = srcNode.id;
  ctx.prevStateDurationUs = ctx.stateTimerUs;

  if (
    srcNode.type === 'normal' ||
    srcNode.type === 'composite' ||
    srcNode.type === 'isr'
  ) {
    ctx.lastHistoryStateId = srcNode.id;
    if (srcNode.parentId) {
      ctx.historyByParent[srcNode.parentId] = srcNode.id;
    }
  }

  // Exit child + enclosing parents if leaving them
  executeActionBlock(srcNode.onExit, ctx);
  const srcParents = getParentChain(project, srcNode.id);
  const tgtParents = new Set(getParentChain(project, targetNode.id).map((p) => p.id));
  for (const p of srcParents) {
    if (p.id !== targetNode.id && !tgtParents.has(p.id)) {
      executeActionBlock(p.onExit, ctx);
    }
  }

  // Mealy transition action
  if (action && action.trim()) {
    executeActionBlock(action, ctx);
  }

  ctx.currentStateId = targetNode.id;
  ctx.stateTimerUs = 0;
  ctx.stateEnteredAtMs = performance.now();

  // Enter enclosing parents if entering from outside
  const srcParentIds = new Set(srcParents.map((p) => p.id));
  const toEnterParents = getParentChain(project, targetNode.id).reverse();
  for (const p of toEnterParents) {
    if (p.id !== srcNode.id && !srcParentIds.has(p.id)) {
      executeActionBlock(p.onEntry, ctx);
    }
  }
  executeActionBlock(targetNode.onEntry, ctx);

  ctx.logs.push({ text: logText, tone });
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
    eventQueue: [...ctx.eventQueue],
    historyByParent: { ...ctx.historyByParent },
    pinStates: { ...ctx.pinStates },
    logs: [],
  };

  // Pop one queued event per tick (matches updateFSM() behavior)
  next.lastEvent = next.eventQueue.shift() ?? 'EVT_NONE';

  // 1. Evaluate Global / Any-State Transitions first
  const globalTrans = [...(project.globalTransitions ?? [])]
    .filter((gt) => gt.enabled)
    .sort((a, b) => a.priority - b.priority);
  for (const gt of globalTrans) {
    if (gt.targetId === next.currentStateId) continue;
    let globalMatched = false;
    try {
      globalMatched = evaluateGuardExpression(gt.guard ?? '', next);
    } catch (err) {
      next.logs.push({
        text: `[SIM][ERROR] Global guard error (${gt.label || gt.id}): ${err instanceof Error ? err.message : 'unknown'}`,
        tone: 'error',
      });
      continue;
    }
    if (!globalMatched) continue;
    const targetNode = project.nodes.find((n) => n.id === gt.targetId);
    if (targetNode) {
      performTransition(
        project,
        next,
        targetNode,
        gt.action,
        `[GLOBAL] -> ${targetNode.name} (${gt.label || gt.guard})`,
        targetNode.type === 'fault' ? 'error' : 'warn'
      );
      return next;
    }
  }

  // 2. Bounded hop loop for zero-tick Junction / History / Composite entry resolution
  for (let hop = 0; hop < 8; hop++) {
    const currentNode: FsmStateNode | undefined = project.nodes.find(
      (n) => n.id === next.currentStateId
    );
    if (!currentNode) return next;

    if (currentNode.type === 'history') {
      const scopedId = currentNode.parentId
        ? next.historyByParent[currentNode.parentId]
        : undefined;
      const restoreId = scopedId ?? next.lastHistoryStateId;
      const restoreNode = project.nodes.find((n) => n.id === restoreId);
      if (restoreNode && restoreNode.id !== currentNode.id) {
        performTransition(
          project,
          next,
          restoreNode,
          undefined,
          `[HISTORY] Restored -> ${restoreNode.name}`,
          'success'
        );
        continue;
      }
      return next;
    }

    if (currentNode.type === 'composite' && currentNode.internalEntryTargetId) {
      const subNode = project.nodes.find(
        (n) => n.id === currentNode.internalEntryTargetId
      );
      if (subNode) {
        executeActionBlock(currentNode.onDuring, next);
        performTransition(
          project,
          next,
          subNode,
          undefined,
          `[COMPOSITE] ${currentNode.name} -> ${subNode.name}`,
          'success'
        );
        continue;
      }
    }

    if (currentNode.type !== 'junction') {
      const parents = getParentChain(project, currentNode.id).reverse();
      for (const p of parents) executeActionBlock(p.onDuring, next);
      executeActionBlock(currentNode.onDuring, next);
      next.vars.poll_interval = toNum(next.vars.poll_interval ?? 0) + 1;
    }

    const tryOutgoing = (
      owner: FsmStateNode,
      skipDefault = false
    ): 'transitioned' | 'pseudo' | 'none' => {
      const outgoing: FsmTransition[] = project.transitions
        .filter((t) => t.source === owner.id && !(skipDefault && t.isDefault))
        .sort((a, b) => {
          if (Boolean(a.isDefault) !== Boolean(b.isDefault)) return a.isDefault ? 1 : -1;
          return a.priority - b.priority;
        });

      for (const tr of outgoing) {
        let matched = false;
        try {
          const guardTrimmed = (tr.guard ?? '').trim();
          matched = Boolean(tr.isDefault) || !guardTrimmed || evaluateGuardExpression(guardTrimmed, next);
        } catch (err) {
          next.logs.push({
            text: `[SIM][ERROR] Guard error in ${owner.name}: ${err instanceof Error ? err.message : 'unknown'}`,
            tone: 'error',
          });
          continue;
        }
        if (!matched) continue;

        if (tr.target === owner.id) {
          if (tr.action) executeActionBlock(tr.action, next);
          if (/\bpoll_interval\b/.test(tr.guard ?? '')) next.vars.poll_interval = 0;
          if (/\bstateTimer\b/.test(tr.guard ?? '')) {
            next.stateTimerUs = 0;
            next.stateEnteredAtMs = performance.now();
          }
          return 'transitioned';
        }

        const targetNode = project.nodes.find((n) => n.id === tr.target);
        if (targetNode) {
          performTransition(
            project,
            next,
            targetNode,
            tr.action,
            `[FSM] ${owner.name} -> ${targetNode.name} (${
              tr.isDefault ? 'else' : tr.pillLabel || tr.guard
            })`,
            targetNode.type === 'fault' ? 'error' : 'success'
          );
          const isPseudo =
            targetNode.type === 'junction' ||
            targetNode.type === 'history' ||
            (targetNode.type === 'composite' && Boolean(targetNode.internalEntryTargetId));
          return isPseudo || owner.type === 'junction' ? 'pseudo' : 'transitioned';
        }
      }
      return 'none';
    };

    // Check parent transitions first (HSM preemption; skip parent 'else' to match codegen)
    const parentChain = getParentChain(project, currentNode.id).reverse();
    let parentResult: 'transitioned' | 'pseudo' | 'none' = 'none';
    for (const p of parentChain) {
      parentResult = tryOutgoing(p, true);
      if (parentResult !== 'none') break;
    }
    if (parentResult === 'pseudo') continue;
    if (parentResult === 'transitioned') return next;

    const selfResult = tryOutgoing(currentNode, false);
    if (selfResult === 'pseudo') continue;
    if (selfResult === 'transitioned') return next;

    // Watchdog / per-state timeout fallback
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
        performTransition(
          project,
          next,
          faultNode,
          undefined,
          `[WDT] Timeout (${currentNode.timeoutFallbackMs} ms) -> ${faultNode.name}`,
          'error'
        );
      }
    }

    return next;
  }

  next.logs.push({
    text: `[SIM][WARN] Pseudo-state hop limit (8) reached at ${next.currentStateId}. Check for junction/history cycle.`,
    tone: 'warn',
  });
  return next;
}

export function extractQuickTriggersFromProject(project: FsmProject): string[] {
  const found = new Set<string>();
  for (const it of project.interrupts ?? []) {
    if (it.enabled && it.eventName.trim()) {
      found.add(`event=${it.eventName.trim().toUpperCase()}`);
    }
  }
  for (const gt of project.globalTransitions ?? []) {
    if (!gt.enabled) continue;
    const matches = gt.guard.match(/\b(EVT_[A-Za-z0-9_]+)\b/g) ?? [];
    for (const m of matches) {
      found.add(`event=${m}`);
    }
  }
  for (const tr of project.transitions) {
    if (tr.kind === 'entry' || tr.isDefault) continue;
    const g = tr.guard.trim();
    if (!g) continue;
    const matches = g.match(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g) ?? [];
    for (const m of matches) {
      if (
        m === 'stateTimer' ||
        m === 'stateTimerMs' ||
        m === 'true' ||
        m === 'false' ||
        m === 'poll_interval' ||
        m === 'lastEvent'
      ) {
        continue;
      }
      if (m.startsWith('EVT_')) {
        found.add(`event=${m}`);
      } else if (m === 'fault_flag') {
        found.add('fault_flag=1');
      } else {
        found.add(m);
      }
    }
  }
  return Array.from(found).slice(0, 8);
}
