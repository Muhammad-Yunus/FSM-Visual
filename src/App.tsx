import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type BrandVariants,
  createLightTheme,
  FluentProvider,
} from '@fluentui/react-components';
import {
  ChevronDown16Regular,
  ChevronUp16Regular,
  ErrorCircle16Filled,
  Warning16Filled,
} from '@fluentui/react-icons';
import { DEFAULT_SENSORY_PIPELINE_PROJECT } from './data/teensy41Pins.ts';
import { computeSmartAutoLayout } from './engine/autoLayout.ts';
import { computeMemoryMetrics, generateTeensyCode } from './engine/codegen.ts';
import { validateFsmProject } from './engine/drc.ts';
import {
  createInitialSimContext,
  extractQuickTriggersFromProject,
  type SimContext,
  stepFsmSimulation,
} from './engine/simulator.ts';
import {
  buildVersionFilename,
  createVersionEntry,
  loadVersionHistory,
  MAX_IMPORT_FILE_BYTES,
  MAX_VERSION_ENTRIES,
  projectsAreEqual,
  safeCloneProject,
  saveVersionHistory,
  validateImportedProject,
} from './engine/versionHistory.ts';
import { AiAssistantPanel } from './components/AiAssistantPanel.tsx';
import { BottomDockPanel } from './components/BottomDockPanel.tsx';
import { CodeEditorPanel } from './components/CodeEditorPanel.tsx';
import { LeftSidebar, type PaletteItem } from './components/LeftSidebar.tsx';
import { RightSidebar } from './components/RightSidebar.tsx';
import { StatechartCanvas } from './components/StatechartCanvas.tsx';
import { StateMatrixModal } from './components/StateMatrixModal.tsx';
import { TopChrome } from './components/TopChrome.tsx';
import { VersionHistoryModal } from './components/VersionHistoryModal.tsx';
import type {
  BottomPanelTab,
  DrcProblem,
  FsmProject,
  FsmStateNode,
  FsmTransition,
  FsmVersionEntry,
  MemoryMetrics,
  PinAssignment,
  RightSidebarTab,
  SerialPortInfo,
  WorkspaceViewMode,
} from './types/fsm.ts';

const TEAL_BRAND_VARIANTS: BrandVariants = {
  10: '#021714',
  20: '#052B25',
  30: '#074038',
  40: '#07544A',
  50: '#06675B',
  60: '#007466',
  70: '#008272',
  80: '#109181',
  90: '#2EA192',
  100: '#4CB0A3',
  110: '#6BBFB4',
  120: '#8ACEC5',
  130: '#AADDD6',
  140: '#C9ECE7',
  150: '#E6F4F1',
  160: '#F4FBF9',
};

const fluentTealLightTheme = {
  ...createLightTheme(TEAL_BRAND_VARIANTS),
  fontFamilyBase:
    '"Segoe UI Variable", "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif',
  fontFamilyMonospace:
    '"Cascadia Code", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
};

const STORAGE_KEY = 'fsm_visual_sensory_pipeline_v1';

interface LogEntry {
  id: string;
  timestamp: string;
  text: string;
  tone?: 'normal' | 'error' | 'success' | 'warn';
}

