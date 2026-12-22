import React from 'react';
import {
  Button,
  Menu,
  MenuButton,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuSplitGroup,
  MenuTrigger,
  Tooltip,
} from '@fluentui/react-components';
import {
  AddSquare16Regular,
  ArrowDownload16Regular,
  ArrowRedo16Regular,
  ArrowSync16Regular,
  ArrowUndo16Regular,
  ArrowUpload16Regular,
  BookOpen16Regular,
  Braces16Regular,
  Broom16Regular,
  CheckmarkCircle16Regular,
  Code16Regular,
  Cube16Regular,
  DeveloperBoard16Regular,
  DocumentCode16Regular,
  DocumentHeader16Regular,
  Flash16Regular,
  FolderOpen16Regular,
  Grid16Regular,
  History16Regular,
  LayoutColumnTwo16Regular,
  LayoutRowTwo16Regular,
  Organization16Regular,
  Play16Regular,
  PlugConnected16Regular,
  Save16Regular,
  SerialPort16Regular,
  ShieldCheckmark16Regular,
  Sparkle16Regular,
  Stop16Regular,
  Wrench16Regular,
} from '@fluentui/react-icons';
import type { SerialPortInfo, WorkspaceViewMode } from '../types/fsm.ts';

interface TopChromeProps {
  projectName: string;
  board: string;
  core: string;
  viewMode: WorkspaceViewMode;
  onChangeViewMode: (mode: WorkspaceViewMode) => void;
  telemetryConnected: boolean;
  activePort: string;
  availablePorts: SerialPortInfo[];
  onSelectPort: (port: string) => void;
  onConnectWebSerial: () => void;
  isSimulating: boolean;
  isBuilding: boolean;
  isFlashing: boolean;
  onSaveProject: () => void;
  versionsCount: number;
  onOpenVersions: () => void;
  onQuickSaveVersion: () => void;
  aiOpen: boolean;
  onToggleAi: () => void;
  onImportJson: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onToggleSimulate: () => void;
  onOpenStateMatrix: () => void;
  onVerify: () => void;
  onBuildAndFlash: (flashAfterBuild: boolean) => void;
  onFlashOnly: () => void;
  onAutoLayout: () => void;
  onAddState: () => void;
  onExportBundle: (kind: 'ino' | 'cpp' | 'header' | 'class' | 'json' | 'hex') => void;
  onResetProject: () => void;
  onToggleBottomPanel: () => void;
  onClearLogs: () => void;
  onOpenPinDiagnostics: () => void;
}

