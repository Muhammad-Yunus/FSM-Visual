import { findPinSpec } from '../data/teensy41Pins.ts';
import type {
  CodeLineMeta,
  FsmProject,
  FsmStateNode,
  GeneratedCodeBundle,
  MemoryMetrics,
  PinAssignment,
} from '../types/fsm.ts';

function sanitizeIdent(name: string): string {
  return name.replace(/[^A-Za-z0-9_]/g, '_') || 'STATE_UNNAMED';
}

function indentLines(block: string, spaces: number, fallbackComment: string): string[] {
  const pad = ' '.repeat(spaces);
  const trimmed = block.trim();
  if (!trimmed) {
    return [`${pad}// ${fallbackComment}`];
  }
  return trimmed.split('\n').map((line) => `${pad}${line.trim()}`);
}

const KNOWN_BUILTINS = new Set([
  'sys_ready',
  'dma_complete',
  'buffer_ready',
  'process_complete',
  'fault_flag',
  'poll_interval',
  'sampleIndex',
  'stateTimer',
  'retry_count',
  'gpio_edge_flag',
  'adc_raw_value',
  'pwm_duty',
  'i2c_rx_byte',
  'spi_rx_byte',
  'uart_rx_byte',
  'packet_ready',
  'can_rx_ready',
  'pit_tick_flag',
  'pit_tick_count',
  'ping_active',
  'sd_logged',
  'fs_ready',
  'qdec_pos',
  'event_ready',
  'true',
  'false',
  'HIGH',
  'LOW',
  'OUTPUT',
  'INPUT',
  'INPUT_PULLUP',
  'INPUT_PULLDOWN',
  'RISING',
  'FALLING',
  'CHANGE',
  'MSBFIRST',
  'LSBFIRST',
  'SPI_MODE0',
  'FILE_WRITE',
  'FILE_READ',
  'Wire',
  'Wire1',
  'Wire2',
  'SPI',
  'SPI1',
  'Serial',
  'Serial1',
  'Serial2',
  'Serial3',
  'Serial4',
  'Serial5',
  'Serial6',
  'Serial7',
  'Serial8',
  'SD',
  'BUILTIN_SDCARD',
  'Can0',
  'canRxMsg',
  'enc1',
  'myfs',
  'pitTimer',
  'currentState',
  'lastHistoryState',
  'dma_sample_ring',
  'WDOG1_WSR',
  'WDOG1_WCR',
  'SCB_AIRCR',
  'IRQ_GPIO6789',
  'SPISettings',
  'File',
  'f',
  'cfg',
]);

const CPP_KEYWORDS = new Set([
  'if',
  'else',
  'switch',
  'case',
  'default',
  'break',
  'continue',
  'for',
  'while',
  'do',
  'return',
  'sizeof',
  'nullptr',
  'NULL',
  'and',
  'or',
  'not',
  'xor',
  'bitand',
  'bitor',
  'compl',
  'true',
  'false',
  'void',
  'bool',
  'char',
  'short',
  'int',
  'long',
  'float',
  'double',
  'unsigned',
  'signed',
  'const',
  'volatile',
  'static',
  'inline',
  'extern',
  'constexpr',
  'auto',
  'struct',
  'class',
  'enum',
  'namespace',
  'static_cast',
  'const_cast',
  'reinterpret_cast',
  'dynamic_cast',
  'uint8_t',
  'uint16_t',
  'uint32_t',
  'uint64_t',
  'int8_t',
  'int16_t',
  'int32_t',
  'int64_t',
  'size_t',
]);

function isExcludedIdent(id: string, stateNames: Set<string>, pinDefines: Set<string>): boolean {
  if (!id || id.length < 2) return true;
  if (/^\d/.test(id)) return true;
  if (/^(UL|LU|LL|ULL|U|L|F|f)$/.test(id)) return true;
  if (KNOWN_BUILTINS.has(id) || CPP_KEYWORDS.has(id)) return true;
  if (stateNames.has(id) || pinDefines.has(id)) return true;
  if (id.startsWith('PIN_') || id.startsWith('STATE_') || id.startsWith('FSM_') || id.startsWith('WDOG')) {
    return true;
  }
  return false;
}

