import { GoogleGenAI } from '@google/genai';
import { computeSmartAutoLayout } from '../engine/autoLayout.ts';
import { validateFsmProject } from '../engine/drc.ts';
import { validateImportedProject } from '../engine/versionHistory.ts';
import type { DrcProblem, FsmProject } from '../types/fsm.ts';

export type AiAssistantMode = 'auto' | 'design' | 'modify' | 'validate';

export interface AiChatHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

export interface AiImageAttachment {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  dataBase64: string;
  fileName?: string;
}

export interface AiAuditFinding {
  severity: 'error' | 'warning' | 'info';
  category: string;
  title: string;
  detail: string;
  recommendation: string;
  targetName?: string;
}

export interface AiFsmRequest {
  mode: AiAssistantMode;
  prompt: string;
  currentProject: FsmProject;
  image?: AiImageAttachment;
  history?: AiChatHistoryItem[];
}

export interface AiFsmResponse {
  ok: true;
  modeUsed: 'design' | 'modify' | 'validate';
  reply: string;
  changesSummary: string[];
  findings: AiAuditFinding[];
  proposedProject: FsmProject | null;
  proposedDrc: {
    errorsCount: number;
    warningsCount: number;
    problems: DrcProblem[];
  } | null;
  model: string;
}

const DEFAULT_MODEL = 'gemini-helium';

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

