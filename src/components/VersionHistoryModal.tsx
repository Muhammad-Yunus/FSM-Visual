import React, { useEffect, useState } from 'react';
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
  ArrowDownload16Regular,
  ArrowUndo16Regular,
  Checkmark16Regular,
  Delete16Regular,
  Dismiss16Regular,
  Edit16Regular,
  FolderOpen16Regular,
  History16Regular,
  Save16Regular,
} from '@fluentui/react-icons';
import { MAX_VERSION_ENTRIES } from '../engine/versionHistory.ts';
import type { FsmProject, FsmVersionEntry } from '../types/fsm.ts';

interface VersionHistoryModalProps {
  open: boolean;
  onClose: () => void;
  project: FsmProject;
  versions: FsmVersionEntry[];
  statusMessage?: { tone: 'success' | 'error' | 'info'; text: string } | null;
  onSaveVersion: (label: string, note?: string) => boolean;
  onLoadVersion: (entry: FsmVersionEntry) => void;
  onRenameVersion: (id: string, newLabel: string) => void;
  onDeleteVersion: (id: string) => void;
  onExportVersion: (entry: FsmVersionEntry) => void;
  onImportJson: () => void;
}

function formatTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  open,
  onClose,
  project,
  versions,
  statusMessage,
  onSaveVersion,
  onLoadVersion,
  onRenameVersion,
  onDeleteVersion,
  onExportVersion,
  onImportJson,
}) => {
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setEditingId(null);
      setConfirmDeleteId(null);
    }
  }, [open]);

  const defaultLabel = `v${versions.filter((v) => v.reason === 'manual').length + 1}.0`;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const ok = onSaveVersion(label.trim() || defaultLabel, note.trim() || undefined);
    if (ok) {
      setLabel('');
      setNote('');
    }
  };

  const commitRename = (id: string) => {
    const trimmed = editingLabel.trim();
    if (trimmed) {
      onRenameVersion(id, trimmed);
    }
    setEditingId(null);
    setEditingLabel('');
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className="!max-w-[780px] !w-[92vw]">
        <DialogBody>
          <DialogTitle>
            <div className="flex items-center justify-between gap-2 pr-1">
              <div className="flex items-center gap-2">
                <History16Regular className="text-[#008272]" />
                <span>Version History — {project.name}</span>
              </div>
              <span className="text-[11px] font-normal text-[#616161] font-mono-code">
                {versions.length} / {MAX_VERSION_ENTRIES} snapshots
              </span>
            </div>
          </DialogTitle>
          <DialogContent>
            <p className="text-[12px] text-[#616161] mb-3">
              Simpan snapshot bernama ke browser storage agar mudah kembali ke konfigurasi sebelumnya. Saat memuat versi lain atau Reset/Import, keadaan saat ini otomatis dicadangkan.
            </p>

            {/* Save New Version Form */}
            <form
              onSubmit={handleSave}
              className="p-2.5 rounded-[4px] border border-[#E1DFDD] bg-[#FAFAFA] mb-3 flex flex-wrap items-end gap-2"
            >
              <div className="flex-1 min-w-[160px]">
                <label className="block text-[10.5px] font-semibold text-[#424242] mb-1">
                  Version Label
                </label>
                <input
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={`e.g. ${defaultLabel} — sebelum ubah timer`}
                  className="w-full h-[28px] px-2 text-[12px] rounded-[4px] border border-[#D1D1D1] bg-white focus:outline-none focus:border-[#008272]"
                />
              </div>
              <div className="flex-[1.3] min-w-[180px]">
                <label className="block text-[10.5px] font-semibold text-[#424242] mb-1">
                  Note (optional)
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Catatan perubahan singkat..."
                  className="w-full h-[28px] px-2 text-[12px] rounded-[4px] border border-[#D1D1D1] bg-white focus:outline-none focus:border-[#008272]"
                />
              </div>
              <Button
                type="submit"
                size="small"
                appearance="primary"
                icon={<Save16Regular />}
                className="!h-[28px] !bg-[#008272] hover:!bg-[#006B5E] !text-white !text-[12px]"
              >
                Save Version
              </Button>
              <Button
                type="button"
                size="small"
                appearance="secondary"
                icon={<FolderOpen16Regular />}
                onClick={onImportJson}
                className="!h-[28px] !text-[12px]"
                title="Load FSM project from a .json file"
              >
                Import .json
              </Button>
            </form>

            {statusMessage && (
              <div
                className={`mb-3 px-2.5 py-1.5 rounded-[4px] border text-[11.5px] ${
                  statusMessage.tone === 'error'
                    ? 'bg-[#FFF5F5] border-[#F1BBBC] text-[#A4262C]'
                    : statusMessage.tone === 'success'
                    ? 'bg-[#E6F4F1] border-[#B2DFD8] text-[#006B5E]'
                    : 'bg-[#F5F5F5] border-[#E1DFDD] text-[#424242]'
                }`}
              >
                {statusMessage.text}
              </div>
            )}

            {/* Version List */}
            <div className="rounded-[4px] border border-[#E1DFDD] overflow-y-auto max-h-[340px] bg-white">
              {versions.length === 0 ? (
                <div className="py-10 px-4 text-center text-[12px] text-[#616161]">
                  Belum ada versi tersimpan. Ketik label di atas lalu klik{' '}
                  <span className="font-semibold text-[#242424]">Save Version</span>, atau gunakan{' '}
                  <span className="font-semibold text-[#242424]">Import .json</span> untuk memuat file proyek.
                </div>
              ) : (
                <div className="divide-y divide-[#F0F0F0]">
                  {versions.map((entry) => {
                    const isEditing = editingId === entry.id;
                    const isConfirmingDelete = confirmDeleteId === entry.id;
                    const reasonStyle =
                      entry.reason === 'auto-backup'
                        ? 'bg-[#FFF4E5] text-[#9A5B00] border-[#F2D09B]'
                        : entry.reason === 'import'
                        ? 'bg-[#EEF4FC] text-[#1D4E89] border-[#C5D9F2]'
                        : 'bg-[#E6F4F1] text-[#006B5E] border-[#B2DFD8]';
                    const reasonLabel =
                      entry.reason === 'auto-backup'
                        ? 'Auto-backup'
                        : entry.reason === 'import'
                        ? 'Imported'
                        : 'Manual';

                    return (
                      <div
                        key={entry.id}
                        className="px-3 py-2 flex items-center justify-between gap-3 hover:bg-[#FAFAFA]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            {isEditing ? (
                              <div className="flex items-center gap-1 flex-1 min-w-0">
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingLabel}
                                  onChange={(e) => setEditingLabel(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') commitRename(entry.id);
                                    if (e.key === 'Escape') setEditingId(null);
                                  }}
                                  className="h-[24px] px-1.5 text-[12px] rounded-[3px] border border-[#008272] bg-white flex-1 min-w-[120px] focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => commitRename(entry.id)}
                                  className="p-1 rounded-[3px] hover:bg-[#E6F4F1] text-[#008272] cursor-pointer"
                                  title="Save label"
                                >
                                  <Checkmark16Regular />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingId(null)}
                                  className="p-1 rounded-[3px] hover:bg-[#EAEAEA] text-[#616161] cursor-pointer"
                                  title="Cancel rename"
                                >
                                  <Dismiss16Regular />
                                </button>
                              </div>
                            ) : (
                              <>
                                <span className="text-[12.5px] font-semibold text-[#242424] truncate">
                                  {entry.label}
                                </span>
                                <span
                                  className={`px-1.5 py-[1px] rounded-[3px] border text-[10px] font-medium shrink-0 ${reasonStyle}`}
                                >
                                  {reasonLabel}
                                </span>
                              </>
                            )}
                          </div>

                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[#616161] font-mono-code">
                            <span>{formatTimestamp(entry.createdAt)}</span>
                            <span>•</span>
                            <span>
                              {entry.stateCount} states, {entry.transitionCount} trans, {entry.pinCount} pins
                            </span>
                            {entry.project.name !== project.name && (
                              <>
                                <span>•</span>
                                <span className="text-[#424242]">{entry.project.name}</span>
                              </>
                            )}
                          </div>

                          {entry.note && (
                            <p className="mt-0.5 text-[11px] text-[#424242] truncate">
                              {entry.note}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {isConfirmingDelete ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteVersion(entry.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="px-2 py-1 rounded-[3px] bg-[#D13438] text-white text-[11px] font-medium hover:bg-[#A4262C] cursor-pointer"
                              >
                                Hapus
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 rounded-[3px] border border-[#D1D1D1] text-[#424242] text-[11px] hover:bg-[#F0F0F0] cursor-pointer"
                              >
                                Batal
                              </button>
                            </>
                          ) : (
                            <>
                              <Button
                                size="small"
                                appearance="secondary"
                                icon={<ArrowUndo16Regular />}
                                onClick={() => onLoadVersion(entry)}
                                className="!h-[24px] !text-[11px] !px-2 hover:!border-[#008272] hover:!text-[#008272]"
                                title="Load this version (auto-backups current project first)"
                              >
                                Load
                              </Button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(entry.id);
                                  setEditingLabel(entry.label);
                                }}
                                className="p-1 rounded-[4px] text-[#616161] hover:bg-[#EAEAEA] hover:text-[#242424] cursor-pointer"
                                title="Rename version"
                              >
                                <Edit16Regular />
                              </button>
                              <button
                                type="button"
                                onClick={() => onExportVersion(entry)}
                                className="p-1 rounded-[4px] text-[#616161] hover:bg-[#EAEAEA] hover:text-[#242424] cursor-pointer"
                                title="Export this version as .fsm.json"
                              >
                                <ArrowDownload16Regular />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(entry.id)}
                                className="p-1 rounded-[4px] text-[#616161] hover:bg-[#FDE7E9] hover:text-[#D13438] cursor-pointer"
                                title="Delete version"
                              >
                                <Delete16Regular />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" onClick={onClose}>
              Close
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
};
