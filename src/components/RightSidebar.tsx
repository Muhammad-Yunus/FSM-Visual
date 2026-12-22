import React, { useMemo, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Slider,
  Switch,
} from '@fluentui/react-components';
import {
  Add16Regular,
  CheckmarkCircle16Filled,
  Code16Regular,
  Delete16Regular,
  ErrorCircle16Filled,
  StethoscopeRegular,
} from '@fluentui/react-icons';
import { findPinSpec, TEENSY_41_PIN_SPECS } from '../data/teensy41Pins.ts';
import type {
  DrcProblem,
  FsmNodeType,
  FsmProject,
  FsmStateNode,
  FsmTransition,
  PinAssignment,
  RightSidebarTab,
} from '../types/fsm.ts';
import { FsmConfigPanel } from './FsmConfigPanel.tsx';
import { MiniCodeCard } from './MiniCodeCard.tsx';

interface RightSidebarProps {
  width: number;
  onWidthChange: (nextWidth: number) => void;
  activeTab: RightSidebarTab;
  onTabChange: (tab: RightSidebarTab) => void;
  project: FsmProject;
  selectedNode: FsmStateNode | null;
  selectedTransition: FsmTransition | null;
  problems: DrcProblem[];
  onUpdateProject: (patch: Partial<FsmProject>) => void;
  onUpdateNode: (nodeId: string, patch: Partial<FsmStateNode>) => void;
  onUpdateTransition: (transitionId: string, patch: Partial<FsmTransition>) => void;
  onNormalizePriorities: (sourceId: string) => void;
  onAddGuardTransition: (sourceId: string) => void;
  onDeleteTransition: (transitionId: string) => void;
  onAddPin: (pin: Omit<PinAssignment, 'id'>) => void;
  onDeletePin: (pinId: string) => void;
  onExportPinoutHeader: () => void;
  onRunPinDiagnostics: () => void;
}

