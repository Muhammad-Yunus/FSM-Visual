import React, { useEffect, useRef, useState } from 'react';
import {
  CheckmarkCircle16Filled,
  ChevronDown16Regular,
  ChevronUp16Regular,
  Delete16Regular,
  Dismiss16Regular,
  ErrorCircle16Filled,
  Pause16Regular,
  Play16Regular,
  Send16Regular,
  Warning16Filled,
} from '@fluentui/react-icons';
import type { BottomPanelTab, DrcProblem } from '../types/fsm.ts';

interface LogEntry {
  id: string;
  timestamp: string;
  text: string;
  tone?: 'normal' | 'error' | 'success' | 'warn';
}

interface BottomDockPanelProps {
  height: number;
  onHeightChange: (nextHeight: number) => void;
  activeTab: BottomPanelTab;
  onTabChange: (tab: BottomPanelTab) => void;
  baudRate: number;
  onBaudRateChange: (baud: number) => void;
  buildLogs: LogEntry[];
  serialLogs: LogEntry[];
  problems: DrcProblem[];
  quickTriggers: string[];
  onClearActiveLog: () => void;
  onQuickInject: (eventExpr: string) => void;
  onSendSerialCommand: (cmd: string, lineEnding: string) => void;
  onSelectProblemTarget: (problem: DrcProblem) => void;
  onCollapse: () => void;
}

