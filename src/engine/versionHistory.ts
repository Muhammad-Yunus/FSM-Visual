import { DEFAULT_SENSORY_PIPELINE_PROJECT } from '../data/teensy41Pins.ts';
import type {
  FsmProject,
  FsmStateNode,
  FsmTransition,
  FsmVersionEntry,
  FsmVersionReason,
} from '../types/fsm.ts';

export const VERSIONS_STORAGE_KEY = 'fsm_visual_versions_v1';
export const MAX_VERSION_ENTRIES = 30;
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB safety limit

export function safeCloneProject(project: FsmProject): FsmProject {
  return JSON.parse(JSON.stringify(project)) as FsmProject;
}

export function createVersionEntry(
  project: FsmProject,
  label: string,
  reason: FsmVersionReason = 'manual',
  note?: string
): FsmVersionEntry {
  const snapshot = safeCloneProject(project);
  const trimmedLabel = label.trim() || `Snapshot ${new Date().toLocaleTimeString()}`;
  return {
    id: `ver_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    label: trimmedLabel,
    note: note?.trim() || undefined,
    createdAt: new Date().toISOString(),
    reason,
    stateCount: snapshot.nodes.filter((n) => n.type !== 'entry').length,
    transitionCount: snapshot.transitions.filter((t) => t.kind !== 'entry').length,
    pinCount: snapshot.pins.length,
    project: snapshot,
  };
}

export function loadVersionHistory(): FsmVersionEntry[] {
  try {
    const raw = localStorage.getItem(VERSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const valid: FsmVersionEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Partial<FsmVersionEntry>;
      if (
        typeof e.id !== 'string' ||
        typeof e.label !== 'string' ||
        typeof e.createdAt !== 'string' ||
        !e.project
      ) {
        continue;
      }
      const checked = validateImportedProject(e.project);
      if (!checked.ok) continue;
      valid.push({
        id: e.id,
        label: e.label,
        note: typeof e.note === 'string' ? e.note : undefined,
        createdAt: e.createdAt,
        reason:
          e.reason === 'auto-backup' || e.reason === 'import' || e.reason === 'manual'
            ? e.reason
            : 'manual',
        stateCount: checked.project.nodes.filter((n) => n.type !== 'entry').length,
        transitionCount: checked.project.transitions.filter((t) => t.kind !== 'entry').length,
        pinCount: checked.project.pins.length,
        project: checked.project,
      });
    }
    return valid;
  } catch (err) {
    console.warn('[VersionHistory] Failed to parse stored version history:', err);
    return [];
  }
}

export function saveVersionHistory(
  entries: FsmVersionEntry[]
): { ok: boolean; error?: string } {
  try {
    const capped = entries.slice(0, MAX_VERSION_ENTRIES);
    localStorage.setItem(VERSIONS_STORAGE_KEY, JSON.stringify(capped));
    return { ok: true };
  } catch (err) {
    const isQuota =
      err instanceof Error &&
      (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED');
    const message = isQuota
      ? 'Storage browser penuh (QuotaExceeded). Hapus beberapa versi lama lalu coba lagi.'
      : `Gagal menyimpan riwayat versi: ${err instanceof Error ? err.message : 'unknown error'}`;
    console.error('[VersionHistory] saveVersionHistory failed:', err);
    return { ok: false, error: message };
  }
}

const VALID_NODE_TYPES = new Set([
  'entry',
  'normal',
  'composite',
  'isr',
  'fault',
  'history',
  'junction',
]);

const VALID_TRANSITION_KINDS = new Set(['entry', 'normal', 'timeout', 'fault', 'self']);

export function validateImportedProject(
  raw: unknown
): { ok: true; project: FsmProject } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'File JSON bukan objek proyek FSM yang valid.' };
  }

  // Support both direct FsmProject JSON and wrapped { project: FsmProject }
  const candidate =
    'project' in raw &&
    raw.project &&
    typeof raw.project === 'object' &&
    'nodes' in raw.project
      ? (raw.project as Record<string, unknown>)
      : (raw as Record<string, unknown>);

  if (!Array.isArray(candidate.nodes) || !Array.isArray(candidate.transitions)) {
    return {
      ok: false,
      error: 'Struktur proyek tidak lengkap: properti "nodes" dan "transitions" wajib berupa array.',
    };
  }

  if (candidate.nodes.length === 0) {
    return {
      ok: false,
      error: 'Proyek kosong: minimal harus memiliki satu state/entry node.',
    };
  }

  const nodeIds = new Set<string>();
  const sanitizedNodes: FsmStateNode[] = [];
  for (let i = 0; i < candidate.nodes.length; i++) {
    const n = candidate.nodes[i] as Record<string, unknown> | null;
    if (!n || typeof n.id !== 'string' || !n.id.trim() || typeof n.name !== 'string' || typeof n.type !== 'string') {
      return {
        ok: false,
        error: `Node ke-${i + 1} tidak valid (membutuhkan id, name, dan type).`,
      };
    }
    if (nodeIds.has(n.id)) {
      return {
        ok: false,
        error: `Ditemukan ID node duplikat: "${n.id}".`,
      };
    }
    const pos = n.position as Record<string, unknown> | undefined;
    if (
      !pos ||
      typeof pos.x !== 'number' ||
      typeof pos.y !== 'number' ||
      !Number.isFinite(pos.x) ||
      !Number.isFinite(pos.y)
    ) {
      return {
        ok: false,
        error: `Node "${n.name}" tidak memiliki koordinat position.{x,y} numerik yang valid.`,
      };
    }
    if (!VALID_NODE_TYPES.has(n.type)) {
      return {
        ok: false,
        error: `Node "${n.name}" memiliki type tidak dikenal: "${n.type}".`,
      };
    }
    nodeIds.add(n.id);
    sanitizedNodes.push({
      ...(n as unknown as FsmStateNode),
      hexId: typeof n.hexId === 'string' && n.hexId.trim() ? n.hexId : `0x${(i + 1).toString(16).padStart(2, '0')}`,
      subtitle: typeof n.subtitle === 'string' ? n.subtitle : '',
      timerHook: typeof n.timerHook === 'string' ? n.timerHook : 'none',
      interruptPriority:
        typeof n.interruptPriority === 'number' && Number.isFinite(n.interruptPriority)
          ? Math.max(0, Math.min(15, Math.round(n.interruptPriority)))
          : 3,
      timeoutFallbackEnabled: Boolean(n.timeoutFallbackEnabled),
      timeoutFallbackMs:
        typeof n.timeoutFallbackMs === 'number' && Number.isFinite(n.timeoutFallbackMs)
          ? Math.max(0, n.timeoutFallbackMs)
          : 500,
      watchdogBound: typeof n.watchdogBound === 'string' ? n.watchdogBound : 'WDT_TEENSY_41',
      onEntry: typeof n.onEntry === 'string' ? n.onEntry : '',
      onDuring: typeof n.onDuring === 'string' ? n.onDuring : '',
      onExit: typeof n.onExit === 'string' ? n.onExit : '',
      dmaEnabled: Boolean(n.dmaEnabled),
      dmaBufferBytes:
        typeof n.dmaBufferBytes === 'number' && Number.isFinite(n.dmaBufferBytes)
          ? Math.max(0, n.dmaBufferBytes)
          : 0,
      position: { x: pos.x, y: pos.y },
      parentId:
        typeof n.parentId === 'string' && n.parentId.trim() ? n.parentId : undefined,
      internalEntryTargetId:
        typeof n.internalEntryTargetId === 'string' && n.internalEntryTargetId.trim()
          ? n.internalEntryTargetId
          : undefined,
    });
  }

  // Strip dangling parent/internalEntry pointers safely
  for (const sn of sanitizedNodes) {
    if (sn.parentId && (!nodeIds.has(sn.parentId) || sn.parentId === sn.id)) {
      sn.parentId = undefined;
    }
    if (sn.internalEntryTargetId && !nodeIds.has(sn.internalEntryTargetId)) {
      sn.internalEntryTargetId = undefined;
    }
  }

  const transitionIds = new Set<string>();
  const sanitizedTransitions: FsmTransition[] = [];
  for (let i = 0; i < candidate.transitions.length; i++) {
    const tr = candidate.transitions[i] as Record<string, unknown> | null;
    if (!tr || typeof tr.id !== 'string' || !tr.id.trim() || typeof tr.source !== 'string' || typeof tr.target !== 'string') {
      return {
        ok: false,
        error: `Transisi ke-${i + 1} tidak valid (membutuhkan id, source, dan target).`,
      };
    }
    if (transitionIds.has(tr.id)) {
      return {
        ok: false,
        error: `Ditemukan ID transisi duplikat: "${tr.id}".`,
      };
    }
    if (!nodeIds.has(tr.source) || !nodeIds.has(tr.target)) {
      return {
        ok: false,
        error: `Transisi "${tr.id}" merujuk ke state yang tidak ada di proyek.`,
      };
    }
    transitionIds.add(tr.id);
    sanitizedTransitions.push({
      ...(tr as unknown as FsmTransition),
      guard: typeof tr.guard === 'string' ? tr.guard : '',
      action: typeof tr.action === 'string' ? tr.action : undefined,
      isDefault: Boolean(tr.isDefault),
      priority:
        typeof tr.priority === 'number' && Number.isFinite(tr.priority)
          ? Math.max(0, Math.round(tr.priority))
          : i + 1,
      kind:
        typeof tr.kind === 'string' && VALID_TRANSITION_KINDS.has(tr.kind)
          ? (tr.kind as FsmTransition['kind'])
          : 'normal',
      pillLabel: typeof tr.pillLabel === 'string' ? tr.pillLabel : undefined,
    });
  }

  const rawPins = Array.isArray(candidate.pins) ? candidate.pins : [];
  const sanitizedPins = rawPins
    .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
    .map((p, idx) => ({
      ...(p as unknown as FsmProject['pins'][number]),
      id: typeof p.id === 'string' && p.id.trim() ? p.id : `pin_imp_${idx}`,
      pinNumber: typeof p.pinNumber === 'string' ? p.pinNumber : String(p.pinNumber ?? ''),
      pinLabel: typeof p.pinLabel === 'string' ? p.pinLabel : '',
      name: typeof p.name === 'string' ? p.name : `PIN_${idx}`,
      func: typeof p.func === 'string' ? p.func : '',
      stateId: typeof p.stateId === 'string' ? p.stateId : '',
      stateName: typeof p.stateName === 'string' ? p.stateName : '',
      mode: typeof p.mode === 'string' ? p.mode : 'Digital Out',
      category: typeof p.category === 'string' ? (p.category as FsmProject['pins'][number]['category']) : 'digital',
    }));

  // Sanitize optional P0/P1/P2 blocks so malformed JSON never crashes codegen/drc/ui
  const sanitizedVariables = Array.isArray(candidate.variables)
    ? candidate.variables
        .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && typeof v.name === 'string'))
        .map((v, idx) => ({
          id: typeof v.id === 'string' && v.id.trim() ? v.id : `var_imp_${idx}`,
          name: v.name as string,
          type: (typeof v.type === 'string' ? v.type : 'uint32_t') as NonNullable<FsmProject['variables']>[number]['type'],
          initialValue: typeof v.initialValue === 'string' ? v.initialValue : String(v.initialValue ?? '0'),
          isVolatile: Boolean(v.isVolatile),
          arraySize:
            typeof v.arraySize === 'number' && Number.isFinite(v.arraySize) && v.arraySize > 0
              ? Math.round(v.arraySize)
              : undefined,
          memorySection:
            typeof v.memorySection === 'string'
              ? (v.memorySection as NonNullable<FsmProject['variables']>[number]['memorySection'])
              : 'DEFAULT',
          serialWritable: v.serialWritable !== false,
          description: typeof v.description === 'string' ? v.description : undefined,
        }))
    : undefined;

  const sanitizedGlobalTrans = Array.isArray(candidate.globalTransitions)
    ? candidate.globalTransitions
        .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === 'object' && typeof g.targetId === 'string'))
        .map((g, idx) => ({
          id: typeof g.id === 'string' && g.id.trim() ? g.id : `gt_imp_${idx}`,
          targetId: g.targetId as string,
          guard: typeof g.guard === 'string' ? g.guard : '',
          action: typeof g.action === 'string' ? g.action : undefined,
          priority:
            typeof g.priority === 'number' && Number.isFinite(g.priority) ? g.priority : idx + 1,
          kind: (g.kind === 'fault' || g.kind === 'timeout' || g.kind === 'normal'
            ? g.kind
            : 'fault') as 'fault' | 'normal' | 'timeout',
          enabled: g.enabled !== false,
          label: typeof g.label === 'string' ? g.label : undefined,
        }))
    : undefined;

  const sanitizedInterrupts = Array.isArray(candidate.interrupts)
    ? candidate.interrupts
        .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object' && typeof it.name === 'string'))
        .map((it, idx) => ({
          id: typeof it.id === 'string' && it.id.trim() ? it.id : `isr_imp_${idx}`,
          name: it.name as string,
          sourceType: (it.sourceType === 'pit' ? 'pit' : 'gpio') as 'gpio' | 'pit',
          pinNumber: typeof it.pinNumber === 'string' ? it.pinNumber : undefined,
          edge: (it.edge === 'RISING' || it.edge === 'FALLING' || it.edge === 'CHANGE'
            ? it.edge
            : 'FALLING') as 'RISING' | 'FALLING' | 'CHANGE',
          periodUs:
            typeof it.periodUs === 'number' && Number.isFinite(it.periodUs)
              ? Math.max(10, Math.round(it.periodUs))
              : undefined,
          priority:
            typeof it.priority === 'number' && Number.isFinite(it.priority)
              ? Math.max(0, Math.min(15, Math.round(it.priority)))
              : 2,
          eventName: typeof it.eventName === 'string' ? it.eventName : `EVT_IRQ_${idx + 1}`,
          flagVar: typeof it.flagVar === 'string' ? it.flagVar : undefined,
          debounceUs:
            typeof it.debounceUs === 'number' && Number.isFinite(it.debounceUs)
              ? Math.max(0, Math.round(it.debounceUs))
              : 0,
          enabled: it.enabled !== false,
        }))
    : undefined;

  const rawHooks =
    candidate.userHooks && typeof candidate.userHooks === 'object'
      ? (candidate.userHooks as Record<string, unknown>)
      : null;
  const sanitizedUserHooks = rawHooks
    ? {
        includes: typeof rawHooks.includes === 'string' ? rawHooks.includes : '',
        declarations: typeof rawHooks.declarations === 'string' ? rawHooks.declarations : '',
        helpers: typeof rawHooks.helpers === 'string' ? rawHooks.helpers : '',
        onGlobalSetup: typeof rawHooks.onGlobalSetup === 'string' ? rawHooks.onGlobalSetup : '',
        onGlobalLoop: typeof rawHooks.onGlobalLoop === 'string' ? rawHooks.onGlobalLoop : '',
      }
    : undefined;

  const rawWdt =
    candidate.wdtConfig && typeof candidate.wdtConfig === 'object'
      ? (candidate.wdtConfig as Record<string, unknown>)
      : null;
  const sanitizedWdtConfig = rawWdt
    ? {
        enabled: Boolean(rawWdt.enabled),
        timeoutSec:
          typeof rawWdt.timeoutSec === 'number' && Number.isFinite(rawWdt.timeoutSec)
            ? Math.max(0.5, Math.min(128, rawWdt.timeoutSec))
            : 2,
      }
    : undefined;

  const normalized: FsmProject = {
    id:
      typeof candidate.id === 'string' && candidate.id.trim()
        ? candidate.id
        : `proj_${Date.now()}`,
    name:
      typeof candidate.name === 'string' && candidate.name.trim()
        ? candidate.name
        : 'imported_fsm.fsm',
    board:
      typeof candidate.board === 'string' && candidate.board.trim()
        ? candidate.board
        : DEFAULT_SENSORY_PIPELINE_PROJECT.board,
    core:
      typeof candidate.core === 'string' && candidate.core.trim()
        ? candidate.core
        : DEFAULT_SENSORY_PIPELINE_PROJECT.core,
    baudRate:
      typeof candidate.baudRate === 'number' && Number.isFinite(candidate.baudRate)
        ? candidate.baudRate
        : DEFAULT_SENSORY_PIPELINE_PROJECT.baudRate,
    globalWatchdogTarget:
      typeof candidate.globalWatchdogTarget === 'string'
        ? candidate.globalWatchdogTarget
        : 'STATE_FAULT',
    nodes: sanitizedNodes,
    transitions: sanitizedTransitions,
    pins: sanitizedPins,
    variables: sanitizedVariables,
    globalTransitions: sanitizedGlobalTrans,
    interrupts: sanitizedInterrupts,
    userHooks: sanitizedUserHooks,
    wdtConfig: sanitizedWdtConfig,
    eventQueueSize:
      typeof candidate.eventQueueSize === 'number' && Number.isFinite(candidate.eventQueueSize)
        ? candidate.eventQueueSize
        : undefined,
    codeStyle: candidate.codeStyle === 'class' ? 'class' : 'functions',
  };

  return { ok: true, project: safeCloneProject(normalized) };
}

export function buildVersionFilename(projectName: string, label: string): string {
  const base = projectName.replace(/\.fsm(\.json)?$/i, '').replace(/[^A-Za-z0-9_-]+/g, '_');
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return `${base}_${slug || 'snapshot'}.fsm.json`;
}

export function projectsAreEqual(a: FsmProject, b: FsmProject): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}
