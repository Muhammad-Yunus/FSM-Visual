<div align="center">

<img src="docs/fsm-visual-icon.svg" alt="FSM Visual Logo" width="88" height="88" />

# FSM Visual

**Visual Finite State Machine Studio & Real-Time Firmware Compiler for Teensy 4.1 (i.MX RT1062)**

Design deterministic hierarchical statecharts, validate hardware pin conflicts in real time, simulate guard & watchdog transitions, and compile flashable `.hex` binaries via real `arduino-cli` + Teensyduino.

![Target MCU](https://img.shields.io/badge/Target-Teensy_4.1_(ARM_Cortex--M7_600MHz)-008272?style=flat-square)
![Core](https://img.shields.io/badge/Core-Teensyduino_1.62_(arduino--cli)-008272?style=flat-square)
![Frontend](https://img.shields.io/badge/React-19-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![UI](https://img.shields.io/badge/Fluent_UI-v9-0078D4?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-5%2F7-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Backend](https://img.shields.io/badge/Express-4.21-323130?style=flat-square&logo=express&logoColor=white)
![License](https://img.shields.io/badge/License-Apache_2.0-424242?style=flat-square)

<br />

<a href="https://colab.research.google.com/github/Muhammad-Yunus/FSM-Visual/blob/main/FSM_Visual_Colab_Runtime.ipynb" target="_blank" rel="noopener noreferrer">
  <img src="https://colab.research.google.com/assets/colab-badge.svg" alt="Open In Colab" height="28" />
</a>

</div>

---

## Screenshots

### Split View — Interactive Statechart, Live Teensyduino C++17 & Real `arduino-cli` Build Output
Interactive React Flow diagram synchronized 1:1 with locked-structure C++17 (`statechart_generated.cpp`, `pin_config.h`, `sensory_pipeline.ino`), live Flash/RAM1/RAM2 telemetry parsed from `teensy-size`, and Inspector expression editing.

![FSM Visual Split View and Real Arduino CLI Build Output](docs/fsm-studio-split-view.jpg)

### Hardware Pin Mapping & Teensy 4.1 Real-Board View
Official PJRC Teensy 4.1 photograph with compact single-line active pin markers (`I2C_SCL`, `I2C_SDA`, `ADC_IN`, `LED`, `SD_CARD`), aligned solder-pad leader lines, and full **Allocated Pin Mapping Table** alongside live `arduino-cli` compilation output.

![FSM Visual Board Pin Mapping and Teensy 4.1 Pinout](docs/fsm-studio-pin-mapping.jpg)

### State Transition Matrix
Tabular transition priority, guard expression audit, and transition class inspection (`normal`, `timeout`, `self`, `fault`) across the active `.fsm` model.

![FSM Visual State Transition Matrix](docs/fsm-studio-state-matrix.jpg)

---

## Key Features

- **1:1 Visual-to-Teensyduino C++17 Code Generation** — Deterministic generation of `sketch.ino`, `statechart_generated.cpp`, and macro-guarded `pin_config.h` (`#ifndef PIN_*` compatible with `pins_arduino.h`).
- **Complete FSM Node & Peripheral Library** — Supports `Entry`, `Normal`, `Composite Sub-State`, `ISR / Interrupt`, `Fault / Emergency`, `History (Restore)`, and `Junction / Decision` nodes, plus real Teensy 4.1 peripherals (`ADC + DMA`, `FlexPWM`, `Wire/I2C`, `SPI`, `UART Serial1`, `FlexCAN 2.0B`, `SDIO SD`, `QuadEncoder`, `WDOG1`, `LittleFS`, and `IntervalTimer` PIT ISRs).
- **Real Design Rule Check (DRC) & Pin Conflict Engine** — Enforces `DRC-001..009` (entry point uniqueness, reachability, transition priority determinism, valid C++ syntax, fault path checks) and `PIN-001..005` (Teensy 4.1 ADC/PWM/I2C/SPI/CAN/SDIO capability and double-allocation checks).
- **Deterministic FSM Runtime Simulator & Quick Trigger Injection** — Evaluates actual user guard expressions, `elapsedMicros` timers, composite sub-state entry, history restoration, and watchdog faults directly in the browser before hardware flashing.
- **Real `arduino-cli` Compilation & USB/WebSerial Integration** — Streams live `arduino-cli compile --fqbn teensy:avr:teensy41` stdout/stderr over SSE, parses exact Flash/RAM1/RAM2 usage, exports ready-to-flash `.hex` binaries, and connects directly to Teensy USB via WebSerial or host serial ports.

---

## Project Structure

```text
.
├── docs/                                # App icon & verified application screenshots
│   ├── fsm-visual-icon.svg
│   ├── fsm-studio-split-view.jpg
│   ├── fsm-studio-pin-mapping.jpg
│   └── fsm-studio-state-matrix.jpg
├── FSM_Visual_Colab_Runtime.ipynb       # Complete Google Colab runtime installer notebook
├── install-windows.bat                  # Double-click Windows installer & safe launcher
├── scripts/
│   └── windows/
│       └── install-and-run.ps1          # PowerShell installer, strict checker & traced launcher
├── src/
│   ├── assets/images/                   # Official PJRC Teensy 4.1 top-down photograph
│   ├── components/
│   │   ├── BottomDockPanel.tsx          # Teensyduino CLI Build Log, Serial Monitor, Problems tabs
│   │   ├── CodeEditorPanel.tsx          # Multi-file C++17 viewer (.cpp, pin_config.h, .ino)
│   │   ├── LeftSidebar.tsx              # Draggable FSM blocks, Teensy peripherals, live MCU metrics
│   │   ├── MiniCodeCard.tsx             # CodeMirror 6 C++17 expression editor with DRC lint status
│   │   ├── RightSidebar.tsx             # State/Transition Inspector & Teensy 4.1 Board Pin Mapping
│   │   ├── StateMatrixModal.tsx         # State Transition Matrix modal
│   │   ├── StatechartCanvas.tsx         # React Flow canvas, orthogonal mid-wire arrows, Undo/Redo/Delete
│   │   └── TopChrome.tsx                # Fluent 2 Teal title bar, IDE command bar, view switcher
│   ├── data/
│   │   ├── fsmBlocks.ts                 # FSM control nodes, software patterns, Teensy 4.1 blocks
│   │   └── teensy41Pins.ts              # Teensy 4.1 pin capability table & default project graph
│   ├── engine/
│   │   ├── autoLayout.ts                # Interconnect-aware layered auto-layout with obstacle avoidance
│   │   ├── codegen.ts                   # Deterministic C++17 Teensyduino emitter & memory estimator
│   │   ├── drc.ts                       # Graph DRC rules (DRC-001..009) & pin validation (PIN-001..005)
│   │   └── simulator.ts                 # Real-time deterministic FSM graph interpreter
│   ├── types/
│   │   └── fsm.ts                       # Core FSM graph, pin mapping, DRC, and metric schemas
│   ├── App.tsx                          # Workspace orchestration, WebSerial, simulation & build API
│   ├── index.css                        # Tailwind CSS v4 & Fluent 2 tokens
│   └── main.tsx                         # React entry point
├── server.ts                            # Express backend, Vite middleware, SSE logs & arduino-cli runner
├── index.html                           # HTML entry & metadata
├── metadata.json                        # App manifest
├── package.json                         # Dependencies & build/dev scripts
├── tsconfig.json                        # TypeScript configuration
└── vite.config.ts                       # Vite + Tailwind v4 configuration
```

---

## System Architecture

```mermaid
flowchart LR
    subgraph Frontend ["React 19 + Fluent UI v9 IDE (Browser)"]
        Canvas["StatechartCanvas (@xyflow/react)"]
        Inspector["Inspector & Pin Mapper"]
        Sim["Deterministic FSM Simulator"]
        DRC_FE["DRC & Pin Validator"]
        Codegen_FE["1:1 Teensyduino C++17 Emitter"]
        WebSerial["Browser WebSerial API"]
    end

    subgraph Backend ["Express + tsx Server (:3000)"]
        API["REST API (/api/project/*, /api/build, /api/flash, /api/ports)"]
        SSE["SSE Log Stream (/api/stream)"]
        SketchFS["Confined Sketch Writer (workspace/sketch/)"]
        CLI["arduino-cli (teensy:avr:teensy41)"]
        HexOut["Compiled Binary (build/sketch.ino.hex)"]
    end

    Canvas & Inspector --> DRC_FE --> Codegen_FE
    Canvas --> Sim --> WebSerial
    Codegen_FE -->|"POST /api/build"| API
    API --> SketchFS --> CLI --> HexOut
    CLI -->|"stdout / stderr"| SSE -->|"EventSource"| Frontend
    HexOut -->|"GET /api/firmware / POST /api/flash"| Teensy["Teensy 4.1 Hardware (i.MX RT1062)"]
```

### Execution & Compilation Flow
1. **Graph Modeling & Validation**: Editing nodes, transitions, C++ guards, or pin bindings triggers live validation across `drc.ts` (`DRC-001`–`DRC-009` and `PIN-001`–`PIN-005`).
2. **Code Generation**: `codegen.ts` emits a 1:1 Arduino/Teensyduino sketch (`sketch.ino`), state machine implementation (`statechart_generated.cpp`), and macro-safe `pin_config.h`.
3. **Server Compilation**: `POST /api/build` validates the payload, writes confined files under `workspace/sketch/`, and spawns `arduino-cli compile --fqbn teensy:avr:teensy41` (`shell: false`) while streaming output over `/api/stream`.
4. **Target Deployment**: Compiled firmware is available as a downloadable `.hex` (`GET /api/firmware`) for PJRC Teensy Loader or flashed directly when a Teensy 4.1 serial device is attached (`POST /api/flash`).

---

## Tech Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **UI Framework** | React 19, TypeScript, Tailwind CSS v4 | Component architecture & IDE layout |
| **Design System** | Fluent UI v9 (`@fluentui/react-components`, `@fluentui/react-icons`) | Light-mode Fluent 2 desktop IDE chrome |
| **Diagram Engine** | `@xyflow/react` | Interactive statechart canvas, custom nodes & Bezier edges |
| **Code Viewer** | CodeMirror 6 (`@codemirror/lang-cpp`, `@codemirror/view`) | Monospace C++17 inspection & highlighting |
| **Backend Server** | Node.js, Express 4, `tsx`, Vite 8 | API routes, SSE log streaming, SPA serving |
| **Embedded Toolchain** | `arduino-cli`, `teensy:avr` core (`teensy:avr:teensy41`) | Real ARM Cortex-M7 compilation, `teensy-size` metrics & upload |
| **Hardware I/O** | WebSerial API + `arduino-cli board list / upload` | Live serial telemetry & firmware flashing |

---

## How to Build & Run Locally

### 1. Prerequisites
- **Node.js** `>= 20.x` (and `npm`)
- **Arduino CLI** (`arduino-cli`) with the PJRC **Teensyduino** board core installed:

```bash
# Install arduino-cli (Linux/macOS example)
curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | sh

# Add PJRC Teensyduino board index and install Teensy core
arduino-cli config init --overwrite
arduino-cli config add board_manager.additional_urls https://www.pjrc.com/teensy/package_teensy_index.json
arduino-cli core update-index
arduino-cli core install teensy:avr
```

### Windows Automated Installer & Safe Launcher

Double-click `install-windows.bat` or run from PowerShell:

```powershell
# Full install, strict validation, and launch (dev mode)
.\install-windows.bat

# Production build & launch
.\install-windows.bat -Mode prod

# Install & verify dependencies only (no server launch)
.\install-windows.bat -SkipLaunch -VerboseLogs

# UI/Simulator only (skip arduino-cli & Teensy core)
.\install-windows.bat -SkipTeensy
```

The installer checks OS/disk/network/project integrity, auto-installs missing Node.js LTS (`>= 20.x`), `arduino-cli`, `teensy:avr` core, and `npm` dependencies, runs `tsc --noEmit` validation, checks port `3000` conflicts, verifies `/api/ports` health readiness before opening the browser, and writes full timestamped tracing logs to `logs\install-windows-latest.log` (plus server stdout/stderr logs in `logs\`).

### 2. Install Dependencies & Start Development Server

```bash
npm install
npm run dev
```

The IDE and backend API start together on `http://localhost:3000`.

### 3. Typecheck & Production Bundle Build

```bash
# Static TypeScript validation
npm run lint

# Build production Vite frontend assets into dist/
npm run build
```

---

## How to Deploy

### Production Server (`Node.js` / Container / Cloud Run)
FSM Visual runs as a unified Express + Vite application on port `3000`:

1. Ensure `arduino-cli` and the `teensy:avr` core are installed in the runtime image if server-side `.hex` compilation is required.
2. Build the frontend assets and launch in production mode:

```bash
npm install
npm run build
NODE_ENV=production npm start
```

3. Expose port `3000`. In containerized/cloud deployments without direct USB hardware access, users can run real server-side Teensy 4.1 builds and export `sketch.ino.hex` via **File → Download Compiled Firmware (.hex)** to flash locally with PJRC Teensy Loader, while using Chrome/Edge **WebSerial** for live USB serial telemetry.
