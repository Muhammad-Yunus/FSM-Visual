import { findPinSpec } from '../data/teensy41Pins.ts';
import type {
  CodeLineMeta,
  FsmGlobalTransition,
  FsmInterruptSource,
  FsmProject,
  FsmStateNode,
  FsmTransition,
  FsmVariable,
  GeneratedCodeBundle,
  MemoryMetrics,
  PinAssignment,
} from '../types/fsm.ts';

function sanitizeIdent(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_]/g, '_');
  if (!cleaned) return 'STATE_UNNAMED';
  return /^\d/.test(cleaned) ? `_${cleaned}` : cleaned;
}

function toPascalCase(name: string): string {
  const clean = name.replace(/\.fsm$/i, '').replace(/[^A-Za-z0-9_]+/g, ' ');
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TeensyFsm';
  return parts
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('')
    .replace(/^(\d)/, '_$1');
}

function indentLines(block: string, spaces: number, fallbackComment: string): string[] {
  const pad = ' '.repeat(spaces);
  const trimmed = block.trim();
  if (!trimmed) {
    return [`${pad}// ${fallbackComment}`];
  }
  return trimmed.split('\n').map((line) => `${pad}${line.trim()}`);
}

function nextPowerOf2(n: number): number {
  const clamped = Math.max(4, Math.min(256, Math.round(n || 16)));
  let p = 4;
  while (p < clamped) p <<= 1;
  return p;
}

function formatWdogTimeoutReg(timeoutSec: number): { wtField: number; actualSec: number } {
  // i.MX RT1062 WDOG1_WCR.WT bits [15:8]: timeout = (WT + 1) * 0.5 seconds, WT in 0..255 (0.5..128s)
  const clamped = Math.max(0.5, Math.min(128, Number.isFinite(timeoutSec) ? timeoutSec : 2));
  const wtField = Math.max(0, Math.min(255, Math.round(clamped * 2) - 1));
  return { wtField, actualSec: (wtField + 1) * 0.5 };
}

const LEGACY_BUILTINS: Array<{ name: string; type: string; init: string }> = [
  { name: 'sys_ready', type: 'bool', init: 'true' },
  { name: 'dma_complete', type: 'bool', init: 'false' },
  { name: 'buffer_ready', type: 'bool', init: 'true' },
  { name: 'process_complete', type: 'bool', init: 'false' },
  { name: 'fault_flag', type: 'uint8_t', init: '0' },
  { name: 'poll_interval', type: 'uint32_t', init: '0' },
  { name: 'sampleIndex', type: 'uint32_t', init: '0' },
  { name: 'retry_count', type: 'uint16_t', init: '0' },
  { name: 'gpio_edge_flag', type: 'bool', init: 'false' },
  { name: 'adc_raw_value', type: 'uint16_t', init: '0' },
  { name: 'pwm_duty', type: 'uint16_t', init: '2048' },
  { name: 'i2c_rx_byte', type: 'uint8_t', init: '0' },
  { name: 'spi_rx_byte', type: 'uint8_t', init: '0' },
  { name: 'uart_rx_byte', type: 'uint8_t', init: '0' },
  { name: 'packet_ready', type: 'bool', init: 'false' },
  { name: 'can_rx_ready', type: 'bool', init: 'false' },
  { name: 'pit_tick_flag', type: 'bool', init: 'false' },
  { name: 'pit_tick_count', type: 'uint32_t', init: '0' },
  { name: 'ping_active', type: 'bool', init: 'false' },
  { name: 'sd_logged', type: 'bool', init: 'false' },
  { name: 'fs_ready', type: 'bool', init: 'false' },
  { name: 'qdec_pos', type: 'int32_t', init: '0' },
  { name: 'event_ready', type: 'bool', init: 'false' },
];

const KNOWN_SYMBOLS = new Set([
  'stateTimer',
  'stateTimerMs',
  'currentState',
  'previousState',
  'prevStateDurationUs',
  'lastHistoryState',
  'lastEvent',
  'dma_sample_ring',
  'DMA_SAMPLE_RING_LEN',
  'true',
  'false',
  'HIGH',
  'LOW',
  'OUTPUT',
  'INPUT',
  'INPUT_PULLUP',
  'INPUT_PULLDOWN',
  'RISING',
  'FALLING',
  'CHANGE',
  'MSBFIRST',
  'LSBFIRST',
  'SPI_MODE0',
  'FILE_WRITE',
  'FILE_READ',
  'Wire',
  'Wire1',
  'Wire2',
  'SPI',
  'SPI1',
  'Serial',
  'Serial1',
  'Serial2',
  'Serial3',
  'Serial4',
  'Serial5',
  'Serial6',
  'Serial7',
  'Serial8',
  'SD',
  'BUILTIN_SDCARD',
  'Can0',
  'Can1',
  'Can2',
  'canRxMsg',
  'enc1',
  'myfs',
  'pitTimer',
  'WDOG1_WSR',
  'WDOG1_WCR',
  'SCB_AIRCR',
  'IRQ_GPIO6789',
  'SPISettings',
  'File',
  'f',
  'cfg',
  'EVT_NONE',
  ...LEGACY_BUILTINS.map((b) => b.name),
]);

const CPP_KEYWORDS = new Set([
  'if', 'else', 'switch', 'case', 'default', 'break', 'continue', 'for', 'while', 'do',
  'return', 'sizeof', 'nullptr', 'NULL', 'and', 'or', 'not', 'xor', 'bitand', 'bitor',
  'compl', 'true', 'false', 'void', 'bool', 'char', 'short', 'int', 'long', 'float',
  'double', 'unsigned', 'signed', 'const', 'volatile', 'static', 'inline', 'extern',
  'constexpr', 'auto', 'struct', 'class', 'enum', 'namespace', 'static_cast',
  'const_cast', 'reinterpret_cast', 'dynamic_cast', 'uint8_t', 'uint16_t', 'uint32_t',
  'uint64_t', 'int8_t', 'int16_t', 'int32_t', 'int64_t', 'size_t', 'elapsedMillis',
  'elapsedMicros',
]);

function isExcludedIdent(
  id: string,
  stateNames: Set<string>,
  pinDefines: Set<string>,
  declaredVars: Set<string>,
  eventNames: Set<string>,
  userDeclaredText: string
): boolean {
  if (!id || id.length < 2) return true;
  if (/^\d/.test(id)) return true;
  if (/^(UL|LU|LL|ULL|U|L|F|f)$/.test(id)) return true;
  if (
    KNOWN_SYMBOLS.has(id) ||
    CPP_KEYWORDS.has(id) ||
    declaredVars.has(id) ||
    eventNames.has(id) ||
    stateNames.has(id) ||
    pinDefines.has(id)
  ) {
    return true;
  }
  if (
    id.startsWith('PIN_') ||
    id.startsWith('STATE_') ||
    id.startsWith('FSM_') ||
    id.startsWith('EVT_') ||
    id.startsWith('PRIORITY_') ||
    id.startsWith('WDOG')
  ) {
    return true;
  }
  // Skip if user already declared it in User Hooks declarations
  if (userDeclaredText && new RegExp(`\\b${id}\\b`).test(userDeclaredText)) {
    return true;
  }
  return false;
}

function discoverExtraVariables(
  project: FsmProject,
  states: FsmStateNode[],
  pinDefines: Set<string>,
  declaredVars: Set<string>,
  eventNames: Set<string>
): string[] {
  const extras = new Set<string>();
  const stateNames = new Set(states.map((s) => sanitizeIdent(s.name)));
  const userDeclaredText = project.userHooks?.declarations ?? '';

  const scanGuard = (guard: string) => {
    const cleaned = guard
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\n]*/g, ' ')
      .replace(/"(?:\\.|[^"\\])*"/g, ' ')
      .replace(/'(?:\\.|[^'\\])*'/g, ' ');
    const regex = /(?<![.\w>])([A-Za-z_][A-Za-z0-9_]*)\b(?!\s*\()/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(cleaned)) !== null) {
      const id = m[1];
      if (!isExcludedIdent(id, stateNames, pinDefines, declaredVars, eventNames, userDeclaredText)) {
        extras.add(id);
      }
    }
  };

  for (const tr of project.transitions) {
    if (!tr.isDefault) scanGuard(tr.guard);
  }
  for (const gt of project.globalTransitions ?? []) {
    if (gt.enabled) scanGuard(gt.guard);
  }

  const scanActions = (text: string) => {
    const cleaned = text.replace(/\/\*[\s\S]*?\*\//g, ' ');
    for (const rawLine of cleaned.split('\n')) {
      const line = rawLine.replace(/\/\/.*$/, '').trim();
      if (!line) continue;
      const assignMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(?:\+|-|\*|\/|%|&|\|)?=\s*/);
      if (assignMatch) {
        const id = assignMatch[1];
        if (!isExcludedIdent(id, stateNames, pinDefines, declaredVars, eventNames, userDeclaredText)) {
          extras.add(id);
        }
      }
      const incMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(?:\+\+|--)\s*;$/);
      if (incMatch) {
        const id = incMatch[1];
        if (!isExcludedIdent(id, stateNames, pinDefines, declaredVars, eventNames, userDeclaredText)) {
          extras.add(id);
        }
      }
    }
  };

  for (const s of states) {
    scanActions(`${s.onEntry}\n${s.onDuring}\n${s.onExit}`);
  }
  for (const tr of project.transitions) {
    if (tr.action) scanActions(tr.action);
  }
  for (const gt of project.globalTransitions ?? []) {
    if (gt.action) scanActions(gt.action);
  }

  return Array.from(extras);
}

