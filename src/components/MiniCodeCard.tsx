import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { EditorState } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder as cmPlaceholder,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import { cpp } from '@codemirror/lang-cpp';
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { lintCppExpression } from '../engine/drc.ts';

interface MiniCodeCardProps {
  title: string;
  value: string;
  kind: 'guard' | 'action';
  isIsrState?: boolean;
  placeholder?: string;
  onChange: (nextVal: string) => void;
}

const cppLightHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.modifier], color: '#0000FF', fontWeight: '500' },
  { tag: [tags.typeName, tags.className, tags.standard(tags.name)], color: '#008272', fontWeight: '500' },
  { tag: [tags.bool, tags.atom], color: '#0000FF', fontWeight: '500' },
  { tag: [tags.number, tags.integer, tags.float], color: '#098658' },
  { tag: [tags.string, tags.character], color: '#A31515' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: '#6A9955', fontStyle: 'italic' },
  { tag: [tags.operator, tags.compareOperator, tags.logicOperator], color: '#006B5E', fontWeight: '600' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#795E26' },
  { tag: [tags.macroName, tags.meta, tags.processingInstruction], color: '#AF00DB' },
  { tag: [tags.punctuation, tags.bracket, tags.brace, tags.paren], color: '#424242' },
]);

const CPP_KEYWORDS = new Set([
  'if', 'else', 'switch', 'case', 'break', 'return', 'true', 'false',
  'volatile', 'uint8_t', 'uint16_t', 'uint32_t', 'int32_t', 'bool', 'void',
  'HIGH', 'LOW', 'for', 'while', 'const', 'constexpr', 'static',
]);

function renderHighlightedLine(line: string): React.ReactNode {
  if (line.trim().startsWith('//')) {
    return <span className="text-[#6A9955] italic">{line}</span>;
  }
  const tokens = line.split(/("[^"]*"|\b[A-Za-z_][A-Za-z0-9_]*\b|\b0x[0-9A-Fa-f]+\b|\b\d+\b|&&|\|\||==|!=|>=|<=)/g);
  return tokens.map((tok, i) => {
    if (!tok) return null;
    if (tok.startsWith('"')) {
      return <span key={i} className="text-[#A31515]">{tok}</span>;
    }
    if (CPP_KEYWORDS.has(tok)) {
      return <span key={i} className="text-[#0000FF] font-medium">{tok}</span>;
    }
    if (/^(0x[0-9A-Fa-f]+|\d+)$/.test(tok)) {
      return <span key={i} className="text-[#098658]">{tok}</span>;
    }
    if (/^(==|!=|>=|<=|&&|\|\|)$/.test(tok)) {
      return <span key={i} className="text-[#008272] font-semibold">{tok}</span>;
    }
    return <span key={i}>{tok}</span>;
  });
}

interface CppCodeMirrorEditorProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  height?: string;
  fontSize?: string;
  autoFocus?: boolean;
  onBlur?: () => void;
  onSubmitShortcut?: () => void;
}

