import React, { useMemo, useState } from 'react';
import {
  ArrowRouting20Regular,
  ChevronDown16Regular,
  ChevronRight16Regular,
  Clock16Regular,
  Code16Regular,
  Cube16Regular,
  ErrorCircle16Regular,
  Flash16Regular,
  History16Regular,
  LayerRegular,
  PlugConnected16Regular,
  PulseRegular,
  RadioButton16Regular,
  Record16Regular,
  Search16Regular,
  Shield16Regular,
  Timer16Regular,
} from '@fluentui/react-icons';
import {
  FSM_BLOCK_CATALOG,
  type FsmBlockDefinition,
  type PaletteCategory,
} from '../data/fsmBlocks.ts';
import type { MemoryMetrics } from '../types/fsm.ts';

export type PaletteItem = FsmBlockDefinition;

function getBlockIcon(block: FsmBlockDefinition): React.ReactNode {
  if (block.category === 'states') {
    switch (block.nodeType) {
      case 'entry':
        return <Record16Regular className="text-[#424242]" />;
      case 'normal':
        return <RadioButton16Regular className="text-[#008272]" />;
      case 'composite':
        return <LayerRegular className="w-4 h-4 text-[#424242]" />;
      case 'isr':
        return <Flash16Regular className="text-[#C87D0A]" />;
      case 'fault':
        return <ErrorCircle16Regular className="text-[#D13438]" />;
      case 'history':
        return <History16Regular className="text-[#424242]" />;
      case 'junction':
        return <ArrowRouting20Regular className="w-4 h-4 text-[#008272]" />;
    }
  }
  if (block.category === 'patterns') {
    switch (block.patternId) {
      case 'debounce':
        return <PlugConnected16Regular className="text-[#424242]" />;
      case 'retry':
        return <Timer16Regular className="text-[#424242]" />;
      case 'dma_pingpong':
        return <Cube16Regular className="text-[#424242]" />;
      case 'fault_interlock':
        return <Shield16Regular className="text-[#D13438]" />;
      case 'interval_timer':
        return <Clock16Regular className="text-[#C87D0A]" />;
    }
  }
  if (block.category === 'peripherals') {
    if (block.id.includes('adc') || block.id.includes('pwm')) {
      return <PulseRegular className="w-4 h-4 text-[#008272]" />;
    }
    if (block.id.includes('wdt')) {
      return <Shield16Regular className="text-[#C87D0A]" />;
    }
    return <Cube16Regular className="text-[#008272]" />;
  }
  if (block.category === 'triggers') {
    if (block.id === 'trg_timer' || block.id === 'trg_pit') {
      return <Clock16Regular className="text-[#424242]" />;
    }
    if (block.id === 'trg_fault') {
      return <ErrorCircle16Regular className="text-[#D13438]" />;
    }
    if (block.id === 'trg_can') {
      return <Code16Regular className="text-[#424242]" />;
    }
    return <PulseRegular className="w-4 h-4 text-[#424242]" />;
  }
  return <Cube16Regular className="text-[#424242]" />;
}