function discoverExtraVariables(
  project: FsmProject,
  states: FsmStateNode[],
  pinDefines: Set<string>
): string[] {
  const extras = new Set<string>();
  const stateNames = new Set(states.map((s) => sanitizeIdent(s.name)));

  // 1. Scan transition guard expressions (skip string literals, member access, and function calls)
  for (const tr of project.transitions) {
    const cleaned = tr.guard
      .replace(/\/\/[^\n]*/g, ' ')
      .replace(/"(?:\\.|[^"\\])*"/g, ' ')
      .replace(/'(?:\\.|[^'\\])*'/g, ' ');
    const regex = /(?<![.\w>])([A-Za-z_][A-Za-z0-9_]*)\b(?!\s*\()/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(cleaned)) !== null) {
      const id = m[1];
      if (!isExcludedIdent(id, stateNames, pinDefines)) {
        extras.add(id);
      }
    }
  }

  // 2. Scan action blocks (onEntry / onDuring / onExit) for standalone assigned custom variables
  //    Skip lines declaring types explicitly (e.g. "File f = ...", "uint16_t x = ...")
  for (const s of states) {
    const actionText = `${s.onEntry}\n${s.onDuring}\n${s.onExit}`;
    for (const rawLine of actionText.split('\n')) {
      const line = rawLine.replace(/\/\/.*$/, '').trim();
      if (!line) continue;
      const assignMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(?:\+|-|\*|\/)?=\s*/);
      if (assignMatch) {
        const id = assignMatch[1];
        if (!isExcludedIdent(id, stateNames, pinDefines)) {
          extras.add(id);
        }
      }
      const incMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(?:\+\+|--)\s*;$/);
      if (incMatch) {
        const id = incMatch[1];
        if (!isExcludedIdent(id, stateNames, pinDefines)) {
          extras.add(id);
        }
      }
    }
  }

  return Array.from(extras);
}