export const MAX_IMAGE_BASE64_LENGTH = 11 * 1024 * 1024; // ~8 MB raw binary

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error(
      'GEMINI_API_KEY belum dikonfigurasi pada server. Atur API key di panel Settings > Secrets.'
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const FSM_SYSTEM_INSTRUCTION = `You are a principal embedded firmware & control systems architect specializing in deterministic Finite State Machines (FSM) and Hierarchical State Machines (HSM) for the Teensy 4.1 (NXP i.MX RT1062 ARM Cortex-M7 @ 600 MHz, Teensyduino C++17).

You operate inside **FSM Visual**, a visual statechart IDE that compiles directly to:
- sketch.ino
- statechart_generated.cpp
- pin_config.h

Respond in the SAME language as the user's message (default Indonesian if the user writes in Indonesian).

=== EXACT FsmProject JSON SCHEMA RULES ===
When you output "proposedProject", it MUST be a COMPLETE, valid, ready-to-compile FsmProject object with:
- "id": string (e.g. "proj_motor_ctrl")
- "name": string ending in ".fsm" (e.g. "motor_controller.fsm")
- "board": "Teensy 4.1 (i.MX RT1062 @ 600 MHz)"
- "core": "Teensyduino 1.62"
- "baudRate": number (e.g. 115200)
- "globalWatchdogTarget": string matching the exact "name" of your fault state (e.g. "STATE_FAULT")
- "codeStyle": "functions" or "class"
- "eventQueueSize": power-of-2 integer (16, 32, or 64)
- "wdtConfig": { "enabled": boolean, "timeoutSec": number between 0.5 and 128 }
- "nodes": array of state nodes (MUST contain EXACTLY ONE node with type="entry"):
  Each node has:
  - "id": unique lowercase snake_case string (e.g. "entry_root", "state_init", "state_idle", "state_fault")
  - "name": unique C++-safe UPPER_SNAKE_CASE identifier (e.g. "ENTRY", "STATE_INIT", "STATE_IDLE", "STATE_RUN", "STATE_FAULT")
  - "hexId": sequential hex string ("0x00" for entry, then "0x01", "0x02", ...)
  - "type": one of "entry" | "normal" | "composite" | "isr" | "fault" | "history" | "junction"
  - "subtitle": short label (2-5 words)
  - "timerHook": e.g. "elapsedMillis stateTimer" or "elapsedMicros stateTimer" or ""
  - "position": { "x": number, "y": number } (auto-layout will refine positions)
  - "interruptPriority": integer 0..15 (lower = higher priority)
  - "timeoutFallbackEnabled": boolean
  - "timeoutFallbackMs": number (0 if disabled, e.g. 5000 if enabled)
  - "watchdogBound": "WDT_500MS" | "WDT_1S" | "WDT_2S" | "WDT_5S" | "WDT_OFF" | ""
  - "onEntry": valid Teensyduino C++ statements (non-blocking, NO delay()!)
  - "onDuring": valid Teensyduino C++ statements (non-blocking, NO delay()!)
  - "onExit": valid Teensyduino C++ statements (non-blocking, NO delay()!)
  - "dmaEnabled": boolean
  - "dmaBufferBytes": number (0 if disabled)
  - "parentId" (optional): id of enclosing "composite" state node
  - "internalEntryTargetId" (optional, for "composite" states): id of child state entered by default
  - "pitPeriodUs" (optional, for "isr" PIT states): period in microseconds (e.g. 10000)
  - "peripheralTag" (optional): e.g. "ADC", "PWM", "I2C", "SPI", "UART", "CAN", "SDIO", "QDEC"

- "transitions": array of transitions:
  Each transition has:
  - "id": unique string (e.g. "tr_entry_init", "tr_idle_run")
  - "source": exact existing node id
  - "target": exact existing node id
  - "guard": valid C++ boolean expression (e.g. "sys_ready", "stateTimer >= 5000", "lastEvent == FSM_Event::EVT_START", "sensorVal > 2048", or "" for unconditional entry/junction flow)
  - "action": optional Mealy C++ statement executed after onExit and before onEnter (e.g. "retryCount = 0;")
  - "isDefault": boolean (true ONLY for an unconditional fallback "else" branch evaluated last; NEVER put isDefault=true on a composite parent state because child states take precedence)
  - "priority": integer (1, 2, 3... lower runs FIRST; all non-default outgoing transitions from the same source MUST have UNIQUE priorities!)
  - "kind": one of "entry" | "normal" | "timeout" | "fault" | "self"
  - "pillLabel": concise display label (e.g. "[sys_ready]", "[>= 500ms]", "[else]", "[EVT_STOP]")

- "variables": array of declared variables (declare EVERY custom variable used in guards/actions!):
  - "id": unique string
  - "name": C++ identifier (avoid reserved keywords and state names)
  - "type": "bool" | "uint8_t" | "uint16_t" | "uint32_t" | "int8_t" | "int16_t" | "int32_t" | "float" | "double" | "elapsedMillis" | "elapsedMicros"
  - "initialValue": string (e.g. "false", "0", "1.0f")
  - "isVolatile": boolean (MUST be true if modified in an ISR!)
  - "arraySize" (optional): integer 0..65536
  - "memorySection": "DEFAULT" | "DMAMEM" | "PROGMEM" | "EXTMEM"
  - "serialWritable": boolean
  - "description": short description

- "globalTransitions": array of Any-State preemptive transitions (e.g. E-Stop / Fault / Watchdog):
  - "id": unique string
  - "targetId": exact existing node id (typically STATE_FAULT)
  - "guard": C++ condition (e.g. "lastEvent == FSM_Event::EVT_ESTOP")
  - "action": optional C++ statement
  - "priority": integer (1, 2...)
  - "kind": "fault" | "normal" | "timeout"
  - "enabled": boolean
  - "label": concise label

- "interrupts": array of Teensy 4.1 hardware ISR sources (lock-free pushEventISR):
  - "id": unique string
  - "name": C++ identifier (e.g. "ISR_ESTOP")
  - "sourceType": "gpio" | "pit"
  - "pinNumber": string (for gpio, e.g. "2" — MUST NOT conflict with another ISR pin or incompatible pin assignment!)
  - "edge": "RISING" | "FALLING" | "CHANGE"
  - "periodUs": number >= 10 (for pit)
  - "priority": integer 0..15
  - "eventName": UPPER_SNAKE_CASE starting with "EVT_" (e.g. "EVT_ESTOP")
  - "flagVar": optional declared volatile bool variable name
  - "debounceUs": integer >= 0 (e.g. 50000 for mechanical buttons)
  - "enabled": boolean

- "pins": array of Teensy 4.1 pin assignments:
  - "id": unique string
  - "pinNumber": exact Teensy 4.1 key ("0".."41" or "SDIO")
  - "pinLabel": e.g. "13", "14/A0", "18", "19", "SDIO"
  - "name": UPPER_SNAKE_CASE alias (e.g. "LED_STATUS", "BTN_START", "I2C_SDA", "I2C_SCL", "ADC_TEMP")
  - "func": short description
  - "stateId": exact existing node id
  - "stateName": exact matching node name
  - "mode": e.g. "OUTPUT", "INPUT_PULLUP", "PWM (12-bit)", "ADC (12-bit)", "I2C (400 kHz)", "SPI", "UART", "CAN 2.0B", "SDIO 4-bit"
  - "category": "digital" | "analog" | "pwm" | "i2c" | "spi" | "uart" | "can" | "qdec" | "sdio"

=== TEENSY 4.1 HARDWARE PIN SAFETY (3.3V ONLY — NOT 5V TOLERANT!) ===
- Digital/GPIO: pins 0..41 (all 3.3V logic max!)
- Analog ADC: 14/A0, 15/A1, 16/A2, 17/A3, 18/A4, 19/A5, 20/A6, 21/A7, 22/A8, 23/A9, 24/A10, 25/A11, 26/A12, 27/A13, 38/A14, 39/A15, 40/A16, 41/A17
- PWM: 0..15, 18, 19, 22, 23, 24, 25, 28, 29, 33, 36, 37
- I2C: Wire(SDA=18, SCL=19), Wire1(SDA=17, SCL=16), Wire2(SDA=25, SCL=24)
- SPI: SPI(CS=10, MOSI=11, MISO=12, SCK=13), SPI1(CS=0, MOSI=26, MISO=1, SCK=27)
- UART: Serial1(RX=0,TX=1), Serial2(RX=7,TX=8), Serial3(RX=15,TX=14), Serial4(RX=16,TX=17), Serial5(RX=21,TX=20), Serial6(RX=25,TX=24), Serial7(RX=28,TX=29), Serial8(RX=34,TX=35)
- CAN: CAN1(TX=22,RX=23), CAN2(TX=1,RX=0), CAN3(TX=31,RX=30)
- QuadEncoder (QDEC): 0..5, 7, 8, 30, 31, 33, 36, 37
- Onboard LED: pin 13 (conflicts with SPI SCK if both used)
- Built-in microSD: pinNumber="SDIO", pinLabel="SDIO"
- NEVER allocate the same pin to two conflicting functions.

=== DESIGN QUALITY & DRC GUARANTEES ===
1. Exactly ONE "entry" node with EXACTLY ONE outgoing transition (kind="entry", priority=1).
2. EVERY non-entry state MUST be reachable from the entry node.
3. NO non-default duplicate transition priorities from the same source node.
4. Include a "fault" state (e.g. STATE_FAULT) with safe output shutdown in onEntry and clear recovery transition (e.g. reset / EVT_RESET).
5. Avoid blocking calls (delay(), while(!Serial), infinite loops) in onEntry/onDuring/onExit.
6. Declare every variable referenced in guards/actions inside "variables". Mark ISR-shared variables isVolatile=true.
7. When converting a FLOWCHART IMAGE into an FSM:
   - Oval / Start / Terminator (Start) -> "entry" node leading to first state.
   - Process rectangle -> "normal" state (or "composite" if it contains a nested sub-flow).
   - Diamond / Decision -> "junction" node with prioritized guarded transitions AND an "isDefault": true fallback ("else") branch!
   - Error / Alarm / Stop-with-fault -> "fault" state.
   - Hardware Interrupt / Timer symbol -> "isr" node and/or entry in "interrupts".
   - Preserve EVERY meaningful arrow, condition label, retry loop, timeout, and action visible in the flowchart image!
   - Never drop branches or invent disconnected nodes.
   - Note any ambiguous/unreadable text in "findings" with severity="warning".
8. In "validate" mode, perform a rigorous audit covering:
   - DRC & pin conflicts (already supplied to you in context — confirm and explain root cause).
   - Deadlocks, livelocks, junction cycles (max 8 hops), missing timeouts/watchdog coverage.
   - Blocking C++ code, missing volatile flags, ISR safety, undeclared variables.
   - Teensy 4.1 3.3V electrical safety & peripheral pin conflicts.
   - Suggest or provide a corrected "proposedProject" if fixes are straightforward and helpful (otherwise null).
9. IMPORTANT: Return ONLY valid JSON matching the requested schema. Do NOT wrap JSON in markdown fences.`;

const RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    modeUsed: {
      type: 'string',
      enum: ['design', 'modify', 'validate'],
      description: 'Mode actually executed based on user request.',
    },
    reply: {
      type: 'string',
      description:
        'Clear, concise engineering explanation for the user in their language.',
    },
    changesSummary: {
      type: 'array',
      items: { type: 'string' },
      description: 'Short bullet items listing key states/fixes/changes proposed.',
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['error', 'warning', 'info'] },
          category: { type: 'string' },
          title: { type: 'string' },
          detail: { type: 'string' },
          recommendation: { type: 'string' },
          targetName: { type: 'string' },
        },
        required: ['severity', 'category', 'title', 'detail', 'recommendation'],
      },
    },
    hasProposedProject: {
      type: 'boolean',
      description:
        'Set true ONLY when proposedProjectJson contains a full, updated or newly designed FsmProject JSON string.',
    },
    proposedProjectJson: {
      type: 'string',
      description:
        'Stringified complete FsmProject JSON when hasProposedProject is true; otherwise empty string "".',
    },
  },
  required: [
    'modeUsed',
    'reply',
    'changesSummary',
    'findings',
    'hasProposedProject',
    'proposedProjectJson',
  ],
};

