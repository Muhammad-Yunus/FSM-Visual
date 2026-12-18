import type { FsmProject, PinCategory } from '../types/fsm.ts';

export interface TeensyPinSpec {
  pinKey: string; // '0'..'41' or 'SDIO'
  numericPin: number | null;
  label: string; // e.g. '14/A0'
  analogChannel?: string;
  supportsAdc: boolean;
  supportsPwm: boolean;
  i2cBus?: { bus: 'Wire' | 'Wire1' | 'Wire2'; role: 'SDA' | 'SCL'; pairPin: string };
  spiBus?: { bus: 'SPI' | 'SPI1'; role: 'CS' | 'MOSI' | 'MISO' | 'SCK' };
  uartBus?: { bus: string; role: 'RX' | 'TX' };
  isOnboardLed?: boolean;
  // Relative anchor coordinates (%) over the top-down Teensy 4.1 board photo
  boardSide: 'left' | 'right' | 'bottom';
  anchorX: number;
  anchorY: number;
}

const PWM_PINS = new Set([
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 18, 19, 22, 23, 24, 25, 28,
  29, 33, 36, 37,
]);

const ANALOG_MAP: Record<number, string> = {
  14: 'A0',
  15: 'A1',
  16: 'A2',
  17: 'A3',
  18: 'A4',
  19: 'A5',
  20: 'A6',
  21: 'A7',
  22: 'A8',
  23: 'A9',
  24: 'A10',
  25: 'A11',
  26: 'A12',
  27: 'A13',
  38: 'A14',
  39: 'A15',
  40: 'A16',
  41: 'A17',
};

const I2C_MAP: Record<number, TeensyPinSpec['i2cBus']> = {
  18: { bus: 'Wire', role: 'SDA', pairPin: '19' },
  19: { bus: 'Wire', role: 'SCL', pairPin: '18' },
  17: { bus: 'Wire1', role: 'SDA', pairPin: '16' },
  16: { bus: 'Wire1', role: 'SCL', pairPin: '17' },
  25: { bus: 'Wire2', role: 'SDA', pairPin: '24' },
  24: { bus: 'Wire2', role: 'SCL', pairPin: '25' },
};

const SPI_MAP: Record<number, TeensyPinSpec['spiBus']> = {
  10: { bus: 'SPI', role: 'CS' },
  11: { bus: 'SPI', role: 'MOSI' },
  12: { bus: 'SPI', role: 'MISO' },
  13: { bus: 'SPI', role: 'SCK' },
  0: { bus: 'SPI1', role: 'CS' },
  26: { bus: 'SPI1', role: 'MOSI' },
  1: { bus: 'SPI1', role: 'MISO' },
  27: { bus: 'SPI1', role: 'SCK' },
};

const UART_MAP: Record<number, TeensyPinSpec['uartBus']> = {
  0: { bus: 'Serial1', role: 'RX' },
  1: { bus: 'Serial1', role: 'TX' },
  7: { bus: 'Serial2', role: 'RX' },
  8: { bus: 'Serial2', role: 'TX' },
  15: { bus: 'Serial3', role: 'RX' },
  14: { bus: 'Serial3', role: 'TX' },
  16: { bus: 'Serial4', role: 'RX' },
  17: { bus: 'Serial4', role: 'TX' },
  21: { bus: 'Serial5', role: 'RX' },
  20: { bus: 'Serial5', role: 'TX' },
  25: { bus: 'Serial6', role: 'RX' },
  24: { bus: 'Serial6', role: 'TX' },
  28: { bus: 'Serial7', role: 'RX' },
  29: { bus: 'Serial7', role: 'TX' },
  34: { bus: 'Serial8', role: 'RX' },
  35: { bus: 'Serial8', role: 'TX' },
};

// Left side physical header rows (top to bottom): VIN, GND, 3.3V, 0..23 -> 24 rows from y=14% to y=87%
// Right side physical header rows (top to bottom): GND, 3.3V, 24..41... -> mapped cleanly
export const TEENSY_41_PIN_SPECS: TeensyPinSpec[] = (() => {
  const specs: TeensyPinSpec[] = [];

  // Left edge pins 0..12 (rows 3..15 out of 24), and 13..23 on left/bottom-left
  // In Teensy 4.1 top-down USB-at-top orientation:
  // Left edge top->bottom: GND, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12 | (then 24..32 on bottom-left? Actually standard Teensy 4.1: left=GND,0..12,24..32; right=VIN,GND,3.3V,23..13,41..33)
  // On our generated top-down board image: left silkscreen goes 0..21 down the left side; right silkscreen has header holes all along the right side.
  for (let pin = 0; pin <= 41; pin++) {
    const analogChannel = ANALOG_MAP[pin];
    const label = analogChannel ? `${pin}/${analogChannel}` : String(pin);
    const onLeft = pin <= 23;
    const rowIdx = onLeft ? Math.min(pin, 21) : Math.min(41 - pin, 21);
    const anchorY = 21 + (rowIdx / 21) * 65;
    const anchorX = onLeft ? 29.5 : 70.5;

    specs.push({
      pinKey: analogChannel ? `${pin}/${analogChannel}` : String(pin),
      numericPin: pin,
      label,
      analogChannel,
      supportsAdc: Boolean(analogChannel),
      supportsPwm: PWM_PINS.has(pin),
      i2cBus: I2C_MAP[pin],
      spiBus: SPI_MAP[pin],
      uartBus: UART_MAP[pin],
      isOnboardLed: pin === 13,
      boardSide: onLeft ? 'left' : 'right',
      anchorX,
      anchorY,
    });
  }

  specs.push({
    pinKey: 'SDIO',
    numericPin: null,
    label: 'SDIO',
    supportsAdc: false,
    supportsPwm: false,
    boardSide: 'bottom',
    anchorX: 52,
    anchorY: 77,
  });

  return specs;
})();

