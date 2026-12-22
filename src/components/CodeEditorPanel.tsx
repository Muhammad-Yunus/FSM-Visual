import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowExportUp16Regular,
  ArrowSync16Regular,
  Checkmark16Regular,
  Copy16Regular,
  LockClosed16Regular,
} from '@fluentui/react-icons';
import type { GeneratedCodeBundle } from '../types/fsm.ts';

interface CodeEditorPanelProps {
  bundle: GeneratedCodeBundle;
  projectName: string;
  selectedNodeId: string | null;
  onExportIno: () => void;
}

type CodeFileView = 'cpp' | 'pin_config' | 'ino' | 'class_h';

const KEYWORDS = new Set([
  'enum',
  'class',
  'volatile',
  'void',
  'switch',
  'case',
  'break',
  'if',
  'else',
  'return',
  'inline',
  'constexpr',
  'extern',
  'true',
  'false',
]);

const TYPES = new Set([
  'uint8_t',
  'uint16_t',
  'uint32_t',
  'bool',
  'size_t',
  'char',
  'FSM_State',
  'elapsedMicros',
  'DMAMEM',
]);

function highlightCppTokens(line: string): React.ReactNode {
  const trimmed = line.trim();
  if (trimmed.startsWith('//')) {
    return <span className="text-[#6A9955]">{line}</span>;
  }
  if (trimmed.startsWith('#')) {
    return <span className="text-[#AF00DB]">{line}</span>;
  }

  const parts = line.split(/("[^"]*"|\b[A-Za-z_][A-Za-z0-9_]*\b|\b0x[0-9A-Fa-f]+\b|\b\d+\b)/g);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith('"')) {
      return (
        <span key={idx} className="text-[#A31515]">
          {part}
        </span>
      );
    }
    if (KEYWORDS.has(part)) {
      return (
        <span key={idx} className="text-[#0000FF] font-medium">
          {part}
        </span>
      );
    }
    if (TYPES.has(part)) {
      return (
        <span key={idx} className="text-[#008272] font-medium">
          {part}
        </span>
      );
    }
    if (/^(0x[0-9A-Fa-f]+|\d+)$/.test(part)) {
      return (
        <span key={idx} className="text-[#098658]">
          {part}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export const CodeEditorPanel: React.FC<CodeEditorPanelProps> = ({
  bundle,
  projectName,
  selectedNodeId,
  onExportIno,
}) => {
  const [activeFile, setActiveFile] = useState<CodeFileView>('cpp');
  const [copied, setCopied] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const highlightRange =
    activeFile === 'cpp' && selectedNodeId
      ? bundle.stateLineRanges[selectedNodeId]
      : undefined;

  useEffect(() => {
    if (!highlightRange || !scrollContainerRef.current) return;
    const row = scrollContainerRef.current.querySelector(
      `[data-line="${highlightRange.start}"]`
    ) as HTMLElement | null;
    if (row) {
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightRange]);

  const activeText =
    activeFile === 'cpp'
      ? bundle.cpp
      : activeFile === 'pin_config'
      ? bundle.pinConfigH
      : activeFile === 'class_h'
      ? bundle.cppClassH
      : bundle.ino;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  const displayLines =
    activeFile === 'cpp'
      ? bundle.lines
      : activeText.split('\n').map((text, idx) => ({
          lineNumber: idx + 1,
          text,
          locked: false,
          stateId: undefined,
        }));

  return (
    <div className="h-full w-full flex flex-col bg-white overflow-hidden">
      {/* Slim Header Toolbar */}
      <div className="h-[34px] px-3 flex items-center justify-between gap-2 border-b border-[#E1DFDD] bg-white shrink-0">
        <span className="text-[13px] font-semibold text-[#242424] truncate min-w-0">
          C++ Generated Code (Teensyduino)
        </span>

        <div className="flex items-center gap-1.5 text-[11.5px] text-[#424242] shrink-0">
          <span
            className="inline-flex items-center gap-1 text-[#008272] font-medium whitespace-nowrap"
            title="Two-Way Sync (Locked Structure)"
          >
            <ArrowSync16Regular />
            <span>Two-Way Sync</span>
          </span>
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 px-2 py-1 rounded-[4px] hover:bg-[#F5F5F5] cursor-pointer whitespace-nowrap"
          >
            {copied ? <Checkmark16Regular className="text-[#008272]" /> : <Copy16Regular />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            type="button"
            onClick={onExportIno}
            className="flex items-center gap-1 px-2 py-1 rounded-[4px] hover:bg-[#F5F5F5] cursor-pointer whitespace-nowrap"
          >
            <ArrowExportUp16Regular />
            <span>Export .ino</span>
          </button>
        </div>
      </div>

      {/* Generated File Tabs Strip */}
      <div className="h-[28px] px-3 flex items-center justify-between gap-2 border-b border-[#E1DFDD] bg-[#FAFAFA] shrink-0 overflow-x-auto">
        <div className="flex items-center gap-1 text-[11px]">
          <button
            type="button"
            onClick={() => setActiveFile('cpp')}
            className={`px-2 py-0.5 rounded-[4px] cursor-pointer whitespace-nowrap ${
              activeFile === 'cpp'
                ? 'bg-white text-[#008272] font-semibold border border-[#E1DFDD]'
                : 'text-[#616161] hover:text-[#242424]'
            }`}
          >
            statechart_generated.cpp
          </button>
          <button
            type="button"
            onClick={() => setActiveFile('pin_config')}
            className={`px-2 py-0.5 rounded-[4px] cursor-pointer whitespace-nowrap ${
              activeFile === 'pin_config'
                ? 'bg-white text-[#008272] font-semibold border border-[#E1DFDD]'
                : 'text-[#616161] hover:text-[#242424]'
            }`}
          >
            pin_config.h
          </button>
          <button
            type="button"
            onClick={() => setActiveFile('ino')}
            className={`px-2 py-0.5 rounded-[4px] cursor-pointer whitespace-nowrap ${
              activeFile === 'ino'
                ? 'bg-white text-[#008272] font-semibold border border-[#E1DFDD]'
                : 'text-[#616161] hover:text-[#242424]'
            }`}
          >
            {projectName.replace(/\.fsm$/i, '')}.ino
          </button>
          <button
            type="button"
            onClick={() => setActiveFile('class_h')}
            title="Standalone reusable C++17 class header (PlatformIO / unit tests)"
            className={`px-2 py-0.5 rounded-[4px] cursor-pointer whitespace-nowrap ${
              activeFile === 'class_h'
                ? 'bg-white text-[#008272] font-semibold border border-[#E1DFDD]'
                : 'text-[#616161] hover:text-[#242424]'
            }`}
          >
            fsm_class.h
          </button>
        </div>
        <span className="hidden sm:inline-flex items-center gap-1 text-[10.5px] text-[#616161] whitespace-nowrap shrink-0">
          <LockClosed16Regular className="w-3 h-3" />
          <span>Locked Structure</span>
        </span>
      </div>

      {/* Monospace C++17 Viewer with Lock Column & Active State Case Highlight */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-auto py-2 bg-white font-mono-code text-[12px] leading-[1.55]"
      >
        {displayLines.map((line) => {
          const isHighlighted =
            highlightRange &&
            line.lineNumber >= highlightRange.start &&
            line.lineNumber <= highlightRange.end;

          return (
            <div
              key={line.lineNumber}
              data-line={line.lineNumber}
              className={`flex items-start px-2 ${
                isHighlighted ? 'bg-[#E6F4F1]' : 'hover:bg-[#FAFAFA]'
              }`}
            >
              <span className="w-8 text-right pr-2 text-[#8A8886] select-none shrink-0">
                {line.lineNumber}
              </span>
              <span
                className="w-5 flex items-center justify-center pt-[3px] shrink-0 text-[#8A8886]"
                title={line.locked ? 'Locked structural line (Two-Way Sync)' : undefined}
              >
                {line.locked ? <LockClosed16Regular className="w-3 h-3" /> : null}
              </span>
              <pre className="m-0 whitespace-pre text-[#242424] flex-1">
                {highlightCppTokens(line.text)}
              </pre>
            </div>
          );
        })}
      </div>
    </div>
  );
};