function nowTimeStr(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

function loadInitialProject(): FsmProject {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as unknown;
      const checked = validateImportedProject(parsed);
      if (checked.ok) {
        return checked.project;
      }
      console.warn('[Workspace] Stored project failed validation; falling back to default:', checked.error);
    }
  } catch (err) {
    console.warn('[Workspace] Failed to load saved project from localStorage:', err);
  }
  return safeCloneProject(DEFAULT_SENSORY_PIPELINE_PROJECT);
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function App() {
  const [project, setProject] = useState<FsmProject>(loadInitialProject);
  const [viewMode, setViewMode] = useState<WorkspaceViewMode>('split');
  const [rightTab, setRightTab] = useState<RightSidebarTab>('inspector');
  const [rightPanelWidth, setRightPanelWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('fsm_visual_right_width_v1'));
      if (Number.isFinite(saved) && saved >= 260 && saved <= 820) return saved;
    } catch {
      // ignore storage errors
    }
    return 320;
  });
  const [bottomTab, setBottomTab] = useState<BottomPanelTab>('build');
  const [bottomHeight, setBottomHeight] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('fsm_visual_bottom_height_v1'));
      if (Number.isFinite(saved) && saved >= 130 && saved <= 700) return saved;
    } catch {
      // ignore storage errors
    }
    return 196;
  });
  const [bottomVisible, setBottomVisible] = useState<boolean>(true);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>('state_acquire');
  const [selectedTransitionId, setSelectedTransitionId] = useState<string | null>(null);

  // Undo / Redo History Stacks (capped at 40 snapshots)
  const [undoStack, setUndoStack] = useState<FsmProject[]>([]);
  const [redoStack, setRedoStack] = useState<FsmProject[]>([]);
  const lastHistoryPushRef = useRef<number>(0);

  const commitProject = useCallback(
    (updater: (prev: FsmProject) => FsmProject, coalesce = false) => {
      setProject((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        const now = Date.now();
        if (!coalesce || now - lastHistoryPushRef.current > 600) {
          setUndoStack((st) => [...st.slice(-39), prev]);
          setRedoStack([]);
          lastHistoryPushRef.current = now;
        }
        return next;
      });
    },
    []
  );

  // Real FSM Simulator State (driven by src/engine/simulator.ts)
  const [simCtx, setSimCtx] = useState<SimContext | null>(null);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);

  // Real Build & Flash State
  const [isBuilding, setIsBuilding] = useState<boolean>(false);
  const [isFlashing, setIsFlashing] = useState<boolean>(false);
  const [compiledMetrics, setCompiledMetrics] = useState<MemoryMetrics | null>(null);
  const [matrixOpen, setMatrixOpen] = useState<boolean>(false);

  // Version History & JSON Import
  const [versions, setVersions] = useState<FsmVersionEntry[]>(loadVersionHistory);
  const versionsRef = useRef<FsmVersionEntry[]>(versions);
  const [versionsOpen, setVersionsOpen] = useState<boolean>(false);
  const [aiOpen, setAiOpen] = useState<boolean>(false);
  const [versionStatus, setVersionStatus] = useState<{
    tone: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Real Hardware Serial Port State (no dummy COM4)
  const [activePort, setActivePort] = useState<string>('');
  const [availablePorts, setAvailablePorts] = useState<SerialPortInfo[]>([]);
  const [telemetryConnected, setTelemetryConnected] = useState<boolean>(false);

  const webSerialWriterRef = useRef<WritableStreamDefaultWriter<Uint8Array> | null>(null);
  const webSerialReaderCancelRef = useRef<(() => void) | null>(null);

  const [buildLogs, setBuildLogs] = useState<LogEntry[]>([]);
  const [serialLogs, setSerialLogs] = useState<LogEntry[]>([]);

  const appendBuildLog = useCallback(
    (text: string, tone: LogEntry['tone'] = 'normal') => {
      setBuildLogs((prev) => [
        ...prev.slice(-300),
        { id: `b-${Date.now()}-${Math.random()}`, timestamp: nowTimeStr(), text, tone },
      ]);
    },
    []
  );

  const appendSerialLog = useCallback(
    (text: string, tone: LogEntry['tone'] = 'normal') => {
      setSerialLogs((prev) => [
        ...prev.slice(-300),
        { id: `s-${Date.now()}-${Math.random()}`, timestamp: nowTimeStr(), text, tone },
      ]);
    },
    []
  );

  // Live DRC, Codegen, Quick Triggers, and Metrics
  const problems = useMemo(() => validateFsmProject(project), [project]);
  const codeBundle = useMemo(() => generateTeensyCode(project), [project]);
  const estimatedMetrics = useMemo(() => computeMemoryMetrics(project), [project]);
  const metrics = compiledMetrics ?? estimatedMetrics;
  const quickTriggers = useMemo(
    () => extractQuickTriggersFromProject(project),
    [project]
  );

  // Clear stale compiled binary metrics whenever project graph changes
  useEffect(() => {
    setCompiledMetrics(null);
  }, [project]);

  // Debounce panel dimension persistence to avoid synchronous localStorage writes during drag
  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem('fsm_visual_right_width_v1', String(rightPanelWidth));
      } catch {
        // ignore storage errors
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [rightPanelWidth]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem('fsm_visual_bottom_height_v1', String(bottomHeight));
      } catch {
        // ignore storage errors
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [bottomHeight]);

  const selectedNode = useMemo(
    () => project.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [project.nodes, selectedNodeId]
  );

  const selectedTransition = useMemo(
    () => project.transitions.find((t) => t.id === selectedTransitionId) ?? null,
    [project.transitions, selectedTransitionId]
  );

  // Query real serial ports via arduino-cli board list & subscribe to SSE compiler stream
  useEffect(() => {
    fetch('/api/ports')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { cliAvailable?: boolean; ports?: SerialPortInfo[] } | null) => {
        if (data?.ports && data.ports.length > 0) {
          setAvailablePorts(data.ports);
          setActivePort(data.ports[0].address);
          setTelemetryConnected(true);
        }
      })
      .catch((err) => {
        console.warn('[Ports] Failed to query /api/ports:', err);
      });

    const es = new EventSource('/api/stream');
    es.addEventListener('build-log', (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as {
          stream: 'stdout' | 'stderr';
          line: string;
        };
        appendBuildLog(
          parsed.line,
          parsed.stream === 'stderr' ? 'error' : 'normal'
        );
      } catch (err) {
        console.warn('[SSE] Malformed build-log frame ignored:', err);
      }
    });

    return () => {
      es.close();
      webSerialReaderCancelRef.current?.();
    };
  }, [appendBuildLog]);

  // Real FSM Interpreter Execution Loop (evaluates actual graph guards, actions, timers & WDT)
  useEffect(() => {
    if (!isSimulating) return;
    const TICK_MS = 100;
    const timer = setInterval(() => {
      setSimCtx((prev) => {
        const base = prev ?? createInitialSimContext(project);
        const next = stepFsmSimulation(project, base, TICK_MS);
        for (const entry of next.logs) {
          appendSerialLog(entry.text, entry.tone);
        }
        return next;
      });
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [isSimulating, project, appendSerialLog]);

  const updateNode = useCallback(
    (nodeId: string, patch: Partial<FsmStateNode>) => {
      const isDragMove = Object.keys(patch).length === 1 && 'position' in patch;
      commitProject(
        (prev) => ({
          ...prev,
          nodes: prev.nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
          pins:
            patch.name !== undefined
              ? prev.pins.map((p) =>
                  p.stateId === nodeId ? { ...p, stateName: patch.name! } : p
                )
              : prev.pins,
        }),
        !isDragMove
      );
    },
    [commitProject]
  );

  const updateProject = useCallback(
    (patch: Partial<FsmProject>) => {
      commitProject((prev) => ({ ...prev, ...patch }), true);
    },
    [commitProject]
  );

  const handleNormalizePriorities = useCallback(
    (sourceId: string) => {
      commitProject((prev) => {
        const outgoing = prev.transitions
          .filter((t) => t.source === sourceId)
          .sort((a, b) => {
            if (Boolean(a.isDefault) !== Boolean(b.isDefault)) {
              return a.isDefault ? 1 : -1;
            }
            return a.priority - b.priority;
          });
        const nextPrioById = new Map<string, number>();
        outgoing.forEach((tr, idx) => {
          nextPrioById.set(tr.id, idx + 1);
        });
        return {
          ...prev,
          transitions: prev.transitions.map((t) =>
            nextPrioById.has(t.id)
              ? { ...t, priority: nextPrioById.get(t.id)! }
              : t
          ),
        };
      });
      appendBuildLog('[Canvas] Normalized outgoing transition priorities (1..N).', 'success');
    },
    [commitProject, appendBuildLog]
  );

  const updateTransition = useCallback(
    (transitionId: string, patch: Partial<FsmTransition>) => {
      commitProject(
        (prev) => ({
          ...prev,
          transitions: prev.transitions.map((t) =>
            t.id === transitionId ? { ...t, ...patch } : t
          ),
        }),
        true
      );
    },
    [commitProject]
  );

  const addStateNode = useCallback(
    (
      nodeType: FsmStateNode['type'] = 'normal',
      pos?: { x: number; y: number },
      customName?: string,
      subtitle?: string,
      extras?: Partial<FsmStateNode>,
      suggestedPins?: Array<Omit<PinAssignment, 'id' | 'stateId' | 'stateName'>>
    ) => {
      commitProject((prev) => {
        const idx = prev.nodes.filter((n) => n.type !== 'entry').length + 1;
        const hexId = `0x${idx.toString(16).padStart(2, '0')}`;
        const baseName =
          customName ||
          (nodeType === 'fault'
            ? `STATE_FAULT_${idx}`
            : nodeType === 'isr'
            ? `STATE_ISR_${idx}`
            : nodeType === 'composite'
            ? `STATE_SUB_${idx}`
            : nodeType === 'history'
            ? `STATE_HISTORY_${idx}`
            : nodeType === 'junction'
            ? `JUNC_DECISION_${idx}`
            : `STATE_STEP_${idx}`);

        // Ensure unique valid C++ identifier if user drops the same peripheral twice
        const existingNames = new Set(prev.nodes.map((n) => n.name));
        const uniqueName = existingNames.has(baseName)
          ? `${baseName}_${idx}`
          : baseName;

        const firstNonEntry = prev.nodes.find((n) => n.type !== 'entry');
        const newNode: FsmStateNode = {
          id: `state_${Date.now()}_${idx}`,
          name: uniqueName,
          hexId,
          type: nodeType,
          subtitle:
            subtitle ||
            (nodeType === 'isr'
              ? 'FASTRUN ISR Handler'
              : nodeType === 'fault'
              ? 'Safe Halt'
              : nodeType === 'composite'
              ? 'Sub-Machine'
              : nodeType === 'history'
              ? 'Restore Prior State'
              : nodeType === 'junction'
              ? 'Conditional Branch'
              : 'Custom State'),
          timerHook:
            nodeType === 'junction' || nodeType === 'history'
              ? 'none'
              : 'elapsedMicros stateTimer',
          position: pos ?? { x: 140 + (idx % 3) * 40, y: 120 + idx * 55 },
          interruptPriority: nodeType === 'isr' ? 0 : 3,
          timeoutFallbackEnabled: false,
          timeoutFallbackMs: 500,
          watchdogBound: 'WDT_TEENSY_41',
          onEntry: nodeType === 'isr' ? 'gpio_edge_flag = true;' : '',
          onDuring: '',
          onExit: '',
          dmaEnabled: false,
          dmaBufferBytes: 0,
          internalEntryTargetId:
            nodeType === 'composite' ? firstNonEntry?.id : undefined,
          ...extras,
        };

        // Auto-allocate suggested Teensy 4.1 hardware pins if not already mapped to the same pin+name
        const addedPins: PinAssignment[] = [];
        if (suggestedPins && suggestedPins.length > 0) {
          for (const sp of suggestedPins) {
            const alreadyExact = prev.pins.some(
              (p) => p.pinNumber === sp.pinNumber && p.name === sp.name
            );
            if (!alreadyExact) {
              addedPins.push({
                ...sp,
                id: `pin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                stateId: newNode.id,
                stateName: newNode.name,
              });
            }
          }
        }

        setSelectedTransitionId(null);
        setSelectedNodeId(newNode.id);
        return {
          ...prev,
          nodes: [...prev.nodes, newNode],
          pins: [...prev.pins, ...addedPins],
        };
      });
    },
    [commitProject]
  );

  const handleInsertPaletteItem = useCallback(
    (item: PaletteItem, dropPos?: { x: number; y: number }) => {
      if (item.category === 'states' && item.nodeType) {
        if (item.nodeType === 'entry') {
          appendBuildLog(
            '[Palette] Only one Entry Point is permitted per Teensy FSM (DRC-001).',
            'warn'
          );
          return;
        }
        addStateNode(item.nodeType, dropPos);
        return;
      }

      if (
        (item.category === 'patterns' || item.category === 'peripherals') &&
        item.peripheralTemplate
      ) {
        const tpl = item.peripheralTemplate;
        addStateNode(
          tpl.nodeType,
          dropPos,
          tpl.defaultName,
          tpl.subtitle,
          {
            peripheralTag: tpl.peripheralTag,
            timerHook: tpl.timerHook,
            dmaEnabled: tpl.dmaEnabled,
            dmaBufferBytes: tpl.dmaBufferBytes,
            onEntry: tpl.onEntry,
            onDuring: tpl.onDuring,
            onExit: tpl.onExit,
          },
          tpl.suggestedPins
        );
        return;
      }

      if (item.category === 'triggers' && item.triggerTemplate) {
        const sourceId = selectedNodeId ?? 'state_acquire';
        const targetCandidate =
          project.nodes.find((n) => n.id !== sourceId && n.type !== 'entry')?.id ??
          sourceId;
        const nextPrio =
          project.transitions.filter((t) => t.source === sourceId).length + 1;
        const newTr: FsmTransition = {
          id: `tr_${Date.now()}`,
          source: sourceId,
          target: targetCandidate,
          guard: item.triggerTemplate.guard,
          priority: nextPrio,
          kind: item.triggerTemplate.kind,
          pillLabel: item.triggerTemplate.label,
        };
        commitProject((prev) => ({
          ...prev,
          transitions: [...prev.transitions, newTr],
        }));
        setSelectedNodeId(null);
        setSelectedTransitionId(newTr.id);
      }
    },
    [addStateNode, appendBuildLog, commitProject, project.nodes, project.transitions, selectedNodeId]
  );

  const handleConnectTransition = useCallback(
    (source: string, target: string) => {
      commitProject((prev) => {
        const prio = prev.transitions.filter((t) => t.source === source).length + 1;
        const targetNode = prev.nodes.find((n) => n.id === target);
        const isFault = targetNode?.type === 'fault';
        const isSelf = source === target;
        const defaultGuard = isFault
          ? 'fault_flag == 1'
          : isSelf
          ? 'poll_interval == 10'
          : 'event_ready == true';
        const tr: FsmTransition = {
          id: `tr_${Date.now()}`,
          source,
          target,
          guard: defaultGuard,
          priority: prio,
          kind: isFault ? 'fault' : isSelf ? 'self' : 'normal',
          pillLabel: `[${defaultGuard}]`,
        };
        setSelectedNodeId(null);
        setSelectedTransitionId(tr.id);
        return { ...prev, transitions: [...prev.transitions, tr] };
      });
    },
    [commitProject]
  );

  const handleAddGuardTransition = useCallback(
    (sourceId: string) => {
      const target =
        project.nodes.find((n) => n.id !== sourceId && n.type !== 'entry')?.id ??
        sourceId;
      handleConnectTransition(sourceId, target);
    },
    [handleConnectTransition, project.nodes]
  );

  const handleAutoLayout = useCallback(() => {
    commitProject((prev) => ({
      ...prev,
      nodes: computeSmartAutoLayout(prev.nodes, prev.transitions),
    }));
  }, [commitProject]);

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r.slice(-39), project]);
    setProject(previous);
  }, [project, undoStack]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u.slice(-39), project]);
    setProject(next);
  }, [project, redoStack]);

  const canDeleteSelected = useMemo(() => {
    if (selectedTransitionId) {
      const tr = project.transitions.find((t) => t.id === selectedTransitionId);
      return Boolean(tr && tr.kind !== 'entry');
    }
    if (selectedNodeId) {
      const nd = project.nodes.find((n) => n.id === selectedNodeId);
      return Boolean(nd && nd.type !== 'entry');
    }
    return false;
  }, [project.nodes, project.transitions, selectedNodeId, selectedTransitionId]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedTransitionId) {
      const tr = project.transitions.find((t) => t.id === selectedTransitionId);
      if (!tr || tr.kind === 'entry') return;
      commitProject((prev) => ({
        ...prev,
        transitions: prev.transitions.filter((t) => t.id !== selectedTransitionId),
      }));
      setSelectedTransitionId(null);
      appendBuildLog(`[Canvas] Deleted transition ${tr.pillLabel || tr.id}.`, 'normal');
      return;
    }
    if (selectedNodeId) {
      const nd = project.nodes.find((n) => n.id === selectedNodeId);
      if (!nd || nd.type === 'entry') {
        appendBuildLog('[Canvas] Entry Point cannot be deleted (DRC-001).', 'warn');
        return;
      }
      commitProject((prev) => ({
        ...prev,
        nodes: prev.nodes
          .filter((n) => n.id !== selectedNodeId)
          .map((n) => ({
            ...n,
            parentId: n.parentId === selectedNodeId ? undefined : n.parentId,
            internalEntryTargetId:
              n.internalEntryTargetId === selectedNodeId
                ? undefined
                : n.internalEntryTargetId,
          })),
        transitions: prev.transitions.filter(
          (t) => t.source !== selectedNodeId && t.target !== selectedNodeId
        ),
        globalTransitions: prev.globalTransitions?.filter(
          (g) => g.targetId !== selectedNodeId
        ),
        pins: prev.pins.filter((p) => p.stateId !== selectedNodeId),
      }));
      setSelectedNodeId(null);
      appendBuildLog(`[Canvas] Deleted state ${nd.name} and its incident wires.`, 'normal');
    }
  }, [appendBuildLog, commitProject, project.nodes, project.transitions, selectedNodeId, selectedTransitionId]);

  const handleSaveProject = useCallback(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
      appendBuildLog(`[Workspace] Saved ${project.name} to localStorage.`, 'success');
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'unknown error';
      console.error('[Workspace] Save failed:', err);
      appendBuildLog(`[Workspace] Failed to save project: ${detail}`, 'error');
    }
  }, [project, appendBuildLog]);

  const mutateVersions = useCallback(
    (updater: (prev: FsmVersionEntry[]) => FsmVersionEntry[]): boolean => {
      const next = updater(versionsRef.current).slice(0, MAX_VERSION_ENTRIES);
      const res = saveVersionHistory(next);
      if (!res.ok) {
        const errText = res.error ?? 'Failed to save versions.';
        console.error('[Versions] Persistence failed:', errText);
        setVersionStatus({ tone: 'error', text: errText });
        appendBuildLog(`[Versions] ${errText}`, 'error');
        return false;
      }
      versionsRef.current = next;
      setVersions(next);
      return true;
    },
    [appendBuildLog]
  );

  const handleSaveVersion = useCallback(
    (label: string, note?: string): boolean => {
      const entry = createVersionEntry(project, label, 'manual', note);
      const ok = mutateVersions((prev) => [entry, ...prev]);
      if (ok) {
        const msg = `Saved version "${entry.label}" (${entry.stateCount} states, ${entry.transitionCount} trans).`;
        setVersionStatus({ tone: 'success', text: msg });
        appendBuildLog(`[Versions] ${msg}`, 'success');
      }
      return ok;
    },
    [project, mutateVersions, appendBuildLog]
  );

  const handleSaveProjectAsVersion = useCallback(
    (targetProject: FsmProject, label: string, note?: string): boolean => {
      const entry = createVersionEntry(targetProject, label, 'manual', note);
      const ok = mutateVersions((prev) => [entry, ...prev]);
      if (ok) {
        const msg = `Saved AI proposal as version "${entry.label}".`;
        setVersionStatus({ tone: 'success', text: msg });
        appendBuildLog(`[Versions] ${msg}`, 'success');
      }
      return ok;
    },
    [mutateVersions, appendBuildLog]
  );

  const handleApplyAiProject = useCallback(
    (nextProject: FsmProject, reasonLabel: string) => {
      const validated = validateImportedProject(nextProject);
      if (!validated.ok) {
        appendBuildLog(`[AI] Gagal menerapkan FSM: ${validated.error}`, 'error');
        return;
      }
      const nextProj = validated.project;
      if (!projectsAreEqual(project, nextProj)) {
        const backup = createVersionEntry(
          project,
          `Before ${reasonLabel}`,
          'auto-backup'
        );
        mutateVersions((prev) => [backup, ...prev]);
      }

      commitProject(() => nextProj);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(nextProj));
      } catch (err) {
        console.warn('[AI] Could not persist applied FSM to localStorage:', err);
        appendBuildLog(
          '[AI] Peringatan: FSM diterapkan di memori, namun localStorage penuh.',
          'warn'
        );
      }

      const firstNode =
        nextProj.nodes.find((n) => n.type !== 'entry') ?? nextProj.nodes[0];
      setSelectedNodeId(firstNode?.id ?? null);
      setSelectedTransitionId(null);
      setSimCtx(null);
      setIsSimulating(false);
      appendBuildLog(
        `[AI] Applied "${nextProj.name}" (${nextProj.nodes.filter((n) => n.type !== 'entry').length} states, ${nextProj.transitions.length} trans). Auto-backup tersimpan di Version History (Ctrl+Z untuk undo).`,
        'success'
      );
    },
    [project, mutateVersions, commitProject, appendBuildLog]
  );

  const handleLoadVersion = useCallback(
    (entry: FsmVersionEntry) => {
      const validated = validateImportedProject(entry.project);
      if (!validated.ok) {
        const msg = `Snapshot "${entry.label}" rusak: ${validated.error}`;
        setVersionStatus({ tone: 'error', text: msg });
        appendBuildLog(`[Versions] ${msg}`, 'error');
        return;
      }
      const nextProj = validated.project;
      if (!projectsAreEqual(project, nextProj)) {
        const backup = createVersionEntry(
          project,
          `Before loading "${entry.label}"`,
          'auto-backup'
        );
        mutateVersions((prev) => [backup, ...prev]);
      }

      commitProject(() => nextProj);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(nextProj));
      } catch (err) {
        console.warn('[Versions] Could not persist loaded version to active slot:', err);
        appendBuildLog(
          '[Versions] Warning: loaded in memory, but browser storage is full.',
          'warn'
        );
      }

      const firstNode =
        nextProj.nodes.find((n) => n.type !== 'entry') ?? nextProj.nodes[0];
      setSelectedNodeId(firstNode?.id ?? null);
      setSelectedTransitionId(null);
      setSimCtx(null);
      setIsSimulating(false);

      const msg = `Loaded version "${entry.label}". (Ctrl+Z to undo)`;
      setVersionStatus({ tone: 'success', text: msg });
      appendBuildLog(`[Versions] ${msg}`, 'success');
    },
    [project, mutateVersions, commitProject, appendBuildLog]
  );

  const handleRenameVersion = useCallback(
    (id: string, newLabel: string) => {
      const ok = mutateVersions((prev) =>
        prev.map((v) => (v.id === id ? { ...v, label: newLabel } : v))
      );
      if (ok) {
        const msg = `Renamed version to "${newLabel}".`;
        setVersionStatus({ tone: 'info', text: msg });
        appendBuildLog(`[Versions] ${msg}`, 'normal');
      }
    },
    [mutateVersions, appendBuildLog]
  );

  const handleDeleteVersion = useCallback(
    (id: string) => {
      const target = versions.find((v) => v.id === id);
      const ok = mutateVersions((prev) => prev.filter((v) => v.id !== id));
      if (ok) {
        const msg = `Deleted version "${target?.label ?? id}".`;
        setVersionStatus({ tone: 'info', text: msg });
        appendBuildLog(`[Versions] ${msg}`, 'normal');
      }
    },
    [versions, mutateVersions, appendBuildLog]
  );

  const handleExportVersion = useCallback((entry: FsmVersionEntry) => {
    const filename = buildVersionFilename(entry.project.name, entry.label);
    downloadTextFile(filename, JSON.stringify(entry.project, null, 2));
    appendBuildLog(`[Versions] Exported "${entry.label}" as ${filename}.`, 'normal');
  }, [appendBuildLog]);

  const handleTriggerImportJson = useCallback(() => {
    importInputRef.current?.click();
  }, []);

  const handleImportFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;

      if (file.size > MAX_IMPORT_FILE_BYTES) {
        const msg = `File "${file.name}" terlalu besar (${(file.size / (1024 * 1024)).toFixed(1)} MB). Batas maksimum 5 MB.`;
        setVersionStatus({ tone: 'error', text: msg });
        appendBuildLog(`[Import] ${msg}`, 'error');
        setBottomVisible(true);
        return;
      }

      try {
        const text = await file.text();
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch (err) {
          const msg = `File "${file.name}" bukan JSON yang valid (${err instanceof Error ? err.message : 'parse error'}).`;
          setVersionStatus({ tone: 'error', text: msg });
          appendBuildLog(`[Import] ${msg}`, 'error');
          setBottomVisible(true);
          return;
        }

        const result = validateImportedProject(parsed);
        if (!result.ok) {
          setVersionStatus({ tone: 'error', text: result.error });
          appendBuildLog(`[Import] ${result.error}`, 'error');
          setBottomVisible(true);
          return;
        }

        const imported = result.project;
        const additions: FsmVersionEntry[] = [
          createVersionEntry(
            imported,
            `Imported: ${file.name.replace(/\.json$/i, '')}`,
            'import'
          ),
        ];
        if (!projectsAreEqual(project, imported)) {
          additions.push(
            createVersionEntry(project, 'Before JSON import', 'auto-backup')
          );
        }
        mutateVersions((prev) => [...additions, ...prev]);

        commitProject(() => imported);
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(imported));
        } catch (err) {
          console.warn('[Import] Could not persist imported project to active slot:', err);
          appendBuildLog(
            '[Import] Warning: imported in memory, but browser storage is full.',
            'warn'
          );
        }

        const firstNode =
          imported.nodes.find((n) => n.type !== 'entry') ?? imported.nodes[0];
        setSelectedNodeId(firstNode?.id ?? null);
        setSelectedTransitionId(null);
        setSimCtx(null);
        setIsSimulating(false);

        const msg = `Imported "${file.name}" (${imported.nodes.filter((n) => n.type !== 'entry').length} states).`;
        setVersionStatus({ tone: 'success', text: msg });
        appendBuildLog(`[Import] ${msg}`, 'success');
      } catch (err) {
        const msg = `Gagal membaca file "${file.name}": ${err instanceof Error ? err.message : 'unknown error'}`;
        console.error('[Import] Read error:', err);
        setVersionStatus({ tone: 'error', text: msg });
        appendBuildLog(`[Import] ${msg}`, 'error');
      }
    },
    [project, mutateVersions, commitProject, appendBuildLog]
  );

  // Global IDE keyboard shortcuts (Undo / Redo / Delete / Save / Versions)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable ||
            target.closest('.cm-editor'))
      );
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (e.shiftKey) {
          setVersionStatus(null);
          setVersionsOpen(true);
        } else {
          handleSaveProject();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setBottomVisible((v) => !v);
        return;
      }
      if (inEditable) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (canDeleteSelected) {
          e.preventDefault();
          handleDeleteSelected();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canDeleteSelected, handleDeleteSelected, handleRedo, handleSaveProject, handleUndo]);

  const handleVerify = useCallback(async () => {
    setBottomVisible(true);
    try {
      const res = await fetch('/api/project/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(project),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        errorsCount?: number;
        warningsCount?: number;
      };
      if (!res.ok) {
        setBottomTab('problems');
        appendBuildLog(
          `[Verify] Server error (HTTP ${res.status}): ${data.error ?? 'validation failed'}`,
          'error'
        );
        return;
      }
      if (data.ok) {
        appendBuildLog(
          `[Verify] DRC & Teensy 4.1 Pin Validation PASSED (${data.warningsCount ?? 0} warnings).`,
          'success'
        );
      } else {
        setBottomTab('problems');
        appendBuildLog(
          `[Verify] Found ${data.errorsCount ?? 0} DRC error(s) and ${data.warningsCount ?? 0} warning(s). Check Problems tab.`,
          'error'
        );
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'network error';
      console.error('[Verify] Request failed:', err);
      setBottomTab('problems');
      appendBuildLog(`[Verify] Request failed: ${detail}`, 'error');
    }
  }, [project, appendBuildLog]);

  const handleBuildAndFlash = useCallback(
    async (flashAfterBuild: boolean) => {
      setBottomVisible(true);
      setBottomTab('build');

      const criticalErrors = problems.filter((p) => p.severity === 'error');
      if (criticalErrors.length > 0) {
        setBottomTab('problems');
        appendBuildLog(
          `[DRC] Build blocked: resolve ${criticalErrors.length} error(s) in Problems tab first.`,
          'error'
        );
        return;
      }

      setIsBuilding(true);
      try {
        const res = await fetch('/api/build', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(project),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          jobId?: string;
          compiler?: string;
          hexReady?: boolean;
          metrics?: MemoryMetrics;
        };

        if (!res.ok || !data.ok) {
          const reason = data.error ?? 'Teensyduino compilation failed. See errors above.';
          appendBuildLog(
            `[Build]${data.jobId ? ` [${data.jobId}]` : ''} ${reason}`,
            'error'
          );
          setIsBuilding(false);
          return;
        }

        if (data.metrics) {
          setCompiledMetrics(data.metrics);
        }

        appendBuildLog(
          `[Build] Firmware compiled cleanly via ${data.compiler ?? 'arduino-cli'}${
            data.hexReady ? ' — sketch.ino.hex ready for flashing.' : '.'
          }`,
          'success'
        );

        if (flashAfterBuild) {
          if (!activePort || activePort === 'WebSerial') {
            appendBuildLog(
              '[Flash] No server-attached Teensy USB port detected. Use "File -> Download Compiled Firmware (.hex)" for Teensy Loader or attach USB Teensy 4.1.',
              'warn'
            );
          } else {
            setIsFlashing(true);
            const flashRes = await fetch('/api/flash', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ port: activePort }),
            });
            if (flashRes.ok) {
              appendBuildLog(`[Flash] Teensy 4.1 programmed on ${activePort}.`, 'success');
            } else {
              const errBody = (await flashRes.json().catch(() => ({}))) as { error?: string };
              appendBuildLog(
                `[Flash] ${errBody.error ?? 'Upload failed — check Teensy 4.1 bootloader/USB cable.'}`,
                'error'
              );
            }
          }
        }
      } catch (err) {
        appendBuildLog(
          `[Build] Request error: ${err instanceof Error ? err.message : 'network error'}`,
          'error'
        );
      } finally {
        setIsBuilding(false);
        setIsFlashing(false);
      }
    },
    [problems, project, activePort, appendBuildLog]
  );

  const handleFlashOnly = useCallback(async () => {
    setBottomVisible(true);
    setBottomTab('build');
    if (!activePort || activePort === 'WebSerial') {
      appendBuildLog(
        '[Flash] No server-attached Teensy USB port detected. Use "File -> Download Compiled Firmware (.hex)" for Teensy Loader or attach USB Teensy 4.1.',
        'warn'
      );
      return;
    }
    setIsFlashing(true);
    try {
      const flashRes = await fetch('/api/flash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ port: activePort }),
      });
      if (flashRes.ok) {
        appendBuildLog(`[Flash] Teensy 4.1 programmed on ${activePort}.`, 'success');
      } else {
        const errBody = (await flashRes.json().catch(() => ({}))) as { error?: string };
        appendBuildLog(
          `[Flash] ${errBody.error ?? 'Upload failed — check Teensy 4.1 bootloader/USB cable.'}`,
          'error'
        );
      }
    } catch (err) {
      appendBuildLog(
        `[Flash] Request error: ${err instanceof Error ? err.message : 'network error'}`,
        'error'
      );
    } finally {
      setIsFlashing(false);
    }
  }, [activePort, appendBuildLog]);

  const handleConnectWebSerial = useCallback(async () => {
    const nav = navigator as Navigator & {
      serial?: {
        requestPort: () => Promise<{
          open: (opts: { baudRate: number }) => Promise<void>;
          writable: WritableStream<Uint8Array> | null;
          readable: ReadableStream<Uint8Array> | null;
        }>;
      };
    };
    if (!nav.serial) {
      appendSerialLog(
        '[WebSerial] Browser WebSerial API requires Chrome/Edge over HTTPS or localhost.',
        'warn'
      );
      setBottomTab('serial');
      return;
    }
    try {
      const port = await nav.serial.requestPort();
      await port.open({ baudRate: project.baudRate });
      webSerialWriterRef.current = port.writable?.getWriter() ?? null;
      setTelemetryConnected(true);
      setActivePort('WebSerial');
      setBottomTab('serial');
      appendSerialLog(
        `[WebSerial] Connected to Teensy 4.1 @ ${project.baudRate} bps.`,
        'success'
      );

      if (port.readable) {
        const reader = port.readable.getReader();
        const decoder = new TextDecoder();
        let active = true;
        webSerialReaderCancelRef.current = () => {
          active = false;
          reader.cancel().catch(() => {});
        };
        (async () => {
          let lineBuf = '';
          while (active) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
              lineBuf += decoder.decode(value, { stream: true });
              const parts = lineBuf.split(/\r?\n/);
              lineBuf = parts.pop() ?? '';
              for (const line of parts) {
                if (line.trim()) appendSerialLog(`[RX] ${line}`, 'normal');
              }
            }
          }
        })().catch((err) => {
          if (active) {
            console.error('[WebSerial] Read stream interrupted:', err);
            appendSerialLog(
              `[WebSerial] Read stream disconnected: ${err instanceof Error ? err.message : 'unknown error'}`,
              'warn'
            );
          }
        });
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotFoundError') {
        appendSerialLog('[WebSerial] Port pairing cancelled.', 'warn');
      } else {
        console.error('[WebSerial] Connection failed:', err);
        appendSerialLog(
          `[WebSerial] Connection failed: ${err instanceof Error ? err.message : 'unknown error'}`,
          'error'
        );
      }
    }
  }, [project.baudRate, appendSerialLog]);

  const sendRawToSerial = useCallback(
    async (cmd: string, lineEnding = 'NL & CR') => {
      const suffix =
        lineEnding === 'NL & CR'
          ? '\r\n'
          : lineEnding === 'NL'
          ? '\n'
          : lineEnding === 'CR'
          ? '\r'
          : '';
      appendSerialLog(`[TX] ${cmd}`, 'normal');

      if (webSerialWriterRef.current) {
        try {
          const enc = new TextEncoder();
          await webSerialWriterRef.current.write(enc.encode(cmd + suffix));
        } catch (err) {
          console.error('[WebSerial] Write failed:', err);
          appendSerialLog(
            `[WebSerial] Write failed — ${err instanceof Error ? err.message : 'port closed'}.`,
            'error'
          );
        }
      }

      // Inject into active real FSM runtime interpreter
      if (cmd.trim().toLowerCase() === 'reset') {
        const fresh = createInitialSimContext(project);
        setSimCtx(fresh);
        for (const entry of fresh.logs) {
          appendSerialLog(entry.text, entry.tone);
        }
        return;
      }

      setSimCtx((prev) => {
        const base = prev ?? createInitialSimContext(project);
        const nextVars = { ...base.vars };
        const nextQueue = [...(base.eventQueue ?? [])];
        const trimmed = cmd.trim();
        const eqMatch = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
        if (eqMatch) {
          const key = eqMatch[1];
          const valRaw = eqMatch[2].trim();
          const valLower = valRaw.toLowerCase();
          if (key.toLowerCase() === 'event') {
            nextQueue.push(valRaw);
          } else if (valLower === 'true') {
            nextVars[key] = true;
          } else if (valLower === 'false') {
            nextVars[key] = false;
          } else {
            const parsedNum = Number(valRaw);
            nextVars[key] = Number.isFinite(parsedNum) ? parsedNum : 0;
          }
        } else if (/^EVT_[A-Za-z0-9_]+$/.test(trimmed)) {
          nextQueue.push(trimmed);
        } else if (trimmed) {
          nextVars[trimmed] = true;
        }
        const stepped = stepFsmSimulation(
          project,
          { ...base, vars: nextVars, eventQueue: nextQueue },
          10
        );
        for (const entry of stepped.logs) {
          appendSerialLog(entry.text, entry.tone);
        }
        return stepped;
      });
    },
    [project, appendSerialLog]
  );

  const handleExportBundle = useCallback(
    (kind: 'ino' | 'cpp' | 'header' | 'class' | 'json' | 'hex') => {
      const base = project.name.replace(/\.fsm$/i, '');
      if (kind === 'ino') downloadTextFile(`${base}.ino`, codeBundle.ino);
      if (kind === 'cpp') downloadTextFile('statechart_generated.cpp', codeBundle.cpp);
      if (kind === 'header') downloadTextFile('pin_config.h', codeBundle.pinConfigH);
      if (kind === 'class') downloadTextFile('fsm_class.h', codeBundle.cppClassH);
      if (kind === 'json')
        downloadTextFile(`${base}.fsm.json`, JSON.stringify(project, null, 2));
      if (kind === 'hex') {
        window.location.assign('/api/firmware');
      }
    },
    [project, codeBundle]
  );

  const handleSelectProblemTarget = useCallback((problem: DrcProblem) => {
    if (problem.targetType === 'state' && problem.targetId) {
      setSelectedTransitionId(null);
      setSelectedNodeId(problem.targetId);
      setRightTab('inspector');
    } else if (problem.targetType === 'transition' && problem.targetId) {
      setSelectedNodeId(null);
      setSelectedTransitionId(problem.targetId);
      setRightTab('inspector');
    } else if (problem.targetType === 'pin') {
      setRightTab('pins');
    }
  }, []);

  const flashKb = (metrics.flashUsedBytes / 1024).toFixed(1);
  const flashPct = ((metrics.flashUsedBytes / metrics.flashTotalBytes) * 100).toFixed(1);
  const ramKb = (metrics.ramUsedBytes / 1024).toFixed(1);
  const ramPct = ((metrics.ramUsedBytes / metrics.ramTotalBytes) * 100).toFixed(1);
  const stateCount = project.nodes.filter((n) => n.type !== 'entry').length;
  const transitionCount = project.transitions.filter((t) => t.kind !== 'entry').length;

  return (
    <FluentProvider theme={fluentTealLightTheme}>
      <div className="h-screen w-screen flex flex-col overflow-hidden bg-white">
      <TopChrome
        projectName={project.name}
        board={project.board}
        core={project.core}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        telemetryConnected={telemetryConnected}
        activePort={activePort}
        availablePorts={availablePorts}
        onSelectPort={(p) => {
          setActivePort(p);
          setTelemetryConnected(true);
        }}
        onConnectWebSerial={handleConnectWebSerial}
        isSimulating={isSimulating}
        isBuilding={isBuilding}
        isFlashing={isFlashing}
        onSaveProject={handleSaveProject}
        versionsCount={versions.length}
        onOpenVersions={() => {
          setVersionStatus(null);
          setVersionsOpen(true);
        }}
        onQuickSaveVersion={() => {
          setVersionStatus({
            tone: 'info',
            text: 'Ketik label versi di bawah lalu klik "Save Version" untuk menyimpan snapshot baru.',
          });
          setVersionsOpen(true);
        }}
        aiOpen={aiOpen}
        onToggleAi={() => setAiOpen((o) => !o)}
        onImportJson={handleTriggerImportJson}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onToggleSimulate={() => {
          setIsSimulating((running) => {
            const next = !running;
            setBottomTab('serial');
            if (next) {
              const initCtx = createInitialSimContext(project);
              setSimCtx(initCtx);
              for (const entry of initCtx.logs) {
                appendSerialLog(entry.text, entry.tone);
              }
            } else {
              appendSerialLog('[FSM] Execution paused.', 'warn');
            }
            return next;
          });
        }}
        onOpenStateMatrix={() => setMatrixOpen(true)}
        onVerify={handleVerify}
        onBuildAndFlash={handleBuildAndFlash}
        onFlashOnly={handleFlashOnly}
        onAutoLayout={handleAutoLayout}
        onAddState={() => addStateNode('normal')}
        onExportBundle={handleExportBundle}
        onResetProject={() => {
          if (!projectsAreEqual(project, DEFAULT_SENSORY_PIPELINE_PROJECT)) {
            const backup = createVersionEntry(project, 'Before Reset', 'auto-backup');
            mutateVersions((prev) => [backup, ...prev]);
          }
          localStorage.removeItem(STORAGE_KEY);
          commitProject(() => safeCloneProject(DEFAULT_SENSORY_PIPELINE_PROJECT));
          setSelectedNodeId('state_acquire');
          setSelectedTransitionId(null);
          setSimCtx(null);
          setIsSimulating(false);
          appendBuildLog(
            '[Workspace] Reset to sensory_pipeline.fsm (previous state backed up in Versions).',
            'warn'
          );
        }}
        onToggleBottomPanel={() => setBottomVisible((v) => !v)}
        onClearLogs={() => {
          setBuildLogs([]);
          setSerialLogs([]);
        }}
        onOpenPinDiagnostics={() => {
          setRightTab('pins');
          handleVerify();
        }}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <LeftSidebar
          metrics={metrics}
          onInsertPaletteItem={(item) => handleInsertPaletteItem(item)}
        />

        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <main className="flex-1 flex min-h-0 overflow-hidden">
            {(viewMode === 'canvas' || viewMode === 'split') && (
              <div
                className={`h-full min-h-0 min-w-0 overflow-hidden ${
                  viewMode === 'split'
                    ? 'w-1/2 border-r border-[#E1DFDD]'
                    : 'w-full'
                }`}
              >
                <StatechartCanvas
                  projectName={project.name}
                  globalWatchdogTarget={project.globalWatchdogTarget}
                  fsmNodes={project.nodes}
                  transitions={project.transitions}
                  selectedNodeId={selectedNodeId}
                  selectedTransitionId={selectedTransitionId}
                  activeSimStateId={simCtx?.currentStateId ?? null}
                  activeElapsedMs={simCtx ? simCtx.stateTimerUs / 1000 : 0}
                  problems={problems}
                  snapToGrid={snapToGrid}
                  canUndo={undoStack.length > 0}
                  canRedo={redoStack.length > 0}
                  canDelete={canDeleteSelected}
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                  onDeleteSelected={handleDeleteSelected}
                  onToggleSnapGrid={() => setSnapToGrid((s) => !s)}
                  onAutoLayout={handleAutoLayout}
                  onSelectNode={(id) => {
                    setSelectedTransitionId(null);
                    setSelectedNodeId(id);
                  }}
                  onSelectTransition={(id) => {
                    setSelectedNodeId(null);
                    setSelectedTransitionId(id);
                  }}
                  onNodePositionChange={(id, position) => updateNode(id, { position })}
                  onConnectTransition={handleConnectTransition}
                  onDropPaletteData={(rawJson, pos) => {
                    try {
                      const parsed = JSON.parse(rawJson) as PaletteItem;
                      handleInsertPaletteItem(parsed, pos);
                    } catch (err) {
                      console.warn('[Canvas] Invalid palette drag payload ignored:', err);
                    }
                  }}
                />
              </div>
            )}

            {(viewMode === 'code' || viewMode === 'split') && (
              <div
                className={`h-full min-h-0 min-w-0 overflow-hidden ${
                  viewMode === 'split' ? 'w-1/2' : 'w-full'
                }`}
              >
                <CodeEditorPanel
                  bundle={codeBundle}
                  projectName={project.name}
                  selectedNodeId={selectedNodeId}
                  onExportIno={() => handleExportBundle('ino')}
                />
              </div>
            )}
          </main>

          {bottomVisible && (
            <BottomDockPanel
              height={bottomHeight}
              onHeightChange={setBottomHeight}
              activeTab={bottomTab}
              onTabChange={setBottomTab}
              baudRate={project.baudRate}
              onBaudRateChange={(baudRate) =>
                commitProject((prev) => ({ ...prev, baudRate }), true)
              }
              buildLogs={buildLogs}
              serialLogs={serialLogs}
              problems={problems}
              quickTriggers={quickTriggers}
              onClearActiveLog={() => {
                if (bottomTab === 'build') setBuildLogs([]);
                else if (bottomTab === 'serial') setSerialLogs([]);
              }}
              onQuickInject={(ev) => {
                setBottomTab('serial');
                sendRawToSerial(ev);
              }}
              onSendSerialCommand={sendRawToSerial}
              onSelectProblemTarget={handleSelectProblemTarget}
              onCollapse={() => setBottomVisible(false)}
            />
          )}
        </div>

        <RightSidebar
          width={rightPanelWidth}
          onWidthChange={setRightPanelWidth}
          activeTab={rightTab}
          onTabChange={setRightTab}
          project={project}
          selectedNode={selectedNode}
          selectedTransition={selectedTransition}
          problems={problems}
          onUpdateProject={updateProject}
          onUpdateNode={updateNode}
          onUpdateTransition={updateTransition}
          onAddGuardTransition={handleAddGuardTransition}
          onNormalizePriorities={handleNormalizePriorities}
          onDeleteTransition={(id) => {
            commitProject((prev) => ({
              ...prev,
              transitions: prev.transitions.filter((t) => t.id !== id),
            }));
            setSelectedTransitionId(null);
          }}
          onAddPin={(pin) => {
            const newPin: PinAssignment = { ...pin, id: `pin_${Date.now()}` };
            commitProject((prev) => ({ ...prev, pins: [...prev.pins, newPin] }));
          }}
          onDeletePin={(pinId) =>
            commitProject((prev) => ({
              ...prev,
              pins: prev.pins.filter((p) => p.id !== pinId),
            }))
          }
          onExportPinoutHeader={() => handleExportBundle('header')}
          onRunPinDiagnostics={() => {
            setBottomVisible(true);
            setBottomTab('problems');
            handleVerify();
          }}
        />
      </div>

      {/* Bottom Status Bar (24px) */}
      <footer
        className="h-[24px] px-3 shrink-0 flex items-center justify-between border-t text-[11px] text-[#424242] select-none tabular-nums"
        style={{ backgroundColor: '#F5F5F5', borderColor: '#E1DFDD' }}
      >
        <div className="flex items-center gap-2 truncate">
          <span className="font-medium text-[#242424]">
            {isBuilding ? 'Compiling...' : isSimulating ? 'Simulating' : 'Ready'}
          </span>
          <span>•</span>
          <span>Teensy 4.1 (600MHz)</span>
          <span>•</span>
          <span>{activePort ? `${activePort} Connected` : 'No USB Port'}</span>
          <span>•</span>
          <span className="font-mono-code">
            {compiledMetrics ? 'Flash' : 'Est. Flash'}: {flashKb} KB / 8.1 MB ({flashPct}%)
          </span>
          <span>•</span>
          <span className="font-mono-code">
            {compiledMetrics ? 'RAM' : 'Est. RAM'}: {ramKb} KB ({ramPct}%)
          </span>
          <span>•</span>
          <span>
            {stateCount} States, {transitionCount} Transitions
          </span>
          <span>•</span>
          <span>Grid 16px</span>
          <span>•</span>
          <span>Teensyduino 1.62</span>
        </div>

        <div className="flex items-center gap-2 shrink-0 ml-2">
          <button
            type="button"
            onClick={() => {
              setBottomVisible(true);
              setBottomTab('problems');
            }}
            title="Open Problems Panel"
            className="h-[18px] px-1.5 inline-flex items-center gap-1 rounded-[3px] hover:bg-[#E5E5E5] cursor-pointer text-[#424242]"
          >
            <ErrorCircle16Filled
              className={`w-[12px] h-[12px] ${
                problems.some((p) => p.severity === 'error')
                  ? 'text-[#D13438]'
                  : 'text-[#8A8886]'
              }`}
            />
            <span>{problems.filter((p) => p.severity === 'error').length}</span>
            <Warning16Filled
              className={`w-[12px] h-[12px] ml-0.5 ${
                problems.some((p) => p.severity === 'warning')
                  ? 'text-[#C87D0A]'
                  : 'text-[#8A8886]'
              }`}
            />
            <span>{problems.filter((p) => p.severity === 'warning').length}</span>
          </button>

          <button
            type="button"
            onClick={() => setBottomVisible((v) => !v)}
            title={bottomVisible ? 'Hide Bottom Panel (Ctrl+J)' : 'Show Bottom Panel (Ctrl+J)'}
            className={`h-[18px] px-1.5 inline-flex items-center gap-1 rounded-[3px] cursor-pointer whitespace-nowrap ${
              bottomVisible
                ? 'bg-[#E6F4F1] text-[#008272] hover:bg-[#D5ECE7]'
                : 'text-[#424242] hover:bg-[#E5E5E5]'
            }`}
          >
            {bottomVisible ? (
              <ChevronDown16Regular className="w-[12px] h-[12px]" />
            ) : (
              <ChevronUp16Regular className="w-[12px] h-[12px]" />
            )}
            <span className="font-medium">{bottomVisible ? 'Panel' : 'Show Panel'}</span>
          </button>
        </div>
      </footer>

      <StateMatrixModal
        open={matrixOpen}
        onClose={() => setMatrixOpen(false)}
        project={project}
        onSelectTransition={(trId) => {
          setSelectedNodeId(null);
          setSelectedTransitionId(trId);
          setRightTab('inspector');
        }}
      />

      <VersionHistoryModal
        open={versionsOpen}
        onClose={() => setVersionsOpen(false)}
        project={project}
        versions={versions}
        statusMessage={versionStatus}
        onSaveVersion={handleSaveVersion}
        onLoadVersion={handleLoadVersion}
        onRenameVersion={handleRenameVersion}
        onDeleteVersion={handleDeleteVersion}
        onExportVersion={handleExportVersion}
        onImportJson={handleTriggerImportJson}
      />

      <AiAssistantPanel
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        project={project}
        currentDrc={problems}
        onApplyProject={handleApplyAiProject}
        onSaveProjectAsVersion={handleSaveProjectAsVersion}
        onOpenVersions={() => {
          setVersionStatus(null);
          setVersionsOpen(true);
        }}
        onLog={appendBuildLog}
      />

      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportFileChange}
      />
      </div>
    </FluentProvider>
  );
}