export function findPinSpec(pinNumber: string): TeensyPinSpec | undefined {
  const normalized = pinNumber.trim().toUpperCase();
  return TEENSY_41_PIN_SPECS.find(
    (p) =>
      p.pinKey.toUpperCase() === normalized ||
      (p.numericPin !== null && String(p.numericPin) === normalized) ||
      (p.analogChannel && p.analogChannel.toUpperCase() === normalized) ||
      normalized.startsWith(`${p.numericPin}/`)
  );
}

export function inferPinCategory(mode: string): PinCategory {
  const m = mode.toLowerCase();
  if (m.includes('adc') || m.includes('analog')) return 'analog';
  if (m.includes('i2c') || m.includes('sda') || m.includes('scl')) return 'i2c';
  if (m.includes('spi') || m.includes('mosi') || m.includes('miso') || m.includes('sck')) return 'spi';
  if (m.includes('sdio') || m.includes('sdfat') || m.includes('sd')) return 'sdio';
  if (m.includes('pwm')) return 'pwm';
  if (m.includes('uart') || m.includes('serial')) return 'uart';
  return 'digital';
}

export const DEFAULT_SENSORY_PIPELINE_PROJECT: FsmProject = {
  id: 'sensory_pipeline',
  name: 'sensory_pipeline.fsm',
  board: 'Teensy 4.1 (i.MX RT1062 @ 600 MHz)',
  core: 'Teensyduino Core 1.59',
  baudRate: 115200,
  globalWatchdogTarget: 'STATE_FAULT',
  nodes: [
    {
      id: 'entry_1',
      name: 'ENTRY',
      hexId: '0x00',
      type: 'entry',
      subtitle: 'Boot Reset Vector',
      timerHook: 'none',
      position: { x: 176, y: 24 },
      interruptPriority: 1,
      timeoutFallbackEnabled: false,
      timeoutFallbackMs: 0,
      watchdogBound: 'WDT_TEENSY_41',
      onEntry: '',
      onDuring: '',
      onExit: '',
      dmaEnabled: false,
      dmaBufferBytes: 0,
    },
    {
      id: 'state_init',
      name: 'STATE_INIT',
      hexId: '0x01',
      type: 'normal',
      subtitle: 'Init Peripherals',
      timerHook: 'elapsedMicros stateTimer',
      position: { x: 110, y: 92 },
      interruptPriority: 2,
      timeoutFallbackEnabled: true,
      timeoutFallbackMs: 1000,
      watchdogBound: 'WDT_TEENSY_41',
      onEntry: 'initBoardPins();\nWire.begin();\nanalogReadResolution(12);',
      onDuring: 'sys_ready = true;',
      onExit: 'stateTimer = 0;',
      dmaEnabled: false,
      dmaBufferBytes: 0,
    },
    {
      id: 'state_idle',
      name: 'STATE_IDLE',
      hexId: '0x02',
      type: 'normal',
      subtitle: 'Low Power Wait',
      timerHook: 'elapsedMicros stateTimer',
      position: { x: 24, y: 236 },
      interruptPriority: 4,
      timeoutFallbackEnabled: false,
      timeoutFallbackMs: 500,
      watchdogBound: 'WDT_TEENSY_41',
      onEntry: 'digitalWriteFast(PIN_LED, LOW);\nstateTimer = 0;',
      onDuring: 'process_complete = false;',
      onExit: 'dma_complete = false;',
      dmaEnabled: false,
      dmaBufferBytes: 0,
    },
    {
      id: 'state_acquire',
      name: 'STATE_ACQUIRE',
      hexId: '0x03',
      type: 'normal',
      subtitle: 'DMA Sampling',
      timerHook: 'elapsedMicros stateTimer',
      position: { x: 215, y: 318 },
      interruptPriority: 1,
      timeoutFallbackEnabled: true,
      timeoutFallbackMs: 1500,
      watchdogBound: 'WDT_TEENSY_41',
      onEntry: 'digitalWriteFast(PIN_LED, HIGH);\nsampleIndex = 0;',
      onDuring: 'dma_sample_ring[sampleIndex & 1023] = (uint16_t)analogRead(PIN_ADC_IN);\nsampleIndex++;\nif (sampleIndex >= 256) { dma_complete = true; }',
      onExit: 'digitalWriteFast(PIN_LED, LOW);',
      dmaEnabled: true,
      dmaBufferBytes: 4096,
    },
    {
      id: 'state_process',
      name: 'STATE_PROCESS',
      hexId: '0x04',
      type: 'normal',
      subtitle: 'DSP & Filter',
      timerHook: 'elapsedMicros stateTimer',
      position: { x: 24, y: 422 },
      interruptPriority: 2,
      timeoutFallbackEnabled: true,
      timeoutFallbackMs: 1000,
      watchdogBound: 'WDT_TEENSY_41',
      onEntry: 'dma_complete = false;\nprocess_complete = false;',
      onDuring: 'process_complete = true;',
      onExit: 'buffer_ready = true;',
      dmaEnabled: true,
      dmaBufferBytes: 2048,
    },
    {
      id: 'state_fault',
      name: 'STATE_FAULT',
      hexId: '0x05',
      type: 'fault',
      subtitle: 'Emergency Stop',
      timerHook: 'elapsedMicros stateTimer',
      position: { x: 220, y: 510 },
      interruptPriority: 0,
      timeoutFallbackEnabled: false,
      timeoutFallbackMs: 0,
      watchdogBound: 'WDT_TEENSY_41',
      onEntry: 'digitalWriteFast(PIN_LED, HIGH);\nSerial.println("[FAULT] Emergency Stop latched");',
      onDuring: 'fault_flag = 1;',
      onExit: 'fault_flag = 0;',
      dmaEnabled: false,
      dmaBufferBytes: 0,
    },
  ],
  transitions: [
    {
      id: 'tr_entry_init',
      source: 'entry_1',
      target: 'state_init',
      guard: '',
      priority: 1,
      kind: 'entry',
    },
    {
      id: 'tr_init_idle',
      source: 'state_init',
      target: 'state_idle',
      guard: 'sys_ready',
      priority: 1,
      kind: 'normal',
      pillLabel: '[sys_ready]',
    },
    {
      id: 'tr_idle_acquire',
      source: 'state_idle',
      target: 'state_acquire',
      guard: 'stateTimer >= 500000',
      priority: 1,
      kind: 'timeout',
      pillLabel: '[stateTimer >= 500ms]',
    },
    {
      id: 'tr_acquire_poll',
      source: 'state_acquire',
      target: 'state_acquire',
      guard: 'poll_interval == 10',
      priority: 2,
      kind: 'self',
      pillLabel: '[poll]',
    },
    {
      id: 'tr_acquire_process',
      source: 'state_acquire',
      target: 'state_process',
      guard: 'dma_complete == true && buffer_ready == true',
      priority: 1,
      kind: 'normal',
      pillLabel: '[dma_complete]',
    },
    {
      id: 'tr_process_idle',
      source: 'state_process',
      target: 'state_idle',
      guard: 'process_complete',
      priority: 2,
      kind: 'normal',
      pillLabel: '[process_complete]',
    },
    {
      id: 'tr_process_fault',
      source: 'state_process',
      target: 'state_fault',
      guard: 'fault_flag == 1',
      priority: 1,
      kind: 'fault',
      pillLabel: '[fault_flag == 1]',
    },
  ],
  pins: [
    {
      id: 'pin_13',
      pinNumber: '13',
      pinLabel: '13',
      name: 'LED',
      func: 'Status Blinker',
      stateId: 'state_acquire',
      stateName: 'STATE_ACQUIRE',
      mode: 'Digital Out',
      category: 'digital',
    },
    {
      id: 'pin_14',
      pinNumber: '14/A0',
      pinLabel: '14/A0',
      name: 'ADC_IN',
      func: 'Analog DMA Sensor',
      stateId: 'state_acquire',
      stateName: 'STATE_ACQUIRE',
      mode: 'ADC (12-bit)',
      category: 'analog',
    },
    {
      id: 'pin_18',
      pinNumber: '18',
      pinLabel: '18',
      name: 'I2C_SDA',
      func: 'Sensor Data Bus',
      stateId: 'state_init',
      stateName: 'STATE_INIT',
      mode: 'I2C (SDA0)',
      category: 'i2c',
    },
    {
      id: 'pin_19',
      pinNumber: '19',
      pinLabel: '19',
      name: 'I2C_SCL',
      func: 'Sensor Clock Bus',
      stateId: 'state_init',
      stateName: 'STATE_INIT',
      mode: 'I2C (SCL0)',
      category: 'i2c',
    },
    {
      id: 'pin_sdio',
      pinNumber: 'SDIO',
      pinLabel: 'SDIO',
      name: 'SD_CARD',
      func: 'Data Logging',
      stateId: 'state_process',
      stateName: 'STATE_PROCESS',
      mode: 'SDIO (SdFat)',
      category: 'sdio',
    },
  ],
};