export const RightSidebar: React.FC<RightSidebarProps> = ({
  width,
  onWidthChange,
  activeTab,
  onTabChange,
  project,
  selectedNode,
  selectedTransition,
  problems,
  onUpdateProject,
  onUpdateNode,
  onUpdateTransition,
  onNormalizePriorities,
  onAddGuardTransition,
  onDeleteTransition,
  onAddPin,
  onDeletePin,
  onExportPinoutHeader,
  onRunPinDiagnostics,
}) => {
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [addPinOpen, setAddPinOpen] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const dragStartX = useRef<number | null>(null);
  const dragStartWidth = useRef<number>(width);
  const [newPinNumber, setNewPinNumber] = useState('15/A1');
  const [newPinName, setNewPinName] = useState('AUX_ADC');
  const [newPinFunc, setNewPinFunc] = useState('Secondary Sensor');
  const [newPinStateId, setNewPinStateId] = useState(
    project.nodes.find((n) => n.type !== 'entry')?.id ?? 'state_acquire'
  );
  const [newPinMode, setNewPinMode] = useState('ADC (12-bit)');

  const activeNode =
    selectedNode ??
    project.nodes.find((n) => n.id === 'state_acquire') ??
    project.nodes.find((n) => n.type !== 'entry') ??
    null;

  const relatedTransitions = useMemo(() => {
    if (!activeNode) return [];
    const incoming = project.transitions.filter(
      (t) => t.target === activeNode.id && t.source !== activeNode.id && t.kind !== 'entry'
    );
    const outgoing = project.transitions.filter(
      (t) => t.source === activeNode.id && t.target !== activeNode.id
    );
    const selfLoops = project.transitions.filter(
      (t) => t.source === activeNode.id && t.target === activeNode.id
    );
    return [
      ...incoming.map((tr) => ({
        tr,
        label: `Incoming from ${
          project.nodes.find((n) => n.id === tr.source)?.name ?? tr.source
        }`,
      })),
      ...outgoing.map((tr) => ({
        tr,
        label: `Outgoing to ${
          project.nodes.find((n) => n.id === tr.target)?.name ?? tr.target
        }`,
      })),
      ...selfLoops.map((tr) => ({
        tr,
        label: 'Self-Loop Trigger',
      })),
    ];
  }, [activeNode, project.nodes, project.transitions]);

  const pinProblems = useMemo(
    () => problems.filter((p) => p.code.startsWith('PIN-')),
    [problems]
  );

  const dmaCount = project.nodes.filter((n) => n.dmaEnabled).length;

  const handleSaveNewPin = () => {
    const stateObj = project.nodes.find((n) => n.id === newPinStateId);
    const spec = findPinSpec(newPinNumber);
    onAddPin({
      pinNumber: spec?.pinKey ?? newPinNumber,
      pinLabel: spec?.label ?? newPinNumber,
      name: newPinName.trim() || 'GPIO_PIN',
      func: newPinFunc.trim() || 'Digital I/O',
      stateId: stateObj?.id ?? newPinStateId,
      stateName: stateObj?.name ?? 'STATE_INIT',
      mode: newPinMode,
      category: newPinMode.toLowerCase().includes('adc')
        ? 'analog'
        : newPinMode.toLowerCase().includes('i2c')
        ? 'i2c'
        : newPinMode.toLowerCase().includes('spi')
        ? 'spi'
        : newPinMode.toLowerCase().includes('uart')
        ? 'uart'
        : newPinMode.toLowerCase().includes('can')
        ? 'can'
        : newPinMode.toLowerCase().includes('quad')
        ? 'qdec'
        : newPinMode.toLowerCase().includes('pwm')
        ? 'pwm'
        : newPinMode.toLowerCase().includes('sdio')
        ? 'sdio'
        : 'digital',
    });
    setAddPinOpen(false);
  };

  const handleMouseDownResize = (e: React.MouseEvent) => {
    e.preventDefault();
    dragStartX.current = e.clientX;
    dragStartWidth.current = width;
    setIsResizing(true);

    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    let rafId: number | null = null;
    let latestWidth = width;

    const handleMove = (ev: MouseEvent) => {
      if (dragStartX.current === null) return;
      const delta = dragStartX.current - ev.clientX; // dragging left increases width
      const maxWidth = Math.max(360, Math.min(820, Math.floor(window.innerWidth * 0.6)));
      latestWidth = Math.max(260, Math.min(maxWidth, dragStartWidth.current + delta));
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        onWidthChange(latestWidth);
      });
    };

    const handleUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      onWidthChange(latestWidth);
      dragStartX.current = null;
      setIsResizing(false);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
  };

  return (
    <aside
      className="relative shrink-0 h-full flex flex-col border-l select-none"
      style={{ width, backgroundColor: '#FAFAFA', borderColor: '#E1DFDD' }}
    >
      {/* Left-edge drag-to-resize handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize Inspector panel"
        title="Drag left/right to resize panel (double-click to reset)"
        onMouseDown={handleMouseDownResize}
        onDoubleClick={() => onWidthChange(320)}
        className={`group absolute -left-[4px] top-0 bottom-0 w-[8px] z-30 cursor-col-resize flex items-center justify-center`}
      >
        <div
          className={`w-[2px] h-full transition-colors ${
            isResizing ? 'bg-[#008272]' : 'bg-transparent group-hover:bg-[#008272]/60'
          }`}
        />
      </div>
      {/* Panel Title + Mutually Exclusive Fluent 2 Tabs */}
      <div className="px-3 pt-2.5 border-b border-[#E1DFDD] bg-[#FAFAFA] shrink-0">
        <h2 className="text-[13.5px] font-semibold text-[#242424] mb-2">
          Inspector &amp; Pin Mapping
        </h2>
        <div className="flex items-center gap-4" role="tablist" aria-label="Right Sidebar Tabs">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'inspector'}
            onClick={() => onTabChange('inspector')}
            className={`pb-2 text-[12.5px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'inspector'
                ? 'border-[#008272] text-[#008272] font-semibold'
                : 'border-transparent text-[#616161] hover:text-[#242424]'
            }`}
          >
            Inspector
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'config'}
            onClick={() => onTabChange('config')}
            title="Context Variables, Global Transitions, Interrupts, Hooks & Watchdog"
            className={`pb-2 text-[12.5px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'config'
                ? 'border-[#008272] text-[#008272] font-semibold'
                : 'border-transparent text-[#616161] hover:text-[#242424]'
            }`}
          >
            Config
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'pins'}
            onClick={() => onTabChange('pins')}
            title="Board Pin Mapping"
            className={`pb-2 text-[12.5px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'pins'
                ? 'border-[#008272] text-[#008272] font-semibold'
                : 'border-transparent text-[#616161] hover:text-[#242424]'
            }`}
          >
            Pin Map
          </button>
        </div>
      </div>

      {/* TAB: CONFIG (Variables, Global Transitions, ISR/Event Queue, Hooks, WDT) */}
      {activeTab === 'config' ? (
        <FsmConfigPanel project={project} onUpdateProject={onUpdateProject} />
      ) : activeTab === 'inspector' ? (
        <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-3.5">
          {selectedTransition ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-[#616161]">Selected Transition:</span>
                <span className="px-2 py-0.5 rounded-[4px] bg-[#E6F4F1] text-[#008272] font-mono-code text-[11px] font-semibold">
                  {project.nodes.find((n) => n.id === selectedTransition.source)?.name} →{' '}
                  {project.nodes.find((n) => n.id === selectedTransition.target)?.name}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[12px]">
                <label className="flex flex-col gap-1">
                  <span className="text-[#616161]">Transition Kind</span>
                  <select
                    value={selectedTransition.kind}
                    onChange={(e) =>
                      onUpdateTransition(selectedTransition.id, {
                        kind: e.target.value as FsmTransition['kind'],
                      })
                    }
                    className="h-[28px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white text-[#242424]"
                  >
                    <option value="normal">Normal</option>
                    <option value="timeout">Timeout (Amber)</option>
                    <option value="fault">Fault (Coral-Red)</option>
                    <option value="self">Self-Loop</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[#616161]">Priority</span>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={selectedTransition.priority}
                    onChange={(e) =>
                      onUpdateTransition(selectedTransition.id, {
                        priority: Number(e.target.value) || 1,
                      })
                    }
                    className="h-[28px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white text-[#242424] font-mono-code"
                  />
                </label>
              </div>
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#424242]">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedTransition.isDefault)}
                    onChange={(e) =>
                      onUpdateTransition(selectedTransition.id, {
                        isDefault: e.target.checked,
                        pillLabel: e.target.checked
                          ? '[else]'
                          : selectedTransition.guard
                          ? `[${selectedTransition.guard.slice(0, 22)}]`
                          : '',
                      })
                    }
                  />
                  <span>Default fallback (<code>else</code>)</span>
                </label>
                <button
                  type="button"
                  onClick={() => onNormalizePriorities(selectedTransition.source)}
                  title="Auto-number outgoing transition priorities 1..N"
                  className="px-2 py-0.5 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[10.5px] text-[#424242] cursor-pointer"
                >
                  Auto 1..N
                </button>
              </div>
              {!selectedTransition.isDefault && (
                <MiniCodeCard
                  title="Guard Expression (C++)"
                  value={selectedTransition.guard}
                  kind="guard"
                  onChange={(guard) =>
                    onUpdateTransition(selectedTransition.id, {
                      guard,
                      pillLabel: guard ? `[${guard.slice(0, 22)}]` : '',
                    })
                  }
                />
              )}
              <MiniCodeCard
                title="Transition Action / Mealy Effect (C++)"
                value={selectedTransition.action ?? ''}
                kind="action"
                placeholder="// runs after onExit and before onEnter"
                onChange={(action) =>
                  onUpdateTransition(selectedTransition.id, { action })
                }
              />
              {selectedTransition.kind !== 'entry' && (
                <Button
                  size="small"
                  appearance="subtle"
                  icon={<Delete16Regular />}
                  onClick={() => onDeleteTransition(selectedTransition.id)}
                  className="!text-[#D13438]"
                >
                  Delete Transition
                </Button>
              )}
            </div>
          ) : activeNode ? (
            <>
              {/* Selected Element Header */}
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-[#616161]">Selected:</span>
                <span className="px-2 py-0.5 rounded-[4px] bg-[#E6F4F1] text-[#008272] font-mono-code text-[11.5px] font-semibold">
                  {activeNode.name} [{activeNode.hexId}]
                </span>
              </div>

              {/* Properties */}
              <section>
                <h3 className="text-[12.5px] font-semibold text-[#242424] mb-1.5">
                  Properties
                </h3>
                <div className="space-y-1.5 text-[12px]">
                  <div className="flex items-center gap-2">
                    <span className="w-[82px] text-[#616161] shrink-0">State Name</span>
                    <input
                      type="text"
                      value={activeNode.name}
                      disabled={activeNode.type === 'entry'}
                      onChange={(e) =>
                        onUpdateNode(activeNode.id, { name: e.target.value })
                      }
                      className="flex-1 h-[28px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white text-[#242424] font-mono-code text-[12px] focus:outline-none focus:border-[#008272]"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-[82px] text-[#616161] shrink-0">State ID</span>
                    <span className="font-mono-code text-[#242424] font-medium">
                      {activeNode.hexId}
                    </span>
                    <span className="text-[#8A8886]">•</span>
                    <span className="text-[#616161]">Type:</span>
                    <select
                      value={activeNode.type}
                      disabled={activeNode.type === 'entry'}
                      onChange={(e) =>
                        onUpdateNode(activeNode.id, {
                          type: e.target.value as FsmNodeType,
                        })
                      }
                      className="flex-1 h-[26px] px-1.5 rounded-[4px] border border-[#D1D1D1] bg-white text-[#242424] text-[11.5px]"
                    >
                      <option value="normal">Normal / DMA</option>
                      <option value="composite">Composite Sub-State</option>
                      <option value="isr">ISR / Interrupt</option>
                      <option value="fault">Fault / Emergency</option>
                      <option value="history">History Node</option>
                      <option value="junction">Junction / Decision</option>
                    </select>
                  </div>
                  {activeNode.type === 'composite' && (
                    <div className="flex items-center gap-2">
                      <span className="w-[82px] text-[#616161] shrink-0">Sub-Entry</span>
                      <select
                        value={activeNode.internalEntryTargetId ?? ''}
                        onChange={(e) =>
                          onUpdateNode(activeNode.id, {
                            internalEntryTargetId: e.target.value || undefined,
                          })
                        }
                        className="flex-1 h-[26px] px-1.5 rounded-[4px] border border-[#D1D1D1] bg-white font-mono-code text-[11.5px]"
                      >
                        <option value="">-- Select internal sub-state --</option>
                        {project.nodes
                          .filter((n) => n.type !== 'entry' && n.id !== activeNode.id)
                          .map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="w-[82px] text-[#616161] shrink-0">Subtitle</span>
                    <input
                      type="text"
                      value={activeNode.subtitle}
                      onChange={(e) =>
                        onUpdateNode(activeNode.id, { subtitle: e.target.value })
                      }
                      className="flex-1 h-[26px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white text-[#242424] text-[11.5px] focus:outline-none focus:border-[#008272]"
                    />
                  </div>
                  {activeNode.type !== 'entry' && (
                    <div className="flex items-center gap-2">
                      <span className="w-[82px] text-[#616161] shrink-0">Parent HSM</span>
                      <select
                        value={activeNode.parentId ?? ''}
                        onChange={(e) =>
                          onUpdateNode(activeNode.id, {
                            parentId: e.target.value || undefined,
                          })
                        }
                        className="flex-1 h-[26px] px-1.5 rounded-[4px] border border-[#D1D1D1] bg-white font-mono-code text-[11.5px]"
                      >
                        <option value="">None (top-level)</option>
                        {project.nodes
                          .filter((n) => n.type === 'composite' && n.id !== activeNode.id)
                          .map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                  {activeNode.peripheralTag === 'INTERVAL_TIMER' && (
                    <div className="flex items-center gap-2">
                      <span className="w-[82px] text-[#616161] shrink-0">PIT Period</span>
                      <input
                        type="number"
                        min={10}
                        step={100}
                        value={activeNode.pitPeriodUs ?? 1000}
                        onChange={(e) =>
                          onUpdateNode(activeNode.id, {
                            pitPeriodUs: Math.max(10, Number(e.target.value) || 1000),
                          })
                        }
                        className="flex-1 h-[26px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white font-mono-code text-[11.5px]"
                      />
                      <span className="text-[#616161] text-[11px]">µs</span>
                    </div>
                  )}
                  {activeNode.type !== 'entry' && (
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-1.5 text-[#616161] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={activeNode.dmaEnabled}
                          onChange={(e) =>
                            onUpdateNode(activeNode.id, {
                              dmaEnabled: e.target.checked,
                              dmaBufferBytes: e.target.checked
                                ? activeNode.dmaBufferBytes || 2048
                                : 0,
                            })
                          }
                        />
                        <span>DMAMEM Buffer</span>
                      </label>
                      {activeNode.dmaEnabled && (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={256}
                            step={256}
                            value={activeNode.dmaBufferBytes || 2048}
                            onChange={(e) =>
                              onUpdateNode(activeNode.id, {
                                dmaBufferBytes: Math.max(256, Number(e.target.value) || 2048),
                              })
                            }
                            className="w-20 h-[24px] px-1.5 rounded-[4px] border border-[#D1D1D1] bg-white font-mono-code text-[11px] text-right"
                          />
                          <span className="text-[#616161] text-[10.5px]">B</span>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="w-[82px] text-[#616161] shrink-0">Timer Hook</span>
                    <span className="font-mono-code text-[11.5px] text-[#424242] truncate">
                      {activeNode.timerHook}
                    </span>
                  </div>
                </div>
              </section>

              {/* Guard / Trigger Conditions */}
              <section className="pt-2 border-t border-[#E1DFDD]">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-[12.5px] font-semibold text-[#242424]">
                    Guard / Trigger Conditions
                  </h3>
                  {activeNode.type !== 'entry' &&
                    project.transitions.filter((t) => t.source === activeNode.id).length > 1 && (
                      <button
                        type="button"
                        onClick={() => onNormalizePriorities(activeNode.id)}
                        className="px-1.5 py-0.5 rounded-[3px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[10px] text-[#424242] cursor-pointer"
                      >
                        Fix Prio 1..N
                      </button>
                    )}
                </div>
                <div className="space-y-2">
                  {relatedTransitions.map(({ tr, label }) => (
                    <MiniCodeCard
                      key={tr.id}
                      title={label}
                      value={tr.guard}
                      kind="guard"
                      onChange={(guard) =>
                        onUpdateTransition(tr.id, {
                          guard,
                          pillLabel: guard ? `[${guard.slice(0, 22)}]` : '',
                        })
                      }
                    />
                  ))}
                  {activeNode.type !== 'entry' && (
                    <button
                      type="button"
                      onClick={() => onAddGuardTransition(activeNode.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[11.5px] font-medium text-[#242424] cursor-pointer"
                    >
                      <Add16Regular />
                      <span>Add Guard Expression</span>
                    </button>
                  )}
                </div>
              </section>

              {/* Action Routines (Exact same MiniCodeCard component!) */}
              {activeNode.type !== 'entry' && (
                <section className="pt-2 border-t border-[#E1DFDD]">
                  <h3 className="text-[12.5px] font-semibold text-[#242424] mb-2">
                    Action Routines
                  </h3>
                  <div className="space-y-2">
                    <MiniCodeCard
                      title="On Entry"
                      value={activeNode.onEntry}
                      kind="action"
                      isIsrState={activeNode.type === 'isr'}
                      placeholder="// entry C++ statement;"
                      onChange={(onEntry) =>
                        onUpdateNode(activeNode.id, { onEntry })
                      }
                    />
                    <MiniCodeCard
                      title="On During"
                      value={activeNode.onDuring}
                      kind="action"
                      isIsrState={activeNode.type === 'isr'}
                      placeholder="// during C++ statement;"
                      onChange={(onDuring) =>
                        onUpdateNode(activeNode.id, { onDuring })
                      }
                    />
                    <MiniCodeCard
                      title="On Exit"
                      value={activeNode.onExit}
                      kind="action"
                      isIsrState={activeNode.type === 'isr'}
                      placeholder="// exit C++ statement;"
                      onChange={(onExit) =>
                        onUpdateNode(activeNode.id, { onExit })
                      }
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateNode(activeNode.id, {
                          onDuring: activeNode.onDuring
                            ? `${activeNode.onDuring}\n// hardware_tick();`
                            : 'hardware_tick();',
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[11.5px] font-medium text-[#242424] cursor-pointer"
                    >
                      <Add16Regular />
                      <span>Add Action Statement</span>
                    </button>
                  </div>
                </section>
              )}

              {/* Execution & Watchdog Priority */}
              <section className="pt-2 border-t border-[#E1DFDD] space-y-2 text-[12px]">
                <h3 className="text-[12.5px] font-semibold text-[#242424]">
                  Execution &amp; Watchdog Priority
                </h3>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#616161] shrink-0">Interrupt Priority</span>
                  <div className="flex items-center gap-2 flex-1 justify-end">
                    <Slider
                      min={0}
                      max={15}
                      value={activeNode.interruptPriority}
                      onChange={(_, d) =>
                        onUpdateNode(activeNode.id, { interruptPriority: d.value })
                      }
                      size="small"
                      className="w-24"
                    />
                    <span className="font-mono-code text-[11.5px] text-[#242424] whitespace-nowrap">
                      {activeNode.interruptPriority} /{' '}
                      {activeNode.interruptPriority <= 2 ? 'High' : 'Norm'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#616161]">Timeout Fallback</span>
                  <div className="flex items-center gap-1.5">
                    <Switch
                      checked={activeNode.timeoutFallbackEnabled}
                      onChange={(_, d) =>
                        onUpdateNode(activeNode.id, {
                          timeoutFallbackEnabled: d.checked,
                        })
                      }
                    />
                    <input
                      type="number"
                      min={0}
                      step={50}
                      disabled={!activeNode.timeoutFallbackEnabled}
                      value={activeNode.timeoutFallbackMs}
                      onChange={(e) =>
                        onUpdateNode(activeNode.id, {
                          timeoutFallbackMs: Number(e.target.value) || 0,
                        })
                      }
                      className="w-16 h-[24px] px-1.5 rounded-[4px] border border-[#D1D1D1] bg-white font-mono-code text-[11.5px] text-right"
                    />
                    <span className="text-[#616161]">ms</span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#616161]">Watchdog Bound</span>
                  <select
                    value={activeNode.watchdogBound}
                    onChange={(e) =>
                      onUpdateNode(activeNode.id, { watchdogBound: e.target.value })
                    }
                    className="h-[26px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white font-mono-code text-[11.5px]"
                  >
                    <option value="WDT_TEENSY_41">WDT_TEENSY_41</option>
                    <option value="WDT_OFF">WDT_OFF</option>
                  </select>
                </div>
              </section>
            </>
          ) : (
            <div className="text-[12px] text-[#616161] py-8 text-center">
              Select a state or transition on the diagram to inspect properties.
            </div>
          )}
        </div>
      ) : (
        /* TAB 2: BOARD PIN MAPPING */
        <div className="flex-1 overflow-y-auto px-3 py-2.5 flex flex-col gap-3">
          <div>
            <h3 className="text-[12.5px] font-semibold text-[#242424]">
              Teensy 4.1 Pin &amp; IO Mapping
            </h3>
            <p className="text-[11px] text-[#616161]">
              Active Hardware Configuration • {project.pins.length} Mapped Pins •{' '}
              {dmaCount} DMA Channel{dmaCount === 1 ? '' : 's'}
            </p>
          </div>

          {/* Real Official PJRC Teensy 4.1 Top-Down Photograph with Pin Ruler & Exact SVG Leader Lines */}
          {(() => {
            const CARD_W = 294;
            const CARD_H = 304;
            // Exact aspect ratio of teensy41_real_pjrc.jpg (224 x 772)
            const BOARD_W = 74;
            const BOARD_H = Math.round((BOARD_W * 772) / 224); // 255px
            const BOARD_TOP = 10;
            const BOARD_LEFT = Math.round((CARD_W - BOARD_W) / 2); // 110px
            const BOARD_RIGHT = BOARD_LEFT + BOARD_W; // 184px

            // Measured pixel centers inside 224x772 official PJRC photo
            const PAD_START_Y = BOARD_TOP + BOARD_H * (39 / 772);
            const PAD_END_Y = BOARD_TOP + BOARD_H * (748.55 / 772);
            const LEFT_PAD_X = BOARD_LEFT + BOARD_W * (15 / 224);
            const RIGHT_PAD_X = BOARD_LEFT + BOARD_W * (209 / 224);
            const padY = (rowIdx: number) =>
              PAD_START_Y + (rowIdx / 23) * (PAD_END_Y - PAD_START_Y);

            const LEFT_LABELS = [
              'G', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10',
              '11', '12', '3V', '24', '25', '26', '27', '28', '29', '30', '31', '32',
            ];
            const RIGHT_LABELS = [
              '5V', 'G', '3V', '23', '22', '21', '20', '19', '18', '17', '16', '15',
              '14', '13', 'G', '41', '40', '39', '38', '37', '36', '35', '34', '33',
            ];

            const pinTone = (cat: PinAssignment['category']) =>
              cat === 'analog'
                ? { border: '#C87D0A', bg: '#FFF4E5', text: '#9A5B00', line: '#C87D0A' }
                : cat === 'i2c'
                ? { border: '#6264A7', bg: '#F3F2F8', text: '#464775', line: '#6264A7' }
                : cat === 'spi'
                ? { border: '#0078D4', bg: '#EFF6FC', text: '#005A9E', line: '#0078D4' }
                : cat === 'can'
                ? { border: '#8764B8', bg: '#F4F0FA', text: '#5C3D8F', line: '#8764B8' }
                : { border: '#008272', bg: '#E6F4F1', text: '#008272', line: '#008272' };

            const getPinRow = (pin: PinAssignment, side: 'left' | 'right') => {
              const raw = pin.pinNumber.split('/')[0].trim();
              const arr = side === 'left' ? LEFT_LABELS : RIGHT_LABELS;
              const idx = arr.indexOf(raw);
              return idx >= 0 ? idx : 10;
            };

            const leftItems = project.pins
              .filter((p) => findPinSpec(p.pinNumber)?.boardSide === 'left')
              .map((pin) => ({
                pin,
                labelKey: pin.pinNumber.split('/')[0].trim(),
                anchorY: padY(getPinRow(pin, 'left')),
              }));
            const rightItems = project.pins
              .filter((p) => findPinSpec(p.pinNumber)?.boardSide === 'right')
              .map((pin) => ({
                pin,
                labelKey: pin.pinNumber.split('/')[0].trim(),
                anchorY: padY(getPinRow(pin, 'right')),
              }));
            const bottomItems = project.pins.filter((p) => {
              const spec = findPinSpec(p.pinNumber);
              return !spec || spec.boardSide === 'bottom';
            });

            const PIN_TEXT_CLASS = 'font-mono-code text-[6.5px] leading-none';

            return (
              <div
                className="relative w-full rounded-[6px] border border-[#E1DFDD] bg-white overflow-hidden shrink-0 mx-auto"
                style={{ width: `${CARD_W}px`, height: `${CARD_H}px` }}
              >
                {/* Official PJRC Real Teensy 4.1 Top-Down Photograph */}
                <img
                  src="/src/assets/images/teensy41_real_pjrc.jpg"
                  alt="Official PJRC Teensy 4.1 top-down microcontroller board photograph"
                  style={{
                    left: `${BOARD_LEFT}px`,
                    top: `${BOARD_TOP}px`,
                    width: `${BOARD_W}px`,
                    height: `${BOARD_H}px`,
                  }}
                  className="absolute object-contain select-none pointer-events-none"
                />

                {/* Exact straight SVG leader lines from solder pad to boxed pin number */}
                <svg
                  width={CARD_W}
                  height={CARD_H}
                  viewBox={`0 0 ${CARD_W} ${CARD_H}`}
                  className="absolute inset-0 pointer-events-none z-10"
                >
                  {leftItems.map(({ pin, anchorY }) => {
                    const tone = pinTone(pin.category);
                    const boxEdgeX = BOARD_LEFT - 2;
                    return (
                      <g key={`ll-${pin.id}`}>
                        <line
                          x1={LEFT_PAD_X}
                          y1={anchorY}
                          x2={boxEdgeX}
                          y2={anchorY}
                          stroke="#FFFFFF"
                          strokeWidth={2.6}
                        />
                        <line
                          x1={LEFT_PAD_X}
                          y1={anchorY}
                          x2={boxEdgeX}
                          y2={anchorY}
                          stroke={tone.line}
                          strokeWidth={1.1}
                        />
                        <circle
                          cx={LEFT_PAD_X}
                          cy={anchorY}
                          r={2.3}
                          fill={tone.line}
                          stroke="#FFFFFF"
                          strokeWidth={0.85}
                        />
                      </g>
                    );
                  })}
                  {rightItems.map(({ pin, anchorY }) => {
                    const tone = pinTone(pin.category);
                    const boxEdgeX = BOARD_RIGHT + 2;
                    return (
                      <g key={`rl-${pin.id}`}>
                        <line
                          x1={RIGHT_PAD_X}
                          y1={anchorY}
                          x2={boxEdgeX}
                          y2={anchorY}
                          stroke="#FFFFFF"
                          strokeWidth={2.6}
                        />
                        <line
                          x1={RIGHT_PAD_X}
                          y1={anchorY}
                          x2={boxEdgeX}
                          y2={anchorY}
                          stroke={tone.line}
                          strokeWidth={1.1}
                        />
                        <circle
                          cx={RIGHT_PAD_X}
                          cy={anchorY}
                          r={2.3}
                          fill={tone.line}
                          stroke="#FFFFFF"
                          strokeWidth={0.85}
                        />
                      </g>
                    );
                  })}
                  {bottomItems.length > 0 && (
                    <g>
                      <line
                        x1={CARD_W / 2}
                        y1={BOARD_TOP + BOARD_H - 22}
                        x2={CARD_W / 2}
                        y2={CARD_H - 22}
                        stroke="#FFFFFF"
                        strokeWidth={2.6}
                      />
                      <line
                        x1={CARD_W / 2}
                        y1={BOARD_TOP + BOARD_H - 22}
                        x2={CARD_W / 2}
                        y2={CARD_H - 22}
                        stroke="#008272"
                        strokeWidth={1.1}
                      />
                      <circle
                        cx={CARD_W / 2}
                        cy={BOARD_TOP + BOARD_H - 22}
                        r={2.3}
                        fill="#008272"
                        stroke="#FFFFFF"
                        strokeWidth={0.85}
                      />
                    </g>
                  )}
                </svg>

                {/* Left/Right pin number ruler (inactive pins plain, active pins rendered inline below) */}
                {LEFT_LABELS.map((lbl, idx) => {
                  const matched = leftItems.find((it) => it.labelKey === lbl);
                  if (matched) return null;
                  const y = padY(idx);
                  return (
                    <span
                      key={`l-lbl-${idx}`}
                      style={{
                        top: `${y}px`,
                        left: `${BOARD_LEFT - 2}px`,
                        transform: 'translate(-100%, -50%)',
                      }}
                      className={`absolute z-20 ${PIN_TEXT_CLASS} text-[#8A8886] min-w-[14px] text-center pointer-events-none`}
                    >
                      {lbl}
                    </span>
                  );
                })}
                {RIGHT_LABELS.map((lbl, idx) => {
                  const matched = rightItems.find((it) => it.labelKey === lbl);
                  if (matched) return null;
                  const y = padY(idx);
                  return (
                    <span
                      key={`r-lbl-${idx}`}
                      style={{
                        top: `${y}px`,
                        left: `${BOARD_RIGHT + 2}px`,
                        transform: 'translateY(-50%)',
                      }}
                      className={`absolute z-20 ${PIN_TEXT_CLASS} text-[#8A8886] min-w-[14px] text-center pointer-events-none`}
                    >
                      {lbl}
                    </span>
                  );
                })}

                {/* Left side active pins: plain label — straight line — [boxed pin number] */}
                {leftItems.map(({ pin, labelKey, anchorY }) => {
                  const isSel = selectedPinId === pin.id;
                  const tone = pinTone(pin.category);
                  return (
                    <button
                      key={pin.id}
                      type="button"
                      title={`${pin.pinLabel} • ${pin.name} (${pin.stateName}) — ${pin.mode}`}
                      onClick={() => setSelectedPinId(pin.id)}
                      style={{
                        top: `${anchorY}px`,
                        right: `${CARD_W - (BOARD_LEFT - 2)}px`,
                        transform: 'translateY(-50%)',
                      }}
                      className="absolute z-20 flex items-center cursor-pointer group"
                    >
                      <span
                        style={{ color: tone.text }}
                        className={`${PIN_TEXT_CLASS} font-bold whitespace-nowrap mr-[4px] ${
                          isSel ? 'underline underline-offset-2' : 'group-hover:underline'
                        }`}
                      >
                        {pin.name}
                      </span>
                      <span
                        style={{ backgroundColor: tone.line }}
                        className="h-[1px] w-[18px] shrink-0"
                      />
                      <span
                        style={{
                          backgroundColor: tone.bg,
                          color: tone.text,
                          borderColor: tone.border,
                        }}
                        className={`${PIN_TEXT_CLASS} min-w-[14px] px-[2px] py-[0.5px] rounded-[2px] border font-bold text-center shrink-0 ${
                          isSel ? 'ring-1 ring-[#008272]' : ''
                        }`}
                      >
                        {labelKey}
                      </span>
                    </button>
                  );
                })}

                {/* Right side active pins: [boxed pin number] — straight line — plain label */}
                {rightItems.map(({ pin, labelKey, anchorY }) => {
                  const isSel = selectedPinId === pin.id;
                  const tone = pinTone(pin.category);
                  return (
                    <button
                      key={pin.id}
                      type="button"
                      title={`${pin.pinLabel} • ${pin.name} (${pin.stateName}) — ${pin.mode}`}
                      onClick={() => setSelectedPinId(pin.id)}
                      style={{
                        top: `${anchorY}px`,
                        left: `${BOARD_RIGHT + 2}px`,
                        transform: 'translateY(-50%)',
                      }}
                      className="absolute z-20 flex items-center cursor-pointer group"
                    >
                      <span
                        style={{
                          backgroundColor: tone.bg,
                          color: tone.text,
                          borderColor: tone.border,
                        }}
                        className={`${PIN_TEXT_CLASS} min-w-[14px] px-[2px] py-[0.5px] rounded-[2px] border font-bold text-center shrink-0 ${
                          isSel ? 'ring-1 ring-[#008272]' : ''
                        }`}
                      >
                        {labelKey}
                      </span>
                      <span
                        style={{ backgroundColor: tone.line }}
                        className="h-[1px] w-[18px] shrink-0"
                      />
                      <span
                        style={{ color: tone.text }}
                        className={`${PIN_TEXT_CLASS} font-bold whitespace-nowrap ml-[4px] ${
                          isSel ? 'underline underline-offset-2' : 'group-hover:underline'
                        }`}
                      >
                        {pin.name}
                      </span>
                    </button>
                  );
                })}

                {/* Bottom SDIO plain label */}
                {bottomItems.length > 0 && (
                  <div className="absolute bottom-[11px] left-0 right-0 z-20 flex items-center justify-center gap-2">
                    {bottomItems.map((pin) => {
                      const isSel = selectedPinId === pin.id;
                      return (
                        <button
                          key={pin.id}
                          type="button"
                          title={`${pin.pinLabel} • ${pin.name} (${pin.stateName}) — ${pin.mode}`}
                          onClick={() => setSelectedPinId(pin.id)}
                          className={`${PIN_TEXT_CLASS} font-bold text-[#008272] whitespace-nowrap cursor-pointer ${
                            isSel ? 'underline underline-offset-2' : 'hover:underline'
                          }`}
                        >
                          {pin.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Allocated Pin Mapping Table */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <h4 className="text-[12px] font-semibold text-[#242424]">
                Allocated Pin Mapping Table
              </h4>
              <button
                type="button"
                onClick={() => setAddPinOpen(true)}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[10.5px] font-medium text-[#242424] cursor-pointer"
              >
                <Add16Regular className="w-3 h-3" />
                <span>Add Pin</span>
              </button>
            </div>

            <div className="rounded-[4px] border border-[#E1DFDD] bg-white overflow-hidden">
              <table className="w-full text-[9px] border-collapse table-fixed">
                <thead>
                  <tr className="bg-[#F5F5F5] border-b border-[#E1DFDD] text-[#616161] text-left">
                    <th className="py-1 px-1 font-semibold w-[36px]">Pin</th>
                    <th className="py-1 px-1 font-semibold w-[49px]">Name</th>
                    <th className="py-1 px-1 font-semibold">State</th>
                    <th className="py-1 px-1 font-semibold w-[74px]">Mode</th>
                    <th className="py-1 px-0.5 w-[16px]"></th>
                  </tr>
                </thead>
                <tbody>
                  {project.pins.map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => setSelectedPinId(p.id)}
                      title={`${p.pinLabel} • ${p.name} — ${p.func} (${p.mode})`}
                      className={`border-b border-[#F0F0F0] last:border-b-0 cursor-pointer ${
                        selectedPinId === p.id ? 'bg-[#E6F4F1]' : 'hover:bg-[#FAFAFA]'
                      }`}
                    >
                      <td className="py-1 px-1 font-mono-code font-medium text-[#242424] truncate">
                        {p.pinLabel}
                      </td>
                      <td className="py-1 px-1 font-mono-code text-[#242424] truncate">
                        {p.name}
                      </td>
                      <td className="py-1 px-1 font-mono-code text-[#008272] truncate">
                        {p.stateName}
                      </td>
                      <td className="py-1 px-1 text-[#424242] truncate">
                        {p.mode}
                      </td>
                      <td className="py-1 px-0.5 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeletePin(p.id);
                          }}
                          title="Remove pin allocation"
                          className="text-[#8A8886] hover:text-[#D13438] cursor-pointer"
                        >
                          <Delete16Regular className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Actions & Pin Validation Status */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onExportPinoutHeader}
              className="flex-1 h-[28px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[11px] font-medium text-[#242424] inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Code16Regular />
              <span>Export Pinout Header</span>
            </button>
            <button
              type="button"
              onClick={onRunPinDiagnostics}
              className="h-[28px] px-2.5 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[11px] font-medium text-[#242424] inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <StethoscopeRegular className="w-4 h-4" />
              <span>Pin Diagnostics</span>
            </button>
          </div>

          <div
            className={`px-2 py-1.5 rounded-[4px] text-[11px] flex items-center gap-1.5 ${
              pinProblems.length === 0
                ? 'text-[#008272] bg-[#E6F4F1]'
                : 'text-[#D13438] bg-[#FDE7E9]'
            }`}
          >
            {pinProblems.length === 0 ? (
              <>
                <CheckmarkCircle16Filled className="shrink-0" />
                <span>No Pin Conflicts Detected • Teensy 4.1 Pins OK</span>
              </>
            ) : (
              <>
                <ErrorCircle16Filled className="shrink-0" />
                <span>
                  {pinProblems.length} Pin Issue(s): {pinProblems[0].title}
                </span>
              </>
            )}
          </div>
        </div>
      )}

      {/* Add Pin Mapping Dialog */}
      <Dialog open={addPinOpen} onOpenChange={(_, d) => setAddPinOpen(d.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Allocate Teensy 4.1 Pin</DialogTitle>
            <DialogContent className="space-y-2.5 text-[12.5px]">
              <p className="text-[11.5px] text-[#C87D0A] bg-[#FFF4E5] px-2.5 py-1.5 rounded-[4px]">
                Reminder: Teensy 4.1 I/O pins are strictly 3.3V logic ONLY (not 5V tolerant).
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="flex flex-col gap-1">
                  <span className="text-[#616161]">Physical Pin</span>
                  <select
                    value={newPinNumber}
                    onChange={(e) => setNewPinNumber(e.target.value)}
                    className="h-[30px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white font-mono-code"
                  >
                    {TEENSY_41_PIN_SPECS.map((s) => (
                      <option key={s.pinKey} value={s.pinKey}>
                        {s.label} {s.supportsAdc ? '(ADC)' : ''} {s.i2cBus ? `(${s.i2cBus.bus})` : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[#616161]">Signal Name</span>
                  <input
                    type="text"
                    value={newPinName}
                    onChange={(e) => setNewPinName(e.target.value)}
                    className="h-[30px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white font-mono-code"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[#616161]">Function</span>
                  <input
                    type="text"
                    value={newPinFunc}
                    onChange={(e) => setNewPinFunc(e.target.value)}
                    className="h-[30px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[#616161]">Mode</span>
                  <select
                    value={newPinMode}
                    onChange={(e) => setNewPinMode(e.target.value)}
                    className="h-[30px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white"
                  >
                    <option value="Digital Out">Digital Out</option>
                    <option value="Digital In">Digital In</option>
                    <option value="Digital In (Pullup)">Digital In (Pullup)</option>
                    <option value="ADC (12-bit)">ADC (12-bit)</option>
                    <option value="PWM (FlexPWM)">PWM (FlexPWM)</option>
                    <option value="I2C (SDA0)">I2C (SDA0)</option>
                    <option value="I2C (SCL0)">I2C (SCL0)</option>
                    <option value="SPI (CS0)">SPI (CS0)</option>
                    <option value="SPI (MOSI0)">SPI (MOSI0)</option>
                    <option value="SPI (MISO0)">SPI (MISO0)</option>
                    <option value="SPI (SCK0)">SPI (SCK0)</option>
                    <option value="UART (RX1)">UART (RX1)</option>
                    <option value="UART (TX1)">UART (TX1)</option>
                    <option value="CAN (TX1)">CAN (TX1)</option>
                    <option value="CAN (RX1)">CAN (RX1)</option>
                    <option value="QuadEncoder (Ch1 A)">QuadEncoder (Ch1 A)</option>
                    <option value="SDIO (SdFat)">SDIO (SdFat)</option>
                  </select>
                </label>
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-[#616161]">Associated FSM State</span>
                <select
                  value={newPinStateId}
                  onChange={(e) => setNewPinStateId(e.target.value)}
                  className="h-[30px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white font-mono-code"
                >
                  {project.nodes
                    .filter((n) => n.type !== 'entry')
                    .map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name}
                      </option>
                    ))}
                </select>
              </label>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setAddPinOpen(false)}>
                Cancel
              </Button>
              <Button appearance="primary" onClick={handleSaveNewPin}>
                Allocate Pin
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </aside>
  );
};