function getNumericPin(pin: PinAssignment): number | null {
  const raw = pin.pinNumber.split('/')[0].trim();
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

function resolveCanBus(pins: PinAssignment[]): 'CAN1' | 'CAN2' | 'CAN3' {
  const canNums = pins
    .filter((p) => p.category === 'can' || p.mode.toLowerCase().includes('can'))
    .map(getNumericPin)
    .filter((n): n is number => n !== null);
  if (canNums.some((n) => n === 30 || n === 31)) return 'CAN3';
  if (canNums.some((n) => n === 0 || n === 1)) return 'CAN2';
  return 'CAN1';
}

function resolveQdecPins(pins: PinAssignment[]): [number, number] {
  const qdecPins = pins
    .filter((p) => p.category === 'qdec' || p.mode.toLowerCase().includes('quad'))
    .sort((a, b) => {
      const aIsA = /\bA\b|CH1 A|PHASE A/i.test(`${a.mode} ${a.func} ${a.name}`);
      const bIsA = /\bA\b|CH1 A|PHASE A/i.test(`${b.mode} ${b.func} ${b.name}`);
      if (aIsA && !bIsA) return -1;
      if (!aIsA && bIsA) return 1;
      return 0;
    })
    .map(getNumericPin)
    .filter((n): n is number => n !== null);
  return [qdecPins[0] ?? 2, qdecPins[1] ?? 3];
}

function resolveUartBus(pins: PinAssignment[]): string | null {
  for (const p of pins) {
    if (p.category === 'uart' || /\b(uart|serial)\b/i.test(p.mode)) {
      const spec = findPinSpec(p.pinNumber);
      if (spec?.uartBus?.bus) return spec.uartBus.bus;
    }
  }
  return null;
}

function resolveI2cBus(pins: PinAssignment[]): 'Wire' | 'Wire1' | 'Wire2' {
  for (const p of pins) {
    if (p.category === 'i2c' || /\b(i2c|sda|scl)\b/i.test(p.mode)) {
      const spec = findPinSpec(p.pinNumber);
      if (spec?.i2cBus?.bus) return spec.i2cBus.bus;
    }
  }
  return 'Wire';
}

function resolveIsrAttachPin(project: FsmProject, isrNode: FsmStateNode): PinAssignment | undefined {
  const direct = project.pins.find(
    (p) => p.stateId === isrNode.id && getNumericPin(p) !== null
  );
  if (direct) return direct;
  return project.pins.find(
    (p) =>
      getNumericPin(p) !== null &&
      /\b(int|interrupt|edge|btn|input|in)\b/i.test(`${p.mode} ${p.func} ${p.name}`) &&
      p.category === 'digital'
  );
}

function resolveIsrEdgeMode(pin: PinAssignment): 'RISING' | 'FALLING' | 'CHANGE' {
  const text = `${pin.mode} ${pin.func} ${pin.name}`.toLowerCase();
  if (text.includes('falling') || text.includes('pullup')) return 'FALLING';
  if (text.includes('change') || text.includes('both')) return 'CHANGE';
  return 'RISING';
}

function resolvePinMode(pin: PinAssignment): 'OUTPUT' | 'INPUT' | 'INPUT_PULLUP' | 'INPUT_PULLDOWN' | null {
  const modeLower = pin.mode.toLowerCase();
  const cat = pin.category;

  // Bus peripherals whose hardware library owns the pin mux (except SPI CS)
  if (cat === 'i2c' || cat === 'uart' || cat === 'can' || cat === 'qdec' || cat === 'sdio') {
    return null;
  }
  if (cat === 'spi') {
    return /\bcs\b|chip\s*select/i.test(`${pin.mode} ${pin.name} ${pin.func}`)
      ? 'OUTPUT'
      : null;
  }
  if (cat === 'pwm') {
    return 'OUTPUT';
  }
  if (cat === 'analog') {
    return 'INPUT';
  }

  // Digital or generic pin classification without loose substring matching on 'in'
  if (/\bpullup\b/i.test(modeLower)) return 'INPUT_PULLUP';
  if (/\bpulldown\b/i.test(modeLower)) return 'INPUT_PULLDOWN';
  if (/\b(digital\s*out|output|out)\b/i.test(modeLower)) return 'OUTPUT';
  if (/\b(digital\s*in|input|interrupt|edge|adc|analog)\b/i.test(modeLower)) return 'INPUT';
  return null;
}

function toNvicPriority(interruptPriority: number): number {
  const clamped = Math.max(0, Math.min(15, Math.round(interruptPriority)));
  return clamped * 16; // Teensy 4.1 / ARM Cortex-M7 uses top 4 bits (0=highest, 240=lowest)
}

function isHistoryEligibleState(node: FsmStateNode): boolean {
  return (
    node.type === 'normal' ||
    node.type === 'composite' ||
    node.type === 'isr'
  );
}

export function generateTeensyCode(project: FsmProject): GeneratedCodeBundle {
  const states = project.nodes.filter((n) => n.type !== 'entry');
  const entryNode = project.nodes.find((n) => n.type === 'entry');
  const entryEdge = entryNode
    ? project.transitions.find((t) => t.source === entryNode.id)
    : undefined;
  const initialState =
    states.find((s) => s.id === entryEdge?.target) ?? states[0];

  const allCode = states
    .map((s) => `${s.onEntry}\n${s.onDuring}\n${s.onExit}`)
    .join('\n');

  const pinDefines = new Set(
    project.pins.map((p) => `PIN_${sanitizeIdent(p.name.toUpperCase())}`)
  );

  const hasI2c =
    project.pins.some((p) => p.category === 'i2c' || /\bi2c\b/i.test(p.mode)) ||
    /\bWire[12]?\./.test(allCode);
  const hasSpi =
    project.pins.some((p) => p.category === 'spi' || /\bspi\b/i.test(p.mode)) ||
    /\bSPI1?\./.test(allCode);
  const hasSdio =
    project.pins.some((p) => p.category === 'sdio' || /\bsdio\b/i.test(p.mode)) ||
    allCode.includes('SD.');
  const hasCan =
    project.pins.some((p) => p.category === 'can' || /\bcan\b/i.test(p.mode)) ||
    states.some((s) => s.peripheralTag === 'FLEXCAN') ||
    allCode.includes('Can0.');
  const hasQdec =
    project.pins.some((p) => p.category === 'qdec' || /\bquad/i.test(p.mode)) ||
    states.some((s) => s.peripheralTag === 'QUAD_ENC') ||
    allCode.includes('enc1.');
  const hasLittleFs =
    states.some((s) => s.peripheralTag === 'LITTLEFS') ||
    allCode.includes('myfs.');
  const hasIntervalTimer =
    states.some((s) => s.peripheralTag === 'INTERVAL_TIMER') ||
    allCode.includes('pit_tick');
  const hasDma =
    states.some((s) => s.dmaEnabled) || allCode.includes('dma_sample_ring');
  const hasHistory = states.some((s) => s.type === 'history');
  const hasHardwareWdt = states.some(
    (s) =>
      s.watchdogBound !== 'WDT_OFF' &&
      (s.timeoutFallbackEnabled || s.peripheralTag === 'WDOG1')
  );
  const isrStates = states.filter((s) => s.type === 'isr');
  const canBus = resolveCanBus(project.pins);
  const [qdecA, qdecB] = resolveQdecPins(project.pins);
  const mappedUartBus = resolveUartBus(project.pins);
  const mappedI2cBus = resolveI2cBus(project.pins);
  const extraVars = discoverExtraVariables(project, states, pinDefines);

  const lines: Array<{ text: string; locked: boolean; stateId?: string }> = [];
  const stateLineRanges: Record<string, { start: number; end: number }> = {};

  const push = (text: string, locked: boolean, stateId?: string) => {
    lines.push({ text, locked, stateId });
  };

  push(`// Generated by FSM Visual for Teensy 4.1 (i.MX RT1062 @ 600 MHz)`, false);
  push(`#include <Arduino.h>`, true);
  if (hasI2c) push(`#include <Wire.h>`, true);
  if (hasSpi) push(`#include <SPI.h>`, true);
  if (hasSdio) push(`#include <SD.h>`, true);
  if (hasCan) push(`#include <FlexCAN_T4.h>`, true);
  if (hasQdec) push(`#include <QuadEncoder.h>`, true);
  if (hasLittleFs) push(`#include <LittleFS.h>`, true);
  push(`#include "pin_config.h"`, true);
  push(``, false);

  push(`enum class FSM_State : uint8_t {`, true);
  for (let i = 0; i < states.length; i++) {
    const s = states[i];
    const comma = i < states.length - 1 ? ',' : '';
    push(`    ${sanitizeIdent(s.name)} = ${s.hexId}${comma}`, true, s.id);
  }
  push(`};`, true);
  push(``, false);

  // Per-state NVIC priority constants (reflecting Inspector Interrupt Priority slider 0..15)
  push(`// Hardware NVIC Priorities (mapped 0..15 -> ARM Cortex-M7 0..240)`, true);
  for (const s of states) {
    const ident = sanitizeIdent(s.name);
    push(
      `constexpr uint8_t PRIORITY_${ident} = ${toNvicPriority(s.interruptPriority)}; // level ${s.interruptPriority}`,
      true,
      s.id
    );
  }
  push(``, false);

  const initialIdent = sanitizeIdent(initialState?.name ?? 'STATE_INIT');
  push(`volatile FSM_State currentState = FSM_State::${initialIdent};`, true);
  if (hasHistory) {
    push(`volatile FSM_State lastHistoryState = FSM_State::${initialIdent};`, true);
  }
  push(`elapsedMicros stateTimer;`, true);
  push(`volatile bool sys_ready = true;`, false);
  push(`volatile bool dma_complete = false;`, false);
  push(`volatile bool buffer_ready = true;`, false);
  push(`volatile bool process_complete = false;`, false);
  push(`volatile uint8_t fault_flag = 0;`, false);
  push(`volatile uint32_t poll_interval = 0;`, false);
  push(`volatile uint32_t sampleIndex = 0;`, false);
  push(`volatile uint16_t retry_count = 0;`, false);
  push(`volatile bool gpio_edge_flag = false;`, false);
  push(`volatile uint16_t adc_raw_value = 0;`, false);
  push(`volatile uint16_t pwm_duty = 2048;`, false);
  push(`volatile uint8_t i2c_rx_byte = 0;`, false);
  push(`volatile uint8_t spi_rx_byte = 0;`, false);
  push(`volatile uint8_t uart_rx_byte = 0;`, false);
  push(`volatile bool packet_ready = false;`, false);
  push(`volatile bool can_rx_ready = false;`, false);
  push(`volatile bool pit_tick_flag = false;`, false);
  push(`volatile uint32_t pit_tick_count = 0;`, false);
  push(`volatile bool ping_active = false;`, false);
  push(`volatile bool sd_logged = false;`, false);
  push(`volatile bool fs_ready = false;`, false);
  push(`volatile int32_t qdec_pos = 0;`, false);
  for (const v of extraVars) {
    push(`volatile uint32_t ${v} = 0;`, false);
  }
  push(``, false);

  if (hasDma) {
    push(
      `DMAMEM __attribute__((aligned(32))) static uint16_t dma_sample_ring[1024];`,
      true
    );
  }
  if (hasCan) {
    push(`FlexCAN_T4<${canBus}, RX_SIZE_256, TX_SIZE_16> Can0;`, true);
    push(`CAN_message_t canRxMsg;`, true);
  }
  if (hasQdec) {
    push(`QuadEncoder enc1(1, ${qdecA}, ${qdecB});`, true);
  }
  if (hasLittleFs) {
    push(`LittleFS_Program myfs;`, true);
  }
  if (hasIntervalTimer) {
    push(`IntervalTimer pitTimer;`, true);
  }
  if (hasI2c || mappedUartBus) {
    push(`// Active bus mapping derived from Board Pin Mapping:`, false);
    if (hasI2c) push(`//   I2C bus: ${mappedI2cBus}`, false);
    if (mappedUartBus) push(`//   UART bus: ${mappedUartBus}`, false);
  }
  push(``, false);

  if (hasHardwareWdt) {
    push(`inline void kickHardwareWdt() {`, true);
    push(`    if (WDOG1_WCR & 0x0004U) { // Service WDOG1 only when enabled`, true);
    push(`        WDOG1_WSR = 0x5555;`, true);
    push(`        WDOG1_WSR = 0xAAAA;`, true);
    push(`    }`, true);
    push(`}`, true);
    push(``, false);
  }

  push(`void transitionTo(FSM_State nextState);`, true);
  for (const s of states) {
    const ident = sanitizeIdent(s.name);
    push(`void onEnter_${ident}();`, true, s.id);
    push(`void onDuring_${ident}();`, true, s.id);
    push(`void onExit_${ident}();`, true, s.id);
  }
  push(``, false);

  // Real FASTRUN ITCM ISR handlers for ISR / Interrupt States
  for (const isrNode of isrStates) {
    const ident = sanitizeIdent(isrNode.name);
    push(`FASTRUN void isr_${ident}() {`, true, isrNode.id);
    if (isrNode.peripheralTag === 'INTERVAL_TIMER') {
      push(`    pit_tick_flag = true;`, false, isrNode.id);
      push(`    pit_tick_count++;`, false, isrNode.id);
    } else {
      push(`    gpio_edge_flag = true;`, false, isrNode.id);
    }
    push(`}`, true, isrNode.id);
    push(``, false);
  }

  for (const s of states) {
    const ident = sanitizeIdent(s.name);
    const isGpioIsr = s.type === 'isr' && s.peripheralTag !== 'INTERVAL_TIMER';
    const isrPin = isGpioIsr ? resolveIsrAttachPin(project, s) : undefined;
    const isrPinDefine = isrPin
      ? `PIN_${sanitizeIdent(isrPin.name.toUpperCase())}`
      : undefined;

    push(`void onEnter_${ident}() {`, true, s.id);
    if (s.type === 'history' && hasHistory) {
      push(`    // History restore handled on transition dispatch`, false, s.id);
    }
    if (s.peripheralTag === 'INTERVAL_TIMER') {
      push(`    pitTimer.priority(PRIORITY_${ident});`, true, s.id);
      push(`    pitTimer.begin(isr_${ident}, 1000);`, false, s.id);
    } else if (isGpioIsr && isrPin && isrPinDefine) {
      const edgeMode = resolveIsrEdgeMode(isrPin);
      push(`    NVIC_SET_PRIORITY(IRQ_GPIO6789, PRIORITY_${ident});`, true, s.id);
      push(
        `    attachInterrupt(digitalPinToInterrupt(${isrPinDefine}), isr_${ident}, ${edgeMode});`,
        true,
        s.id
      );
    } else if (isGpioIsr) {
      push(`    NVIC_SET_PRIORITY(IRQ_GPIO6789, PRIORITY_${ident});`, true, s.id);
      push(
        `    // Bind a numeric digital pin to ${ident} in Board Pin Mapping to emit attachInterrupt()`,
        false,
        s.id
      );
    }
    const adaptedEntry = mappedUartBus
      ? s.onEntry.replace(/\bSerial1\b/g, mappedUartBus)
      : s.onEntry;
    const finalEntry =
      hasI2c && mappedI2cBus !== 'Wire'
        ? adaptedEntry.replace(/\bWire\b/g, mappedI2cBus)
        : adaptedEntry;
    for (const l of indentLines(finalEntry, 4, 'no entry actions')) {
      push(l, false, s.id);
    }
    push(`}`, true, s.id);

    push(`void onDuring_${ident}() {`, true, s.id);
    const adaptedDuring = mappedUartBus
      ? s.onDuring.replace(/\bSerial1\b/g, mappedUartBus)
      : s.onDuring;
    const finalDuring =
      hasI2c && mappedI2cBus !== 'Wire'
        ? adaptedDuring.replace(/\bWire\b/g, mappedI2cBus)
        : adaptedDuring;
    for (const l of indentLines(finalDuring, 4, 'no during actions')) {
      push(l, false, s.id);
    }
    push(`}`, true, s.id);

    push(`void onExit_${ident}() {`, true, s.id);
    if (s.peripheralTag === 'INTERVAL_TIMER') {
      push(`    pitTimer.end();`, false, s.id);
    } else if (isGpioIsr && isrPinDefine) {
      push(
        `    detachInterrupt(digitalPinToInterrupt(${isrPinDefine}));`,
        true,
        s.id
      );
    }
    const adaptedExit = mappedUartBus
      ? s.onExit.replace(/\bSerial1\b/g, mappedUartBus)
      : s.onExit;
    const finalExit =
      hasI2c && mappedI2cBus !== 'Wire'
        ? adaptedExit.replace(/\bWire\b/g, mappedI2cBus)
        : adaptedExit;
    for (const l of indentLines(finalExit, 4, 'no exit actions')) {
      push(l, false, s.id);
    }
    push(`}`, true, s.id);
    push(``, false);
  }

  push(`void transitionTo(FSM_State nextState) {`, true);
  push(`    if (nextState == currentState) return;`, true);
  if (hasHistory) {
    const eligible = states.filter(isHistoryEligibleState);
    if (eligible.length > 0) {
      push(`    switch (currentState) {`, true);
      for (const st of eligible) {
        push(`        case FSM_State::${sanitizeIdent(st.name)}:`, true, st.id);
      }
      push(`            lastHistoryState = currentState;`, true);
      push(`            break;`, true);
      push(`        default: break;`, true);
      push(`    }`, true);
    }
  }
  push(`    switch (currentState) {`, true);
  for (const s of states) {
    const ident = sanitizeIdent(s.name);
    push(`        case FSM_State::${ident}: onExit_${ident}(); break;`, true, s.id);
  }
  push(`    }`, true);
  push(`    currentState = nextState;`, true);
  push(`    stateTimer = 0;`, true);
  push(`    switch (currentState) {`, true);
  for (const s of states) {
    const ident = sanitizeIdent(s.name);
    push(`        case FSM_State::${ident}: onEnter_${ident}(); break;`, true, s.id);
  }
  push(`    }`, true);
  push(`}`, true);
  push(``, false);

  push(`void initFSM() {`, true);
  push(`    onEnter_${initialIdent}();`, true);
  push(`}`, true);
  push(``, false);

  push(`void updateFSM() {`, true);
  push(`    switch (currentState) {`, true);
  for (const s of states) {
    const ident = sanitizeIdent(s.name);
    const caseStart = lines.length + 1;
    push(`        case FSM_State::${ident}: {`, true, s.id);

    if (hasHardwareWdt && s.watchdogBound !== 'WDT_OFF') {
      push(`            kickHardwareWdt();`, true, s.id);
    }

    if (s.type === 'history' && hasHistory) {
      push(`            transitionTo(lastHistoryState);`, true, s.id);
      push(`            break;`, true, s.id);
      push(`        }`, true, s.id);
      stateLineRanges[s.id] = { start: caseStart, end: lines.length };
      continue;
    }

    if (s.type === 'composite' && s.internalEntryTargetId) {
      const subTarget = states.find((n) => n.id === s.internalEntryTargetId);
      if (subTarget) {
        push(`            onDuring_${ident}();`, true, s.id);
        push(
          `            transitionTo(FSM_State::${sanitizeIdent(subTarget.name)});`,
          true,
          s.id
        );
        push(`            break;`, true, s.id);
        push(`        }`, true, s.id);
        stateLineRanges[s.id] = { start: caseStart, end: lines.length };
        continue;
      }
    }

    if (s.type !== 'junction') {
      push(`            onDuring_${ident}();`, true, s.id);
    }

    const outgoing = project.transitions
      .filter((t) => t.source === s.id)
      .sort((a, b) => a.priority - b.priority);

    for (const tr of outgoing) {
      const targetNode: FsmStateNode | undefined = states.find(
        (n) => n.id === tr.target
      );
      if (!targetNode) continue;
      const targetIdent = sanitizeIdent(targetNode.name);
      const guardExpr = tr.guard.trim() || 'true';
      if (tr.target === s.id) {
        push(`            if (${guardExpr}) {`, false, s.id);
        let resetEmitted = false;
        if (/\bpoll_interval\b/.test(guardExpr)) {
          push(`                poll_interval = 0;`, false, s.id);
          resetEmitted = true;
        }
        if (/\bstateTimer\b/.test(guardExpr)) {
          push(`                stateTimer = 0;`, false, s.id);
          resetEmitted = true;
        }
        if (!resetEmitted) {
          push(`                // self-loop guard satisfied`, false, s.id);
        }
        push(`            }`, false, s.id);
      } else {
        push(`            if (${guardExpr}) {`, false, s.id);
        push(
          `                transitionTo(FSM_State::${targetIdent});`,
          true,
          s.id
        );
        push(`                break;`, true, s.id);
        push(`            }`, false, s.id);
      }
    }

    if (
      s.timeoutFallbackEnabled &&
      s.timeoutFallbackMs > 0 &&
      s.watchdogBound !== 'WDT_OFF'
    ) {
      const fallbackNode =
        states.find((n) => n.name === project.globalWatchdogTarget) ??
        states.find((n) => n.type === 'fault');
      if (fallbackNode && fallbackNode.id !== s.id) {
        const fallbackIdent = sanitizeIdent(fallbackNode.name);
        push(
          `            if (stateTimer >= ${s.timeoutFallbackMs * 1000}UL) {`,
          false,
          s.id
        );
        push(
          `                transitionTo(FSM_State::${fallbackIdent});`,
          true,
          s.id
        );
        push(`            }`, false, s.id);
      }
    }

    push(`            break;`, true, s.id);
    push(`        }`, true, s.id);
    const caseEnd = lines.length;
    stateLineRanges[s.id] = { start: caseStart, end: caseEnd };
  }
  push(`    }`, true);
  push(`}`, true);

  const numberedLines: CodeLineMeta[] = lines.map((item, idx) => ({
    lineNumber: idx + 1,
    text: item.text,
    locked: item.locked,
    stateId: item.stateId,
  }));

  const cpp = numberedLines.map((l) => l.text).join('\n') + '\n';

  // Generate pin_config.h
  const pinLines: string[] = [
    `// Generated by FSM Visual — Teensy 4.1 Pin Configuration`,
    `// WARNING: Teensy 4.1 I/O pins are strictly 3.3V tolerant ONLY.`,
    `#pragma once`,
    `#include <Arduino.h>`,
    ``,
  ];
  for (const p of project.pins) {
    const defName = `PIN_${sanitizeIdent(p.name.toUpperCase())}`;
    const rawNum = p.pinNumber.split('/')[0].trim();
    if (/^\d+$/.test(rawNum)) {
      pinLines.push(`#ifndef ${defName}`);
      pinLines.push(
        `constexpr uint8_t ${defName} = ${rawNum}; // ${p.func} (${p.mode})`
      );
      pinLines.push(`#endif`);
    } else {
      pinLines.push(`// ${defName}: ${p.pinNumber} — ${p.func} (${p.mode})`);
    }
  }
  pinLines.push(``);
  pinLines.push(`inline void initBoardPins() {`);
  for (const p of project.pins) {
    const defName = `PIN_${sanitizeIdent(p.name.toUpperCase())}`;
    const rawNum = p.pinNumber.split('/')[0].trim();
    if (!/^\d+$/.test(rawNum)) continue;
    const modeConst = resolvePinMode(p);
    if (modeConst) {
      pinLines.push(`    pinMode(${defName}, ${modeConst});`);
    } else {
      pinLines.push(`    // ${defName} (${p.mode}): mux managed by peripheral driver`);
    }
  }
  pinLines.push(`}`);
  pinLines.push(``);

  const serialBoolFlags = [
    'sys_ready',
    'dma_complete',
    'buffer_ready',
    'process_complete',
    'gpio_edge_flag',
    'can_rx_ready',
    'packet_ready',
    'pit_tick_flag',
  ];

  const inoLines: string[] = [
    `// ${project.name} — Teensy 4.1 (i.MX RT1062 @ 600 MHz)`,
    `#include <Arduino.h>`,
    `#include "pin_config.h"`,
    ``,
    ...serialBoolFlags.map((f) => `extern volatile bool ${f};`),
    `extern volatile uint8_t fault_flag;`,
    `extern volatile uint32_t poll_interval;`,
    `extern volatile uint16_t retry_count;`,
    `extern volatile uint16_t adc_raw_value;`,
    ...extraVars.map((v) => `extern volatile uint32_t ${v};`),
    `extern void initFSM();`,
    `extern void updateFSM();`,
    ``,
    `void processSerialCommands() {`,
    `    if (!Serial.available()) return;`,
    `    char cmdBuf[64];`,
    `    size_t len = Serial.readBytesUntil('\\n', cmdBuf, sizeof(cmdBuf) - 1);`,
    `    cmdBuf[len] = '\\0';`,
    ...serialBoolFlags.map((f, idx) =>
      `${idx === 0 ? '    if' : '    } else if'} (strstr(cmdBuf, "${f}")) {\n        ${f} = true;`
    ),
    `    } else if (strstr(cmdBuf, "fault_flag=1") || strstr(cmdBuf, "trigger_fault=1")) {`,
    `        fault_flag = 1;`,
    `    } else if (strstr(cmdBuf, "fault_flag=0")) {`,
    `        fault_flag = 0;`,
    ...extraVars.map(
      (v) =>
        `    } else if (strstr(cmdBuf, "${v}=")) {\n        ${v} = (uint32_t)strtoul(strstr(cmdBuf, "${v}=") + ${v.length + 1}, nullptr, 10);\n    } else if (strstr(cmdBuf, "${v}")) {\n        ${v} = 1;`
    ),
    `    } else if (strstr(cmdBuf, "reset")) {`,
    `        SCB_AIRCR = 0x05FA0004; // Teensy 4.1 ARM Cortex-M7 software reset`,
    `    }`,
    `}`,
    ``,
    `void setup() {`,
    `    Serial.begin(${project.baudRate || 115200});`,
    `    initBoardPins();`,
    `    initFSM();`,
    `}`,
    ``,
    `void loop() {`,
    `    processSerialCommands();`,
    `    updateFSM();`,
    `}`,
    ``,
  ];

  return {
    cpp,
    pinConfigH: pinLines.join('\n'),
    ino: inoLines.join('\n'),
    lines: numberedLines,
    stateLineRanges,
  };
}

export function computeMemoryMetrics(project: FsmProject): MemoryMetrics {
  const states = project.nodes.filter((n) => n.type !== 'entry');
  const dmaStates = states.filter((s) => s.dmaEnabled);
  const dmamemBytes = dmaStates.reduce(
    (sum, s) => sum + (s.dmaBufferBytes || 2048),
    0
  );
  const timerHooksCount = Math.min(
    4,
    Math.max(
      1,
      states.filter((s) => s.timerHook && s.timerHook !== 'none').length > 0
        ? 2
        : 0
    )
  );
  const itcmBytes =
    12800 +
    states.length * 360 +
    project.transitions.length * 140 +
    states.filter((s) => s.type === 'isr').length * 512;
  const dtcmBytes = 16800 + states.length * 240 + project.pins.length * 128;
  const flashUsedBytes =
    38400 + states.length * 1350 + project.transitions.length * 280;

  return {
    flashUsedBytes,
    flashTotalBytes: 8126464,
    itcmBytes,
    dtcmBytes,
    dmamemBytes,
    ramUsedBytes: dtcmBytes + dmamemBytes,
    ramTotalBytes: 524288,
    pinsAllocated:
      project.pins.filter((p) => p.pinNumber !== 'SDIO').length +
      (project.pins.some((p) => p.pinNumber === 'SDIO') ? 1 : 0),
    pinsTotal: 42,
    timersUsed: timerHooksCount,
    timersTotal: 4,
    dmaChannelsUsed: dmaStates.length > 0 ? Math.min(16, dmaStates.length) : 0,
    dmaChannelsTotal: 16,
    cpuClockMhz: 600,
  };
}