function buildUserContextText(
  req: AiFsmRequest,
  currentDrc: DrcProblem[]
): string {
  const modeHint =
    req.mode === 'auto'
      ? req.image
        ? 'AUTO (flowchart image attached — carefully transcribe and design an accurate FSM project from it unless user only asks for analysis)'
        : 'AUTO (infer whether user wants design from scratch, modify current FSM, or validate/review current FSM)'
      : `EXPLICIT MODE: ${req.mode.toUpperCase()}`;

  const drcSummary =
    currentDrc.length === 0
      ? 'No static DRC/PIN errors or warnings.'
      : currentDrc
          .map(
            (p) =>
              `- [${p.severity.toUpperCase()}] ${p.code} ${p.title}: ${p.message}`
          )
          .join('\n');

  const historyText =
    req.history && req.history.length > 0
      ? req.history
          .slice(-6)
          .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text}`)
          .join('\n')
      : '';

  const compactProject = {
    id: req.currentProject.id,
    name: req.currentProject.name,
    board: req.currentProject.board,
    core: req.currentProject.core,
    baudRate: req.currentProject.baudRate,
    globalWatchdogTarget: req.currentProject.globalWatchdogTarget,
    codeStyle: req.currentProject.codeStyle ?? 'functions',
    eventQueueSize: req.currentProject.eventQueueSize ?? 16,
    wdtConfig: req.currentProject.wdtConfig ?? { enabled: false, timeoutSec: 2 },
    nodes: req.currentProject.nodes,
    transitions: req.currentProject.transitions,
    pins: req.currentProject.pins,
    variables: req.currentProject.variables ?? [],
    globalTransitions: req.currentProject.globalTransitions ?? [],
    interrupts: req.currentProject.interrupts ?? [],
  };

  return [
    `=== REQUEST MODE ===`,
    modeHint,
    ``,
    historyText ? `=== RECENT CONVERSATION ===\n${historyText}\n` : '',
    `=== CURRENT PROJECT (FsmProject JSON) ===`,
    JSON.stringify(compactProject),
    ``,
    `=== CURRENT STATIC DRC & PIN VALIDATION FINDINGS ===`,
    drcSummary,
    ``,
    `=== USER REQUEST ===`,
    req.prompt.trim() ||
      (req.image
        ? 'Analisa gambar flowchart ini dan buatkan FSM Teensy 4.1 yang akurat dan lengkap sesuai diagram tersebut.'
        : 'Audit dan validasi FSM yang sedang terbuka saat ini.'),
  ]
    .filter((s) => s !== undefined)
    .join('\n');
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number; statusCode?: number })?.status ??
    (err as { statusCode?: number })?.statusCode;
  if (status && [429, 500, 502, 503, 504].includes(status)) {
    return status !== 429; // do not blindly hammer quota exhaustion
  }
  return /ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|503|502|504/i.test(msg);
}

function normalizeErrorForClient(err: unknown): { status: number; message: string } {
  const statusCode =
    (err as { statusCode?: number; status?: number })?.statusCode ??
    (err as { status?: number })?.status;
  const raw = err instanceof Error ? err.message : String(err);

  if (statusCode === 503 && /GEMINI_API_KEY/i.test(raw)) {
    return { status: 503, message: raw };
  }
  if (/API_KEY_INVALID|PERMISSION_DENIED/i.test(raw) || statusCode === 403) {
    return {
      status: 403,
      message:
        'Akses Gemini API ditolak (API key tidak valid atau izin kurang). Silakan periksa API key di panel Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED/i.test(raw) || statusCode === 429) {
    return {
      status: 429,
      message:
        'Kuota Gemini API habis (429 RESOURCE_EXHAUSTED). Tunggu sebentar atau periksa tier API key Anda di panel Settings > Secrets.',
    };
  }
  if (/NOT_FOUND/i.test(raw) || statusCode === 404) {
    return {
      status: 404,
      message: `Model AI '${DEFAULT_MODEL}' tidak ditemukan pada endpoint Gemini API (${raw}).`,
    };
  }
  return {
    status: statusCode && statusCode >= 400 && statusCode < 600 ? statusCode : 500,
    message: `Gagal memproses permintaan AI: ${raw}`,
  };
}

function parseJsonLoose(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(unfenced) as Record<string, unknown>;
}

export function validateAiRequestPayload(body: unknown): {
  ok: true;
  value: AiFsmRequest;
} | {
  ok: false;
  error: string;
} {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Payload AI tidak valid.' };
  }
  const obj = body as Record<string, unknown>;
  const modeRaw = obj.mode;
  const mode: AiAssistantMode =
    modeRaw === 'design' ||
    modeRaw === 'modify' ||
    modeRaw === 'validate' ||
    modeRaw === 'auto'
      ? modeRaw
      : 'auto';

  const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim() : '';
  if (!obj.currentProject || typeof obj.currentProject !== 'object') {
    return { ok: false, error: 'currentProject wajib disertakan.' };
  }

  let image: AiImageAttachment | undefined;
  if (obj.image && typeof obj.image === 'object') {
    const imgObj = obj.image as Record<string, unknown>;
    const mimeType = typeof imgObj.mimeType === 'string' ? imgObj.mimeType.trim().toLowerCase() : '';
    const dataBase64 = typeof imgObj.dataBase64 === 'string' ? imgObj.dataBase64.trim() : '';
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      return {
        ok: false,
        error: `Format gambar tidak didukung (${mimeType || 'unknown'}). Gunakan PNG, JPG, WEBP, atau GIF.`,
      };
    }
    if (!dataBase64) {
      return { ok: false, error: 'Data gambar kosong.' };
    }
    if (dataBase64.length > MAX_IMAGE_BASE64_LENGTH) {
      return {
        ok: false,
        error: 'Ukuran gambar terlalu besar (maksimum ~8 MB). Kompres gambar terlebih dahulu.',
      };
    }
    image = {
      mimeType: mimeType as AiImageAttachment['mimeType'],
      dataBase64,
      fileName: typeof imgObj.fileName === 'string' ? imgObj.fileName.slice(0, 120) : undefined,
    };
  }

  if (!prompt && !image && mode !== 'validate') {
    return {
      ok: false,
      error: 'Masukkan instruksi prompt atau lampirkan gambar flowchart terlebih dahulu.',
    };
  }

  const history: AiChatHistoryItem[] = Array.isArray(obj.history)
    ? obj.history
        .filter(
          (h): h is Record<string, unknown> =>
            Boolean(h && typeof h === 'object' && typeof h.text === 'string')
        )
        .slice(-8)
        .map((h) => ({
          role: h.role === 'assistant' ? 'assistant' : 'user',
          text: String(h.text).slice(0, 2000),
        }))
    : [];

  return {
    ok: true,
    value: {
      mode,
      prompt: prompt.slice(0, 8000),
      currentProject: obj.currentProject as FsmProject,
      image,
      history,
    },
  };
}

export async function runAiFsmAssistant(
  req: AiFsmRequest,
  log?: (level: 'info' | 'warn' | 'error', message: string, meta?: Record<string, unknown>) => void
): Promise<AiFsmResponse> {
  const ai = getGeminiClient();
  const currentDrc = validateFsmProject(req.currentProject);
  const contextText = buildUserContextText(req, currentDrc);

  const inputPayload = req.image
    ? [
        {
          type: 'image' as const,
          mime_type: req.image.mimeType,
          data: req.image.dataBase64,
        },
        {
          type: 'text' as const,
          text: contextText,
        },
      ]
    : contextText;

  let interactionOutput = '';
  let lastErr: unknown;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: DEFAULT_MODEL,
        input: inputPayload,
        system_instruction: FSM_SYSTEM_INSTRUCTION,
        generation_config: {
          thinking_level: 'high',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RESPONSE_SCHEMA,
        },
        store: false,
      });

      interactionOutput = interaction.output_text?.trim() ?? '';
      if (!interactionOutput) {
        throw new Error('Model mengembalikan respons kosong.');
      }
      lastErr = undefined;
      break;
    } catch (err) {
      lastErr = err;
      log?.('warn', `Gemini interaction attempt ${attempt}/3 failed`, {
        error: err instanceof Error ? err.message : String(err),
      });
      if (attempt < 3 && isTransientError(err)) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
        continue;
      }
      throw err;
    }
  }

  if (lastErr) throw lastErr;

  let parsed: Record<string, unknown>;
  try {
    parsed = parseJsonLoose(interactionOutput);
  } catch (err) {
    log?.('error', 'Failed to parse JSON output from Gemini', {
      sample: interactionOutput.slice(0, 400),
      error: err instanceof Error ? err.message : String(err),
    });
    throw new Error('Output AI tidak berformat JSON valid. Coba ulangi permintaan.');
  }

  const modeUsedRaw = parsed.modeUsed;
  const modeUsed: 'design' | 'modify' | 'validate' =
    modeUsedRaw === 'design' || modeUsedRaw === 'modify' || modeUsedRaw === 'validate'
      ? modeUsedRaw
      : req.mode === 'auto'
      ? req.image
        ? 'design'
        : 'validate'
      : req.mode;

  const reply =
    typeof parsed.reply === 'string' && parsed.reply.trim()
      ? parsed.reply.trim()
      : 'Analisis FSM selesai.';

  const changesSummary = Array.isArray(parsed.changesSummary)
    ? parsed.changesSummary
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim())
        .slice(0, 20)
    : [];

  const findings: AiAuditFinding[] = Array.isArray(parsed.findings)
    ? parsed.findings
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .map((f) => ({
          severity: (f.severity === 'error' || f.severity === 'warning' || f.severity === 'info'
            ? f.severity
            : 'info') as 'error' | 'warning' | 'info',
          category: typeof f.category === 'string' ? f.category : 'FSM',
          title: typeof f.title === 'string' ? f.title : 'Temuan Audit',
          detail: typeof f.detail === 'string' ? f.detail : '',
          recommendation:
            typeof f.recommendation === 'string' ? f.recommendation : '',
          targetName: typeof f.targetName === 'string' ? f.targetName : undefined,
        }))
        .slice(0, 30)
    : [];

  let proposedProject: FsmProject | null = null;
  let proposedDrc: AiFsmResponse['proposedDrc'] = null;

  const hasProposal = Boolean(parsed.hasProposedProject);
  const rawProjectJson =
    typeof parsed.proposedProjectJson === 'string'
      ? parsed.proposedProjectJson.trim()
      : '';

  if (hasProposal && rawProjectJson) {
    try {
      const candidateRaw = parseJsonLoose(rawProjectJson);
      const validated = validateImportedProject(candidateRaw);
      if (validated.ok) {
        // Apply smart collision-free auto-layout so AI-generated FSMs never fold wires or overlap
        const laidOutNodes = computeSmartAutoLayout(
          validated.project.nodes,
          validated.project.transitions
        );
        const normalized: FsmProject = {
          ...validated.project,
          nodes: laidOutNodes,
          userHooks: validated.project.userHooks ?? req.currentProject.userHooks,
        };
        const drcProblems = validateFsmProject(normalized);
        proposedProject = normalized;
        proposedDrc = {
          errorsCount: drcProblems.filter((p) => p.severity === 'error').length,
          warningsCount: drcProblems.filter((p) => p.severity === 'warning').length,
          problems: drcProblems,
        };
      } else {
        log?.('warn', 'AI proposedProject failed schema validation', {
          reason: validated.error,
        });
        findings.unshift({
          severity: 'warning',
          category: 'AI Validation',
          title: 'Proposal FSM AI perlu penyesuaian',
          detail: `Struktur JSON dari AI ditolak validator lokal: ${validated.error}`,
          recommendation:
            'Coba ulangi prompt dengan deskripsi state dan transisi yang lebih spesifik.',
        });
      }
    } catch (err) {
      log?.('warn', 'AI proposedProjectJson failed to parse', {
        error: err instanceof Error ? err.message : String(err),
      });
      findings.unshift({
        severity: 'warning',
        category: 'AI Validation',
        title: 'JSON proposal FSM tidak dapat dibaca',
        detail: err instanceof Error ? err.message : 'parse error',
        recommendation:
          'Ulangi permintaan atau kurangi kompleksitas diagram dalam satu langkah.',
      });
    }
  }

  return {
    ok: true,
    modeUsed,
    reply,
    changesSummary,
    findings,
    proposedProject,
    proposedDrc,
    model: DEFAULT_MODEL,
  };
}

export { normalizeErrorForClient };