interface LeftSidebarProps {
  metrics: MemoryMetrics;
  onInsertPaletteItem: (item: PaletteItem) => void;
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  metrics,
  onInsertPaletteItem,
}) => {
  const [search, setSearch] = useState('');
  const [activeId, setActiveId] = useState<string>('st_normal');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return FSM_BLOCK_CATALOG;
    return FSM_BLOCK_CATALOG.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.peripheralTemplate?.subtitle.toLowerCase().includes(q)
    );
  }, [search]);

  const toggleSection = (key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleDragStart = (e: React.DragEvent, item: PaletteItem) => {
    e.dataTransfer.setData('application/fsm-palette', JSON.stringify(item));
    e.dataTransfer.effectAllowed = 'copy';
  };

  const renderSection = (key: PaletteCategory, title: string) => {
    const items = filtered.filter((i) => i.category === key);
    if (items.length === 0 && search.trim()) return null;
    const isOpen = !collapsed[key];

    return (
      <div className="mb-2">
        <button
          type="button"
          onClick={() => toggleSection(key)}
          className="w-full flex items-center justify-between px-3 py-1 text-[11.5px] font-semibold text-[#616161] hover:text-[#242424] cursor-pointer"
        >
          <span>{title}</span>
          {isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
        </button>
        {isOpen && (
          <div className="mt-0.5 space-y-0.5 px-1.5">
            {items.map((item) => {
              const isSelected = activeId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  draggable
                  onDragStart={(e) => handleDragStart(e, item)}
                  onClick={() => {
                    setActiveId(item.id);
                    onInsertPaletteItem(item);
                  }}
                  title={
                    item.peripheralTemplate
                      ? `${item.peripheralTemplate.subtitle} — Drag onto canvas or click to add`
                      : 'Drag onto canvas or click to add'
                  }
                  className={`w-full h-[30px] px-2.5 rounded-[4px] flex items-center gap-2.5 text-[12px] text-left transition-colors cursor-grab active:cursor-grabbing ${
                    isSelected
                      ? 'bg-[#E6F4F1] text-[#008272] font-medium border border-[#B2DFD8]'
                      : 'text-[#242424] hover:bg-[#EFEFEF] border border-transparent'
                  }`}
                >
                  <span className="shrink-0 flex items-center">
                    {getBlockIcon(item)}
                  </span>
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      className="w-[260px] shrink-0 h-full flex flex-col border-r select-none"
      style={{ backgroundColor: '#FAFAFA', borderColor: '#E1DFDD' }}
    >
      {/* Top Panel Title + Search */}
      <div className="px-3 pt-2.5 pb-2 border-b border-[#E1DFDD]">
        <h2 className="text-[13.5px] font-semibold text-[#242424] leading-tight">
          State Elements &amp; Hardware Resources
        </h2>
        <p className="text-[11px] font-semibold text-[#616161] mt-1.5 mb-1.5">
          FSM &amp; Teensy 4.1 Blocks
        </p>
        <div className="relative">
          <Search16Regular className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#616161]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter states, CAN, I2C, ADC..."
            aria-label="Filter FSM elements"
            className="w-full h-[28px] pl-8 pr-2.5 text-[12px] bg-white border border-[#D1D1D1] rounded-[4px] text-[#242424] placeholder-[#8A8886] focus:outline-none focus:border-[#008272]"
          />
        </div>
      </div>

      {/* Scrollable Palette Categories */}
      <div className="flex-1 overflow-y-auto py-2">
        {renderSection('states', 'FSM States & Control')}
        {renderSection('peripherals', 'Teensy 4.1 Peripherals')}
        {renderSection('patterns', 'Templates & Patterns')}
        {renderSection('triggers', 'Event Triggers')}
      </div>

      {/* Fixed Bottom Section: Hardware Resources (Teensy 4.1) */}
      <div className="shrink-0 px-3 py-2.5 border-t border-[#E1DFDD] bg-[#F5F5F5]">
        <h3 className="text-[12px] font-semibold text-[#242424] mb-2">
          Hardware Resources (Teensy 4.1)
        </h3>
        <div className="grid grid-cols-3 gap-x-2 gap-y-2 text-[11px]">
          <div>
            <div className="text-[#616161] truncate">Pins Allocated:</div>
            <div className="font-semibold text-[#242424] font-mono-code">
              {metrics.pinsAllocated} / {metrics.pinsTotal}
            </div>
          </div>
          <div>
            <div className="text-[#616161] truncate">Hardware Timers:</div>
            <div className="font-semibold text-[#242424] font-mono-code">
              {metrics.timersUsed} / {metrics.timersTotal}
            </div>
          </div>
          <div>
            <div className="text-[#616161] truncate">DMA Channels:</div>
            <div className="font-semibold text-[#242424] font-mono-code">
              {metrics.dmaChannelsUsed} / {metrics.dmaChannelsTotal}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-4 gap-x-1.5 gap-y-1 mt-2 pt-2 border-t border-[#E1DFDD] text-[10.5px]">
          <div>
            <div className="text-[#616161] truncate">ITCM:</div>
            <div className="font-semibold text-[#242424] font-mono-code">
              {(metrics.itcmBytes / 1024).toFixed(1)} KB
            </div>
          </div>
          <div>
            <div className="text-[#616161] truncate">DTCM:</div>
            <div className="font-semibold text-[#242424] font-mono-code">
              {(metrics.dtcmBytes / 1024).toFixed(1)} KB
            </div>
          </div>
          <div>
            <div className="text-[#616161] truncate">DMAMEM:</div>
            <div className="font-semibold text-[#242424] font-mono-code">
              {(metrics.dmamemBytes / 1024).toFixed(1)} KB
            </div>
          </div>
          <div>
            <div className="text-[#616161] truncate">CPU Clock:</div>
            <div className="font-semibold text-[#242424] font-mono-code">
              {metrics.cpuClockMhz} MHz
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
};
