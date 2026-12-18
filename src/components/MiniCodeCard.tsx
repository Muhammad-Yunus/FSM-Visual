import React, { useMemo, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
} from '@fluentui/react-components';
import {
  CheckmarkCircle12Filled,
  ChevronDown16Regular,
  FullScreenMaximize16Regular,
  Warning12Filled,
} from '@fluentui/react-icons';
import { lintCppExpression } from '../engine/drc.ts';

interface MiniCodeCardProps {
  title: string;
  value: string;
  kind: 'guard' | 'action';
  isIsrState?: boolean;
  placeholder?: string;
  onChange: (nextVal: string) => void;
}

const CPP_KEYWORDS = new Set([
  'if',
  'else',
  'switch',
  'case',
  'break',
  'return',
  'true',
  'false',
  'volatile',
  'uint8_t',
  'uint16_t',
  'uint32_t',
  'bool',
  'void',
  'HIGH',
  'LOW',
]);

function renderHighlightedLine(line: string): React.ReactNode {
  if (line.trim().startsWith('//')) {
    return <span className="text-[#6A9955]">{line}</span>;
  }
  const tokens = line.split(/(\b[A-Za-z_][A-Za-z0-9_]*\b|\b\d+\b|&&|\|\||==|!=|>=|<=)/g);
  return tokens.map((tok, i) => {
    if (!tok) return null;
    if (CPP_KEYWORDS.has(tok)) {
      return (
        <span key={i} className="text-[#0000FF] font-medium">
          {tok}
        </span>
      );
    }
    if (/^\d+$/.test(tok)) {
      return (
        <span key={i} className="text-[#098658]">
          {tok}
        </span>
      );
    }
    if (/^(==|!=|>=|<=|&&|\|\|)$/.test(tok)) {
      return (
        <span key={i} className="text-[#008272] font-semibold">
          {tok}
        </span>
      );
    }
    return <span key={i}>{tok}</span>;
  });
}

export const MiniCodeCard: React.FC<MiniCodeCardProps> = ({
  title,
  value,
  kind,
  isIsrState = false,
  placeholder,
  onChange,
}) => {
  const [editing, setEditing] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalDraft, setModalDraft] = useState(value);

  const lint = useMemo(
    () => lintCppExpression(value, kind, isIsrState),
    [value, kind, isIsrState]
  );

  const lines = useMemo(() => {
    const raw = value.split('\n');
    return raw.length > 0 ? raw : [''];
  }, [value]);

  const openExpandModal = () => {
    setModalDraft(value);
    setModalOpen(true);
  };

  return (
    <>
      <div className="rounded-[4px] border border-[#E1DFDD] bg-[#F5F5F5] overflow-hidden">
        {/* Card Header */}
        <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 bg-[#FAFAFA] border-b border-[#E1DFDD]">
          <span className="text-[11.5px] font-medium text-[#242424] truncate">
            {title}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              title={lint.detail}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] text-[10.5px] font-medium whitespace-nowrap ${
                lint.valid
                  ? 'bg-[#E6F4F1] text-[#008272]'
                  : 'bg-[#FDE7E9] text-[#D13438]'
              }`}
            >
              {lint.valid ? (
                <CheckmarkCircle12Filled className="shrink-0" />
              ) : (
                <Warning12Filled className="shrink-0" />
              )}
              <span>{lint.label.replace(/^✓ |^⚠ /, '')}</span>
            </span>
            <button
              type="button"
              onClick={openExpandModal}
              title="Expand expression editor"
              className="p-0.5 rounded-[3px] text-[#616161] hover:text-[#242424] hover:bg-[#EAEAEA] cursor-pointer"
            >
              <FullScreenMaximize16Regular />
            </button>
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              title="Toggle inline edit"
              className="p-0.5 rounded-[3px] text-[#616161] hover:text-[#242424] hover:bg-[#EAEAEA] cursor-pointer"
            >
              <ChevronDown16Regular />
            </button>
          </div>
        </div>

        {/* Code Body with Line Numbers */}
        {editing ? (
          <div className="p-1.5 bg-white">
            <textarea
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onBlur={() => setEditing(false)}
              autoFocus
              rows={Math.max(2, Math.min(6, lines.length))}
              placeholder={placeholder}
              spellCheck={false}
              className="w-full font-mono-code text-[11.5px] leading-[1.45] text-[#242424] bg-white border border-[#008272] rounded-[3px] p-1.5 focus:outline-none resize-y"
            />
          </div>
        ) : (
          <div
            onClick={() => setEditing(true)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') setEditing(true);
            }}
            className="px-2 py-1.5 bg-[#F5F5F5] hover:bg-[#EFEFEF] transition-colors cursor-text font-mono-code text-[11.5px] leading-[1.45]"
          >
            {lines.map((line, idx) => (
              <div key={idx} className="flex items-start gap-2.5">
                <span className="w-4 text-right text-[#8A8886] select-none shrink-0">
                  {idx + 1}
                </span>
                <span className="text-[#242424] break-all">
                  {line.length > 0 ? (
                    renderHighlightedLine(line)
                  ) : (
                    <span className="text-[#8A8886] italic">
                      {placeholder ?? '// click to edit C++'}
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}

        {!lint.valid && lint.detail && (
          <div className="px-2.5 py-1 bg-[#FDE7E9] border-t border-[#F1BBBC] text-[10.5px] text-[#D13438]">
            {lint.detail}
          </div>
        )}
      </div>

      {/* Expandable Modal Editor for Long Multi-Line C++ Expressions */}
      <Dialog open={modalOpen} onOpenChange={(_, data) => setModalOpen(data.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{title} — C++17 Expression Editor</DialogTitle>
            <DialogContent>
              <p className="text-[12px] text-[#616161] mb-2">
                {kind === 'guard'
                  ? 'Enter a deterministic C++ boolean expression (no semicolons or assignments).'
                  : 'Enter Teensyduino C++ statements ending with semicolons (;).'}
              </p>
              <textarea
                value={modalDraft}
                onChange={(e) => setModalDraft(e.target.value)}
                rows={8}
                spellCheck={false}
                className="w-full font-mono-code text-[12.5px] leading-[1.5] p-3 rounded-[4px] border border-[#D1D1D1] bg-[#FAFAFA] text-[#242424] focus:outline-none focus:border-[#008272]"
              />
              {(() => {
                const draftLint = lintCppExpression(modalDraft, kind, isIsrState);
                return (
                  <div
                    className={`mt-2 px-2.5 py-1.5 rounded-[4px] text-[11.5px] ${
                      draftLint.valid
                        ? 'bg-[#E6F4F1] text-[#008272]'
                        : 'bg-[#FDE7E9] text-[#D13438]'
                    }`}
                  >
                    {draftLint.label}
                    {draftLint.detail ? ` — ${draftLint.detail}` : ''}
                  </div>
                );
              })()}
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button
                appearance="primary"
                onClick={() => {
                  onChange(modalDraft);
                  setModalOpen(false);
                }}
              >
                Apply C++
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
};
