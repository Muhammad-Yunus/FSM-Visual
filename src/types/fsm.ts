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

export type RightSidebarTab = 'inspector' | 'pins';

export type BottomPanelTab = 'build' | 'serial' | 'problems';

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
  peripheralTag?: string;
}

export interface FsmTransition {
  id: string;
  source: string;
  target: string;
  guard: string;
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