function getNumericPin(pin: PinAssignment): number | null {
  const raw = pin.pinNumber.split('/')[0].trim();
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

function resolveCanBuses(pins: PinAssignment[]): Array<'CAN1' | 'CAN2' | 'CAN3'> {
  const found = new Set<'CAN1' | 'CAN2' | 'CAN3'>();
  for (const p of pins) {
    if (p.category === 'can' || p.mode.toLowerCase().includes('can')) {
      const spec = findPinSpec(p.pinNumber);
      if (spec?.canBus) found.add(spec.canBus.bus);
    }
  }
  return found.size > 0 ? Array.from(found) : ['CAN1'];
}

function resolveQdecPins(pins: PinAssignment[]): [number, number] {
  const qdecPins = pins
    .filter((p) => p.category === 'qdec' || p.mode.toLowerCase().includes('quad'))
    .sort((a, b) => {
      const aIsA = /\bA\b|CH1 A|PHASE A/i.test(`${a.mode} ${a.func} ${a.name}`);
      const bIsA = /\bA\b|CH1 A|PHASE A/i.test(`${b.mode} ${b.func} ${b.name}`);
      if (aIsA && !bIsA) return -1;
      if (!aIsA && bIsA) return 1;
      return 0;
    })
    .map(getNumericPin)
    .filter((n): n is number => n !== null);
  return [qdecPins[0] ?? 2, qdecPins[1] ?? 3];
}

function resolveUartBus(pins: PinAssignment[]): string | null {
  for (const p of pins) {
    if (p.category === 'uart' || /\b(uart|serial)\b/i.test(p.mode)) {
      const spec = findPinSpec(p.pinNumber);
      if (spec?.uartBus?.bus) return spec.uartBus.bus;
    }
  }
  return null;
}

function resolveI2cBus(pins: PinAssignment[]): 'Wire' | 'Wire1' | 'Wire2' {
  for (const p of pins) {
    if (p.category === 'i2c' || /\b(i2c|sda|scl)\b/i.test(p.mode)) {
      const spec = findPinSpec(p.pinNumber);
      if (spec?.i2cBus?.bus) return spec.i2cBus.bus;
    }
  }
  return 'Wire';
}

/**
 * Only return a pin explicitly bound to the ISR state node.
 * Never guess an unrelated digital pin (real-hardware safety).
 */
function resolveIsrAttachPin(project: FsmProject, isrNode: FsmStateNode): PinAssignment | undefined {
  return project.pins.find(
    (p) => p.stateId === isrNode.id && getNumericPin(p) !== null
  );
}

function resolveIsrEdgeMode(pin: PinAssignment): 'RISING' | 'FALLING' | 'CHANGE' {
  const text = `${pin.mode} ${pin.func} ${pin.name}`.toLowerCase();
  if (text.includes('falling') || text.includes('pullup')) return 'FALLING';
  if (text.includes('change') || text.includes('both')) return 'CHANGE';
  return 'RISING';
}

function resolvePinMode(pin: PinAssignment): 'OUTPUT' | 'INPUT' | 'INPUT_PULLUP' | 'INPUT_PULLDOWN' | null {
  const modeLower = pin.mode.toLowerCase();
  const cat = pin.category;

  if (cat === 'i2c' || cat === 'uart' || cat === 'can' || cat === 'qdec' || cat === 'sdio') {
    return null;
  }
  if (cat === 'spi') {
    return /\bcs\b|chip\s*select/i.test(`${pin.mode} ${pin.name} ${pin.func}`)
      ? 'OUTPUT'
      : null;
  }
  if (cat === 'pwm') return 'OUTPUT';
  if (cat === 'analog') return 'INPUT';

  if (/\bpullup\b/i.test(modeLower)) return 'INPUT_PULLUP';
  if (/\bpulldown\b/i.test(modeLower)) return 'INPUT_PULLDOWN';
  if (/\b(digital\s*out|output|out)\b/i.test(modeLower)) return 'OUTPUT';
  if (/\b(digital\s*in|input|interrupt|edge|adc|analog)\b/i.test(modeLower)) return 'INPUT';
  return null;
}

function toNvicPriority(interruptPriority: number): number {
  const clamped = Math.max(0, Math.min(15, Math.round(interruptPriority)));
  return clamped * 16; // Teensy 4.1 / ARM Cortex-M7 uses top 4 bits (0=highest, 240=lowest)
}

function isHistoryEligibleState(node: FsmStateNode): boolean {
  return (
    node.type === 'normal' ||
    node.type === 'composite' ||
    node.type === 'isr'
  );
}

function defaultInitForType(type: FsmVariable['type'], rawInit: string): string {
  const trimmed = rawInit.trim();
  if (type === 'elapsedMillis' || type === 'elapsedMicros') return '';
  if (trimmed) return trimmed;
  if (type === 'bool') return 'false';
  if (type === 'float') return '0.0f';
  if (type === 'double') return '0.0';
  return '0';
}

function emitVariableDecl(v: FsmVariable): string {
  const name = sanitizeIdent(v.name);
  const section =
    v.memorySection && v.memorySection !== 'DEFAULT' ? `${v.memorySection} ` : '';
  const isTimer = v.type === 'elapsedMillis' || v.type === 'elapsedMicros';
  const vol = v.isVolatile && !isTimer ? 'volatile ' : '';
  const arr = v.arraySize && v.arraySize > 0 ? `[${Math.round(v.arraySize)}]` : '';
  const init = defaultInitForType(v.type, v.initialValue);
  const comment = v.description ? ` // ${v.description}` : '';

  if (isTimer) {
    return `${v.type} ${name}${arr};${comment}`;
  }
  if (arr) {
    const arrInit = init && init.startsWith('{') ? ` = ${init}` : ` = {${init || '0'}}`;
    return `${section}${vol}${v.type} ${name}${arr}${arrInit};${comment}`;
  }
  return `${section}${vol}${v.type} ${name} = ${init};${comment}`;
}

function resolveEffectiveVars(
  project: FsmProject,
  states: FsmStateNode[],
  pinDefines: Set<string>,
  eventNames: Set<string>
): { declared: FsmVariable[]; usingLegacy: boolean; extraAutoVars: string[] } {
  const hasExplicit = Array.isArray(project.variables);
  const declared: FsmVariable[] = hasExplicit
    ? project.variables!.map((v) => ({ ...v }))
    : LEGACY_BUILTINS.map((b, idx) => ({
        id: `legacy_${idx}`,
        name: b.name,
        type: b.type as FsmVariable['type'],
        initialValue: b.init,
        isVolatile: true,
        serialWritable: b.type === 'bool' || b.name === 'fault_flag',
      }));

  const declaredNames = new Set(declared.map((v) => sanitizeIdent(v.name)));
  const extraAutoVars = discoverExtraVariables(
    project,
    states,
    pinDefines,
    declaredNames,
    eventNames
  );

  // Also ensure any referenced legacy flag used in template blocks is declared safely if missing
  if (hasExplicit) {
    const allRefs =
      states.map((s) => `${s.onEntry}\n${s.onDuring}\n${s.onExit}`).join('\n') +
      '\n' +
      project.transitions.map((t) => `${t.guard}\n${t.action ?? ''}`).join('\n') +
      '\n' +
      (project.globalTransitions ?? []).map((g) => `${g.guard}\n${g.action ?? ''}`).join('\n');

    for (const lb of LEGACY_BUILTINS) {
      if (
        !declaredNames.has(lb.name) &&
        new RegExp(`(?<![.\\w>])${lb.name}\\b`).test(allRefs)
      ) {
        declared.push({
          id: `auto_builtin_${lb.name}`,
          name: lb.name,
          type: lb.type as FsmVariable['type'],
          initialValue: lb.init,
          isVolatile: true,
          serialWritable: lb.type === 'bool' || lb.name === 'fault_flag',
          description: 'Auto-included (referenced in guard/action)',
        });
        declaredNames.add(lb.name);
      }
    }
  }

  return {
    declared,
    usingLegacy: !hasExplicit,
    extraAutoVars: extraAutoVars.filter((n) => !declaredNames.has(n)),
  };
}

export function generateTeensyCode(project: FsmProject): GeneratedCodeBundle {
  const states = project.nodes.filter((n) => n.type !== 'entry');
  const stateMap = new Map<string, FsmStateNode>();
  for (const s of states) stateMap.set(s.id, s);

  const entryNode = project.nodes.find((n) => n.type === 'entry');
  const entryEdge = entryNode
    ? project.transitions.find((t) => t.source === entryNode.id)
    : undefined;
  const initialState =
    states.find((s) => s.id === entryEdge?.target) ?? states[0];

  const allCode =
    states.map((s) => `${s.onEntry}\n${s.onDuring}\n${s.onExit}`).join('\n') +
    '\n' +
    project.transitions.map((t) => t.action ?? '').join('\n') +
    '\n' +
    (project.globalTransitions ?? []).map((g) => g.action ?? '').join('\n') +
    '\n' +
    (project.userHooks?.declarations ?? '') +
    '\n' +
    (project.userHooks?.helpers ?? '') +
    '\n' +
    (project.userHooks?.onGlobalSetup ?? '') +
    '\n' +
    (project.userHooks?.onGlobalLoop ?? '');

  const pinDefines = new Set(
    project.pins.map((p) => `PIN_${sanitizeIdent(p.name.toUpperCase())}`)
  );

  const hasI2c =
    project.pins.some((p) => p.category === 'i2c' || /\bi2c\b/i.test(p.mode)) ||
    /\bWire[12]?\./.test(allCode);
  const hasSpi =
    project.pins.some((p) => p.category === 'spi' || /\bspi\b/i.test(p.mode)) ||
    /\bSPI1?\./.test(allCode);
  const hasSdio =
    project.pins.some((p) => p.category === 'sdio' || /\bsdio\b/i.test(p.mode)) ||
    allCode.includes('SD.');
  const hasCan =
    project.pins.some((p) => p.category === 'can' || /\bcan\b/i.test(p.mode)) ||
    states.some((s) => s.peripheralTag === 'FLEXCAN') ||
    allCode.includes('Can0.') ||
    allCode.includes('Can1.');
  const hasQdec =
    project.pins.some((p) => p.category === 'qdec' || /\bquad/i.test(p.mode)) ||
    states.some((s) => s.peripheralTag === 'QUAD_ENC') ||
    allCode.includes('enc1.');
  const hasLittleFs =
    states.some((s) => s.peripheralTag === 'LITTLEFS') ||
    allCode.includes('myfs.');
  const hasDma =
    states.some((s) => s.dmaEnabled) || allCode.includes('dma_sample_ring');
  const maxDmaBytes = states
    .filter((s) => s.dmaEnabled)
    .reduce((m, s) => Math.max(m, s.dmaBufferBytes || 2048), 0);
  const dmaElemCount = Math.max(128, Math.floor((maxDmaBytes || 2048) / 2));

  const hasHistory = states.some((s) => s.type === 'history');
  const scopedHistoryParents = Array.from(
    new Set(
      states
        .filter((s) => s.type === 'history' && s.parentId && stateMap.has(s.parentId))
        .map((s) => s.parentId!)
    )
  );

  const wdtCfg = project.wdtConfig;
  const wdtEnabled = Boolean(wdtCfg?.enabled);
  const hasHardwareWdt =
    wdtEnabled ||
    states.some(
      (s) =>
        s.watchdogBound !== 'WDT_OFF' && s.peripheralTag === 'WDOG1'
    );

  const isrStates = states.filter((s) => s.type === 'isr');
  const interruptSources: FsmInterruptSource[] = (project.interrupts ?? []).filter(
    (it) => it.enabled
  );
  const pitSources = interruptSources.filter((it) => it.sourceType === 'pit');
  const gpioSources = interruptSources.filter((it) => it.sourceType === 'gpio');
  const hasPitState = states.some((s) => s.peripheralTag === 'INTERVAL_TIMER');
  const hasAnyIntervalTimer = hasPitState || pitSources.length > 0;

  const eventNamesSet = new Set<string>();
  for (const it of project.interrupts ?? []) {
    if (it.eventName.trim()) {
      eventNamesSet.add(sanitizeIdent(it.eventName.trim().toUpperCase()));
    }
  }
  // Scan guards for EVT_* references so users can also push events over serial
  const scanEvtTokens = (text: string) => {
    const matches = text.match(/\bEVT_[A-Za-z0-9_]+\b/g) ?? [];
    for (const m of matches) {
      if (m !== 'EVT_NONE') eventNamesSet.add(m);
    }
  };
  for (const tr of project.transitions) scanEvtTokens(tr.guard);
  for (const gt of project.globalTransitions ?? []) scanEvtTokens(gt.guard);
  const eventNames = Array.from(eventNamesSet);
  const eventQueueSize = nextPowerOf2(project.eventQueueSize ?? 16);

  const canBuses = resolveCanBuses(project.pins);
  const [qdecA, qdecB] = resolveQdecPins(project.pins);
  const mappedUartBus = resolveUartBus(project.pins);
  const mappedI2cBus = resolveI2cBus(project.pins);

  const { declared: declaredVars, extraAutoVars } = resolveEffectiveVars(
    project,
    states,
    pinDefines,
    eventNamesSet
  );

  // Collect transitions that have Mealy effect actions
  const transitionActionFuncs: Array<{ fnName: string; action: string; ownerId?: string }> = [];
  const trActionMap = new Map<string, string>();
  for (const tr of project.transitions) {
    if (tr.action && tr.action.trim()) {
      const fnName = `onTrans_${sanitizeIdent(tr.id)}`;
      trActionMap.set(tr.id, fnName);
      transitionActionFuncs.push({ fnName, action: tr.action, ownerId: tr.source });
    }
  }
  const globalTransitions: FsmGlobalTransition[] = (project.globalTransitions ?? [])
    .filter((gt) => gt.enabled && stateMap.has(gt.targetId))
    .sort((a, b) => a.priority - b.priority);
  const gtActionMap = new Map<string, string>();
  for (const gt of globalTransitions) {
    if (gt.action && gt.action.trim()) {
      const fnName = `onGlobalTrans_${sanitizeIdent(gt.id)}`;
      gtActionMap.set(gt.id, fnName);
      transitionActionFuncs.push({ fnName, action: gt.action, ownerId: gt.targetId });
    }
  }

  const adaptBusRefs = (code: string) => {
    let out = mappedUartBus ? code.replace(/\bSerial1\b/g, mappedUartBus) : code;
    if (hasI2c && mappedI2cBus !== 'Wire') {
      out = out.replace(/\bWire\b/g, mappedI2cBus);
    }
    return out;
  };

  // Helper: resolve chain of enclosing composite parent states (child -> parent -> ...)
  const getParentChain = (stateId: string): FsmStateNode[] => {
    const chain: FsmStateNode[] = [];
    const seen = new Set<string>([stateId]);
    let curr = stateMap.get(stateId);
    while (curr?.parentId && !seen.has(curr.parentId)) {
      const p = stateMap.get(curr.parentId);
      if (!p) break;
      chain.push(p);
      seen.add(p.id);
      curr = p;
    }
    return chain;
  };

  const lines: Array<{ text: string; locked: boolean; stateId?: string }> = [];
  const stateLineRanges: Record<string, { start: number; end: number }> = {};

  const push = (text: string, locked: boolean, stateId?: string) => {
    lines.push({ text, locked, stateId });
  };

  push(`// Generated by FSM Visual for Teensy 4.1 (i.MX RT1062 @ 600 MHz)`, false);
  push(`// Lifecycle: Entry -> GlobalTransitions -> CompositeParent -> Child -> TimeoutFallback`, false);
  push(`#include <Arduino.h>`, true);
  if (hasI2c) push(`#include <Wire.h>`, true);
  if (hasSpi) push(`#include <SPI.h>`, true);
  if (hasSdio) push(`#include <SD.h>`, true);
  if (hasCan) push(`#include <FlexCAN_T4.h>`, true);
  if (hasQdec) push(`#include <QuadEncoder.h>`, true);
  if (hasLittleFs) push(`#include <LittleFS.h>`, true);
  push(`#include "pin_config.h"`, true);

  if (project.userHooks?.includes.trim()) {
    push(``, false);
    push(`// --- User Includes ---`, false);
    for (const l of project.userHooks.includes.trim().split('\n')) {
      push(l, false);
    }
  }
  push(``, false);

  push(`enum class FSM_State : uint8_t {`, true);
  for (let i = 0; i < states.length; i++) {
    const s = states[i];
    const comma = i < states.length - 1 ? ',' : '';
    push(`    ${sanitizeIdent(s.name)} = ${s.hexId}${comma}`, true, s.id);
  }
  push(`};`, true);
  push(``, false);

  push(`// Lock-Free Event Queue Enum`, true);
  push(`enum class FSM_Event : uint8_t {`, true);
  push(`    EVT_NONE = 0${eventNames.length > 0 ? ',' : ''}`, true);
  for (let i = 0; i < eventNames.length; i++) {
    const comma = i < eventNames.length - 1 ? ',' : '';
    push(`    ${eventNames[i]} = ${i + 1}${comma}`, true);
  }
  push(`};`, true);
  push(``, false);

  push(`// Hardware NVIC Priorities (mapped 0..15 -> ARM Cortex-M7 0..240)`, true);
  for (const s of states) {
    const ident = sanitizeIdent(s.name);
    push(
      `constexpr uint8_t PRIORITY_${ident} = ${toNvicPriority(s.interruptPriority)}; // level ${s.interruptPriority}`,
      true,
      s.id
    );
  }
  push(``, false);

  const initialIdent = sanitizeIdent(initialState?.name ?? 'STATE_INIT');
  push(`volatile FSM_State currentState = FSM_State::${initialIdent};`, true);
  push(`volatile FSM_State previousState = FSM_State::${initialIdent};`, true);
  push(`volatile uint32_t prevStateDurationUs = 0;`, true);
  push(`volatile FSM_Event lastEvent = FSM_Event::EVT_NONE;`, true);
  if (hasHistory) {
    push(`volatile FSM_State lastHistoryState = FSM_State::${initialIdent};`, true);
    for (const parentId of scopedHistoryParents) {
      const parentNode = stateMap.get(parentId)!;
      const pIdent = sanitizeIdent(parentNode.name);
      const defaultChild =
        (parentNode.internalEntryTargetId && stateMap.get(parentNode.internalEntryTargetId)) ||
        parentNode;
      push(
        `volatile FSM_State lastHistory_${pIdent} = FSM_State::${sanitizeIdent(defaultChild.name)};`,
        true,
        parentId
      );
    }
  }
  push(`elapsedMicros stateTimer;`, true);
  push(`elapsedMillis stateTimerMs;`, true);
  push(``, false);

  push(`// SPSC Lock-Free Event Ring Buffer (safe from FASTRUN ISRs)`, true);
  push(`constexpr uint8_t FSM_EVT_QUEUE_SIZE = ${eventQueueSize};`, true);
  push(`constexpr uint8_t FSM_EVT_QUEUE_MASK = FSM_EVT_QUEUE_SIZE - 1;`, true);
  push(`static volatile FSM_Event s_evtQueue[FSM_EVT_QUEUE_SIZE] = {};`, true);
  push(`static volatile uint8_t s_evtHead = 0;`, true);
  push(`static volatile uint8_t s_evtTail = 0;`, true);
  push(`static volatile uint32_t s_evtDroppedCount = 0;`, true);
  push(`static volatile uint32_t s_hopLimitHits = 0;`, true);
  push(`static volatile uint32_t s_deferredTransDropped = 0;`, true);
  push(`FASTRUN bool pushEventISR(FSM_Event ev) {`, true);
  push(`    uint8_t nextHead = (s_evtHead + 1) & FSM_EVT_QUEUE_MASK;`, true);
  push(`    if (nextHead == s_evtTail) {`, true);
  push(`        s_evtDroppedCount++;`, true);
  push(`        return false; // Queue full (drop newest to preserve ordering)`, true);
  push(`    }`, true);
  push(`    s_evtQueue[s_evtHead] = ev;`, true);
  push(`    __asm__ volatile("dmb 0xF" ::: "memory");`, true);
  push(`    s_evtHead = nextHead;`, true);
  push(`    return true;`, true);
  push(`}`, true);
  push(`inline bool popEvent(FSM_Event& out) {`, true);
  push(`    if (s_evtTail == s_evtHead) return false;`, true);
  push(`    out = s_evtQueue[s_evtTail];`, true);
  push(`    __asm__ volatile("dmb 0xF" ::: "memory");`, true);
  push(`    s_evtTail = (s_evtTail + 1) & FSM_EVT_QUEUE_MASK;`, true);
  push(`    return true;`, true);
  push(`}`, true);
  push(``, false);

  push(`// --- Context Variables ---`, false);
  for (const v of declaredVars) {
    push(emitVariableDecl(v), false);
  }
  if (extraAutoVars.length > 0) {
    push(`// Auto-discovered undeclared variables (define explicit types in Context & Variables):`, false);
    for (const v of extraAutoVars) {
      push(`volatile uint32_t ${v} = 0;`, false);
    }
  }
  push(``, false);

  if (hasDma) {
    push(`constexpr size_t DMA_SAMPLE_RING_LEN = ${dmaElemCount};`, true);
    push(
      `DMAMEM __attribute__((aligned(32))) static uint16_t dma_sample_ring[DMA_SAMPLE_RING_LEN];`,
      true
    );
  }
  if (hasCan) {
    canBuses.forEach((bus, idx) => {
      push(`FlexCAN_T4<${bus}, RX_SIZE_256, TX_SIZE_16> Can${idx};`, true);
    });
    push(`CAN_message_t canRxMsg;`, true);
  }
  if (hasQdec) {
    push(`QuadEncoder enc1(1, ${qdecA}, ${qdecB});`, true);
  }
  if (hasLittleFs) {
    push(`LittleFS_Program myfs;`, true);
  }
  if (hasPitState) {
    push(`IntervalTimer pitTimer;`, true);
  }
  pitSources.forEach((_, idx) => {
    push(`IntervalTimer pitTimer_${idx};`, true);
  });
  if (hasI2c || mappedUartBus) {
    push(`// Active bus mapping derived from Board Pin Mapping:`, false);
    if (hasI2c) push(`//   I2C bus: ${mappedI2cBus}`, false);
    if (mappedUartBus) push(`//   UART bus: ${mappedUartBus}`, false);
  }

  if (project.userHooks?.declarations.trim()) {
    push(``, false);
    push(`// --- User Declarations ---`, false);
    for (const l of project.userHooks.declarations.trim().split('\n')) {
      push(l, false);
    }
  }
  push(``, false);

  if (hasHardwareWdt) {
    const { wtField, actualSec } = formatWdogTimeoutReg(wdtCfg?.timeoutSec ?? 2);
    if (wdtEnabled) {
      push(`void initHardwareWdt() {`, true);
      push(`    // Teensy 4.1 WDOG1 hardware watchdog (${actualSec.toFixed(1)}s timeout)`, true);
      push(`    WDOG1_WMCR = 0; // Disable power-down counter`, true);
      push(`    WDOG1_WCR = ((uint16_t)${wtField} << 8) | 0x0034U; // WT=${wtField}, WDE=1, WDT=1, SRS=1`, true);
      push(`}`, true);
    }
    push(`inline void kickHardwareWdt() {`, true);
    push(`    if (WDOG1_WCR & 0x0004U) {`, true);
    push(`        WDOG1_WSR = 0x5555;`, true);
    push(`        WDOG1_WSR = 0xAAAA;`, true);
    push(`    }`, true);
    push(`}`, true);
    push(``, false);
  }

  // Forward declarations
  push(`using FSM_ActionFn = void (*)();`, true);
  push(`void transitionTo(FSM_State nextState, FSM_ActionFn action = nullptr);`, true);
  push(`void initInterruptSources();`, true);
  for (const s of states) {
    const ident = sanitizeIdent(s.name);
    push(`void onEnter_${ident}();`, true, s.id);
    push(`void onDuring_${ident}();`, true, s.id);
    push(`void onExit_${ident}();`, true, s.id);
  }
  for (const ta of transitionActionFuncs) {
    push(`void ${ta.fnName}();`, true, ta.ownerId);
  }
  push(``, false);

  if (project.userHooks?.helpers.trim()) {
    push(`// --- User Helper Functions ---`, false);
    for (const l of project.userHooks.helpers.trim().split('\n')) {
      push(l, false);
    }
    push(``, false);
  }

  // Global always-attached Hardware Interrupt Sources (lock-free ring buffer dispatch!)
  for (let i = 0; i < interruptSources.length; i++) {
    const src = interruptSources[i];
    const fnIdent = sanitizeIdent(src.name);
    const evIdent = src.eventName.trim()
      ? sanitizeIdent(src.eventName.trim().toUpperCase())
      : 'EVT_NONE';
    const flagVar = src.flagVar?.trim() ? sanitizeIdent(src.flagVar.trim()) : '';
    push(`FASTRUN void isrSrc_${fnIdent}() {`, true);
    if (src.sourceType === 'gpio' && src.debounceUs && src.debounceUs > 0) {
      push(`    static volatile uint32_t s_lastUs = 0;`, true);
      push(`    uint32_t nowUs = micros();`, true);
      push(`    if ((uint32_t)(nowUs - s_lastUs) < ${Math.round(src.debounceUs)}UL) return;`, true);
      push(`    s_lastUs = nowUs;`, true);
    }
    if (evIdent !== 'EVT_NONE') {
      push(`    pushEventISR(FSM_Event::${evIdent});`, true);
    }
    if (flagVar) {
      push(`    ${flagVar} = true;`, true);
    }
    push(`}`, true);
    push(``, false);
  }

  push(`void initInterruptSources() {`, true);
  if (gpioSources.length > 0) {
    const highestGpioPrio = Math.min(...gpioSources.map((g) => g.priority));
    push(
      `    // Teensy 4.1 shares IRQ_GPIO6789 across all digital pins (0-41)`,
      true
    );
    push(
      `    NVIC_SET_PRIORITY(IRQ_GPIO6789, ${toNvicPriority(highestGpioPrio)});`,
      true
    );
  }
  for (const src of gpioSources) {
    const rawNum = src.pinNumber?.split('/')[0].trim() ?? '';
    if (!/^\d+$/.test(rawNum)) {
      push(`    // Skip GPIO ISR '${src.name}': invalid pin '${src.pinNumber ?? ''}'`, false);
      continue;
    }
    const edge = src.edge ?? 'FALLING';
    const mode = edge === 'FALLING' ? 'INPUT_PULLUP' : 'INPUT';
    push(`    pinMode(${rawNum}, ${mode});`, true);
    push(
      `    attachInterrupt(digitalPinToInterrupt(${rawNum}), isrSrc_${sanitizeIdent(src.name)}, ${edge});`,
      true
    );
  }
  pitSources.forEach((src, idx) => {
    const period = Math.max(10, Math.round(src.periodUs ?? 1000));
    push(`    pitTimer_${idx}.priority(${toNvicPriority(src.priority)});`, true);
    push(`    pitTimer_${idx}.begin(isrSrc_${sanitizeIdent(src.name)}, ${period});`, true);
  });
  push(`}`, true);
  push(``, false);

  // Legacy per-state FASTRUN ISR handlers
  for (const isrNode of isrStates) {
    const ident = sanitizeIdent(isrNode.name);
    push(`FASTRUN void isr_${ident}() {`, true, isrNode.id);
    if (isrNode.peripheralTag === 'INTERVAL_TIMER') {
      push(`    pit_tick_flag = true;`, false, isrNode.id);
      push(`    pit_tick_count++;`, false, isrNode.id);
    } else {
      push(`    gpio_edge_flag = true;`, false, isrNode.id);
    }
    push(`}`, true, isrNode.id);
    push(``, false);
  }

  // Transition Mealy action functions
  for (const ta of transitionActionFuncs) {
    push(`void ${ta.fnName}() {`, true, ta.ownerId);
    for (const l of indentLines(adaptBusRefs(ta.action), 4, 'no transition action')) {
      push(l, false, ta.ownerId);
    }
    push(`}`, true, ta.ownerId);
    push(``, false);
  }

  // State lifecycle hooks
  for (const s of states) {
    const ident = sanitizeIdent(s.name);
    const isGpioIsr = s.type === 'isr' && s.peripheralTag !== 'INTERVAL_TIMER';
    const isrPin = isGpioIsr ? resolveIsrAttachPin(project, s) : undefined;
    const isrPinDefine = isrPin
      ? `PIN_${sanitizeIdent(isrPin.name.toUpperCase())}`
      : undefined;

    push(`void onEnter_${ident}() {`, true, s.id);
    if (s.peripheralTag === 'INTERVAL_TIMER') {
      const periodUs = Math.max(10, Math.round(s.pitPeriodUs ?? 1000));
      push(`    pitTimer.priority(PRIORITY_${ident});`, true, s.id);
      push(`    pitTimer.begin(isr_${ident}, ${periodUs});`, false, s.id);
    } else if (isGpioIsr && isrPin && isrPinDefine) {
      const edgeMode = resolveIsrEdgeMode(isrPin);
      push(
        `    // Note: IRQ_GPIO6789 is shared across all GPIO pins on Teensy 4.1`,
        false,
        s.id
      );
      push(`    NVIC_SET_PRIORITY(IRQ_GPIO6789, PRIORITY_${ident});`, true, s.id);
      push(
        `    attachInterrupt(digitalPinToInterrupt(${isrPinDefine}), isr_${ident}, ${edgeMode});`,
        true,
        s.id
      );
    } else if (isGpioIsr) {
      push(
        `    // Explicitly assign a numeric pin to ${ident} in Board Pin Mapping or use global Interrupt Sources.`,
        false,
        s.id
      );
    }
    for (const l of indentLines(adaptBusRefs(s.onEntry), 4, 'no entry actions')) {
      push(l, false, s.id);
    }
    push(`}`, true, s.id);

    push(`void onDuring_${ident}() {`, true, s.id);
    for (const l of indentLines(adaptBusRefs(s.onDuring), 4, 'no during actions')) {
      push(l, false, s.id);
    }
    push(`}`, true, s.id);

    push(`void onExit_${ident}() {`, true, s.id);
    if (s.peripheralTag === 'INTERVAL_TIMER') {
      push(`    pitTimer.end();`, false, s.id);
    } else if (isGpioIsr && isrPinDefine) {
      push(
        `    detachInterrupt(digitalPinToInterrupt(${isrPinDefine}));`,
        true,
        s.id
      );
    }
    for (const l of indentLines(adaptBusRefs(s.onExit), 4, 'no exit actions')) {
      push(l, false, s.id);
    }
    push(`}`, true, s.id);
    push(``, false);
  }

  // Re-entrancy-safe, parent-aware, Mealy-action-aware transitionTo()
  push(`static inline bool isChildOf(FSM_State st, FSM_State parent) {`, true);
  let hasAnyParentChild = false;
  for (const s of states) {
    const chain = getParentChain(s.id);
    if (chain.length > 0) {
      hasAnyParentChild = true;
      break;
    }
  }
  if (hasAnyParentChild) {
    push(`    switch (st) {`, true);
    for (const s of states) {
      const chain = getParentChain(s.id);
      if (chain.length === 0) continue;
      const cond = chain
        .map((p) => `parent == FSM_State::${sanitizeIdent(p.name)}`)
        .join(' || ');
      push(`        case FSM_State::${sanitizeIdent(s.name)}: return (${cond});`, true, s.id);
    }
    push(`        default: return false;`, true);
    push(`    }`, true);
  } else {
    push(`    (void)st; (void)parent; return false;`, true);
  }
  push(`}`, true);
  push(``, false);

  push(`static bool s_inTransition = false;`, true);
  push(`static bool s_hasPendingTrans = false;`, true);
  push(`static FSM_State s_pendingTarget = FSM_State::${initialIdent};`, true);
  push(`static FSM_ActionFn s_pendingAction = nullptr;`, true);
  push(``, false);

  push(`static void dispatchSingleTransition(FSM_State nextState, FSM_ActionFn action) {`, true);
  push(`    if (nextState == currentState) return;`, true);
  push(`    previousState = currentState;`, true);
  push(`    prevStateDurationUs = (uint32_t)stateTimer;`, true);
  if (hasHistory) {
    const eligible = states.filter(isHistoryEligibleState);
    if (eligible.length > 0) {
      push(`    switch (currentState) {`, true);
      for (const st of eligible) {
        push(`        case FSM_State::${sanitizeIdent(st.name)}:`, true, st.id);
      }
      push(`            lastHistoryState = currentState;`, true);
      push(`            break;`, true);
      push(`        default: break;`, true);
      push(`    }`, true);
    }
    for (const parentId of scopedHistoryParents) {
      const parentNode = stateMap.get(parentId)!;
      const pIdent = sanitizeIdent(parentNode.name);
      const children = states.filter(
        (st) => st.parentId === parentId && isHistoryEligibleState(st)
      );
      if (children.length > 0) {
        push(`    switch (currentState) {`, true);
        for (const ch of children) {
          push(`        case FSM_State::${sanitizeIdent(ch.name)}:`, true, ch.id);
        }
        push(`            lastHistory_${pIdent} = currentState;`, true, parentId);
        push(`            break;`, true);
        push(`        default: break;`, true);
        push(`    }`, true);
      }
    }
  }

  push(`    // 1. Exit current state (+ enclosing composite parents if leaving them)`, true);
  push(`    switch (currentState) {`, true);
  for (const s of states) {
    const ident = sanitizeIdent(s.name);
    const chain = getParentChain(s.id);
    if (chain.length === 0) {
      push(`        case FSM_State::${ident}: onExit_${ident}(); break;`, true, s.id);
    } else {
      push(`        case FSM_State::${ident}:`, true, s.id);
      push(`            onExit_${ident}();`, true, s.id);
      for (const p of chain) {
        const pIdent = sanitizeIdent(p.name);
        push(
          `            if (nextState != FSM_State::${pIdent} && !isChildOf(nextState, FSM_State::${pIdent})) onExit_${pIdent}();`,
          true,
          p.id
        );
      }
      push(`            break;`, true, s.id);
    }
  }
  push(`    }`, true);

  push(`    // 2. Execute Mealy transition action (if any)`, true);
  push(`    if (action != nullptr) action();`, true);

  push(`    // 3. Switch active state & reset timers`, true);
  push(`    currentState = nextState;`, true);
  push(`    stateTimer = 0;`, true);
  push(`    stateTimerMs = 0;`, true);

  push(`    // 4. Enter enclosing composite parents (if entering from outside) & target state`, true);
  push(`    switch (currentState) {`, true);
  for (const s of states) {
    const ident = sanitizeIdent(s.name);
    const chain = getParentChain(s.id).reverse();
    if (chain.length === 0) {
      push(`        case FSM_State::${ident}: onEnter_${ident}(); break;`, true, s.id);
    } else {
      push(`        case FSM_State::${ident}:`, true, s.id);
      for (const p of chain) {
        const pIdent = sanitizeIdent(p.name);
        push(
          `            if (previousState != FSM_State::${pIdent} && !isChildOf(previousState, FSM_State::${pIdent})) onEnter_${pIdent}();`,
          true,
          p.id
        );
      }
      push(`            onEnter_${ident}();`, true, s.id);
      push(`            break;`, true, s.id);
    }
  }
  push(`    }`, true);
  push(`}`, true);
  push(``, false);

  push(`void transitionTo(FSM_State nextState, FSM_ActionFn action) {`, true);
  push(`    if (s_inTransition) {`, true);
  push(`        // Re-entrancy guard: defer nested transition instead of corrupting stack`, true);
  push(`        s_hasPendingTrans = true;`, true);
  push(`        s_pendingTarget = nextState;`, true);
  push(`        s_pendingAction = action;`, true);
  push(`        return;`, true);
  push(`    }`, true);
  push(`    s_inTransition = true;`, true);
  push(`    dispatchSingleTransition(nextState, action);`, true);
  push(`    uint8_t nestedHops = 0;`, true);
  push(`    while (s_hasPendingTrans && nestedHops < 8) {`, true);
  push(`        FSM_State t = s_pendingTarget;`, true);
  push(`        FSM_ActionFn a = s_pendingAction;`, true);
  push(`        s_hasPendingTrans = false;`, true);
  push(`        s_pendingAction = nullptr;`, true);
  push(`        dispatchSingleTransition(t, a);`, true);
  push(`        nestedHops++;`, true);
  push(`    }`, true);
  push(`    if (s_hasPendingTrans) {`, true);
  push(`        s_deferredTransDropped++;`, true);
  push(`    }`, true);
  push(`    s_hasPendingTrans = false;`, true);
  push(`    s_inTransition = false;`, true);
  push(`}`, true);
  push(``, false);

  push(`void initFSM() {`, true);
  const initParents = initialState ? getParentChain(initialState.id).reverse() : [];
  for (const p of initParents) {
    push(`    onEnter_${sanitizeIdent(p.name)}();`, true, p.id);
  }
  push(`    onEnter_${initialIdent}();`, true);
  push(`}`, true);
  push(``, false);

  // Helper to emit outgoing transitions cleanly (normal guarded sorted, then default 'else' branch)
  const emitOutgoing = (
    node: FsmStateNode,
    indent: string,
    isPseudoHop: boolean,
    skipDefault = false
  ) => {
    const outgoing = project.transitions
      .filter((t) => t.source === node.id && !(skipDefault && t.isDefault))
      .sort((a, b) => {
        if (Boolean(a.isDefault) !== Boolean(b.isDefault)) return a.isDefault ? 1 : -1;
        return a.priority - b.priority;
      });

    let emittedAny = false;
    for (let i = 0; i < outgoing.length; i++) {
      const tr = outgoing[i];
      const targetNode = stateMap.get(tr.target);
      if (!targetNode) continue;
      const targetIdent = sanitizeIdent(targetNode.name);
      const actFn = trActionMap.get(tr.id);
      const actArg = actFn ? `, ${actFn}` : '';
      const guardExpr = tr.isDefault ? 'true' : (tr.guard ?? '').trim() || 'true';
      const isPseudoTarget =
        targetNode.type === 'junction' ||
        targetNode.type === 'history' ||
        (targetNode.type === 'composite' && Boolean(targetNode.internalEntryTargetId));

      if (tr.target === node.id) {
        push(`${indent}if (${guardExpr}) {`, false, node.id);
        if (actFn) push(`${indent}    ${actFn}();`, true, node.id);
        let resetEmitted = false;
        if (/\bpoll_interval\b/.test(guardExpr)) {
          push(`${indent}    poll_interval = 0;`, false, node.id);
          resetEmitted = true;
        }
        if (/\bstateTimer\b/.test(guardExpr)) {
          push(`${indent}    stateTimer = 0;`, false, node.id);
          resetEmitted = true;
        }
        if (!resetEmitted && !actFn) {
          push(`${indent}    // self-loop guard satisfied`, false, node.id);
        }
        push(`${indent}}`, false, node.id);
      } else {
        if (tr.isDefault && emittedAny) {
          push(`${indent}// default fallback branch (else)`, false, node.id);
          push(`${indent}transitionTo(FSM_State::${targetIdent}${actArg});`, true, node.id);
          if (isPseudoTarget || isPseudoHop) {
            push(`${indent}continue; // zero-tick pseudo-state resolution`, true, node.id);
          } else {
            push(`${indent}return; // wait for next tick on normal state transition`, true, node.id);
          }
          break;
        }
        push(`${indent}if (${guardExpr}) {`, false, node.id);
        push(`${indent}    transitionTo(FSM_State::${targetIdent}${actArg});`, true, node.id);
        if (isPseudoTarget || isPseudoHop) {
          push(`${indent}    continue; // zero-tick pseudo-state resolution`, true, node.id);
        } else {
          push(`${indent}    return; // wait for next tick on normal state transition`, true, node.id);
        }
        push(`${indent}}`, false, node.id);
      }
      emittedAny = true;
    }
  };

  push(`void updateFSM() {`, true);
  push(`    // Pop one queued event per tick (lock-free from ISRs)`, true);
  push(`    FSM_Event ev = FSM_Event::EVT_NONE;`, true);
  push(`    lastEvent = popEvent(ev) ? ev : FSM_Event::EVT_NONE;`, true);
  if (hasHardwareWdt) {
    push(`    kickHardwareWdt();`, true);
  }
  push(``, false);

  if (globalTransitions.length > 0) {
    push(`    // Global / Any-State Transitions (E-Stop, Fault, Abort)`, true);
    for (const gt of globalTransitions) {
      const targetNode = stateMap.get(gt.targetId)!;
      const targetIdent = sanitizeIdent(targetNode.name);
      const actFn = gtActionMap.get(gt.id);
      const actArg = actFn ? `, ${actFn}` : '';
      const guardExpr = gt.guard.trim() || 'false';
      push(
        `    if (currentState != FSM_State::${targetIdent} && (${guardExpr})) {`,
        false
      );
      push(`        transitionTo(FSM_State::${targetIdent}${actArg});`, true);
      push(`        return;`, true);
      push(`    }`, false);
    }
    push(``, false);
  }

  push(`    // Bounded hop loop enables zero-tick resolution of Junction, History, and Composite entry`, true);
  push(`    for (uint8_t _hop = 0; _hop < 8; _hop++) {`, true);
  push(`        switch (currentState) {`, true);
  for (const s of states) {
    const ident = sanitizeIdent(s.name);
    const caseStart = lines.length + 1;
    push(`            case FSM_State::${ident}: {`, true, s.id);

    if (s.type === 'history' && hasHistory) {
      const scopedVar =
        s.parentId && scopedHistoryParents.includes(s.parentId)
          ? `lastHistory_${sanitizeIdent(stateMap.get(s.parentId)!.name)}`
          : 'lastHistoryState';
      push(`                transitionTo(${scopedVar});`, true, s.id);
      push(`                continue;`, true, s.id);
      push(`            }`, true, s.id);
      stateLineRanges[s.id] = { start: caseStart, end: lines.length };
      continue;
    }

    if (s.type === 'composite' && s.internalEntryTargetId) {
      const subTarget = stateMap.get(s.internalEntryTargetId);
      if (subTarget) {
        push(`                onDuring_${ident}();`, true, s.id);
        push(
          `                transitionTo(FSM_State::${sanitizeIdent(subTarget.name)});`,
          true,
          s.id
        );
        push(`                continue;`, true, s.id);
        push(`            }`, true, s.id);
        stateLineRanges[s.id] = { start: caseStart, end: lines.length };
        continue;
      }
    }

    if (s.type !== 'junction') {
      const parents = getParentChain(s.id).reverse();
      for (const p of parents) {
        push(`                onDuring_${sanitizeIdent(p.name)}();`, true, p.id);
      }
      push(`                onDuring_${ident}();`, true, s.id);
    }

    // Check enclosing composite parent transitions FIRST (HSM preemption; skip parent 'else' so it never shadows child)
    const parents = getParentChain(s.id).reverse();
    for (const p of parents) {
      push(`                // Composite parent '${sanitizeIdent(p.name)}' preemptive guards`, true, p.id);
      emitOutgoing(p, '                ', false, true);
    }

    emitOutgoing(s, '                ', s.type === 'junction', false);

    if (
      s.timeoutFallbackEnabled &&
      s.timeoutFallbackMs > 0 &&
      s.watchdogBound !== 'WDT_OFF'
    ) {
      const fallbackNode =
        states.find((n) => n.name === project.globalWatchdogTarget) ??
        states.find((n) => n.type === 'fault');
      if (fallbackNode && fallbackNode.id !== s.id) {
        const fallbackIdent = sanitizeIdent(fallbackNode.name);
        push(
          `                if (stateTimerMs >= ${Math.round(s.timeoutFallbackMs)}UL) {`,
          false,
          s.id
        );
        push(
          `                    transitionTo(FSM_State::${fallbackIdent});`,
          true,
          s.id
        );
        push(`                    return;`, true, s.id);
        push(`                }`, false, s.id);
      }
    }

    push(`                return;`, true, s.id);
    push(`            }`, true, s.id);
    const caseEnd = lines.length;
    stateLineRanges[s.id] = { start: caseStart, end: caseEnd };
  }
  push(`        }`, true);
  push(`    }`, true);
  push(`    s_hopLimitHits++; // Bounded pseudo-state hop limit (8) exhausted`, true);
  push(`}`, true);

  const numberedLines: CodeLineMeta[] = lines.map((item, idx) => ({
    lineNumber: idx + 1,
    text: item.text,
    locked: item.locked,
    stateId: item.stateId,
  }));

  const cpp = numberedLines.map((l) => l.text).join('\n') + '\n';

  // Generate pin_config.h
  const pinLines: string[] = [
    `// Generated by FSM Visual — Teensy 4.1 Pin Configuration`,
    `// WARNING: Teensy 4.1 I/O pins are strictly 3.3V tolerant ONLY.`,
    `#pragma once`,
    `#include <Arduino.h>`,
    ``,
  ];
  for (const p of project.pins) {
    const defName = `PIN_${sanitizeIdent(p.name.toUpperCase())}`;
    const rawNum = p.pinNumber.split('/')[0].trim();
    if (/^\d+$/.test(rawNum)) {
      pinLines.push(`#ifndef ${defName}`);
      pinLines.push(
        `constexpr uint8_t ${defName} = ${rawNum}; // ${p.func} (${p.mode})`
      );
      pinLines.push(`#endif`);
    } else {
      pinLines.push(`// ${defName}: ${p.pinNumber} — ${p.func} (${p.mode})`);
    }
  }
  pinLines.push(``);
  pinLines.push(`inline void initBoardPins() {`);
  for (const p of project.pins) {
    const defName = `PIN_${sanitizeIdent(p.name.toUpperCase())}`;
    const rawNum = p.pinNumber.split('/')[0].trim();
    if (!/^\d+$/.test(rawNum)) continue;
    const modeConst = resolvePinMode(p);
    if (modeConst) {
      pinLines.push(`    pinMode(${defName}, ${modeConst});`);
    } else {
      pinLines.push(`    // ${defName} (${p.mode}): mux managed by peripheral driver`);
    }
  }
  pinLines.push(`}`);
  pinLines.push(``);

  // Generate clean .ino with EXACT-match serial command parser (supports =0, =1, =true, =false, numeric, event=EVT_*)
  const serialVars = declaredVars.filter(
    (v) =>
      v.serialWritable !== false &&
      v.type !== 'elapsedMillis' &&
      v.type !== 'elapsedMicros' &&
      !(v.arraySize && v.arraySize > 0)
  );

  const inoLines: string[] = [
    `// ${project.name} — Teensy 4.1 (i.MX RT1062 @ 600 MHz)`,
    `#include <Arduino.h>`,
    `#include "pin_config.h"`,
    ``,
    `enum class FSM_Event : uint8_t;`,
    ...serialVars.map(
      (v) => `extern ${v.isVolatile ? 'volatile ' : ''}${v.type} ${sanitizeIdent(v.name)};`
    ),
    ...extraAutoVars.map((v) => `extern volatile uint32_t ${v};`),
    `extern bool pushEventISR(FSM_Event ev);`,
    `extern void initInterruptSources();`,
    ...(wdtEnabled ? [`extern void initHardwareWdt();`] : []),
    `extern void initFSM();`,
    `extern void updateFSM();`,
    ``,
    `static void trimLine(char* s) {`,
    `    size_t n = strlen(s);`,
    `    while (n > 0 && (s[n - 1] == '\\r' || s[n - 1] == '\\n' || s[n - 1] == ' ' || s[n - 1] == '\\t')) {`,
    `        s[--n] = '\\0';`,
    `    }`,
    `}`,
    ``,
    `void processSerialCommands() {`,
    `    if (!Serial.available()) return;`,
    `    char cmdBuf[96];`,
    `    size_t len = Serial.readBytesUntil('\\n', cmdBuf, sizeof(cmdBuf) - 1);`,
    `    if (len == sizeof(cmdBuf) - 1) {`,
    `        // Drain remainder of oversized line so it is not parsed as a bogus command`,
    `        while (Serial.available()) {`,
    `            if (Serial.read() == '\\n') break;`,
    `        }`,
    `        Serial.println("[FSM][WARN] Serial command truncated (>95 bytes)");`,
    `        return;`,
    `    }`,
    `    cmdBuf[len] = '\\0';`,
    `    trimLine(cmdBuf);`,
    `    if (cmdBuf[0] == '\\0') return;`,
    ``,
    `    char* eq = strchr(cmdBuf, '=');`,
    `    const char* key = cmdBuf;`,
    `    const char* val = nullptr;`,
    `    if (eq) {`,
    `        *eq = '\\0';`,
    `        trimLine(cmdBuf);`,
    `        val = eq + 1;`,
    `        while (*val == ' ' || *val == '\\t') val++;`,
    `    }`,
    ``,
    `    if (strcmp(key, "reset") == 0) {`,
    `        SCB_AIRCR = 0x05FA0004; // Teensy 4.1 ARM Cortex-M7 software reset`,
    `        return;`,
    `    }`,
  ];

  if (eventNames.length > 0) {
    inoLines.push(`    if (strcmp(key, "event") == 0 && val) {`);
    eventNames.forEach((ev, idx) => {
      inoLines.push(
        `        ${idx === 0 ? 'if' : '} else if'} (strcmp(val, "${ev}") == 0) { pushEventISR((FSM_Event)${idx + 1});`
      );
    });
    inoLines.push(`        }`);
    inoLines.push(`        return;`);
    inoLines.push(`    }`);
  }

  for (const v of serialVars) {
    const ident = sanitizeIdent(v.name);
    if (v.type === 'bool') {
      inoLines.push(`    if (strcmp(key, "${ident}") == 0) {`);
      inoLines.push(
        `        ${ident} = (!val || strcmp(val, "1") == 0 || strcasecmp(val, "true") == 0);`
      );
      inoLines.push(`        return;`);
      inoLines.push(`    }`);
    } else if (v.type === 'float' || v.type === 'double') {
      inoLines.push(`    if (strcmp(key, "${ident}") == 0 && val) {`);
      inoLines.push(`        ${ident} = (${v.type})strtod(val, nullptr);`);
      inoLines.push(`        return;`);
      inoLines.push(`    }`);
    } else if (v.type.startsWith('int')) {
      inoLines.push(`    if (strcmp(key, "${ident}") == 0 && val) {`);
      inoLines.push(`        ${ident} = (${v.type})strtol(val, nullptr, 10);`);
      inoLines.push(`        return;`);
      inoLines.push(`    }`);
    } else {
      inoLines.push(`    if (strcmp(key, "${ident}") == 0) {`);
      inoLines.push(`        ${ident} = val ? (${v.type})strtoul(val, nullptr, 10) : 1;`);
      inoLines.push(`        return;`);
      inoLines.push(`    }`);
    }
  }
  if (declaredVars.some((v) => v.name === 'fault_flag')) {
    inoLines.push(`    if (strcmp(key, "trigger_fault") == 0) {`);
    inoLines.push(`        fault_flag = val ? (uint8_t)strtoul(val, nullptr, 10) : 1;`);
    inoLines.push(`        return;`);
    inoLines.push(`    }`);
  }
  for (const v of extraAutoVars) {
    inoLines.push(`    if (strcmp(key, "${v}") == 0) {`);
    inoLines.push(`        ${v} = val ? (uint32_t)strtoul(val, nullptr, 10) : 1;`);
    inoLines.push(`        return;`);
    inoLines.push(`    }`);
  }

  inoLines.push(`}`);
  inoLines.push(``);
  inoLines.push(`void setup() {`);
  inoLines.push(`    Serial.begin(${project.baudRate || 115200});`);
  inoLines.push(`    initBoardPins();`);
  inoLines.push(`    initInterruptSources();`);
  if (project.userHooks?.onGlobalSetup.trim()) {
    inoLines.push(`    // --- User Global Setup ---`);
    for (const l of indentLines(project.userHooks.onGlobalSetup, 4, '')) {
      inoLines.push(l);
    }
  }
  if (wdtEnabled) {
    inoLines.push(`    initHardwareWdt();`);
  }
  inoLines.push(`    initFSM();`);
  inoLines.push(`}`);
  inoLines.push(``);
  inoLines.push(`void loop() {`);
  inoLines.push(`    processSerialCommands();`);
  if (project.userHooks?.onGlobalLoop.trim()) {
    inoLines.push(`    // --- User Global Loop ---`);
    for (const l of indentLines(project.userHooks.onGlobalLoop, 4, '')) {
      inoLines.push(l);
    }
  }
  inoLines.push(`    updateFSM();`);
  inoLines.push(`}`);
  inoLines.push(``);

  // Generate standalone reusable C++17 Class Header (for PlatformIO / Unit Testing / Multi-instance)
  const clsName = `${toPascalCase(project.name)}FSM`;
  const classLines: string[] = [
    `// Standalone Reusable C++17 Class Export — ${clsName}`,
    `// Generated by FSM Visual for Teensy 4.1 / PlatformIO / Host Unit Tests`,
    `#pragma once`,
    `#include <stdint.h>`,
    `#include <Arduino.h>`,
    ``,
    `class ${clsName} {`,
    `public:`,
    `    enum class State : uint8_t {`,
    ...states.map((s, i) => `        ${sanitizeIdent(s.name)} = ${s.hexId}${i < states.length - 1 ? ',' : ''}`),
    `    };`,
    ``,
    `    enum class Event : uint8_t {`,
    `        EVT_NONE = 0${eventNames.length > 0 ? ',' : ''}`,
    ...eventNames.map((ev, i) => `        ${ev} = ${i + 1}${i < eventNames.length - 1 ? ',' : ''}`),
    `    };`,
    ``,
    `    struct Context {`,
    ...declaredVars.map((v) => {
      const n = sanitizeIdent(v.name);
      const isT = v.type === 'elapsedMillis' || v.type === 'elapsedMicros';
      const arr = v.arraySize && v.arraySize > 0 ? `[${Math.round(v.arraySize)}]` : '';
      const init = defaultInitForType(v.type, v.initialValue);
      if (isT) return `        ${v.type} ${n}${arr};`;
      if (arr) return `        ${v.type} ${n}${arr} = {${init || '0'}};`;
      return `        ${v.type} ${n} = ${init};`;
    }),
    `    };`,
    ``,
    `    Context ctx;`,
    ``,
    `    void begin() {`,
    `        _current = State::${initialIdent};`,
    `        _previous = _current;`,
    `        _timerUs = 0;`,
    `        _timerMs = 0;`,
    `        onEnter(_current);`,
    `    }`,
    ``,
    `    State state() const { return _current; }`,
    `    State previousState() const { return _previous; }`,
    `    uint32_t elapsedUs() const { return (uint32_t)_timerUs; }`,
    `    uint32_t elapsedMs() const { return (uint32_t)_timerMs; }`,
    ``,
    `    void transitionTo(State next) {`,
    `        if (next == _current) return;`,
    `        onExit(_current);`,
    `        _previous = _current;`,
    `        _current = next;`,
    `        _timerUs = 0;`,
    `        _timerMs = 0;`,
    `        onEnter(_current);`,
    `    }`,
    ``,
    `    void tick() {`,
    `        onDuring(_current);`,
    `        switch (_current) {`,
    ...states.flatMap((s) => {
      const ident = sanitizeIdent(s.name);
      const outgoing = project.transitions
        .filter((t) => t.source === s.id)
        .sort((a, b) => {
          if (Boolean(a.isDefault) !== Boolean(b.isDefault)) return a.isDefault ? 1 : -1;
          return a.priority - b.priority;
        });
      const out = [`            case State::${ident}:`];
      for (const tr of outgoing) {
        const tgt = stateMap.get(tr.target);
        if (!tgt || tgt.id === s.id) continue;
        const guard = tr.isDefault ? 'true' : tr.guard.trim() || 'true';
        out.push(`                if (${guard}) { transitionTo(State::${sanitizeIdent(tgt.name)}); break; }`);
      }
      out.push(`                break;`);
      return out;
    }),
    `        }`,
    `    }`,
    ``,
    `private:`,
    `    State _current = State::${initialIdent};`,
    `    State _previous = State::${initialIdent};`,
    `    elapsedMicros _timerUs;`,
    `    elapsedMillis _timerMs;`,
    ``,
    `    void onEnter(State st) { (void)st; }`,
    `    void onDuring(State st) { (void)st; }`,
    `    void onExit(State st) { (void)st; }`,
    `};`,
    ``,
  ];

  return {
    cpp,
    pinConfigH: pinLines.join('\n'),
    ino: inoLines.join('\n'),
    cppClassH: classLines.join('\n'),
    lines: numberedLines,
    stateLineRanges,
  };
}

export function computeMemoryMetrics(project: FsmProject): MemoryMetrics {
  const states = project.nodes.filter((n) => n.type !== 'entry');
  const dmaStates = states.filter((s) => s.dmaEnabled);
  const dmamemBytes = dmaStates.reduce(
    (sum, s) => sum + (s.dmaBufferBytes || 2048),
    0
  );
  const pitCount = (project.interrupts ?? []).filter(
    (i) => i.enabled && i.sourceType === 'pit'
  ).length;
  const timerHooksCount = Math.min(
    4,
    pitCount +
      (states.some((s) => s.peripheralTag === 'INTERVAL_TIMER') ? 1 : 0) +
      (states.some((s) => s.timerHook && s.timerHook !== 'none') ? 1 : 0)
  );
  const varBytes = (project.variables ?? []).reduce((sum, v) => {
    const unit =
      v.type === 'double'
        ? 8
        : v.type === 'uint32_t' || v.type === 'int32_t' || v.type === 'float' || v.type === 'elapsedMillis' || v.type === 'elapsedMicros'
        ? 4
        : v.type === 'uint16_t' || v.type === 'int16_t'
        ? 2
        : 1;
    return sum + unit * Math.max(1, v.arraySize ?? 1);
  }, 0);
  const itcmBytes =
    12800 +
    states.length * 360 +
    project.transitions.length * 140 +
    states.filter((s) => s.type === 'isr').length * 512 +
    (project.interrupts?.length ?? 0) * 192;
  const dtcmBytes = 16800 + states.length * 240 + project.pins.length * 128 + varBytes;
  const flashUsedBytes =
    38400 + states.length * 1350 + project.transitions.length * 280;

  return {
    flashUsedBytes,
    flashTotalBytes: 8126464,
    itcmBytes,
    dtcmBytes,
    dmamemBytes,
    ramUsedBytes: dtcmBytes + dmamemBytes,
    ramTotalBytes: 524288,
    pinsAllocated:
      project.pins.filter((p) => p.pinNumber !== 'SDIO').length +
      (project.pins.some((p) => p.pinNumber === 'SDIO') ? 1 : 0),
    pinsTotal: 42,
    timersUsed: timerHooksCount,
    timersTotal: 4,
    dmaChannelsUsed: dmaStates.length > 0 ? Math.min(16, dmaStates.length) : 0,
    dmaChannelsTotal: 16,
    cpuClockMhz: 600,
  };
}
