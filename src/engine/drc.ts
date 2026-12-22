import { findPinSpec, inferPinCategory } from '../data/teensy41Pins.ts';
import type {
  DrcProblem,
  ExpressionLintResult,
  FsmProject,
  FsmStateNode,
  FsmTransition,
} from '../types/fsm.ts';

const VALID_CPP_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

function stripCommentsAndStrings(code: string, keepStrings = false): string {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += '\n';
      }
      i++;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        out += ' ';
        i += 2;
      } else {
        if (ch === '\n') out += '\n';
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === '\\') {
        if (keepStrings) out += ch + (next ?? '');
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      if (keepStrings) out += ch;
      i++;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') {
        if (keepStrings) out += ch + (next ?? '');
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      if (keepStrings) out += ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      if (keepStrings) out += ch;
      else out += ' ';
      i++;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      if (keepStrings) out += ch;
      else out += ' ';
      i++;
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

function hasBalancedDelimiters(code: string): { balanced: boolean; error?: string } {
  const stack: string[] = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;

  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && (inSingle || inDouble)) {
      escaped = true;
      continue;
    }
    if (!inSingle && !inDouble && ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (!inSingle && !inDouble && ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;

    if (ch === '(' || ch === '[' || ch === '{') {
      stack.push(ch);
    } else if (ch === ')' || ch === ']' || ch === '}') {
      const expected = pairs[ch];
      if (stack.pop() !== expected) {
        return { balanced: false, error: `Unmatched '${ch}'` };
      }
    }
  }

  if (inSingle || inDouble) {
    return { balanced: false, error: 'Unterminated string/char literal' };
  }
  if (inBlockComment) {
    return { balanced: false, error: 'Unterminated /* block comment */' };
  }
  if (stack.length > 0) {
    return { balanced: false, error: `Unclosed '${stack[stack.length - 1]}'` };
  }
  return { balanced: true };
}

export function lintCppExpression(
  expr: string,
  kind: 'guard' | 'action',
  isIsrState = false
): ExpressionLintResult {
  const trimmed = expr.trim();

  if (!trimmed) {
    if (kind === 'guard') {
      return {
        valid: false,
        severity: 'error',
        label: '⚠ Missing Guard',
        detail: 'Guard expression cannot be empty (or enable "Default / else")',
      };
    }
    return {
      valid: true,
      severity: 'ok',
      label: '✓ Empty (No-op)',
    };
  }

  const delim = hasBalancedDelimiters(trimmed);
  if (!delim.balanced) {
    return {
      valid: false,
      severity: 'error',
      label: '⚠ Syntax Error',
      detail: delim.error,
    };
  }

  const codeOnly = stripCommentsAndStrings(trimmed, false);

  if (kind === 'guard') {
    if (codeOnly.includes(';')) {
      return {
        valid: false,
        severity: 'error',
        label: '⚠ Syntax Error',
        detail: 'Semicolons are not allowed in boolean guard expressions',
      };
    }
    if (/(^|[^=!<>])=([^=]|$)/.test(codeOnly)) {
      return {
        valid: false,
        severity: 'error',
        label: '⚠ Assignment in Guard',
        detail: "Use '==' for comparison instead of '='",
      };
    }
  } else {
    // Action routine: strip comments first so inline `foo(); // note` and multi-line calls pass cleanly!
    const strippedKeepStr = stripCommentsAndStrings(trimmed, true);
    const compacted = strippedKeepStr.replace(/\s+/g, ' ').trim();
    if (
      compacted &&
      !compacted.startsWith('#') &&
      !compacted.endsWith(';') &&
      !compacted.endsWith('}') &&
      !compacted.endsWith('{') &&
      !compacted.endsWith(':')
    ) {
      return {
        valid: false,
        severity: 'error',
        label: '⚠ Syntax Error',
        detail: 'Action block should end with ";", "{", or "}"',
      };
    }
  }

  // Heap allocation ban (DRC-009)
  if (/\b(malloc|calloc|realloc|free|new\s+[A-Za-z_]|String\s*\()/.test(codeOnly)) {
    return {
      valid: false,
      severity: 'error',
      label: '⚠ Heap Allocation Forbidden',
      detail:
        'Dynamic heap allocation (malloc/new/String) is disallowed for deterministic Teensy 4.1 execution',
    };
  }

  // Expanded ISR safety check (PIN-005)
  if (
    isIsrState &&
    /\b(delay|delayMicroseconds|Serial\.print|Serial\.println|yield|Wire[12]?\.|SD\.|myfs\.|analogRead)\s*/.test(
      codeOnly
    )
  ) {
    return {
      valid: false,
      severity: 'error',
      label: '⚠ ISR Violation',
      detail:
        'Blocking/bus calls (delay, Serial.print, Wire, SD, LittleFS, analogRead) are unsafe inside ISR context; push an event or set a volatile flag instead',
    };
  }

  return {
    valid: true,
    severity: 'ok',
    label: '✓ Valid (C++)',
  };
}

export function validateFsmProject(project: FsmProject): DrcProblem[] {
  const problems: DrcProblem[] = [];
  const nodeMap = new Map<string, FsmStateNode>();
  for (const n of project.nodes) {
    nodeMap.set(n.id, n);
  }

  // DRC-001: Missing or Duplicate Entry Point
  const entryNodes = project.nodes.filter((n) => n.type === 'entry');
  if (entryNodes.length !== 1) {
    problems.push({
      id: 'drc-001-count',
      code: 'DRC-001',
      severity: 'error',
      title: 'Missing or Duplicate Entry Point',
      message:
        entryNodes.length === 0
          ? 'Exactly one Entry Point node is required to define the initial Teensy boot transition.'
          : `Found ${entryNodes.length} Entry Point nodes; exactly 1 is allowed.`,
      targetType: 'project',
    });
  } else {
    const entryOut = project.transitions.filter((t) => t.source === entryNodes[0].id);
    if (entryOut.length !== 1 || !nodeMap.has(entryOut[0].target)) {
      problems.push({
        id: 'drc-001-edge',
        code: 'DRC-001',
        severity: 'error',
        title: 'Entry Point Unconnected',
        message: 'Entry Point must have exactly one outgoing transition to an initial state.',
        targetType: 'state',
        targetId: entryNodes[0].id,
      });
    }
  }

  // DRC-002: Unreachable States (BFS from Entry Point + global transitions + composite internal entry)
  if (entryNodes.length >= 1) {
    const reachable = new Set<string>();
    const queue = [entryNodes[0].id];
    reachable.add(entryNodes[0].id);
    for (const gt of project.globalTransitions ?? []) {
      if (gt.enabled && nodeMap.has(gt.targetId) && !reachable.has(gt.targetId)) {
        reachable.add(gt.targetId);
        queue.push(gt.targetId);
      }
    }
    while (queue.length > 0) {
      const curr = queue.shift()!;
      const currNode = nodeMap.get(curr);
      if (
        currNode?.type === 'composite' &&
        currNode.internalEntryTargetId &&
        nodeMap.has(currNode.internalEntryTargetId) &&
        !reachable.has(currNode.internalEntryTargetId)
      ) {
        reachable.add(currNode.internalEntryTargetId);
        queue.push(currNode.internalEntryTargetId);
      }
      for (const tr of project.transitions) {
        if (tr.source === curr && !reachable.has(tr.target)) {
          reachable.add(tr.target);
          queue.push(tr.target);
        }
      }
    }
    // Propagate reachability upward: if a child state is reachable, its composite ancestors are active too
    let propagated = true;
    while (propagated) {
      propagated = false;
      for (const node of project.nodes) {
        if (reachable.has(node.id) && node.parentId && nodeMap.has(node.parentId) && !reachable.has(node.parentId)) {
          reachable.add(node.parentId);
          propagated = true;
        }
      }
    }
    for (const node of project.nodes) {
      if (node.type !== 'entry' && node.type !== 'fault' && !reachable.has(node.id)) {
        problems.push({
          id: `drc-002-${node.id}`,
          code: 'DRC-002',
          severity: 'error',
          title: `Unreachable State: ${node.name}`,
          message: `State '${node.name}' has no directed path from Entry Point, Composite sub-entry, or Global Transitions.`,
          targetType: 'state',
          targetId: node.id,
        });
      }
    }
  }

  // DRC-003: Dead-End / Trap State (skip entry, fault, history, and children of composite states that have parent exits)
  for (const node of project.nodes) {
    if (node.type === 'entry' || node.type === 'fault' || node.type === 'history') continue;
    const outgoing = project.transitions.filter(
      (t) => t.source === node.id && t.target !== node.id
    );
    const parentHasExit =
      Boolean(node.parentId) &&
      project.transitions.some((t) => t.source === node.parentId && t.target !== node.parentId);
    if (outgoing.length === 0 && !parentHasExit) {
      problems.push({
        id: `drc-003-${node.id}`,
        code: 'DRC-003',
        severity: 'warning',
        title: `Dead-End State: ${node.name}`,
        message: `Non-fault state '${node.name}' has zero outgoing transitions to other states.`,
        targetType: 'state',
        targetId: node.id,
      });
    } else if (node.type === 'junction' && outgoing.length < 2) {
      problems.push({
        id: `drc-003-junc-${node.id}`,
        code: 'DRC-003',
        severity: 'warning',
        title: `Junction Needs Multiple Branches: ${node.name}`,
        message: `Junction '${node.name}' should define at least 2 conditional outgoing branches.`,
        targetType: 'state',
        targetId: node.id,
      });
    }
  }

  // DRC-004, DRC-005, DRC-007, DRC-009: Per-state outgoing transitions
  for (const node of project.nodes) {
    const outgoing = project.transitions.filter((t) => t.source === node.id);
    const seenGuards = new Map<string, FsmTransition>();
    const seenPriorities = new Map<number, FsmTransition>();
    let defaultCount = 0;

    for (const tr of outgoing) {
      const normalizedGuard = tr.guard.trim();

      if (tr.isDefault) {
        defaultCount++;
        if (node.type === 'composite') {
          problems.push({
            id: `drc-004-comp-default-${tr.id}`,
            code: 'DRC-004',
            severity: 'warning',
            title: `Default Branch on Composite Parent ${node.name}`,
            message: `Default (else) transitions on composite parent '${node.name}' are ignored during child preemption so child states are not shadowed.`,
            targetType: 'transition',
            targetId: tr.id,
          });
        }
        if (defaultCount > 1) {
          problems.push({
            id: `drc-004-default-${tr.id}`,
            code: 'DRC-004',
            severity: 'error',
            title: `Multiple Default Branches in ${node.name}`,
            message: `State '${node.name}' has more than one default (else) transition.`,
            targetType: 'transition',
            targetId: tr.id,
          });
        }
      } else if (node.type !== 'entry' && normalizedGuard) {
        const dup = seenGuards.get(normalizedGuard);
        if (dup) {
          problems.push({
            id: `drc-004-guard-${tr.id}`,
            code: 'DRC-004',
            severity: 'error',
            title: `Ambiguous Guard in ${node.name}`,
            message: `Multiple transitions from '${node.name}' share identical guard '${normalizedGuard}'.`,
            targetType: 'transition',
            targetId: tr.id,
          });
        } else {
          seenGuards.set(normalizedGuard, tr);
        }
      }

      if (outgoing.length > 1 && !tr.isDefault) {
        const dupPrio = seenPriorities.get(tr.priority);
        if (dupPrio) {
          problems.push({
            id: `drc-004-prio-${tr.id}`,
            code: 'DRC-004',
            severity: 'warning',
            title: `Equal Transition Priority in ${node.name}`,
            message: `Outgoing transitions from '${node.name}' share priority ${tr.priority}. Reorder priorities in Inspector for explicit evaluation order.`,
            targetType: 'transition',
            targetId: tr.id,
          });
        } else {
          seenPriorities.set(tr.priority, tr);
        }
      }

      // DRC-005: Missing Guard Condition (except Entry and Default/else branches)
      if (node.type !== 'entry' && tr.kind !== 'entry' && !tr.isDefault && !normalizedGuard) {
        problems.push({
          id: `drc-005-${tr.id}`,
          code: 'DRC-005',
          severity: 'error',
          title: `Missing Guard on Transition from ${node.name}`,
          message: `Transition to '${nodeMap.get(tr.target)?.name ?? tr.target}' requires a guard expression or "Default (else)".`,
          targetType: 'transition',
          targetId: tr.id,
        });
      }

      // DRC-007: Only warn on literally unconditional (`true` or empty) self-loops
      if (tr.source === tr.target && (!normalizedGuard || normalizedGuard === 'true')) {
        problems.push({
          id: `drc-007-${tr.id}`,
          code: 'DRC-007',
          severity: 'warning',
          title: `Unconditional Self-Loop in ${node.name}`,
          message: `Self-loop guard '${normalizedGuard || 'empty'}' always fires and has no terminating condition.`,
          targetType: 'transition',
          targetId: tr.id,
        });
      }

      // DRC-009 on transition guard
      if (node.type !== 'entry' && !tr.isDefault && normalizedGuard) {
        const lint = lintCppExpression(normalizedGuard, 'guard', false);
        if (!lint.valid) {
          problems.push({
            id: `drc-009-tr-${tr.id}`,
            code: 'DRC-009',
            severity: 'error',
            title: `Guard C++ Lint Error (${node.name})`,
            message: lint.detail ?? 'Invalid C++ guard expression.',
            targetType: 'transition',
            targetId: tr.id,
          });
        }
      }

      // DRC-009 on Mealy transition action
      if (tr.action && tr.action.trim()) {
        const lint = lintCppExpression(tr.action, 'action', false);
        if (!lint.valid) {
          problems.push({
            id: `drc-009-act-${tr.id}`,
            code: 'DRC-009',
            severity: 'error',
            title: `Transition Action Lint Error (${node.name})`,
            message: lint.detail ?? 'Invalid C++ transition action.',
            targetType: 'transition',
            targetId: tr.id,
          });
        }
      }
    }
  }

  // DRC-006: Unique valid C++ State Name & DRC-008: Composite / HSM Cycle Checks
  const nameCounts = new Map<string, number>();
  for (const node of project.nodes) {
    if (node.type === 'entry') continue;
    nameCounts.set(node.name, (nameCounts.get(node.name) ?? 0) + 1);
  }
  for (const node of project.nodes) {
    if (node.type === 'entry') continue;
    if (!VALID_CPP_IDENT.test(node.name)) {
      problems.push({
        id: `drc-006-ident-${node.id}`,
        code: 'DRC-006',
        severity: 'error',
        title: `Invalid C++ State Identifier: "${node.name}"`,
        message: 'State names must match ^[A-Za-z_][A-Za-z0-9_]*$.',
        targetType: 'state',
        targetId: node.id,
      });
    } else if ((nameCounts.get(node.name) ?? 0) > 1) {
      problems.push({
        id: `drc-006-dup-${node.id}`,
        code: 'DRC-006',
        severity: 'error',
        title: `Duplicate State Name: ${node.name}`,
        message: `Multiple states share the identifier '${node.name}'.`,
        targetType: 'state',
        targetId: node.id,
      });
    }

    if (node.type === 'composite' && !node.internalEntryTargetId) {
      problems.push({
        id: `drc-008-${node.id}`,
        code: 'DRC-008',
        severity: 'error',
        title: `Orphan Composite State: ${node.name}`,
        message: `Composite sub-state '${node.name}' must define an internal entry sub-state target.`,
        targetType: 'state',
        targetId: node.id,
      });
    }

    if (node.parentId) {
      const seen = new Set<string>([node.id]);
      let curr: FsmStateNode | undefined = node;
      while (curr?.parentId) {
        if (seen.has(curr.parentId)) {
          problems.push({
            id: `drc-008-cycle-${node.id}`,
            code: 'DRC-008',
            severity: 'error',
            title: `Circular Composite Hierarchy: ${node.name}`,
            message: `State '${node.name}' has a circular parentId reference.`,
            targetType: 'state',
            targetId: node.id,
          });
          break;
        }
        seen.add(curr.parentId);
        curr = nodeMap.get(curr.parentId);
      }
    }

    // Action Routine checks (DRC-009 & PIN-005)
    const isIsr = node.type === 'isr';
    for (const [hookName, code] of [
      ['On Entry', node.onEntry],
      ['On During', node.onDuring],
      ['On Exit', node.onExit],
    ] as const) {
      if (!code.trim()) continue;
      const lint = lintCppExpression(code, 'action', isIsr);
      if (!lint.valid) {
        const isIsrError = lint.label.includes('ISR');
        problems.push({
          id: `${isIsrError ? 'pin-005' : 'drc-009'}-${node.id}-${hookName}`,
          code: isIsrError ? 'PIN-005' : 'DRC-009',
          severity: 'error',
          title: `${hookName} ${isIsrError ? 'ISR Safety Violation' : 'C++ Lint Error'} in ${node.name}`,
          message: lint.detail ?? 'Invalid C++ action routine.',
          targetType: 'state',
          targetId: node.id,
        });
      }
    }
  }

  // Validate Global Transitions
  for (const gt of project.globalTransitions ?? []) {
    if (!gt.enabled) continue;
    if (!nodeMap.has(gt.targetId)) {
      problems.push({
        id: `drc-gt-target-${gt.id}`,
        code: 'DRC-005',
        severity: 'error',
        title: 'Global Transition Missing Target',
        message: 'An enabled global transition points to a non-existent state.',
        targetType: 'project',
      });
    }
    const gLint = lintCppExpression(gt.guard, 'guard', false);
    if (!gLint.valid) {
      problems.push({
        id: `drc-gt-guard-${gt.id}`,
        code: 'DRC-009',
        severity: 'error',
        title: `Global Transition Guard Error (${gt.label || gt.id})`,
        message: gLint.detail ?? 'Invalid C++ guard in global transition.',
        targetType: 'project',
      });
    }
    if (gt.action?.trim()) {
      const aLint = lintCppExpression(gt.action, 'action', false);
      if (!aLint.valid) {
        problems.push({
          id: `drc-gt-act-${gt.id}`,
          code: 'DRC-009',
          severity: 'error',
          title: `Global Transition Action Error (${gt.label || gt.id})`,
          message: aLint.detail ?? 'Invalid C++ action in global transition.',
          targetType: 'project',
        });
      }
    }
  }

  // Validate Typed Context Variables
  const varNames = new Set<string>();
  for (const v of project.variables ?? []) {
    if (!VALID_CPP_IDENT.test(v.name.trim())) {
      problems.push({
        id: `drc-var-ident-${v.id}`,
        code: 'DRC-006',
        severity: 'error',
        title: `Invalid Variable Name: "${v.name}"`,
        message: 'Variable names must be valid C++ identifiers.',
        targetType: 'project',
      });
    } else if (varNames.has(v.name.trim())) {
      problems.push({
        id: `drc-var-dup-${v.id}`,
        code: 'DRC-006',
        severity: 'error',
        title: `Duplicate Variable Name: ${v.name}`,
        message: `Variable '${v.name}' is declared more than once.`,
        targetType: 'project',
      });
    } else {
      varNames.add(v.name.trim());
    }
    if (
      v.arraySize !== undefined &&
      (!Number.isFinite(v.arraySize) || v.arraySize < 0 || v.arraySize > 65536)
    ) {
      problems.push({
        id: `drc-var-arr-${v.id}`,
        code: 'PIN-004',
        severity: 'error',
        title: `Invalid Array Size: ${v.name}`,
        message: `Variable '${v.name}' arraySize must be between 0 and 65536.`,
        targetType: 'project',
      });
    }
  }

  // Validate Global Hardware Interrupt Sources
  const enabledInterrupts = (project.interrupts ?? []).filter((it) => it.enabled);
  const pitSources = enabledInterrupts.filter((it) => it.sourceType === 'pit');
  const totalPitCount =
    pitSources.length +
    (project.nodes.some((n) => n.peripheralTag === 'INTERVAL_TIMER') ? 1 : 0);
  if (totalPitCount > 4) {
    problems.push({
      id: 'pin-003-pit-limit',
      code: 'PIN-003',
      severity: 'error',
      title: 'IntervalTimer (PIT) Limit Exceeded',
      message: `Teensy 4.1 provides 4 hardware PIT timers, but ${totalPitCount} are configured.`,
      targetType: 'project',
    });
  }
  const intNames = new Set<string>();
  for (const it of enabledInterrupts) {
    if (!VALID_CPP_IDENT.test(it.name.trim())) {
      problems.push({
        id: `pin-int-name-${it.id}`,
        code: 'DRC-006',
        severity: 'error',
        title: `Invalid Interrupt Name: "${it.name}"`,
        message: 'Interrupt source names must be valid C++ identifiers.',
        targetType: 'project',
      });
    } else if (intNames.has(it.name.trim())) {
      problems.push({
        id: `pin-int-dup-${it.id}`,
        code: 'DRC-006',
        severity: 'error',
        title: `Duplicate Interrupt Name: ${it.name}`,
        message: `Interrupt source '${it.name}' is already declared.`,
        targetType: 'project',
      });
    } else {
      intNames.add(it.name.trim());
    }
    if (it.sourceType === 'gpio') {
      const spec = it.pinNumber ? findPinSpec(it.pinNumber) : undefined;
      if (!spec || spec.numericPin === null) {
        problems.push({
          id: `pin-int-pin-${it.id}`,
          code: 'PIN-002',
          severity: 'error',
          title: `Invalid GPIO Interrupt Pin (${it.name})`,
          message: `Interrupt '${it.name}' requires a valid numeric Teensy 4.1 pin (0–41).`,
          targetType: 'project',
        });
      }
    }
  }

  // PIN-001: Cross-check GPIO interrupt pins against each other and allocated pins
  const isrPinOwners = new Map<string, string[]>();
  for (const it of enabledInterrupts) {
    if (it.sourceType !== 'gpio' || !it.pinNumber) continue;
    const spec = findPinSpec(it.pinNumber);
    if (!spec) continue;
    const key = spec.pinKey.toUpperCase();
    const list = isrPinOwners.get(key) ?? [];
    list.push(`ISR ${it.name}`);
    isrPinOwners.set(key, list);
  }
  for (const pin of project.pins) {
    const spec = findPinSpec(pin.pinNumber);
    if (!spec) continue;
    const key = spec.pinKey.toUpperCase();
    if (isrPinOwners.has(key)) {
      isrPinOwners.get(key)!.push(`${pin.name} (${pin.stateName})`);
    }
  }
  for (const [pinKey, owners] of isrPinOwners.entries()) {
    if (owners.length > 1) {
      problems.push({
        id: `pin-001-isr-${pinKey}`,
        code: 'PIN-001',
        severity: 'error',
        title: `GPIO Interrupt Pin Conflict on ${pinKey}`,
        message: `Physical pin ${pinKey} is shared by: ${owners.join(', ')}.`,
        targetType: 'pin',
      });
    }
  }

  // Teensy 4.1 Hardware & Pin Validation (PIN-001..PIN-005)
  const pinOwners = new Map<string, string[]>();
  const i2cPins = new Set<string>();
  let totalDmaBytes = 0;

  for (const node of project.nodes) {
    if (node.dmaEnabled) {
      totalDmaBytes += node.dmaBufferBytes || 2048;
    }
  }

  for (const pin of project.pins) {
    const key = pin.pinNumber.trim().toUpperCase();
    const spec = findPinSpec(key);
    const canonicalKey = spec ? spec.pinKey.toUpperCase() : key;
    const owners = pinOwners.get(canonicalKey) ?? [];
    owners.push(`${pin.name} (${pin.stateName})`);
    pinOwners.set(canonicalKey, owners);

    const category = inferPinCategory(pin.mode);
    if (category === 'i2c' && spec?.numericPin !== null && spec?.numericPin !== undefined) {
      i2cPins.add(String(spec.numericPin));
    }

    if (!spec) {
      problems.push({
        id: `pin-002-unknown-${pin.id}`,
        code: 'PIN-002',
        severity: 'error',
        title: `Unknown Teensy 4.1 Pin: ${pin.pinNumber}`,
        message: `Pin '${pin.pinNumber}' is not a valid Teensy 4.1 header pin (0–41 or SDIO).`,
        targetType: 'pin',
        targetId: pin.id,
      });
      continue;
    }

    if (category === 'analog' && !spec.supportsAdc) {
      problems.push({
        id: `pin-002-adc-${pin.id}`,
        code: 'PIN-002',
        severity: 'error',
        title: `ADC Capability Mismatch on Pin ${pin.pinNumber}`,
        message: `Pin ${pin.pinNumber} does not support Analog ADC (Teensy 4.1 ADC pins are A0–A17: 14–27, 38–41).`,
        targetType: 'pin',
        targetId: pin.id,
      });
    }

    if (category === 'pwm' && !spec.supportsPwm) {
      problems.push({
        id: `pin-002-pwm-${pin.id}`,
        code: 'PIN-002',
        severity: 'error',
        title: `PWM Capability Mismatch on Pin ${pin.pinNumber}`,
        message: `Pin ${pin.pinNumber} is not a FlexPWM/QuadTimer PWM pin on Teensy 4.1.`,
        targetType: 'pin',
        targetId: pin.id,
      });
    }

    if (category === 'i2c' && !spec.i2cBus) {
      problems.push({
        id: `pin-002-i2c-${pin.id}`,
        code: 'PIN-002',
        severity: 'error',
        title: `Invalid I2C Pin ${pin.pinNumber}`,
        message: `Teensy 4.1 hardware I2C buses are strictly Wire (18/19), Wire1 (16/17), and Wire2 (24/25).`,
        targetType: 'pin',
        targetId: pin.id,
      });
    }

    if (category === 'spi' && !spec.spiBus) {
      problems.push({
        id: `pin-002-spi-${pin.id}`,
        code: 'PIN-002',
        severity: 'warning',
        title: `Non-Standard SPI Pin ${pin.pinNumber}`,
        message: `Pin ${pin.pinNumber} is not a default Teensy 4.1 SPI0 (10–13) or SPI1 (0/1/26/27) pin.`,
        targetType: 'pin',
        targetId: pin.id,
      });
    }

    if (category === 'uart' && !spec.uartBus) {
      problems.push({
        id: `pin-002-uart-${pin.id}`,
        code: 'PIN-002',
        severity: 'error',
        title: `Invalid UART Pin ${pin.pinNumber}`,
        message: `Pin ${pin.pinNumber} is not a hardware Serial1–Serial8 RX/TX pin on Teensy 4.1.`,
        targetType: 'pin',
        targetId: pin.id,
      });
    }

    if (category === 'can' && !spec.canBus) {
      problems.push({
        id: `pin-002-can-${pin.id}`,
        code: 'PIN-002',
        severity: 'error',
        title: `Invalid FlexCAN Pin ${pin.pinNumber}`,
        message: `Teensy 4.1 FlexCAN pins are CAN1 (22/23), CAN2 (0/1), and CAN3 (30/31).`,
        targetType: 'pin',
        targetId: pin.id,
      });
    }

    if (category === 'qdec' && !spec.qdecCapable) {
      problems.push({
        id: `pin-002-qdec-${pin.id}`,
        code: 'PIN-002',
        severity: 'warning',
        title: `Non-XBAR QuadEncoder Pin ${pin.pinNumber}`,
        message: `Hardware QuadEncoder requires XBAR-capable pins (0–5, 7, 8, 30, 31, 33, 36, 37).`,
        targetType: 'pin',
        targetId: pin.id,
      });
    }

    if (category === 'sdio' && spec.pinKey !== 'SDIO') {
      problems.push({
        id: `pin-002-sdio-${pin.id}`,
        code: 'PIN-002',
        severity: 'error',
        title: `SDIO Slot Mismatch on Pin ${pin.pinNumber}`,
        message:
          'Teensy 4.1 high-speed 4-bit SDIO uses the dedicated onboard microSD slot (pin SDIO).',
        targetType: 'pin',
        targetId: pin.id,
      });
    }
  }

  // PIN-001: Pin Conflict
  for (const [pinKey, owners] of pinOwners.entries()) {
    if (owners.length > 1) {
      problems.push({
        id: `pin-001-${pinKey}`,
        code: 'PIN-001',
        severity: 'error',
        title: `Pin Conflict on ${pinKey}`,
        message: `Physical pin ${pinKey} is claimed by multiple assignments: ${owners.join(', ')}.`,
        targetType: 'pin',
      });
    }
  }

  // PIN-002: Verify I2C bus pair completeness
  for (const [sda, scl, bus] of [
    ['18', '19', 'Wire'],
    ['17', '16', 'Wire1'],
    ['25', '24', 'Wire2'],
  ] as const) {
    const hasSda = i2cPins.has(sda);
    const hasScl = i2cPins.has(scl);
    if (hasSda !== hasScl) {
      problems.push({
        id: `pin-002-i2c-pair-${bus}`,
        code: 'PIN-002',
        severity: 'warning',
        title: `Incomplete ${bus} I2C Pair`,
        message: `${bus} requires both SDA (${sda}) and SCL (${scl}) allocated together.`,
        targetType: 'pin',
      });
    }
  }

  // PIN-004: DMA Buffer RAM2 budget (512 KB)
  if (totalDmaBytes > 512 * 1024) {
    problems.push({
      id: 'pin-004-ram2',
      code: 'PIN-004',
      severity: 'error',
      title: 'DMAMEM (RAM2) Budget Exceeded',
      message: `Allocated DMA buffers (${(totalDmaBytes / 1024).toFixed(1)} KB) exceed Teensy 4.1 512 KB RAM2 limit.`,
      targetType: 'project',
    });
  }

  return problems;
}
