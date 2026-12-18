import { findPinSpec, inferPinCategory } from '../data/teensy41Pins.ts';
import type {
  DrcProblem,
  ExpressionLintResult,
  FsmProject,
  FsmStateNode,
  FsmTransition,
} from '../types/fsm.ts';

const VALID_CPP_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

function hasBalancedDelimiters(code: string): { balanced: boolean; error?: string } {
  const stack: string[] = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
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
        detail: 'Guard expression cannot be empty',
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

  if (kind === 'guard') {
    if (trimmed.includes(';')) {
      return {
        valid: false,
        severity: 'error',
        label: '⚠ Syntax Error',
        detail: 'Semicolons are not allowed in boolean guard expressions',
      };
    }
    if (/(^|[^=!<>])=([^=]|$)/.test(trimmed)) {
      return {
        valid: false,
        severity: 'error',
        label: '⚠ Assignment in Guard',
        detail: "Use '==' for comparison instead of '='",
      };
    }
  } else {
    // Action routine: non-empty statements must end with semicolon or brace
    const lines = trimmed
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('//'));
    for (const line of lines) {
      if (!line.endsWith(';') && !line.endsWith('{') && !line.endsWith('}')) {
        return {
          valid: false,
          severity: 'error',
          label: '⚠ Syntax Error',
          detail: `Missing ';' at end of statement: "${line}"`,
        };
      }
    }
  }

  // Heap allocation ban (DRC-009)
  if (/\b(malloc|calloc|realloc|free|new\s+[A-Za-z_]|String\s*\()/.test(trimmed)) {
    return {
      valid: false,
      severity: 'error',
      label: '⚠ Heap Allocation Forbidden',
      detail: 'Dynamic heap allocation (malloc/new/String) is disallowed for deterministic Teensy 4.1 execution',
    };
  }

  // ISR safety check (PIN-005)
  if (isIsrState && /\b(delay|delayMicroseconds|Serial\.print|Serial\.println|yield)\s*\(/.test(trimmed)) {
    return {
      valid: false,
      severity: 'error',
      label: '⚠ ISR Violation',
      detail: 'Blocking calls (delay / Serial.print) are forbidden inside ISR states; set volatile flags instead',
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

  // DRC-001: Missing Entry Point (exactly ONE Entry Point connecting to an initial state)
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

  // DRC-002: Unreachable States (BFS from Entry Point)
  if (entryNodes.length >= 1) {
    const reachable = new Set<string>();
    const queue = [entryNodes[0].id];
    reachable.add(entryNodes[0].id);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const tr of project.transitions) {
        if (tr.source === curr && !reachable.has(tr.target)) {
          reachable.add(tr.target);
          queue.push(tr.target);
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
          message: `State '${node.name}' has no directed path from the Entry Point.`,
          targetType: 'state',
          targetId: node.id,
        });
      }
    }
  }

  // DRC-003: Dead-End / Trap State (skip entry, fault, history)
  for (const node of project.nodes) {
    if (node.type === 'entry' || node.type === 'fault' || node.type === 'history') continue;
    const outgoing = project.transitions.filter(
      (t) => t.source === node.id && t.target !== node.id
    );
    if (outgoing.length === 0) {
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

  // DRC-004 & DRC-005 & DRC-007: Per-state outgoing transitions
  for (const node of project.nodes) {
    const outgoing = project.transitions.filter((t) => t.source === node.id);

    // DRC-004: Duplicate guard or identical priority without ordering
    const seenGuards = new Map<string, FsmTransition>();
    const seenPriorities = new Map<number, FsmTransition>();
    for (const tr of outgoing) {
      const normalizedGuard = tr.guard.trim();
      if (node.type !== 'entry' && normalizedGuard) {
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

      if (outgoing.length > 1) {
        const dupPrio = seenPriorities.get(tr.priority);
        if (dupPrio) {
          problems.push({
            id: `drc-004-prio-${tr.id}`,
            code: 'DRC-004',
            severity: 'error',
            title: `Equal Transition Priority in ${node.name}`,
            message: `Outgoing transitions from '${node.name}' share priority ${tr.priority} without deterministic ordering.`,
            targetType: 'transition',
            targetId: tr.id,
          });
        } else {
          seenPriorities.set(tr.priority, tr);
        }
      }

      // DRC-005: Missing Guard Condition (except Entry -> initial)
      if (node.type !== 'entry' && tr.kind !== 'entry' && !normalizedGuard) {
        problems.push({
          id: `drc-005-${tr.id}`,
          code: 'DRC-005',
          severity: 'error',
          title: `Missing Guard on Transition from ${node.name}`,
          message: `Transition to '${nodeMap.get(tr.target)?.name ?? tr.target}' requires a non-empty C++ guard expression.`,
          targetType: 'transition',
          targetId: tr.id,
        });
      }

      // DRC-007: Infinite unyielding self-loop
      if (tr.source === tr.target) {
        const hasTimerOrEvent =
          /(Timer|micros|millis|interval|flag|complete|ready|isr|edge|dma|packet)/i.test(
            normalizedGuard
          );
        if (!normalizedGuard || normalizedGuard === 'true' || !hasTimerOrEvent) {
          problems.push({
            id: `drc-007-${tr.id}`,
            code: 'DRC-007',
            severity: 'warning',
            title: `Unyielding Self-Loop in ${node.name}`,
            message: `Self-loop guard '${normalizedGuard || 'empty'}' lacks a timer/event condition and may starve loop().`,
            targetType: 'transition',
            targetId: tr.id,
          });
        }
      }

      // DRC-009 on transition guard
      if (node.type !== 'entry' && normalizedGuard) {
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
    }
  }

  // DRC-006: Unique valid C++ State Name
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

    // DRC-008: Orphan Composite Sub-State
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

    // DRC-009 & PIN-005 on Action Routines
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

    // PIN-002: Capability Mismatch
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

    if (category === 'sdio' && spec.pinKey !== 'SDIO') {
      problems.push({
        id: `pin-002-sdio-${pin.id}`,
        code: 'PIN-002',
        severity: 'error',
        title: `SDIO Slot Mismatch on Pin ${pin.pinNumber}`,
        message: 'Teensy 4.1 high-speed 4-bit SDIO uses the dedicated onboard microSD slot (pin SDIO).',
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