const CppCodeMirrorEditor: React.FC<CppCodeMirrorEditorProps> = ({
  value,
  onChange,
  placeholder,
  height = '380px',
  fontSize = '13px',
  autoFocus = false,
  onBlur,
  onSubmitShortcut,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onBlurRef = useRef(onBlur);
  const onSubmitRef = useRef(onSubmitShortcut);
  onChangeRef.current = onChange;
  onBlurRef.current = onBlur;
  onSubmitRef.current = onSubmitShortcut;

  useEffect(() => {
    if (!hostRef.current) return;

    const theme = EditorView.theme({
      '&': {
        height,
        fontSize,
        fontFamily: 'var(--fsm-font-mono)',
        backgroundColor: '#FFFFFF',
        color: '#242424',
      },
      '.cm-scroller': {
        overflow: 'auto',
        lineHeight: '1.55',
        fontFamily: 'var(--fsm-font-mono)',
      },
      '.cm-content': {
        padding: '10px 0',
        caretColor: '#008272',
      },
      '.cm-line': {
        padding: '0 12px',
      },
      '.cm-gutters': {
        backgroundColor: '#FAFAFA',
        color: '#8A8886',
        borderRight: '1px solid #E1DFDD',
        minWidth: '38px',
      },
      '.cm-activeLineGutter': {
        backgroundColor: '#E6F4F1',
        color: '#008272',
        fontWeight: '600',
      },
      '.cm-activeLine': {
        backgroundColor: '#F4FBF9',
      },
      '&.cm-focused': {
        outline: 'none',
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
        backgroundColor: '#C9ECE7 !important',
      },
      '.cm-matchingBracket': {
        backgroundColor: '#E6F4F1',
        outline: '1px solid #008272',
      },
    });

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        cpp(),
        syntaxHighlighting(cppLightHighlight),
        theme,
        cmPlaceholder(placeholder ?? '// Write Teensyduino C++17 code here...'),
        keymap.of([
          {
            key: 'Mod-Enter',
            run: () => {
              onSubmitRef.current?.();
              return true;
            },
          },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
        EditorView.domEventHandlers({
          blur: () => {
            onBlurRef.current?.();
            return false;
          },
        }),
      ],
    });

    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;

    if (autoFocus) {
      requestAnimationFrame(() => view.focus());
    }

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Mount editor once per open/edit session; external updates synced below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height, fontSize]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  return (
    <div
      ref={hostRef}
      className="w-full rounded-[4px] border border-[#D1D1D1] focus-within:border-[#008272] bg-white overflow-hidden"
    />
  );
};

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
              title="Open full C++ syntax-highlighted editor"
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

        {/* Code Body with Syntax Highlighting in Both View & Inline Edit Modes */}
        {editing ? (
          <div className="p-1.5 bg-white">
            <CppCodeMirrorEditor
              value={value}
              onChange={onChange}
              placeholder={placeholder ?? '// click to edit C++'}
              height={`${Math.max(76, Math.min(180, lines.length * 22 + 32))}px`}
              fontSize="11.5px"
              autoFocus
              onBlur={() => setEditing(false)}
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

      {/* Wide IDE-Sized Syntax-Highlighted C++17 Editor Modal */}
      <Dialog open={modalOpen} onOpenChange={(_, data) => setModalOpen(data.open)}>
        <DialogSurface
          style={{
            width: '90vw',
            maxWidth: '920px',
            backgroundColor: '#FFFFFF',
            borderRadius: '8px',
          }}
        >
          <DialogBody>
            <DialogTitle className="!flex !items-center !justify-between !gap-3">
              <span>{title} — C++17 Expression Editor</span>
              <span className="text-[11px] font-normal text-[#616161] font-mono-code">
                Ctrl+Enter to Apply • Tab to Indent
              </span>
            </DialogTitle>
            <DialogContent>
              <p className="text-[12px] text-[#616161] mb-2.5">
                {kind === 'guard'
                  ? 'Enter a deterministic C++ boolean guard expression (no semicolons or assignments).'
                  : 'Enter Teensyduino C++17 statements ending with semicolons (;). Real-time syntax highlighting & DRC validation active.'}
              </p>
              <CppCodeMirrorEditor
                value={modalDraft}
                onChange={setModalDraft}
                placeholder={placeholder}
                height="min(56vh, 440px)"
                fontSize="13px"
                autoFocus
                onSubmitShortcut={() => {
                  onChange(modalDraft);
                  setModalOpen(false);
                }}
              />
              {(() => {
                const draftLint = lintCppExpression(modalDraft, kind, isIsrState);
                return (
                  <div
                    className={`mt-2.5 px-3 py-1.5 rounded-[4px] text-[11.5px] flex items-center gap-2 ${
                      draftLint.valid
                        ? 'bg-[#E6F4F1] text-[#008272]'
                        : 'bg-[#FDE7E9] text-[#D13438]'
                    }`}
                  >
                    {draftLint.valid ? (
                      <CheckmarkCircle12Filled className="shrink-0" />
                    ) : (
                      <Warning12Filled className="shrink-0" />
                    )}
                    <span className="font-medium">{draftLint.label}</span>
                    {draftLint.detail ? <span>— {draftLint.detail}</span> : null}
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
                className="!bg-[#008272] hover:!bg-[#006B5E] !text-white"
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
