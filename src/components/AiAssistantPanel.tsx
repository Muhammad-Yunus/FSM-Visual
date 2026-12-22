import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Spinner } from '@fluentui/react-components';
import {
  ArrowUpload16Regular,
  CheckmarkCircle16Filled,
  CheckmarkCircle16Regular,
  Delete16Regular,
  Dismiss16Regular,
  ErrorCircle16Filled,
  History16Regular,
  Image16Regular,
  Info16Filled,
  Save16Regular,
  Send16Regular,
  ShieldCheckmark16Regular,
  Sparkle16Regular,
  Warning16Filled,
} from '@fluentui/react-icons';
import type { DrcProblem, FsmProject } from '../types/fsm.ts';

type AiMode = 'auto' | 'design' | 'modify' | 'validate';

interface AiImageState {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  dataBase64: string;
  previewUrl: string;
  fileName: string;
  sizeBytes: number;
}

interface AiFinding {
  severity: 'error' | 'warning' | 'info';
  category: string;
  title: string;
  detail: string;
  recommendation: string;
  targetName?: string;
}

interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  imagePreviewUrl?: string;
  imageName?: string;
  modeUsed?: 'design' | 'modify' | 'validate';
  changesSummary?: string[];
  findings?: AiFinding[];
  proposedProject?: FsmProject | null;
  proposedDrc?: {
    errorsCount: number;
    warningsCount: number;
    problems: DrcProblem[];
  } | null;
  jobId?: string;
  durationMs?: number;
  error?: boolean;
  applied?: boolean;
}

interface AiAssistantPanelProps {
  open: boolean;
  onClose: () => void;
  project: FsmProject;
  currentDrc: DrcProblem[];
  onApplyProject: (nextProject: FsmProject, reasonLabel: string) => void;
  onSaveProjectAsVersion: (nextProject: FsmProject, label: string, note?: string) => boolean;
  onOpenVersions: () => void;
  onLog: (text: string, tone?: 'normal' | 'success' | 'warn' | 'error') => void;
}

const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);
const MAX_CLIENT_IMAGE_BYTES = 7.5 * 1024 * 1024;

