import React, { useState } from 'react';
import { Switch } from '@fluentui/react-components';
import { Add16Regular, Delete16Regular } from '@fluentui/react-icons';
import type {
  FsmGlobalTransition,
  FsmInterruptSource,
  FsmMemorySection,
  FsmProject,
  FsmUserHooks,
  FsmVarType,
  FsmVariable,
  FsmWdtConfig,
} from '../types/fsm.ts';
import { MiniCodeCard } from './MiniCodeCard.tsx';

interface FsmConfigPanelProps {
  project: FsmProject;
  onUpdateProject: (patch: Partial<FsmProject>) => void;
}

type SectionKey = 'vars' | 'global' | 'isr' | 'hooks' | 'wdt';

const VAR_TYPES: FsmVarType[] = [
  'bool',
  'uint8_t',
  'uint16_t',
  'uint32_t',
  'int8_t',
  'int16_t',
  'int32_t',
  'float',
  'double',
  'elapsedMillis',
  'elapsedMicros',
];

const MEM_SECTIONS: FsmMemorySection[] = ['DEFAULT', 'DMAMEM', 'PROGMEM', 'EXTMEM'];

export const FsmConfigPanel: React.FC<FsmConfigPanelProps> = ({
  project,
  onUpdateProject,
}) => {
  const [section, setSection] = useState<SectionKey>('vars');
  const states = project.nodes.filter((n) => n.type !== 'entry');
  const variables = project.variables ?? [];
  const globalTransitions = project.globalTransitions ?? [];
  const interrupts = project.interrupts ?? [];
  const userHooks: FsmUserHooks = project.userHooks ?? {
    includes: '',
    declarations: '',
    helpers: '',
    onGlobalSetup: '',
    onGlobalLoop: '',
  };
  const wdtConfig: FsmWdtConfig = project.wdtConfig ?? {
    enabled: false,
    timeoutSec: 2,
  };

  const addVariable = () => {
    const idx = variables.length + 1;
    const next: FsmVariable = {
      id: `var_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `custom_var_${idx}`,
      type: 'uint32_t',
      initialValue: '0',
      isVolatile: true,
      memorySection: 'DEFAULT',
      serialWritable: true,
    };
    onUpdateProject({ variables: [...variables, next] });
  };

  const updateVariable = (id: string, patch: Partial<FsmVariable>) => {
    onUpdateProject({
      variables: variables.map((v) => (v.id === id ? { ...v, ...patch } : v)),
    });
  };

  const deleteVariable = (id: string) => {
    onUpdateProject({ variables: variables.filter((v) => v.id !== id) });
  };

  const addGlobalTransition = () => {
    const faultNode = states.find((s) => s.type === 'fault') ?? states[0];
    if (!faultNode) return;
    const next: FsmGlobalTransition = {
      id: `gt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      targetId: faultNode.id,
      guard: 'fault_flag == 1',
      action: '',
      priority: globalTransitions.length + 1,
      kind: faultNode.type === 'fault' ? 'fault' : 'normal',
      enabled: true,
      label: 'Any-State Fault',
    };
    onUpdateProject({ globalTransitions: [...globalTransitions, next] });
  };

  const updateGlobalTransition = (id: string, patch: Partial<FsmGlobalTransition>) => {
    onUpdateProject({
      globalTransitions: globalTransitions.map((g) => (g.id === id ? { ...g, ...patch } : g)),
    });
  };

  const deleteGlobalTransition = (id: string) => {
    onUpdateProject({
      globalTransitions: globalTransitions.filter((g) => g.id !== id),
    });
  };

  const addInterrupt = () => {
    const idx = interrupts.length + 1;
    const next: FsmInterruptSource = {
      id: `isr_src_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `irq_src_${idx}`,
      sourceType: 'gpio',
      pinNumber: '4',
      edge: 'FALLING',
      periodUs: 1000,
      priority: 2,
      eventName: `EVT_IRQ_${idx}`,
      flagVar: '',
      debounceUs: 5000,
      enabled: true,
    };
    onUpdateProject({ interrupts: [...interrupts, next] });
  };

  const updateInterrupt = (id: string, patch: Partial<FsmInterruptSource>) => {
    onUpdateProject({
      interrupts: interrupts.map((it) => (it.id === id ? { ...it, ...patch } : it)),
    });
  };

  const deleteInterrupt = (id: string) => {
    onUpdateProject({ interrupts: interrupts.filter((it) => it.id !== id) });
  };

  const updateHooks = (patch: Partial<FsmUserHooks>) => {
    onUpdateProject({ userHooks: { ...userHooks, ...patch } });
  };

  const sections: Array<{ key: SectionKey; label: string; count?: number }> = [
    { key: 'vars', label: 'Vars', count: variables.length },
    { key: 'global', label: 'Global', count: globalTransitions.length },
    { key: 'isr', label: 'ISR/Evt', count: interrupts.length },
    { key: 'hooks', label: 'Hooks' },
    { key: 'wdt', label: 'WDT' },
  ];

  return (
    <div className="flex-1 overflow-y-auto px-3 py-2.5 flex flex-col gap-3 text-[11.5px]">
      {/* Sub-navigation pills */}
      <div className="flex items-center gap-1 flex-wrap">
        {sections.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => setSection(s.key)}
            className={`px-2 py-1 rounded-[4px] border text-[11px] font-medium cursor-pointer transition-colors ${
              section === s.key
                ? 'bg-[#E6F4F1] border-[#008272] text-[#008272]'
                : 'bg-white border-[#E1DFDD] text-[#616161] hover:text-[#242424]'
            }`}
          >
            {s.label}
            {typeof s.count === 'number' && s.count > 0 ? ` (${s.count})` : ''}
          </button>
        ))}
      </div>

      {/* SECTION: TYPED VARIABLES */}
      {section === 'vars' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-[12px] font-semibold text-[#242424]">Context Variables</h3>
              <p className="text-[10.5px] text-[#616161]">
                Typed globals emitted directly into Teensy C++17 &amp; Serial parser.
              </p>
            </div>
            <button
              type="button"
              onClick={addVariable}
              className="inline-flex items-center gap-0.5 px-2 py-1 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[11px] font-medium text-[#242424] cursor-pointer shrink-0"
            >
              <Add16Regular className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </div>

          {variables.length === 0 && (
            <div className="p-2.5 rounded-[4px] border border-dashed border-[#D1D1D1] text-[#616161] text-[11px]">
              No explicit variables declared yet. Click Add to define typed flags, floats, counters, or timers.
            </div>
          )}

          <div className="space-y-2">
            {variables.map((v) => (
              <div
                key={v.id}
                className="p-2 rounded-[4px] border border-[#E1DFDD] bg-white space-y-1.5"
              >
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={v.name}
                    onChange={(e) => updateVariable(v.id, { name: e.target.value })}
                    placeholder="var_name"
                    className="flex-1 h-[24px] px-1.5 rounded-[3px] border border-[#D1D1D1] font-mono-code text-[11px]"
                  />
                  <select
                    value={v.type}
                    onChange={(e) =>
                      updateVariable(v.id, { type: e.target.value as FsmVarType })
                    }
                    className="h-[24px] px-1 rounded-[3px] border border-[#D1D1D1] font-mono-code text-[10.5px] bg-white"
                  >
                    {VAR_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => deleteVariable(v.id)}
                    title="Delete variable"
                    className="text-[#8A8886] hover:text-[#D13438] cursor-pointer"
                  >
                    <Delete16Regular className="w-3.5 h-3.5" />
                  </button>
                </div>

                {v.type !== 'elapsedMillis' && v.type !== 'elapsedMicros' && (
                  <div className="grid grid-cols-3 gap-1.5 text-[10.5px]">
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[#616161]">Init</span>
                      <input
                        type="text"
                        value={v.initialValue}
                        onChange={(e) => updateVariable(v.id, { initialValue: e.target.value })}
                        className="h-[22px] px-1 rounded-[3px] border border-[#D1D1D1] font-mono-code"
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[#616161]">Array len</span>
                      <input
                        type="number"
                        min={0}
                        value={v.arraySize ?? 0}
                        onChange={(e) => {
                          const n = Number(e.target.value) || 0;
                          updateVariable(v.id, { arraySize: n > 0 ? n : undefined });
                        }}
                        className="h-[22px] px-1 rounded-[3px] border border-[#D1D1D1] font-mono-code"
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[#616161]">Section</span>
                      <select
                        value={v.memorySection ?? 'DEFAULT'}
                        onChange={(e) =>
                          updateVariable(v.id, {
                            memorySection: e.target.value as FsmMemorySection,
                          })
                        }
                        className="h-[22px] px-1 rounded-[3px] border border-[#D1D1D1] font-mono-code bg-white"
                      >
                        {MEM_SECTIONS.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}

                <div className="flex items-center gap-3 text-[10.5px] text-[#424242]">
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={v.isVolatile}
                      onChange={(e) => updateVariable(v.id, { isVolatile: e.target.checked })}
                    />
                    <span>volatile</span>
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={v.serialWritable !== false}
                      onChange={(e) => updateVariable(v.id, { serialWritable: e.target.checked })}
                    />
                    <span>Serial cmd</span>
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SECTION: GLOBAL / ANY-STATE TRANSITIONS */}
      {section === 'global' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-[12px] font-semibold text-[#242424]">
                Global / Any-State Transitions
              </h3>
              <p className="text-[10.5px] text-[#616161]">
                Evaluated before active state guards (E-Stop, abort, fault latch).
              </p>
            </div>
            <button
              type="button"
              onClick={addGlobalTransition}
              className="inline-flex items-center gap-0.5 px-2 py-1 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[11px] font-medium text-[#242424] cursor-pointer shrink-0"
            >
              <Add16Regular className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </div>

          {globalTransitions.length === 0 && (
            <div className="p-2.5 rounded-[4px] border border-dashed border-[#D1D1D1] text-[#616161] text-[11px]">
              No global transitions. Use this for E-Stop or fault events that should preempt every state.
            </div>
          )}

          {globalTransitions.map((gt) => (
            <div
              key={gt.id}
              className="p-2 rounded-[4px] border border-[#E1DFDD] bg-white space-y-2"
            >
              <div className="flex items-center justify-between gap-1.5">
                <input
                  type="text"
                  value={gt.label ?? ''}
                  placeholder="Label (e.g. E-Stop)"
                  onChange={(e) => updateGlobalTransition(gt.id, { label: e.target.value })}
                  className="flex-1 h-[24px] px-1.5 rounded-[3px] border border-[#D1D1D1] text-[11px]"
                />
                <label className="inline-flex items-center gap-1 text-[10.5px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gt.enabled}
                    onChange={(e) => updateGlobalTransition(gt.id, { enabled: e.target.checked })}
                  />
                  <span>On</span>
                </label>
                <button
                  type="button"
                  onClick={() => deleteGlobalTransition(gt.id)}
                  className="text-[#8A8886] hover:text-[#D13438] cursor-pointer"
                >
                  <Delete16Regular className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                <label className="flex flex-col gap-0.5">
                  <span className="text-[#616161]">Target State</span>
                  <select
                    value={gt.targetId}
                    onChange={(e) => updateGlobalTransition(gt.id, { targetId: e.target.value })}
                    className="h-[24px] px-1 rounded-[3px] border border-[#D1D1D1] font-mono-code bg-white"
                  >
                    {states.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[#616161]">Priority</span>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={gt.priority}
                    onChange={(e) =>
                      updateGlobalTransition(gt.id, { priority: Number(e.target.value) || 1 })
                    }
                    className="h-[24px] px-1 rounded-[3px] border border-[#D1D1D1] font-mono-code"
                  />
                </label>
              </div>
              <MiniCodeCard
                title="Guard (C++)"
                value={gt.guard}
                kind="guard"
                onChange={(guard) => updateGlobalTransition(gt.id, { guard })}
              />
              <MiniCodeCard
                title="Transition Action (optional)"
                value={gt.action ?? ''}
                kind="action"
                placeholder="// runs between onExit and onEnter"
                onChange={(action) => updateGlobalTransition(gt.id, { action })}
              />
            </div>
          ))}
        </div>
      )}

      {/* SECTION: GLOBAL HARDWARE INTERRUPT SOURCES */}
      {section === 'isr' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-[12px] font-semibold text-[#242424]">
                Interrupt Sources (Event Queue)
              </h3>
              <p className="text-[10.5px] text-[#616161]">
                Always attached in <code>setup()</code>; pushes events into lock-free ring buffer.
              </p>
            </div>
            <button
              type="button"
              onClick={addInterrupt}
              className="inline-flex items-center gap-0.5 px-2 py-1 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[11px] font-medium text-[#242424] cursor-pointer shrink-0"
            >
              <Add16Regular className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </div>

          <label className="flex items-center justify-between gap-2 p-2 rounded-[4px] bg-white border border-[#E1DFDD]">
            <span className="text-[#616161] text-[11px]">Event Ring Buffer Size</span>
            <select
              value={project.eventQueueSize ?? 16}
              onChange={(e) => onUpdateProject({ eventQueueSize: Number(e.target.value) || 16 })}
              className="h-[24px] px-1.5 rounded-[3px] border border-[#D1D1D1] font-mono-code bg-white"
            >
              <option value={8}>8</option>
              <option value={16}>16</option>
              <option value={32}>32</option>
              <option value={64}>64</option>
            </select>
          </label>

          {interrupts.length === 0 && (
            <div className="p-2.5 rounded-[4px] border border-dashed border-[#D1D1D1] text-[#616161] text-[11px]">
              No global ISRs configured. Add GPIO edge or PIT IntervalTimer sources to avoid missing events across states.
            </div>
          )}

          {interrupts.map((it) => (
            <div
              key={it.id}
              className="p-2 rounded-[4px] border border-[#E1DFDD] bg-white space-y-1.5"
            >
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={it.name}
                  onChange={(e) => updateInterrupt(it.id, { name: e.target.value })}
                  className="flex-1 h-[24px] px-1.5 rounded-[3px] border border-[#D1D1D1] font-mono-code text-[11px]"
                />
                <select
                  value={it.sourceType}
                  onChange={(e) =>
                    updateInterrupt(it.id, {
                      sourceType: e.target.value as 'gpio' | 'pit',
                    })
                  }
                  className="h-[24px] px-1 rounded-[3px] border border-[#D1D1D1] text-[10.5px] bg-white"
                >
                  <option value="gpio">GPIO</option>
                  <option value="pit">PIT Timer</option>
                </select>
                <button
                  type="button"
                  onClick={() => deleteInterrupt(it.id)}
                  className="text-[#8A8886] hover:text-[#D13438] cursor-pointer"
                >
                  <Delete16Regular className="w-3.5 h-3.5" />
                </button>
              </div>

              {it.sourceType === 'gpio' ? (
                <div className="grid grid-cols-3 gap-1.5 text-[10.5px]">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[#616161]">Pin</span>
                    <input
                      type="text"
                      value={it.pinNumber ?? ''}
                      onChange={(e) => updateInterrupt(it.id, { pinNumber: e.target.value })}
                      className="h-[22px] px-1 rounded-[3px] border border-[#D1D1D1] font-mono-code"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[#616161]">Edge</span>
                    <select
                      value={it.edge ?? 'FALLING'}
                      onChange={(e) =>
                        updateInterrupt(it.id, {
                          edge: e.target.value as 'RISING' | 'FALLING' | 'CHANGE',
                        })
                      }
                      className="h-[22px] px-1 rounded-[3px] border border-[#D1D1D1] bg-white"
                    >
                      <option value="RISING">RISING</option>
                      <option value="FALLING">FALLING</option>
                      <option value="CHANGE">CHANGE</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[#616161]">Debounce µs</span>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={it.debounceUs ?? 0}
                      onChange={(e) =>
                        updateInterrupt(it.id, { debounceUs: Number(e.target.value) || 0 })
                      }
                      className="h-[22px] px-1 rounded-[3px] border border-[#D1D1D1] font-mono-code"
                    />
                  </label>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[#616161]">Period (µs)</span>
                    <input
                      type="number"
                      min={10}
                      step={100}
                      value={it.periodUs ?? 1000}
                      onChange={(e) =>
                        updateInterrupt(it.id, { periodUs: Number(e.target.value) || 1000 })
                      }
                      className="h-[22px] px-1 rounded-[3px] border border-[#D1D1D1] font-mono-code"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[#616161]">NVIC Priority</span>
                    <input
                      type="number"
                      min={0}
                      max={15}
                      value={it.priority}
                      onChange={(e) =>
                        updateInterrupt(it.id, { priority: Number(e.target.value) || 0 })
                      }
                      className="h-[22px] px-1 rounded-[3px] border border-[#D1D1D1] font-mono-code"
                    />
                  </label>
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                <label className="flex flex-col gap-0.5">
                  <span className="text-[#616161]">Event Token</span>
                  <input
                    type="text"
                    value={it.eventName}
                    placeholder="EVT_BTN"
                    onChange={(e) => updateInterrupt(it.id, { eventName: e.target.value })}
                    className="h-[22px] px-1 rounded-[3px] border border-[#D1D1D1] font-mono-code"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[#616161]">Flag Var (opt.)</span>
                  <input
                    type="text"
                    value={it.flagVar ?? ''}
                    placeholder="optional bool"
                    onChange={(e) => updateInterrupt(it.id, { flagVar: e.target.value })}
                    className="h-[22px] px-1 rounded-[3px] border border-[#D1D1D1] font-mono-code"
                  />
                </label>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[10.5px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={it.enabled}
                  onChange={(e) => updateInterrupt(it.id, { enabled: e.target.checked })}
                />
                <span>Enabled in setup()</span>
              </label>
            </div>
          ))}

          <p className="text-[10px] text-[#8A8886]">
            Note: In guards, match queued events via <code>lastEvent == FSM_Event::EVT_NAME</code>. All Teensy 4.1 GPIO pins share IRQ_GPIO6789.
          </p>
        </div>
      )}

      {/* SECTION: USER C++ HOOKS */}
      {section === 'hooks' && (
        <div className="space-y-2.5">
          <div>
            <h3 className="text-[12px] font-semibold text-[#242424]">User C++ Hooks</h3>
            <p className="text-[10.5px] text-[#616161]">
              Custom includes, library objects, helper functions, and setup/loop hooks outside locked FSM scaffolding.
            </p>
          </div>
          <MiniCodeCard
            title="#include Libraries"
            value={userHooks.includes}
            kind="action"
            placeholder="#include <Bounce2.h>"
            onChange={(includes) => updateHooks({ includes })}
          />
          <MiniCodeCard
            title="Global Declarations"
            value={userHooks.declarations}
            kind="action"
            placeholder="float pidSetpoint = 100.0f;"
            onChange={(declarations) => updateHooks({ declarations })}
          />
          <MiniCodeCard
            title="Helper Functions"
            value={userHooks.helpers}
            kind="action"
            placeholder="float readVolts() { return analogRead(A0) * 3.3f / 4095.0f; }"
            onChange={(helpers) => updateHooks({ helpers })}
          />
          <MiniCodeCard
            title="setup() Hook"
            value={userHooks.onGlobalSetup}
            kind="action"
            placeholder="// runs after initBoardPins() and before initFSM()"
            onChange={(onGlobalSetup) => updateHooks({ onGlobalSetup })}
          />
          <MiniCodeCard
            title="loop() Hook"
            value={userHooks.onGlobalLoop}
            kind="action"
            placeholder="// runs every loop() before updateFSM()"
            onChange={(onGlobalLoop) => updateHooks({ onGlobalLoop })}
          />
        </div>
      )}

      {/* SECTION: HARDWARE WATCHDOG (WDOG1) */}
      {section === 'wdt' && (
        <div className="space-y-2.5">
          <div>
            <h3 className="text-[12px] font-semibold text-[#242424]">
              Teensy 4.1 Hardware Watchdog (WDOG1)
            </h3>
            <p className="text-[10.5px] text-[#616161]">
              Opt-in hardware WDOG1 initialization. Per-state software timeouts continue to work independently.
            </p>
          </div>
          <div className="p-2.5 rounded-[4px] border border-[#E1DFDD] bg-white space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[#242424] font-medium">Enable WDOG1 Reset</span>
              <Switch
                checked={wdtConfig.enabled}
                onChange={(_, d) =>
                  onUpdateProject({ wdtConfig: { ...wdtConfig, enabled: d.checked } })
                }
              />
            </div>
            <label className="flex items-center justify-between gap-2">
              <span className="text-[#616161]">Timeout (0.5–128 s)</span>
              <input
                type="number"
                min={0.5}
                max={128}
                step={0.5}
                disabled={!wdtConfig.enabled}
                value={wdtConfig.timeoutSec}
                onChange={(e) =>
                  onUpdateProject({
                    wdtConfig: {
                      ...wdtConfig,
                      timeoutSec: Math.max(0.5, Math.min(128, Number(e.target.value) || 2)),
                    },
                  })
                }
                className="w-20 h-[24px] px-1.5 rounded-[3px] border border-[#D1D1D1] font-mono-code text-right"
              />
            </label>
            <div className="pt-1.5 border-t border-[#F0F0F0] flex items-center justify-between">
              <span className="text-[#616161]">Global Fault Target</span>
              <select
                value={project.globalWatchdogTarget}
                onChange={(e) =>
                  onUpdateProject({ globalWatchdogTarget: e.target.value })
                }
                className="h-[24px] px-1.5 rounded-[3px] border border-[#D1D1D1] font-mono-code bg-white"
              >
                {states.map((st) => (
                  <option key={st.id} value={st.name}>
                    {st.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {wdtConfig.enabled && (
            <p className="text-[10.5px] text-[#9A5B00] bg-[#FFF4E5] px-2 py-1.5 rounded-[4px]">
              Hardware WDOG1 cannot be disabled once armed without a reset. Ensure no blocking loop exceeds {wdtConfig.timeoutSec}s.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