export const BottomDockPanel: React.FC<BottomDockPanelProps> = ({
  height,
  onHeightChange,
  activeTab,
  onTabChange,
  baudRate,
  onBaudRateChange,
  buildLogs,
  serialLogs,
  problems,
  quickTriggers,
  onClearActiveLog,
  onQuickInject,
  onSendSerialCommand,
  onSelectProblemTarget,
  onCollapse,
}) => {
  const [autoScroll, setAutoScroll] = useState(true);
  const [paused, setPaused] = useState(false);
  const [serialInput, setSerialInput] = useState('');
  const [lineEnding, setLineEnding] = useState('NL & CR');
  const [isResizing, setIsResizing] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const logViewportRef = useRef<HTMLDivElement>(null);
  const dragStartY = useRef<number | null>(null);
  const dragStartHeight = useRef<number>(height);
  const lastNormalHeightRef = useRef<number>(height);

  useEffect(() => {
    if (!autoScroll || paused || !logViewportRef.current) return;
    logViewportRef.current.scrollTop = logViewportRef.current.scrollHeight;
  }, [buildLogs, serialLogs, activeTab, autoScroll, paused]);

  const getMaxHeight = () => Math.max(240, window.innerHeight - 160);
  const getMaximizedHeight = () =>
    Math.max(260, Math.min(getMaxHeight(), Math.floor((window.innerHeight - 104) * 0.72)));

  const handleToggleMaximize = () => {
    if (isMaximized) {
      setIsMaximized(false);
      onHeightChange(Math.max(130, Math.min(getMaxHeight(), lastNormalHeightRef.current || 196)));
    } else {
      lastNormalHeightRef.current = height;
      setIsMaximized(true);
      onHeightChange(getMaximizedHeight());
    }
  };

  const handleMouseDownResize = (e: React.MouseEvent) => {
    e.preventDefault();
    dragStartY.current = e.clientY;
    dragStartHeight.current = height;
    setIsResizing(true);

    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'ns-resize';

    let rafId: number | null = null;
    let latestHeight = height;

    const handleMove = (ev: MouseEvent) => {
      if (dragStartY.current === null) return;
      const delta = dragStartY.current - ev.clientY;
      const maxH = getMaxHeight();
      latestHeight = Math.max(130, Math.min(maxH, dragStartHeight.current + delta));
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (isMaximized && latestHeight < getMaximizedHeight() - 24) {
          setIsMaximized(false);
        }
        onHeightChange(latestHeight);
      });
    };

    const handleUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      onHeightChange(latestHeight);
      if (!isMaximized || latestHeight < getMaximizedHeight() - 24) {
        lastNormalHeightRef.current = latestHeight;
        setIsMaximized(false);
      }
      dragStartY.current = null;
      setIsResizing(false);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!serialInput.trim()) return;
    onSendSerialCommand(serialInput.trim(), lineEnding);
    setSerialInput('');
  };

  const activeLogs = activeTab === 'build' ? buildLogs : serialLogs;

  return (
    <section
      className="shrink-0 flex flex-col border-t border-[#E1DFDD] bg-white select-none"
      style={{ height: `${height}px` }}
    >
      {/* Resize Handle */}
      <div
        onMouseDown={handleMouseDownResize}
        onDoubleClick={handleToggleMaximize}
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize bottom panel"
        title="Drag up/down to resize panel (double-click to maximize/restore)"
        className={`h-[4px] w-full cursor-ns-resize transition-colors shrink-0 ${
          isResizing ? 'bg-[#008272]' : 'bg-transparent hover:bg-[#008272]/45'
        }`}
      />

      {/* Tab Bar + Right Controls */}
      <div className="h-[32px] px-3 flex items-center justify-between border-b border-[#E1DFDD] bg-[#FAFAFA] shrink-0">
        <div className="flex items-center gap-5 h-full" role="tablist" aria-label="Bottom Panel Tabs">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'build'}
            onClick={() => onTabChange('build')}
            className={`h-full text-[12px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'build'
                ? 'border-[#008272] text-[#008272] font-semibold'
                : 'border-transparent text-[#616161] hover:text-[#242424]'
            }`}
          >
            Build Log (Teensyduino CLI)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'serial'}
            onClick={() => onTabChange('serial')}
            className={`h-full text-[12px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'serial'
                ? 'border-[#008272] text-[#008272] font-semibold'
                : 'border-transparent text-[#616161] hover:text-[#242424]'
            }`}
          >
            Serial Monitor ({baudRate} bps)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'problems'}
            onClick={() => onTabChange('problems')}
            className={`h-full text-[12px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'problems'
                ? 'border-[#008272] text-[#008272] font-semibold'
                : 'border-transparent text-[#616161] hover:text-[#242424]'
            }`}
          >
            <span>Problems ({problems.length})</span>
          </button>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-3 text-[11.5px] text-[#424242] shrink-0">
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="text-[#616161] whitespace-nowrap">Baud Rate:</span>
            <select
              value={baudRate}
              onChange={(e) => onBaudRateChange(Number(e.target.value))}
              className="h-[22px] px-1.5 rounded-[4px] border border-[#D1D1D1] bg-white font-mono-code text-[11px]"
            >
              <option value={115200}>115200 baud</option>
              <option value={9600}>9600 baud</option>
              <option value={480000}>480000 USB</option>
            </select>
          </div>
          <button
            type="button"
            onClick={onClearActiveLog}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] hover:bg-[#EAEAEA] cursor-pointer whitespace-nowrap"
          >
            <Delete16Regular />
            <span>Clear Log</span>
          </button>
          <label className="inline-flex items-center gap-1 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
              className="accent-[#008272]"
            />
            <span>Auto-scroll</span>
          </label>
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] cursor-pointer whitespace-nowrap ${
              paused ? 'bg-[#FFF4E5] text-[#C87D0A]' : 'hover:bg-[#EAEAEA]'
            }`}
          >
            {paused ? <Play16Regular /> : <Pause16Regular />}
            <span>{paused ? 'Resume' : 'Pause'}</span>
          </button>

          <div className="h-[14px] w-[1px] bg-[#E1DFDD]" aria-hidden="true" />

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={handleToggleMaximize}
              title={isMaximized ? 'Restore Panel Size' : 'Maximize Panel Size'}
              aria-label={isMaximized ? 'Restore Panel Size' : 'Maximize Panel Size'}
              className="w-[24px] h-[24px] inline-flex items-center justify-center rounded-[4px] text-[#424242] hover:bg-[#EAEAEA] hover:text-[#242424] cursor-pointer"
            >
              {isMaximized ? <ChevronDown16Regular /> : <ChevronUp16Regular />}
            </button>
            <button
              type="button"
              onClick={onCollapse}
              title="Close Panel (Ctrl+J)"
              aria-label="Close Panel"
              className="w-[24px] h-[24px] inline-flex items-center justify-center rounded-[4px] text-[#424242] hover:bg-[#EAEAEA] hover:text-[#242424] cursor-pointer"
            >
              <Dismiss16Regular />
            </button>
          </div>
        </div>
      </div>

      {/* Quick Event Injection Bar (Serial Monitor Tab) */}
      {activeTab === 'serial' && (
        <div className="h-[30px] px-3 flex items-center gap-2 border-b border-[#EFEFEF] bg-[#FAFAFA] shrink-0 text-[11px] overflow-x-auto">
          <span className="text-[#424242] font-medium whitespace-nowrap">
            Quick Event Injection:
          </span>
          {quickTriggers.map((trig) => {
            const isFault = trig.includes('fault');
            return (
              <button
                key={trig}
                type="button"
                onClick={() => onQuickInject(trig)}
                className={`px-2 py-0.5 rounded-[4px] border font-mono-code font-medium cursor-pointer whitespace-nowrap ${
                  isFault
                    ? 'border-[#E89295] bg-[#FDE7E9] text-[#A4262C] hover:bg-[#FAD1D4]'
                    : 'border-[#008272] bg-[#E6F4F1] text-[#008272] hover:bg-[#D5ECE7]'
                }`}
              >
                Trigger: {trig}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onQuickInject('reset')}
            className="px-2 py-0.5 rounded-[4px] border border-[#D1D1D1] bg-white text-[#242424] font-medium hover:bg-[#F5F5F5] cursor-pointer whitespace-nowrap"
          >
            Force Reset
          </button>
        </div>
      )}

      {/* Main Content Area */}
      {activeTab === 'problems' ? (
        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-1.5 bg-white">
          {problems.length === 0 ? (
            <div className="h-full flex items-center gap-2 text-[12px] text-[#008272]">
              <CheckmarkCircle16Filled />
              <span>
                All FSM Graph DRC (DRC-001..009) and Teensy 4.1 Pin Validation checks passed with 0 problems.
              </span>
            </div>
          ) : (
            <div className="divide-y divide-[#F0F0F0]">
              {problems.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectProblemTarget(p)}
                  className="w-full py-1.5 px-1.5 flex items-start gap-2 text-left hover:bg-[#FAFAFA] rounded-[4px] cursor-pointer"
                >
                  {p.severity === 'error' ? (
                    <ErrorCircle16Filled className="text-[#D13438] mt-0.5 shrink-0" />
                  ) : (
                    <Warning16Filled className="text-[#C87D0A] mt-0.5 shrink-0" />
                  )}
                  <span className="font-mono-code text-[11px] font-semibold text-[#616161] shrink-0">
                    [{p.code}]
                  </span>
                  <span className="text-[12px] font-medium text-[#242424] shrink-0">
                    {p.title}
                  </span>
                  <span className="text-[11.5px] text-[#616161] truncate">
                    — {p.message}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div
          ref={logViewportRef}
          className="flex-1 min-h-0 overflow-y-auto px-3 py-1.5 bg-white font-mono-code text-[11.5px] leading-[1.45] select-text"
        >
          {activeLogs.map((entry) => (
            <div
              key={entry.id}
              className={`whitespace-pre-wrap break-words ${
                entry.tone === 'error'
                  ? 'text-[#D13438]'
                  : entry.tone === 'warn'
                  ? 'text-[#C87D0A]'
                  : entry.tone === 'success'
                  ? 'text-[#008272]'
                  : 'text-[#242424]'
              }`}
            >
              {entry.timestamp ? `[${entry.timestamp}] ` : ''}
              {entry.text}
            </div>
          ))}
        </div>
      )}

      {/* Serial Command Input Bar — Serial Monitor tab only */}
      {activeTab === 'serial' && (
        <form
          onSubmit={handleSend}
          className="h-[34px] px-3 flex items-center gap-2 border-t border-[#E1DFDD] bg-[#FAFAFA] shrink-0"
        >
          <input
            type="text"
            value={serialInput}
            onChange={(e) => setSerialInput(e.target.value)}
            placeholder="Send serial command to Teensy 4.1... (e.g. trigger_fault=1)"
            className="flex-1 h-[26px] px-2.5 rounded-[4px] border border-[#D1D1D1] bg-white text-[12px] font-mono-code text-[#242424] placeholder-[#8A8886] focus:outline-none focus:border-[#008272]"
          />
          <button
            type="submit"
            className="h-[26px] px-3 rounded-[4px] bg-[#008272] hover:bg-[#006B5E] text-white text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Send16Regular />
            <span>Send</span>
          </button>
          <select
            value={lineEnding}
            onChange={(e) => setLineEnding(e.target.value)}
            aria-label="Serial line ending"
            className="h-[26px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white text-[11.5px] text-[#242424]"
          >
            <option value="NL & CR">NL &amp; CR</option>
            <option value="NL">Newline (LF)</option>
            <option value="CR">Carriage Return</option>
            <option value="None">No Line Ending</option>
          </select>
        </form>
      )}
    </section>
  );
};
