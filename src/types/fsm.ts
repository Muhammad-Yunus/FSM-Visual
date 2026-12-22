export type FsmNodeType =
  | 'entry'
  | 'normal'
  | 'composite'
  | 'isr'
  | 'fault'
  | 'history'
  | 'junction';

export type TransitionKind =
  | 'entry'
  | 'normal'
  | 'timeout'
  | 'fault'
  | 'self';

export type WorkspaceViewMode = 'canvas' | 'split' | 'code';

export type RightSidebarTab = 'inspector' | 'config' | 'pins';

export type BottomPanelTab = 'build' | 'serial' | 'problems';

export type FsmVarType =
  | 'bool'
  | 'uint8_t'
  | 'uint16_t'
  | 'uint32_t'
  | 'int8_t'
  | 'int16_t'
  | 'int32_t'
  | 'float'
  | 'double'
  | 'elapsedMillis'
  | 'elapsedMicros';

export type FsmMemorySection = 'DEFAULT' | 'DMAMEM' | 'PROGMEM' | 'EXTMEM';

export interface FsmVariable {
  id: string;
  name: string;
  type: FsmVarType;
  initialValue: string;
  isVolatile: boolean;
  arraySize?: number;
  memorySection?: FsmMemorySection;
  serialWritable?: boolean;
  description?: string;
}

export interface FsmGlobalTransition {
  id: string;
  targetId: string;
  guard: string;
  action?: string;
  priority: number;
  kind: 'fault' | 'normal' | 'timeout';
  enabled: boolean;
  label?: string;
}

export interface FsmInterruptSource {
  id: string;
  name: string;
  sourceType: 'gpio' | 'pit';
  pinNumber?: string;
  edge?: 'RISING' | 'FALLING' | 'CHANGE';
  periodUs?: number;
  priority: number; // 0 (Highest) to 15 (Lowest)
  eventName: string; // Event token pushed into lock-free ring buffer
  flagVar?: string; // Optional boolean variable also raised in ISR
  debounceUs?: number;
  enabled: boolean;
}

export interface FsmUserHooks {
  includes: string;
  declarations: string;
  helpers: string;
  onGlobalSetup: string;
  onGlobalLoop: string;
}

export interface FsmWdtConfig {
  enabled: boolean;
  timeoutSec: number; // 0.5 .. 128 s (Teensy 4.1 WDOG1 hardware granularity = 0.5 s)
}

export interface FsmPosition {
  x: number;
  y: number;
}

export interface FsmStateNode {
  id: string;
  name: string;
  hexId: string;
  type: FsmNodeType;
  subtitle: string;
  timerHook: string;
  position: FsmPosition;
  interruptPriority: number; // 0 (Highest) to 15 (Lowest)
  timeoutFallbackEnabled: boolean;
  timeoutFallbackMs: number;
  watchdogBound: string;
  onEntry: string;
  onDuring: string;
  onExit: string;
  dmaEnabled: boolean;
  dmaBufferBytes: number;
  internalEntryTargetId?: string;
  parentId?: string; // Composite HSM parent state id
  pitPeriodUs?: number; // IntervalTimer period in microseconds for PIT ISR states
  peripheralTag?: string;
}

export interface FsmTransition {
  id: string;
  source: string;
  target: string;
  guard: string;
  action?: string; // Mealy effect executed after onExit and before onEnter
  isDefault?: boolean; // Unconditional fallback (else) branch evaluated last
  priority: number;
  kind: TransitionKind;
  pillLabel?: string;
}

export type PinCategory =
  | 'digital'
  | 'analog'
  | 'pwm'
  | 'i2c'
  | 'spi'
  | 'uart'
  | 'can'
  | 'qdec'
  | 'sdio';

export interface PinAssignment {
  id: string;
  pinNumber: string; // e.g. '13', '14/A0', '18', '19', 'SDIO'
  pinLabel: string;
  name: string;
  func: string;
  stateId: string;
  stateName: string;
  mode: string;
  category: PinCategory;
}

export interface FsmProject {
  id: string;
  name: string;
  board: string;
  core: string;
  baudRate: number;
  globalWatchdogTarget: string;
  nodes: FsmStateNode[];
  transitions: FsmTransition[];
  pins: PinAssignment[];
  variables?: FsmVariable[];
  globalTransitions?: FsmGlobalTransition[];
  interrupts?: FsmInterruptSource[];
  userHooks?: FsmUserHooks;
  wdtConfig?: FsmWdtConfig;
  eventQueueSize?: number;
  codeStyle?: 'functions' | 'class';
}

export type FsmVersionReason = 'manual' | 'auto-backup' | 'import';

export interface FsmVersionEntry {
  id: string;
  label: string;
  note?: string;
  createdAt: string;
  reason: FsmVersionReason;
  stateCount: number;
  transitionCount: number;
  pinCount: number;
  project: FsmProject;
}

export type DrcSeverity = 'error' | 'warning' | 'info';

export interface DrcProblem {
  id: string;
  code: string;
  severity: DrcSeverity;
  title: string;
  message: string;
  targetType: 'state' | 'transition' | 'pin' | 'project';
  targetId?: string;
}

export interface CodeLineMeta {
  lineNumber: number;
  text: string;
  locked: boolean;
  stateId?: string;
}

export interface GeneratedCodeBundle {
  cpp: string;
  pinConfigH: string;
  ino: string;
  cppClassH: string;
  lines: CodeLineMeta[];
  stateLineRanges: Record<string, { start: number; end: number }>;
}

export interface MemoryMetrics {
  flashUsedBytes: number;
  flashTotalBytes: number;
  itcmBytes: number;
  dtcmBytes: number;
  dmamemBytes: number;
  ramUsedBytes: number;
  ramTotalBytes: number;
  pinsAllocated: number;
  pinsTotal: number;
  timersUsed: number;
  timersTotal: number;
  dmaChannelsUsed: number;
  dmaChannelsTotal: number;
  cpuClockMhz: number;
}

export interface SerialPortInfo {
  address: string;
  label: string;
  protocol: string;
  boardName?: string;
  fqbn?: string;
}

export interface ExpressionLintResult {
  valid: boolean;
  severity: 'ok' | 'warning' | 'error';
  label: string;
  detail?: string;
}
