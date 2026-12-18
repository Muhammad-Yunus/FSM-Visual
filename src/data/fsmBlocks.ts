import type { FsmNodeType, PinAssignment } from '../types/fsm.ts';

export type PaletteCategory = 'states' | 'patterns' | 'peripherals' | 'triggers';

export interface PeripheralBlockTemplate {
  defaultName: string;
  subtitle: string;
  nodeType: FsmNodeType;
  peripheralTag: string;
  timerHook: string;
  dmaEnabled: boolean;
  dmaBufferBytes: number;
  onEntry: string;
  onDuring: string;
  onExit: string;
  suggestedPins: Array<Omit<PinAssignment, 'id' | 'stateId' | 'stateName'>>;
}

export interface FsmBlockDefinition {
  id: string;
  label: string;
  category: PaletteCategory;
  nodeType?: FsmNodeType;
  patternId?: string;
  peripheralTemplate?: PeripheralBlockTemplate;
  triggerTemplate?: {
    guard: string;
    label: string;
    kind: 'timeout' | 'normal' | 'fault';
  };
}

export const FSM_BLOCK_CATALOG: FsmBlockDefinition[] = [
  // 1. Core & Hierarchical FSM States
  {
    id: 'st_entry',
    label: 'Entry Point',
    category: 'states',
    nodeType: 'entry',
  },
  {
    id: 'st_normal',
    label: 'Normal State',
    category: 'states',
    nodeType: 'normal',
  },
  {
    id: 'st_composite',
    label: 'Composite Sub-State',
    category: 'states',
    nodeType: 'composite',
  },
  {
    id: 'st_isr',
    label: 'ISR / Interrupt State',
    category: 'states',
    nodeType: 'isr',
  },
  {
    id: 'st_fault',
    label: 'Fault / Emergency State',
    category: 'states',
    nodeType: 'fault',
  },
  {
    id: 'st_history',
    label: 'History Node (Restore)',
    category: 'states',
    nodeType: 'history',
  },
  {
    id: 'st_junction',
    label: 'Junction / Decision',
    category: 'states',
    nodeType: 'junction',
  },

  // 2. FSM Patterns & Control Blocks
  {
    id: 'pat_debounce',
    label: 'Debounce Input (GPIO)',
    category: 'patterns',
    patternId: 'debounce',
    peripheralTemplate: {
      defaultName: 'STATE_DEBOUNCE',
      subtitle: 'GPIO 20ms Filter',
      nodeType: 'normal',
      peripheralTag: 'GPIO_DEBOUNCE',
      timerHook: 'elapsedMicros stateTimer',
      dmaEnabled: false,
      dmaBufferBytes: 0,
      onEntry: 'pinMode(PIN_BTN_IN, INPUT_PULLUP);\nstateTimer = 0;',
      onDuring:
        'if (digitalReadFast(PIN_BTN_IN) == LOW && stateTimer >= 20000) { gpio_edge_flag = true; }',
      onExit: 'gpio_edge_flag = false;',
      suggestedPins: [
        {
          pinNumber: '4',
          pinLabel: '4',
          name: 'BTN_IN',
          func: 'Debounced Switch Input',
          mode: 'Digital In (Pullup)',
          category: 'digital',
        },
      ],
    },
  },
  {
    id: 'pat_retry',
    label: 'Timeout & Retry Loop',
    category: 'patterns',
    patternId: 'retry',
    peripheralTemplate: {
      defaultName: 'STATE_RETRY',
      subtitle: 'Bounded Retry (3x)',
      nodeType: 'normal',
      peripheralTag: 'RETRY_LOOP',
      timerHook: 'elapsedMicros stateTimer',
      dmaEnabled: false,
      dmaBufferBytes: 0,
      onEntry: 'retry_count++;\nstateTimer = 0;',
      onDuring:
        'if (retry_count >= 3 && stateTimer >= 250000) { fault_flag = 1; }',
      onExit: '',
      suggestedPins: [],
    },
  },
  {
    id: 'pat_dma',
    label: 'DMA Ping-Pong Buffer',
    category: 'patterns',
    patternId: 'dma_pingpong',
    peripheralTemplate: {
      defaultName: 'STATE_DMA_SWAP',
      subtitle: 'Dual RAM2 Buffer',
      nodeType: 'normal',
      peripheralTag: 'DMA_PINGPONG',
      timerHook: 'elapsedMicros stateTimer',
      dmaEnabled: true,
      dmaBufferBytes: 4096,
      onEntry: 'ping_active = !ping_active;\narm_dcache_delete(dma_sample_ring, sizeof(dma_sample_ring));',
      onDuring: 'dma_complete = true;',
      onExit: 'buffer_ready = true;',
      suggestedPins: [],
    },
  },
  {
    id: 'pat_interlock',
    label: 'Fault Interlock',
    category: 'patterns',
    patternId: 'fault_interlock',
    peripheralTemplate: {
      defaultName: 'STATE_INTERLOCK',
      subtitle: 'Hardware Safe Latch',
      nodeType: 'fault',
      peripheralTag: 'INTERLOCK',
      timerHook: 'none',
      dmaEnabled: false,
      dmaBufferBytes: 0,
      onEntry: 'fault_flag = 1;\ndigitalWriteFast(PIN_INTERLOCK_OUT, LOW);',
      onDuring: '',
      onExit: 'fault_flag = 0;',
      suggestedPins: [
        {
          pinNumber: '5',
          pinLabel: '5',
          name: 'INTERLOCK_OUT',
          func: 'Safety Relay Cutout',
          mode: 'Digital Out',
          category: 'digital',
        },
      ],
    },
  },
  {
    id: 'pat_pit',
    label: 'IntervalTimer (PIT ISR)',
    category: 'patterns',
    patternId: 'interval_timer',
    peripheralTemplate: {
      defaultName: 'STATE_PIT_ISR',
      subtitle: '1 kHz Hardware Timer',
      nodeType: 'isr',
      peripheralTag: 'INTERVAL_TIMER',
      timerHook: 'IntervalTimer pitTimer',
      dmaEnabled: false,
      dmaBufferBytes: 0,
      onEntry: 'pit_tick_flag = true;',
      onDuring: 'pit_tick_count++;',
      onExit: 'pit_tick_flag = false;',
      suggestedPins: [],
    },
  },

  // 3. Teensy 4.1 Hardware Peripheral Blocks (1:1 Real Teensyduino C++)
  {
    id: 'periph_adc',
    label: 'ADC + DMA Sampler (A0)',
    category: 'peripherals',
    peripheralTemplate: {
      defaultName: 'STATE_ADC_SAMPLE',
      subtitle: '12-bit ADC -> DMAMEM',
      nodeType: 'normal',
      peripheralTag: 'ADC_DMA',
      timerHook: 'elapsedMicros stateTimer',
      dmaEnabled: true,
      dmaBufferBytes: 2048,
      onEntry: 'analogReadResolution(12);\nsampleIndex = 0;',
      onDuring:
        'adc_raw_value = (uint16_t)analogRead(PIN_ADC_CH0);\ndma_sample_ring[sampleIndex & 1023] = adc_raw_value;\nsampleIndex++;\nif (sampleIndex >= 128) { dma_complete = true; }',
      onExit: '',
      suggestedPins: [
        {
          pinNumber: '14/A0',
          pinLabel: '14/A0',
          name: 'ADC_CH0',
          func: '12-Bit Analog Channel',
          mode: 'ADC (12-bit)',
          category: 'analog',
        },
      ],
    },
  },
  {
    id: 'periph_pwm',
    label: 'FlexPWM Output (Pin 2)',
    category: 'peripherals',
    peripheralTemplate: {
      defaultName: 'STATE_PWM_DRIVE',
      subtitle: 'FlexPWM 20 kHz Actuator',
      nodeType: 'normal',
      peripheralTag: 'FLEXPWM',
      timerHook: 'elapsedMicros stateTimer',
      dmaEnabled: false,
      dmaBufferBytes: 0,
      onEntry: 'analogWriteFrequency(PIN_PWM_OUT, 20000);\nanalogWriteResolution(12);',
      onDuring: 'analogWrite(PIN_PWM_OUT, pwm_duty);',
      onExit: 'analogWrite(PIN_PWM_OUT, 0);',
      suggestedPins: [
        {
          pinNumber: '2',
          pinLabel: '2',
          name: 'PWM_OUT',
          func: 'FlexPWM Actuator Drive',
          mode: 'PWM (FlexPWM)',
          category: 'pwm',
        },
      ],
    },
  },
  {
    id: 'periph_i2c',
    label: 'I2C Master (Wire 18/19)',
    category: 'peripherals',
    peripheralTemplate: {
      defaultName: 'STATE_I2C_READ',
      subtitle: 'Wire 400 kHz Sensor Bus',
      nodeType: 'normal',
      peripheralTag: 'I2C_WIRE',
      timerHook: 'elapsedMicros stateTimer',
      dmaEnabled: false,
      dmaBufferBytes: 0,
      onEntry: 'Wire.begin();\nWire.setClock(400000);',
      onDuring:
        'Wire.beginTransmission(0x68);\nWire.write(0x3B);\nWire.endTransmission(false);\nif (Wire.requestFrom((uint8_t)0x68, (uint8_t)1) > 0) { i2c_rx_byte = (uint8_t)Wire.read(); }',
      onExit: '',
      suggestedPins: [
        {
          pinNumber: '18',
          pinLabel: '18',
          name: 'I2C_SDA',
          func: 'Wire SDA0 Data',
          mode: 'I2C (SDA0)',
          category: 'i2c',
        },
        {
          pinNumber: '19',
          pinLabel: '19',
          name: 'I2C_SCL',
          func: 'Wire SCL0 Clock',
          mode: 'I2C (SCL0)',
          category: 'i2c',
        },
      ],
    },
  },
  {
    id: 'periph_spi',
    label: 'SPI Transaction (10-13)',
    category: 'peripherals',
    peripheralTemplate: {
      defaultName: 'STATE_SPI_XFER',
      subtitle: 'SPI0 8 MHz Full-Duplex',
      nodeType: 'normal',
      peripheralTag: 'SPI_BUS',
      timerHook: 'elapsedMicros stateTimer',
      dmaEnabled: false,
      dmaBufferBytes: 0,
      onEntry: 'SPI.begin();\ndigitalWriteFast(PIN_SPI_CS, HIGH);',
      onDuring:
        'SPI.beginTransaction(SPISettings(8000000, MSBFIRST, SPI_MODE0));\ndigitalWriteFast(PIN_SPI_CS, LOW);\nspi_rx_byte = SPI.transfer(0xAA);\ndigitalWriteFast(PIN_SPI_CS, HIGH);\nSPI.endTransaction();',
      onExit: 'digitalWriteFast(PIN_SPI_CS, HIGH);',
      suggestedPins: [
        {
          pinNumber: '10',
          pinLabel: '10',
          name: 'SPI_CS',
          func: 'SPI0 Chip Select',
          mode: 'SPI (CS0)',
          category: 'spi',
        },
        {
          pinNumber: '11',
          pinLabel: '11',
          name: 'SPI_MOSI',
          func: 'SPI0 Master Out',
          mode: 'SPI (MOSI0)',
          category: 'spi',
        },
        {
          pinNumber: '12',
          pinLabel: '12',
          name: 'SPI_MISO',
          func: 'SPI0 Master In',
          mode: 'SPI (MISO0)',
          category: 'spi',
        },
        {
          pinNumber: '13',
          pinLabel: '13',
          name: 'SPI_SCK',
          func: 'SPI0 Clock',
          mode: 'SPI (SCK0)',
          category: 'spi',
        },
      ],
    },
  },
  {
    id: 'periph_uart',
    label: 'Hardware UART (Serial1)',
    category: 'peripherals',
    peripheralTemplate: {
      defaultName: 'STATE_UART1_RX',
      subtitle: 'Serial1 115200 Telemetry',
      nodeType: 'normal',
      peripheralTag: 'UART_SERIAL1',
      timerHook: 'elapsedMicros stateTimer',
      dmaEnabled: false,
      dmaBufferBytes: 0,
      onEntry: 'Serial1.begin(115200);',
      onDuring:
        'if (Serial1.available() > 0) { uart_rx_byte = (uint8_t)Serial1.read(); packet_ready = true; }',
      onExit: 'packet_ready = false;',
      suggestedPins: [
        {
          pinNumber: '0',
          pinLabel: '0',
          name: 'UART1_RX',
          func: 'Serial1 Receive',
          mode: 'UART (RX1)',
          category: 'uart',
        },
        {
          pinNumber: '1',
          pinLabel: '1',
          name: 'UART1_TX',
          func: 'Serial1 Transmit',
          mode: 'UART (TX1)',
          category: 'uart',
        },
      ],
    },
  },
  {
    id: 'periph_can',
    label: 'FlexCAN 2.0B (CAN1 22/23)',
    category: 'peripherals',
    peripheralTemplate: {
      defaultName: 'STATE_CAN_BUS',
      subtitle: 'CAN1 500 kbps Frame IO',
      nodeType: 'normal',
      peripheralTag: 'FLEXCAN',
      timerHook: 'elapsedMicros stateTimer',
      dmaEnabled: false,
      dmaBufferBytes: 0,
      onEntry: 'Can0.begin();\nCan0.setBaudRate(500000);',
      onDuring: 'if (Can0.read(canRxMsg)) { can_rx_ready = true; }',
      onExit: 'can_rx_ready = false;',
      suggestedPins: [
        {
          pinNumber: '22',
          pinLabel: '22',
          name: 'CAN1_TX',
          func: 'FlexCAN1 Transmit',
          mode: 'CAN (TX1)',
          category: 'can',
        },
        {
          pinNumber: '23',
          pinLabel: '23',
          name: 'CAN1_RX',
          func: 'FlexCAN1 Receive',
          mode: 'CAN (RX1)',
          category: 'can',
        },
      ],
    },
  },
  {
    id: 'periph_sdio',
    label: 'SDIO Logger (Onboard SD)',
    category: 'peripherals',
    peripheralTemplate: {
      defaultName: 'STATE_SD_LOG',
      subtitle: '4-bit SDIO Frame Flush',
      nodeType: 'normal',
      peripheralTag: 'SDIO_SD',
      timerHook: 'elapsedMicros stateTimer',
      dmaEnabled: false,
      dmaBufferBytes: 0,
      onEntry: 'sd_logged = SD.begin(BUILTIN_SDCARD);',
      onDuring:
        'if (sd_logged) { File f = SD.open("fsm_log.bin", FILE_WRITE); if (f) { f.write((const uint8_t*)dma_sample_ring, 64); f.close(); } }',
      onExit: '',
      suggestedPins: [
        {
          pinNumber: 'SDIO',
          pinLabel: 'SDIO',
          name: 'SD_CARD',
          func: '4-bit SDIO Log',
          mode: 'SDIO (SdFat)',
          category: 'sdio',
        },
      ],
    },
  },
  {
    id: 'periph_qdec',
    label: 'QuadEncoder (QDEC 2/3)',
    category: 'peripherals',
    peripheralTemplate: {
      defaultName: 'STATE_QDEC_TRACK',
      subtitle: 'Hardware Quadrature Pos',
      nodeType: 'normal',
      peripheralTag: 'QUAD_ENC',
      timerHook: 'elapsedMicros stateTimer',
      dmaEnabled: false,
      dmaBufferBytes: 0,
      onEntry: 'enc1.setInitConfig();\nenc1.init();',
      onDuring: 'qdec_pos = enc1.read();',
      onExit: '',
      suggestedPins: [
        {
          pinNumber: '2',
          pinLabel: '2',
          name: 'QDEC_A',
          func: 'Quadrature Phase A',
          mode: 'QuadEncoder (Ch1 A)',
          category: 'qdec',
        },
        {
          pinNumber: '3',
          pinLabel: '3',
          name: 'QDEC_B',
          func: 'Quadrature Phase B',
          mode: 'QuadEncoder (Ch1 B)',
          category: 'qdec',
        },
      ],
    },
  },
  {
    id: 'periph_wdt',
    label: 'Hardware Watchdog (WDOG1)',
    category: 'peripherals',
    peripheralTemplate: {
      defaultName: 'STATE_WDT_SERVICE',
      subtitle: 'i.MX RT1062 WDOG1 Kick',
      nodeType: 'normal',
      peripheralTag: 'WDOG1',
      timerHook: 'elapsedMicros stateTimer',
      dmaEnabled: false,
      dmaBufferBytes: 0,
      onEntry: 'WDOG1_WSR = 0x5555;\nWDOG1_WSR = 0xAAAA;',
      onDuring: 'WDOG1_WSR = 0x5555;\nWDOG1_WSR = 0xAAAA;',
      onExit: '',
      suggestedPins: [],
    },
  },
  {
    id: 'periph_littlefs',
    label: 'LittleFS Flash Storage',
    category: 'peripherals',
    peripheralTemplate: {
      defaultName: 'STATE_FLASH_SAVE',
      subtitle: 'Program Flash LittleFS',
      nodeType: 'normal',
      peripheralTag: 'LITTLEFS',
      timerHook: 'elapsedMicros stateTimer',
      dmaEnabled: false,
      dmaBufferBytes: 0,
      onEntry: 'fs_ready = myfs.begin(256 * 1024);',
      onDuring:
        'if (fs_ready) { File cfg = myfs.open("state.cfg", FILE_WRITE); if (cfg) { cfg.write((uint8_t)currentState); cfg.close(); } }',
      onExit: '',
      suggestedPins: [],
    },
  },

  // 4. Event Triggers
  {
    id: 'trg_timer',
    label: 'Timer Event (elapsedMicros)',
    category: 'triggers',
    triggerTemplate: {
      guard: 'stateTimer >= 500000',
      label: '[stateTimer >= 500ms]',
      kind: 'timeout',
    },
  },
  {
    id: 'trg_gpio',
    label: 'GPIO Edge Interrupt',
    category: 'triggers',
    triggerTemplate: {
      guard: 'gpio_edge_flag == true',
      label: '[gpio_edge]',
      kind: 'normal',
    },
  },
  {
    id: 'trg_adc',
    label: 'ADC Threshold Trigger',
    category: 'triggers',
    triggerTemplate: {
      guard: 'adc_raw_value > 2048',
      label: '[adc > 2048]',
      kind: 'normal',
    },
  },
  {
    id: 'trg_dma',
    label: 'DMA Buffer Complete',
    category: 'triggers',
    triggerTemplate: {
      guard: 'dma_complete == true',
      label: '[dma_complete]',
      kind: 'normal',
    },
  },
  {
    id: 'trg_can',
    label: 'Serial / CAN Packet',
    category: 'triggers',
    triggerTemplate: {
      guard: 'can_rx_ready == true || packet_ready == true',
      label: '[can/uart_rx]',
      kind: 'normal',
    },
  },
  {
    id: 'trg_pit',
    label: 'IntervalTimer PIT Tick',
    category: 'triggers',
    triggerTemplate: {
      guard: 'pit_tick_flag == true',
      label: '[pit_tick]',
      kind: 'normal',
    },
  },
  {
    id: 'trg_fault',
    label: 'Watchdog / Fault Latch',
    category: 'triggers',
    triggerTemplate: {
      guard: 'fault_flag == 1',
      label: '[fault_flag == 1]',
      kind: 'fault',
    },
  },
];
