import React from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
} from '@fluentui/react-components';
import type { FsmProject } from '../types/fsm.ts';

interface StateMatrixModalProps {
  open: boolean;
  onClose: () => void;
  project: FsmProject;
  onSelectTransition: (transitionId: string) => void;
}

export const StateMatrixModal: React.FC<StateMatrixModalProps> = ({
  open,
  onClose,
  project,
  onSelectTransition,
}) => {
  const states = project.nodes.filter((n) => n.type !== 'entry');

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className="!max-w-[820px] !w-[92vw]">
        <DialogBody>
          <DialogTitle>State Transition Matrix — {project.name}</DialogTitle>
          <DialogContent>
            <p className="text-[12px] text-[#616161] mb-3">
              Deterministic transition table compiled for Teensy 4.1. Click any transition row to inspect or edit its C++ guard expression.
            </p>
            <div className="rounded-[4px] border border-[#E1DFDD] overflow-x-auto max-h-[380px]">
              <table className="w-full text-[12px] border-collapse">
                <thead>
                  <tr className="bg-[#F5F5F5] border-b border-[#E1DFDD] text-left text-[#616161]">
                    <th className="py-2 px-3 font-semibold">Current State</th>
                    <th className="py-2 px-3 font-semibold">Priority</th>
                    <th className="py-2 px-3 font-semibold">Guard Expression (C++)</th>
                    <th className="py-2 px-3 font-semibold">Action (Mealy)</th>
                    <th className="py-2 px-3 font-semibold">Next State</th>
                    <th className="py-2 px-3 font-semibold">Class</th>
                  </tr>
                </thead>
                <tbody>
                  {(project.globalTransitions ?? [])
                    .filter((gt) => gt.enabled)
                    .map((gt) => {
                      const dst = states.find((s) => s.id === gt.targetId);
                      return (
                        <tr key={gt.id} className="border-b border-[#F0F0F0] bg-[#FFF9F9]">
                          <td className="py-1.5 px-3 font-mono-code font-semibold text-[#D13438]">
                            * (ANY STATE)
                          </td>
                          <td className="py-1.5 px-3 font-mono-code text-[#616161]">
                            G{gt.priority}
                          </td>
                          <td className="py-1.5 px-3 font-mono-code text-[#008272]">
                            {gt.guard || '<empty>'}
                          </td>
                          <td className="py-1.5 px-3 font-mono-code text-[#424242] truncate max-w-[160px]">
                            {gt.action || '—'}
                          </td>
                          <td className="py-1.5 px-3 font-mono-code font-medium text-[#242424]">
                            {dst?.name ?? gt.targetId} ({dst?.hexId})
                          </td>
                          <td className="py-1.5 px-3">
                            <span className="px-1.5 py-0.5 rounded-[4px] text-[10.5px] font-medium bg-[#FDE7E9] text-[#D13438]">
                              global
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  {project.transitions
                    .filter((t) => t.kind !== 'entry')
                    .map((tr) => {
                      const src = states.find((s) => s.id === tr.source);
                      const dst = states.find((s) => s.id === tr.target);
                      return (
                        <tr
                          key={tr.id}
                          onClick={() => {
                            onSelectTransition(tr.id);
                            onClose();
                          }}
                          className="border-b border-[#F0F0F0] hover:bg-[#E6F4F1]/60 cursor-pointer"
                        >
                          <td className="py-1.5 px-3 font-mono-code font-medium text-[#242424]">
                            {src?.name ?? tr.source} ({src?.hexId})
                          </td>
                          <td className="py-1.5 px-3 font-mono-code text-[#616161]">
                            {tr.isDefault ? 'ELSE' : `P${tr.priority}`}
                          </td>
                          <td className="py-1.5 px-3 font-mono-code text-[#008272]">
                            {tr.isDefault ? 'else (default)' : tr.guard || '<empty>'}
                          </td>
                          <td className="py-1.5 px-3 font-mono-code text-[#424242] truncate max-w-[160px]">
                            {tr.action || '—'}
                          </td>
                          <td className="py-1.5 px-3 font-mono-code font-medium text-[#242424]">
                            {dst?.name ?? tr.target} ({dst?.hexId})
                          </td>
                          <td className="py-1.5 px-3">
                            <span
                              className={`px-1.5 py-0.5 rounded-[4px] text-[10.5px] font-medium ${
                                tr.kind === 'fault'
                                  ? 'bg-[#FDE7E9] text-[#D13438]'
                                  : tr.kind === 'timeout'
                                  ? 'bg-[#FFF4E5] text-[#C87D0A]'
                                  : 'bg-[#E6F4F1] text-[#008272]'
                              }`}
                            >
                              {tr.kind}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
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