export const TopChrome: React.FC<TopChromeProps> = ({
  projectName,
  board,
  core,
  viewMode,
  onChangeViewMode,
  telemetryConnected,
  activePort,
  availablePorts,
  onSelectPort,
  onConnectWebSerial,
  isSimulating,
  isBuilding,
  isFlashing,
  onSaveProject,
  versionsCount,
  onOpenVersions,
  onQuickSaveVersion,
  aiOpen,
  onToggleAi,
  onImportJson,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onToggleSimulate,
  onOpenStateMatrix,
  onVerify,
  onBuildAndFlash,
  onFlashOnly,
  onAutoLayout,
  onAddState,
  onExportBundle,
  onResetProject,
  onToggleBottomPanel,
  onClearLogs,
  onOpenPinDiagnostics,
}) => {
  return (
    <header className="shrink-0 select-none">
      {/* Row 1: Solid Teal Title Bar (44px) */}
      <div
        className="h-[44px] px-3 flex items-center justify-between gap-4 text-white"
        style={{ backgroundColor: '#008272' }}
      >
        {/* Left: App Icon + Brand + Project + Board subtitle */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-[4px] bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect x="1.5" y="2" width="5" height="4" rx="1" stroke="#FFFFFF" strokeWidth="1.4" />
              <rect x="9.5" y="10" width="5" height="4" rx="1" stroke="#FFFFFF" strokeWidth="1.4" />
              <path d="M6.5 4H12V10" stroke="#FFFFFF" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="4" cy="12" r="2" stroke="#FFFFFF" strokeWidth="1.3" />
            </svg>
          </div>
          <span className="font-semibold text-[15px] tracking-tight whitespace-nowrap shrink-0">
            FSM Visual
          </span>
          <span className="text-white/55 text-sm shrink-0">/</span>
          <div className="flex flex-col leading-tight min-w-0">
            <span className="text-[12.5px] font-semibold text-white truncate">
              {projectName}
            </span>
            <span className="text-[10.5px] text-white/80 truncate">
              Board: {board} • {core}
            </span>
          </div>
        </div>

        {/* Center: Segmented 3-button view switcher */}
        <div
          className="flex items-center p-[2px] rounded-[4px] shrink-0"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.16)' }}
          role="tablist"
          aria-label="Workspace View Mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'canvas'}
            onClick={() => onChangeViewMode('canvas')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-[3px] text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'canvas'
                ? 'bg-white text-[#008272] shadow-xs'
                : 'text-white/90 hover:bg-white/10'
            }`}
          >
            <Cube16Regular />
            <span>Canvas</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'split'}
            onClick={() => onChangeViewMode('split')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-[3px] text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'split'
                ? 'bg-white text-[#008272] shadow-xs'
                : 'text-white/90 hover:bg-white/10'
            }`}
          >
            <LayoutColumnTwo16Regular />
            <span>Split View</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'code'}
            onClick={() => onChangeViewMode('code')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-[3px] text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'code'
                ? 'bg-white text-[#008272] shadow-xs'
                : 'text-white/90 hover:bg-white/10'
            }`}
          >
            <Code16Regular />
            <span>Code Only</span>
          </button>
        </div>

        {/* Right: Live Telemetry & Port Selector + Avatar TF */}
        <div className="flex items-center gap-2.5 shrink-0">
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <button
                type="button"
                className="flex items-center gap-2 px-2.5 py-1 rounded-[4px] bg-black/20 hover:bg-black/30 border border-white/15 text-left transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title="Select Teensy 4.1 USB Serial Port or Connect WebSerial"
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    telemetryConnected ? 'bg-[#6CCB5F]' : 'bg-[#FCE100]'
                  }`}
                />
                <div className="flex flex-col leading-[1.15]">
                  <span className="text-[11px] font-semibold text-white">
                    {telemetryConnected
                      ? 'Live Telemetry ON'
                      : isSimulating
                      ? 'FSM Runtime Active'
                      : 'No USB Hardware'}
                  </span>
                  <span className="text-[10px] text-white/80 font-mono-code">
                    {activePort
                      ? `USB: ${activePort} (Teensy 4.1)`
                      : 'Click to pair WebSerial / USB'}
                  </span>
                </div>
              </button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem icon={<PlugConnected16Regular />} onClick={onConnectWebSerial}>
                  Connect Teensy 4.1 via WebSerial (USB)
                </MenuItem>
                {availablePorts.map((p) => (
                  <MenuItem key={p.address} icon={<SerialPort16Regular />} onClick={() => onSelectPort(p.address)}>
                    {p.address} {p.boardName ? `(${p.boardName})` : ''}
                  </MenuItem>
                ))}
              </MenuList>
            </MenuPopover>
          </Menu>

          <div
            className="w-7 h-7 rounded-full bg-white/20 border border-white/30 flex items-center justify-center text-[11px] font-semibold text-white shrink-0"
            title="Teensy Firmware Engineer"
          >
            TF
          </div>
        </div>
      </div>

      {/* Row 2: Menu & Command Bar (36px, Neutral #F5F5F5) */}
      <div
        className="h-[36px] px-3 flex items-center justify-between gap-2 border-b"
        style={{ backgroundColor: '#F5F5F5', borderColor: '#E1DFDD' }}
      >
        {/* Left: Classic IDE Menus */}
        <nav className="flex items-center gap-0.5 text-[12.5px] text-[#323130]" aria-label="IDE Menu">
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <button type="button" className="px-2.5 py-1 rounded-[4px] hover:bg-[#EAEAEA] cursor-pointer whitespace-nowrap">
                File
              </button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem icon={<Save16Regular />} onClick={onSaveProject}>Save Project (Ctrl+S)</MenuItem>
                <MenuItem icon={<Save16Regular />} onClick={onQuickSaveVersion}>Save Version Snapshot...</MenuItem>
                <MenuItem icon={<History16Regular />} onClick={onOpenVersions}>Load Version / History... (Ctrl+Shift+S)</MenuItem>
                <MenuItem icon={<FolderOpen16Regular />} onClick={onImportJson}>Import FSM Project (.json)...</MenuItem>
                <MenuItem icon={<DocumentCode16Regular />} onClick={() => onExportBundle('ino')}>Export Main Sketch (.ino)</MenuItem>
                <MenuItem icon={<Code16Regular />} onClick={() => onExportBundle('cpp')}>Export statechart_generated.cpp</MenuItem>
                <MenuItem icon={<DocumentHeader16Regular />} onClick={() => onExportBundle('header')}>Export pin_config.h</MenuItem>
                <MenuItem icon={<Code16Regular />} onClick={() => onExportBundle('class')}>Export C++ Class (fsm_class.h)</MenuItem>
                <MenuItem icon={<ArrowDownload16Regular />} onClick={() => onExportBundle('hex')}>Download Compiled Firmware (.hex)</MenuItem>
                <MenuItem icon={<Braces16Regular />} onClick={() => onExportBundle('json')}>Export FSM Project (.json)</MenuItem>
                <MenuItem icon={<ArrowSync16Regular />} onClick={onResetProject}>Reset to sensory_pipeline.fsm</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>

          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <button type="button" className="px-2.5 py-1 rounded-[4px] hover:bg-[#EAEAEA] cursor-pointer whitespace-nowrap">
                Edit
              </button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem icon={<ArrowUndo16Regular />} disabled={!canUndo} onClick={onUndo}>Undo (Ctrl+Z)</MenuItem>
                <MenuItem icon={<ArrowRedo16Regular />} disabled={!canRedo} onClick={onRedo}>Redo (Ctrl+Y)</MenuItem>
                <MenuItem icon={<AddSquare16Regular />} onClick={onAddState}>Add Normal State</MenuItem>
                <MenuItem icon={<Organization16Regular />} onClick={onAutoLayout}>Auto-Layout Statechart</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>

          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <button type="button" className="px-2.5 py-1 rounded-[4px] hover:bg-[#EAEAEA] cursor-pointer whitespace-nowrap">
                View
              </button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem icon={<Cube16Regular />} onClick={() => onChangeViewMode('canvas')}>Canvas Only</MenuItem>
                <MenuItem icon={<LayoutColumnTwo16Regular />} onClick={() => onChangeViewMode('split')}>Split View</MenuItem>
                <MenuItem icon={<Code16Regular />} onClick={() => onChangeViewMode('code')}>Code Only</MenuItem>
                <MenuItem icon={<LayoutRowTwo16Regular />} onClick={onToggleBottomPanel}>Toggle Bottom Panel</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>

          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <button type="button" className="px-2.5 py-1 rounded-[4px] hover:bg-[#EAEAEA] cursor-pointer whitespace-nowrap">
                Board
              </button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem icon={<DeveloperBoard16Regular />} onClick={onOpenPinDiagnostics}>Teensy 4.1 (i.MX RT1062 @ 600 MHz)</MenuItem>
                <MenuItem icon={<PlugConnected16Regular />} onClick={onConnectWebSerial}>Pair USB Port (WebSerial)</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>

          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <button type="button" className="px-2.5 py-1 rounded-[4px] hover:bg-[#EAEAEA] cursor-pointer whitespace-nowrap">
                Tools
              </button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem icon={<Sparkle16Regular />} onClick={onToggleAi}>AI FSM Assistant (Design / Flowchart / Audit)</MenuItem>
                <MenuItem icon={<CheckmarkCircle16Regular />} onClick={onVerify}>Run DRC & Pin Validation</MenuItem>
                <MenuItem icon={<Grid16Regular />} onClick={onOpenStateMatrix}>Open State Transition Matrix</MenuItem>
                <MenuItem icon={<Wrench16Regular />} onClick={onOpenPinDiagnostics}>Pin Diagnostics</MenuItem>
                <MenuItem icon={<Broom16Regular />} onClick={onClearLogs}>Clear Build & Serial Logs</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>

          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <button type="button" className="px-2.5 py-1 rounded-[4px] hover:bg-[#EAEAEA] cursor-pointer whitespace-nowrap">
                Help
              </button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem icon={<ShieldCheckmark16Regular />} onClick={onOpenPinDiagnostics}>Teensy 4.1 3.3V Pin Safety Reference</MenuItem>
                <MenuItem icon={<BookOpen16Regular />} onClick={onOpenStateMatrix}>FSM Determinism & DRC Rules</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>
        </nav>

        {/* Right: Command Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            size="small"
            appearance="subtle"
            icon={<Save16Regular />}
            onClick={onSaveProject}
            className="!text-[12px] !font-medium !text-[#323130] !h-[26px]"
          >
            Save
          </Button>
          <Tooltip
            content="AI FSM Assistant: Design from prompt/flowchart image, modify, and validate"
            relationship="label"
          >
            <Button
              size="small"
              appearance={aiOpen ? 'secondary' : 'subtle'}
              icon={<Sparkle16Regular />}
              onClick={onToggleAi}
              className={`!text-[12px] !font-medium !h-[26px] ${
                aiOpen
                  ? '!text-[#008272] !bg-[#E6F4F1] !border-[#008272]'
                  : '!text-[#006B5E] hover:!bg-[#E6F4F1]'
              }`}
            >
              AI Assistant
            </Button>
          </Tooltip>
          <Tooltip
            content={`Save or load versions (${versionsCount} saved)`}
            relationship="label"
          >
            <Button
              size="small"
              appearance="subtle"
              icon={<History16Regular />}
              onClick={onOpenVersions}
              className="!text-[12px] !font-medium !text-[#323130] !h-[26px]"
            >
              {versionsCount > 0 ? `Versions (${versionsCount})` : 'Versions'}
            </Button>
          </Tooltip>
          <Button
            size="small"
            appearance={isSimulating ? 'secondary' : 'subtle'}
            icon={isSimulating ? <Stop16Regular /> : <Play16Regular />}
            onClick={onToggleSimulate}
            className={`!text-[12px] !font-medium !h-[26px] ${
              isSimulating ? '!text-[#008272] !bg-[#E6F4F1] !border-[#008272]' : '!text-[#323130]'
            }`}
          >
            {isSimulating ? 'Stop Sim' : 'Simulate'}
          </Button>
          <Button
            size="small"
            appearance="subtle"
            icon={<Grid16Regular />}
            onClick={onOpenStateMatrix}
            className="!text-[12px] !font-medium !text-[#323130] !h-[26px]"
          >
            State Matrix
          </Button>
          <Tooltip content="Static checks / validation" relationship="label">
            <Button
              size="small"
              appearance="subtle"
              icon={<CheckmarkCircle16Regular />}
              onClick={onVerify}
              className="!text-[12px] !font-medium !text-[#323130] !h-[26px]"
            >
              Verify
            </Button>
          </Tooltip>

          <Menu positioning="below-end">
            <MenuTrigger disableButtonEnhancement>
              {(triggerProps) => (
                <MenuSplitGroup className="inline-flex items-stretch h-[26px] rounded-[4px] overflow-hidden bg-[#008272]">
                  <Button
                    size="small"
                    appearance="primary"
                    icon={<Flash16Regular />}
                    disabled={isBuilding || isFlashing}
                    onClick={() => onBuildAndFlash(true)}
                    className="!h-[26px] !text-[12px] !font-semibold !rounded-none !bg-[#008272] hover:!bg-[#006B5E] !text-white !border-0 !shadow-none !px-2.5 !m-0"
                  >
                    {isBuilding
                      ? 'Compiling...'
                      : isFlashing
                      ? 'Flashing...'
                      : 'Build & Flash'}
                  </Button>
                  <span className="w-[1px] self-stretch bg-white/25 shrink-0 pointer-events-none" />
                  <MenuButton
                    {...triggerProps}
                    size="small"
                    appearance="primary"
                    aria-label="More build options"
                    className="!h-[26px] !w-[24px] !min-w-[24px] !rounded-none !bg-[#008272] hover:!bg-[#006B5E] !text-white !border-0 !shadow-none !p-0 !m-0 !inline-flex !items-center !justify-center [&_.fui-MenuButton\_\_menuIcon]:!m-0 [&_.fui-MenuButton\_\_menuIcon]:!flex [&_.fui-MenuButton\_\_menuIcon]:!items-center [&_.fui-MenuButton\_\_menuIcon]:!justify-center"
                  />
                </MenuSplitGroup>
              )}
            </MenuTrigger>
            <MenuPopover className="!min-w-[144px]">
              <MenuList>
                <MenuItem icon={<Flash16Regular />} onClick={() => onBuildAndFlash(true)}>
                  Build &amp; Flash
                </MenuItem>
                <MenuItem icon={<Wrench16Regular />} onClick={() => onBuildAndFlash(false)}>
                  Build
                </MenuItem>
                <MenuItem icon={<ArrowUpload16Regular />} onClick={onFlashOnly}>
                  Flash
                </MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>
        </div>
      </div>
    </header>
  );
};