function readFileAsBase64(file: File): Promise<AiImageState> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx < 0) {
        reject(new Error('Format data URL gambar tidak valid.'));
        return;
      }
      resolve({
        mimeType: file.type as AiImageState['mimeType'],
        dataBase64: result.slice(commaIdx + 1),
        previewUrl: result,
        fileName: file.name || 'flowchart.png',
        sizeBytes: file.size,
      });
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const AiAssistantPanel: React.FC<AiAssistantPanelProps> = ({
  open,
  onClose,
  project,
  currentDrc,
  onApplyProject,
  onSaveProjectAsVersion,
  onOpenVersions,
  onLog,
}) => {
  const [mode, setMode] = useState<AiMode>('auto');
  const [prompt, setPrompt] = useState('');
  const [image, setImage] = useState<AiImageState | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [panelWidth, setPanelWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('fsm_visual_ai_width_v1'));
      if (Number.isFinite(saved) && saved >= 320 && saved <= 900) return saved;
    } catch {
      // ignore storage errors
    }
    return 440;
  });
  const dragStartX = useRef<number | null>(null);
  const dragStartWidth = useRef<number>(440);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'I am your Teensy 4.1 FSM design & validation assistant. Describe the system you want to build, paste/upload a flowchart image, or request a full audit of the active FSM.',
    },
  ]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isLoading, open]);

  const handleImageFile = useCallback(async (file: File) => {
    setUploadError(null);
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setUploadError(
        `Format "${file.type || 'unknown'}" is not supported. Use PNG, JPG, WEBP, or GIF.`
      );
      return;
    }
    if (file.size > MAX_CLIENT_IMAGE_BYTES) {
      setUploadError(
        `Image is too large (${formatBytes(file.size)}). Maximum size is 7.5 MB.`
      );
      return;
    }
    try {
      const prepared = await readFileAsBase64(file);
      setImage(prepared);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to load image.');
    }
  }, []);

  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            e.preventDefault();
            void handleImageFile(f);
            break;
          }
        }
      }
    },
    [handleImageFile]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDraggingOver(false);
      const f = e.dataTransfer.files?.[0];
      if (f) {
        void handleImageFile(f);
      }
    },
    [handleImageFile]
  );

  const sendRequest = useCallback(
    async (overridePrompt?: string, overrideMode?: AiMode) => {
      if (isLoading) return;
      const effectiveMode = overrideMode ?? mode;
      const effectivePrompt = (overridePrompt ?? prompt).trim();
      const attachedImage = image;

      if (!effectivePrompt && !attachedImage && effectiveMode !== 'validate') {
        setUploadError('Enter a prompt or attach a flowchart image first.');
        return;
      }

      setUploadError(null);
      const userMsg: AiMessage = {
        id: `u_${Date.now()}`,
        role: 'user',
        text:
          effectivePrompt ||
          (attachedImage
            ? 'Design an accurate Teensy 4.1 FSM from this flowchart image.'
            : 'Validate and audit the active FSM.'),
        imagePreviewUrl: attachedImage?.previewUrl,
        imageName: attachedImage?.fileName,
      };
      setMessages((prev) => [...prev, userMsg]);
      if (!overridePrompt) {
        setPrompt('');
      }
      setImage(null);
      setIsLoading(true);

      const historyPayload = messages
        .filter((m) => m.id !== 'welcome' && !m.error)
        .slice(-6)
        .map((m) => ({ role: m.role, text: m.text }));

      try {
        const res = await fetch('/api/ai/fsm-assistant', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: effectiveMode,
            prompt: effectivePrompt,
            currentProject: project,
            image: attachedImage
              ? {
                  mimeType: attachedImage.mimeType,
                  dataBase64: attachedImage.dataBase64,
                  fileName: attachedImage.fileName,
                }
              : undefined,
            history: historyPayload,
          }),
        });

        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          jobId?: string;
          durationMs?: number;
          modeUsed?: 'design' | 'modify' | 'validate';
          reply?: string;
          changesSummary?: string[];
          findings?: AiFinding[];
          proposedProject?: FsmProject | null;
          proposedDrc?: {
            errorsCount: number;
            warningsCount: number;
            problems: DrcProblem[];
          } | null;
        };

        if (!res.ok || !data.ok) {
          const errMsg = data.error ?? `Permintaan AI gagal (HTTP ${res.status}).`;
          setMessages((prev) => [
            ...prev,
            {
              id: `e_${Date.now()}`,
              role: 'assistant',
              text: errMsg,
              jobId: data.jobId,
              error: true,
            },
          ]);
          onLog(`[AI]${data.jobId ? ` [${data.jobId}]` : ''} ${errMsg}`, 'error');
          return;
        }

        const assistantMsg: AiMessage = {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: data.reply ?? 'Selesai.',
          modeUsed: data.modeUsed,
          changesSummary: data.changesSummary ?? [],
          findings: data.findings ?? [],
          proposedProject: data.proposedProject ?? null,
          proposedDrc: data.proposedDrc ?? null,
          jobId: data.jobId,
          durationMs: data.durationMs,
        };
        setMessages((prev) => [...prev, assistantMsg]);
        onLog(
          `[AI] [${data.jobId ?? 'ok'}] mode=${data.modeUsed ?? effectiveMode}, findings=${
            assistantMsg.findings?.length ?? 0
          }, proposal=${assistantMsg.proposedProject ? 'yes' : 'no'} (${data.durationMs ?? 0}ms)`,
          'success'
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Koneksi ke server AI terputus.';
        console.error('[AI] Request error:', err);
        setMessages((prev) => [
          ...prev,
          {
            id: `e_${Date.now()}`,
            role: 'assistant',
            text: `Gagal menghubungi endpoint AI: ${msg}`,
            error: true,
          },
        ]);
        onLog(`[AI] Network error: ${msg}`, 'error');
      } finally {
        setIsLoading(false);
      }
    },
    [image, isLoading, messages, mode, onLog, project, prompt]
  );

  const handleApplyProposal = useCallback(
    (msg: AiMessage) => {
      if (!msg.proposedProject) return;
      const tag =
        msg.modeUsed === 'design'
          ? 'AI Design'
          : msg.modeUsed === 'validate'
          ? 'AI Fix'
          : 'AI Update';
      onApplyProject(msg.proposedProject, tag);
      setMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, applied: true } : m))
      );
    },
    [onApplyProject]
  );

  const handleSaveProposalVersion = useCallback(
    (msg: AiMessage) => {
      if (!msg.proposedProject) return;
      const label = `AI: ${msg.proposedProject.name.replace(/\.fsm$/i, '')}`;
      const note = msg.changesSummary?.slice(0, 2).join('; ') || msg.text.slice(0, 80);
      const ok = onSaveProjectAsVersion(msg.proposedProject, label, note);
      if (ok) {
        onOpenVersions();
      }
    },
    [onOpenVersions, onSaveProjectAsVersion]
  );

  if (!open) return null;

  const drcErrCount = currentDrc.filter((p) => p.severity === 'error').length;
  const drcWarnCount = currentDrc.filter((p) => p.severity === 'warning').length;

  const handleMouseDownResize = (e: React.MouseEvent) => {
    e.preventDefault();
    dragStartX.current = e.clientX;
    dragStartWidth.current = panelWidth;
    setIsResizing(true);

    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    let rafId: number | null = null;
    let latestWidth = panelWidth;

    const handleMove = (ev: MouseEvent) => {
      if (dragStartX.current === null) return;
      const delta = dragStartX.current - ev.clientX;
      const maxWidth = Math.max(440, Math.min(920, Math.floor(window.innerWidth * 0.85)));
      latestWidth = Math.max(320, Math.min(maxWidth, dragStartWidth.current + delta));
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        setPanelWidth(latestWidth);
      });
    };

    const handleUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      setPanelWidth(latestWidth);
      dragStartX.current = null;
      setIsResizing(false);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      try {
        localStorage.setItem('fsm_visual_ai_width_v1', String(latestWidth));
      } catch {
        // ignore storage errors
      }
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
  };

  return (
    <aside
      className="fixed top-[80px] right-0 bottom-0 max-w-[96vw] z-40 flex flex-col bg-white border-l border-[#D1D1D1] shadow-xl"
      style={{ width: panelWidth }}
      aria-label="AI FSM Assistant"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={handleDrop}
    >
      {/* Left-edge drag-to-resize handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize AI Assistant panel"
        title="Drag left/right to resize panel (double-click to reset)"
        onMouseDown={handleMouseDownResize}
        onDoubleClick={() => {
          setPanelWidth(440);
          try {
            localStorage.setItem('fsm_visual_ai_width_v1', '440');
          } catch {
            // ignore storage errors
          }
        }}
        className="group absolute -left-[4px] top-0 bottom-0 w-[8px] z-50 cursor-col-resize flex items-center justify-center"
      >
        <div
          className={`w-[2px] h-full transition-colors ${
            isResizing ? 'bg-[#008272]' : 'bg-transparent group-hover:bg-[#008272]/60'
          }`}
        />
      </div>
      {/* Header */}
      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-[#F5F5F5] border-b border-[#E1DFDD] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-[4px] bg-[#008272] text-white flex items-center justify-center shrink-0">
            <Sparkle16Regular />
          </div>
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold text-[#242424] leading-tight truncate">
              AI FSM Assistant
            </div>
            <div className="text-[10.5px] text-[#616161] leading-tight truncate">
              Design • Flowchart Image • Audit DRC ({drcErrCount}E / {drcWarnCount}W)
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onOpenVersions}
            className="p-1.5 rounded-[4px] text-[#424242] hover:bg-[#EAEAEA] cursor-pointer"
            title="Open Version History (Save / Load Versions)"
          >
            <History16Regular />
          </button>
          <button
            type="button"
            onClick={() =>
              setMessages([
                {
                  id: `welcome_${Date.now()}`,
                  role: 'assistant',
                  text: 'Chat cleared. Send a new prompt, upload a flowchart image, or run an FSM audit.',
                },
              ])
            }
            className="p-1.5 rounded-[4px] text-[#424242] hover:bg-[#EAEAEA] cursor-pointer"
            title="Clear chat"
          >
            <Delete16Regular />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-[4px] text-[#424242] hover:bg-[#EAEAEA] cursor-pointer"
            title="Close AI Assistant"
          >
            <Dismiss16Regular />
          </button>
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="px-3 py-1.5 bg-[#FAFAFA] border-b border-[#E1DFDD] flex items-center gap-1 shrink-0">
        {(
          [
            { id: 'auto', label: 'Auto' },
            { id: 'design', label: 'New Design' },
            { id: 'modify', label: 'Modify FSM' },
            { id: 'validate', label: 'Validate' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setMode(tab.id)}
            className={`px-2.5 py-1 rounded-[4px] text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              mode === tab.id
                ? 'bg-[#008272] text-white'
                : 'text-[#424242] hover:bg-[#EAEAEA]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3 bg-[#FCFCFC] relative">
        {isDraggingOver && (
          <div className="absolute inset-2 z-20 rounded-[6px] border-2 border-dashed border-[#008272] bg-[#E6F4F1]/90 flex flex-col items-center justify-center text-[#006B5E] pointer-events-none">
            <Image16Regular className="mb-1 scale-150" />
            <span className="text-[12.5px] font-semibold">
              Drop flowchart image here
            </span>
            <span className="text-[11px]">PNG, JPG, WEBP, or GIF</span>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[94%] rounded-[6px] px-3 py-2 text-[12px] leading-relaxed border ${
                  isUser
                    ? 'bg-[#E6F4F1] border-[#B2DFD8] text-[#1A1A1A]'
                    : msg.error
                    ? 'bg-[#FFF5F5] border-[#F1BBBC] text-[#A4262C]'
                    : 'bg-white border-[#E1DFDD] text-[#242424] shadow-2xs'
                }`}
              >
                {!isUser && msg.modeUsed && !msg.error && (
                  <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide text-[#008272]">
                    <span>
                      {msg.modeUsed === 'design'
                        ? 'Generated Design'
                        : msg.modeUsed === 'modify'
                        ? 'FSM Modification'
                        : 'Validation Audit'}
                    </span>
                    {msg.durationMs !== undefined && (
                      <span className="text-[#616161] font-mono-code normal-case">
                        {(msg.durationMs / 1000).toFixed(1)}s
                      </span>
                    )}
                  </div>
                )}

                {msg.imagePreviewUrl && (
                  <div className="mb-2 rounded-[4px] overflow-hidden border border-[#B2DFD8] bg-white">
                    <img
                      src={msg.imagePreviewUrl}
                      alt={msg.imageName ?? 'Flowchart'}
                      className="max-h-[180px] w-full object-contain bg-white"
                    />
                    {msg.imageName && (
                      <div className="px-2 py-0.5 text-[10px] text-[#424242] bg-[#F5F5F5] truncate">
                        {msg.imageName}
                      </div>
                    )}
                  </div>
                )}

                <p className="whitespace-pre-wrap">{msg.text}</p>

                {/* Changes Summary */}
                {msg.changesSummary && msg.changesSummary.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-[#F0F0F0]">
                    <div className="text-[10.5px] font-semibold text-[#424242] mb-1">
                      Changes Summary:
                    </div>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-[#424242]">
                      {msg.changesSummary.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Audit Findings */}
                {msg.findings && msg.findings.length > 0 && (
                  <div className="mt-2.5 pt-2 border-t border-[#F0F0F0] space-y-1.5">
                    <div className="text-[10.5px] font-semibold text-[#424242]">
                      Validation Findings ({msg.findings.length}):
                    </div>
                    {msg.findings.map((f, idx) => {
                      const isErr = f.severity === 'error';
                      const isWarn = f.severity === 'warning';
                      return (
                        <div
                          key={idx}
                          className={`p-2 rounded-[4px] border text-[11px] ${
                            isErr
                              ? 'bg-[#FFF5F5] border-[#F1BBBC]'
                              : isWarn
                              ? 'bg-[#FFFBEB] border-[#F2D09B]'
                              : 'bg-[#F5F9FC] border-[#CFE0F5]'
                          }`}
                        >
                          <div className="flex items-start gap-1.5 font-semibold text-[#242424]">
                            {isErr ? (
                              <ErrorCircle16Filled className="text-[#D13438] shrink-0 mt-[1px]" />
                            ) : isWarn ? (
                              <Warning16Filled className="text-[#C19C00] shrink-0 mt-[1px]" />
                            ) : (
                              <Info16Filled className="text-[#0078D4] shrink-0 mt-[1px]" />
                            )}
                            <span className="min-w-0">
                              [{f.category}] {f.title}
                              {f.targetName ? ` (${f.targetName})` : ''}
                            </span>
                          </div>
                          {f.detail && (
                            <p className="mt-0.5 text-[#424242] pl-5">{f.detail}</p>
                          )}
                          {f.recommendation && (
                            <p className="mt-0.5 text-[#006B5E] pl-5">
                              Recommendation: {f.recommendation}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Proposed FSM Preview & Actions */}
                {msg.proposedProject && (
                  <div className="mt-2.5 p-2.5 rounded-[4px] border border-[#B2DFD8] bg-[#F2FAF8]">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[11.5px] font-semibold text-[#006B5E] truncate">
                        {msg.proposedProject.name}
                      </span>
                      {msg.proposedDrc && (
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-[1px] rounded-[3px] border shrink-0 ${
                            msg.proposedDrc.errorsCount > 0
                              ? 'bg-[#FFF5F5] border-[#F1BBBC] text-[#A4262C]'
                              : 'bg-white border-[#B2DFD8] text-[#006B5E]'
                          }`}
                        >
                          DRC: {msg.proposedDrc.errorsCount}E / {msg.proposedDrc.warningsCount}W
                        </span>
                      )}
                    </div>
                    <div className="text-[10.5px] text-[#424242] font-mono-code mb-2">
                      {msg.proposedProject.nodes.filter((n) => n.type !== 'entry').length} states •{' '}
                      {msg.proposedProject.transitions.length} trans •{' '}
                      {msg.proposedProject.pins.length} pins •{' '}
                      {msg.proposedProject.variables?.length ?? 0} vars •{' '}
                      {msg.proposedProject.interrupts?.length ?? 0} ISR
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Button
                        size="small"
                        appearance="primary"
                        icon={
                          msg.applied ? (
                            <CheckmarkCircle16Filled />
                          ) : (
                            <CheckmarkCircle16Regular />
                          )
                        }
                        onClick={() => handleApplyProposal(msg)}
                        className="!h-[26px] !text-[11px] !bg-[#008272] hover:!bg-[#006B5E] !text-white"
                      >
                        {msg.applied ? 'Applied (Re-apply)' : 'Apply to Canvas'}
                      </Button>
                      <Button
                        size="small"
                        appearance="secondary"
                        icon={<Save16Regular />}
                        onClick={() => handleSaveProposalVersion(msg)}
                        className="!h-[26px] !text-[11px]"
                        title="Save proposal to Version History without overwriting the canvas"
                      >
                        Save as Version
                      </Button>
                    </div>
                    <div className="mt-1 text-[10px] text-[#616161]">
                      Applying automatically backs up the current project to Version History.
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {isLoading && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-[6px] border border-[#E1DFDD] bg-white text-[12px] text-[#424242] w-fit">
            <Spinner size="tiny" />
            <span>Analyzing &amp; validating FSM...</span>
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Quick Actions */}
      <div className="px-3 pt-2 pb-1.5 border-t border-[#E1DFDD] bg-[#FAFAFA] flex flex-wrap gap-1 shrink-0">
        <button
          type="button"
          disabled={isLoading}
          onClick={() =>
            void sendRequest(
              'Perform a thorough audit & validation of the active FSM: DRC, Teensy 4.1 3.3V pins, deadlocks/livelocks, blocking code, ISR volatile safety, and watchdog coverage.',
              'validate'
            )
          }
          className="px-2 py-1 rounded-[3px] border border-[#D1D1D1] bg-white hover:border-[#008272] hover:text-[#008272] text-[10.5px] font-medium text-[#323130] flex items-center gap-1 cursor-pointer disabled:opacity-50"
        >
          <ShieldCheckmark16Regular />
          Validate FSM
        </button>
        <button
          type="button"
          disabled={isLoading}
          onClick={() =>
            void sendRequest(
              'Fix all DRC errors and warnings in this FSM so it compiles cleanly on Teensy 4.1.',
              'modify'
            )
          }
          className="px-2 py-1 rounded-[3px] border border-[#D1D1D1] bg-white hover:border-[#008272] hover:text-[#008272] text-[10.5px] font-medium text-[#323130] cursor-pointer disabled:opacity-50"
        >
          Fix DRC
        </button>
        <button
          type="button"
          disabled={isLoading}
          onClick={() =>
            void sendRequest(
              'Add an Emergency Stop mechanism (GPIO pin 2 ISR, 50ms debounce, global transition) and safe watchdog recovery.',
              'modify'
            )
          }
          className="px-2 py-1 rounded-[3px] border border-[#D1D1D1] bg-white hover:border-[#008272] hover:text-[#008272] text-[10.5px] font-medium text-[#323130] cursor-pointer disabled:opacity-50"
        >
          + E-Stop &amp; WDT
        </button>
        <button
          type="button"
          disabled={isLoading}
          onClick={() => fileInputRef.current?.click()}
          className="px-2 py-1 rounded-[3px] border border-[#D1D1D1] bg-white hover:border-[#008272] hover:text-[#008272] text-[10.5px] font-medium text-[#323130] flex items-center gap-1 cursor-pointer disabled:opacity-50"
        >
          <ArrowUpload16Regular />
          Flowchart
        </button>
      </div>

      {/* Composer */}
      <div className="p-3 bg-white border-t border-[#E1DFDD] shrink-0">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void handleImageFile(f);
          }}
        />

        {uploadError && (
          <div className="mb-2 px-2 py-1 rounded-[4px] border border-[#F1BBBC] bg-[#FFF5F5] text-[11px] text-[#A4262C]">
            {uploadError}
          </div>
        )}

        {image && (
          <div className="mb-2 p-1.5 rounded-[4px] border border-[#B2DFD8] bg-[#F2FAF8] flex items-center gap-2">
            <img
              src={image.previewUrl}
              alt={image.fileName}
              className="w-10 h-10 object-cover rounded-[3px] border border-[#D1D1D1] bg-white shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold text-[#242424] truncate">
                {image.fileName}
              </div>
              <div className="text-[10px] text-[#616161]">
                {formatBytes(image.sizeBytes)} • Ready to convert to FSM
              </div>
            </div>
            <button
              type="button"
              onClick={() => setImage(null)}
              className="p-1 rounded-[3px] hover:bg-[#EAEAEA] text-[#616161] cursor-pointer"
              title="Remove image"
            >
              <Dismiss16Regular />
            </button>
          </div>
        )}

        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void sendRequest();
            }
          }}
          rows={3}
          placeholder="Describe the FSM to build, changes to make, or paste (Ctrl+V) / drop a flowchart image..."
          className="w-full p-2 text-[12px] rounded-[4px] border border-[#D1D1D1] bg-white resize-none focus:outline-none focus:border-[#008272]"
        />
        <div className="mt-2 flex items-center justify-between gap-2">
          <Button
            size="small"
            appearance="subtle"
            icon={<Image16Regular />}
            onClick={() => fileInputRef.current?.click()}
            disabled={isLoading}
            className="!text-[11.5px] !text-[#424242] !h-[28px]"
          >
            Attach Image
          </Button>
          <Button
            size="small"
            appearance="primary"
            icon={<Send16Regular />}
            disabled={isLoading}
            onClick={() => void sendRequest()}
            className="!h-[28px] !bg-[#008272] hover:!bg-[#006B5E] !text-white !text-[12px] !font-semibold"
          >
            Send
          </Button>
        </div>
      </div>
    </aside>
  );
};
