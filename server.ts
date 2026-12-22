import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { computeMemoryMetrics, generateTeensyCode } from './src/engine/codegen.ts';
import { validateFsmProject } from './src/engine/drc.ts';
import {
  normalizeErrorForClient,
  runAiFsmAssistant,
  validateAiRequestPayload,
} from './src/server/aiFsmAssistant.ts';
import type { FsmProject, SerialPortInfo } from './src/types/fsm.ts';

const PORT = 3000;
const WORKSPACE_ROOT = path.resolve(process.cwd(), 'workspace');
const SKETCH_DIR = path.resolve(WORKSPACE_ROOT, 'sketch');
const BUILD_DIR = path.resolve(process.cwd(), 'build');

const PORT_ALLOWLIST_REGEX =
  /^(\/dev\/tty[A-Za-z0-9._-]+|\/dev\/cu\.[A-Za-z0-9._-]+|COM\d{1,3}|usb:[A-Za-z0-9._:/-]+)$/;

const sseClients = new Set<express.Response>();
let activeJob: { id: string; kind: 'build' | 'flash'; startedAt: number } | null = null;

function makeJobId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function serverLog(
  level: 'info' | 'warn' | 'error',
  scope: string,
  message: string,
  meta?: Record<string, unknown>
) {
  const ts = new Date().toISOString();
  const suffix = meta ? ` ${JSON.stringify(meta)}` : '';
  const line = `[${ts}] [${level.toUpperCase()}] [${scope}] ${message}${suffix}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

function broadcastSse(event: string, payload: Record<string, unknown>) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(frame);
    } catch {
      sseClients.delete(res);
    }
  }
}

function assertConfined(targetPath: string, baseDir: string): string {
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(baseDir + path.sep) && resolved !== baseDir) {
    throw new Error('Path confinement violation');
  }
  return resolved;
}

function isValidProjectPayload(body: unknown): body is FsmProject {
  if (!body || typeof body !== 'object') return false;
  const obj = body as Record<string, unknown>;
  return (
    typeof obj.name === 'string' &&
    Array.isArray(obj.nodes) &&
    Array.isArray(obj.transitions) &&
    Array.isArray(obj.pins)
  );
}

async function writeFileIfChanged(filePath: string, content: string): Promise<boolean> {
  try {
    const existing = await fs.readFile(filePath, 'utf8');
    if (existing === content) return false;
  } catch {
    // File doesn't exist yet or unreadable — write fresh
  }
  await fs.writeFile(filePath, content, 'utf8');
  return true;
}

async function ensureSketchFiles(project: FsmProject) {
  await fs.mkdir(SKETCH_DIR, { recursive: true });
  await fs.mkdir(BUILD_DIR, { recursive: true });

  // Clean up any stale extra .ino files so arduino-cli sees strictly sketch.ino
  const existing = await fs.readdir(SKETCH_DIR).catch(() => []);
  for (const fname of existing) {
    if (fname.endsWith('.ino') && fname !== 'sketch.ino') {
      await fs.unlink(assertConfined(path.join(SKETCH_DIR, fname), SKETCH_DIR)).catch(() => {});
    }
  }

  const bundle = generateTeensyCode(project);
  const dirInoFile = assertConfined(path.join(SKETCH_DIR, 'sketch.ino'), SKETCH_DIR);
  const cppFile = assertConfined(
    path.join(SKETCH_DIR, 'statechart_generated.cpp'),
    SKETCH_DIR
  );
  const pinHeaderFile = assertConfined(
    path.join(SKETCH_DIR, 'pin_config.h'),
    SKETCH_DIR
  );

  const [inoChanged, cppChanged, hdrChanged] = await Promise.all([
    writeFileIfChanged(dirInoFile, bundle.ino),
    writeFileIfChanged(cppFile, bundle.cpp),
    writeFileIfChanged(pinHeaderFile, bundle.pinConfigH),
  ]);

  return {
    bundle,
    cppFile,
    dirInoFile,
    filesUpdated: [
      ...(inoChanged ? ['sketch.ino'] : []),
      ...(cppChanged ? ['statechart_generated.cpp'] : []),
      ...(hdrChanged ? ['pin_config.h'] : []),
    ],
  };
}

interface SpawnResult {
  code: number;
  stdout: string;
  stderr: string;
  enoent: boolean;
  timedOut: boolean;
}

function runProcess(
  command: string,
  args: string[],
  onLine?: (stream: 'stdout' | 'stderr', line: string) => void,
  timeoutMs = 120_000
): Promise<SpawnResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let pendingOut = '';
    let pendingErr = '';
    let settled = false;
    let timedOut = false;

    const child = spawn(command, args, { shell: false });

    const flushPending = () => {
      if (pendingOut && onLine) onLine('stdout', pendingOut);
      if (pendingErr && onLine) onLine('stderr', pendingErr);
      pendingOut = '';
      pendingErr = '';
    };

    const timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      if (onLine) onLine('stderr', `[Process] Timeout after ${Math.round(timeoutMs / 1000)}s — terminating.`);
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      setTimeout(() => {
        if (!settled) {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
      }, 2000);
    }, timeoutMs);

    const handleChunk = (stream: 'stdout' | 'stderr', chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (stream === 'stdout') {
        stdout += text;
        pendingOut += text;
        const lines = pendingOut.split(/\r?\n/);
        pendingOut = lines.pop() ?? '';
        if (onLine) {
          for (const line of lines) if (line) onLine('stdout', line);
        }
      } else {
        stderr += text;
        pendingErr += text;
        const lines = pendingErr.split(/\r?\n/);
        pendingErr = lines.pop() ?? '';
        if (onLine) {
          for (const line of lines) if (line) onLine('stderr', line);
        }
      }
    };

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      flushPending();
      resolve({
        code: -1,
        stdout,
        stderr: err.message,
        enoent: err.code === 'ENOENT',
        timedOut,
      });
    });

    child.stdout.on('data', (chunk: Buffer) => handleChunk('stdout', chunk));
    child.stderr.on('data', (chunk: Buffer) => handleChunk('stderr', chunk));

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      flushPending();
      resolve({
        code: timedOut ? -2 : (code ?? 0),
        stdout,
        stderr,
        enoent: false,
        timedOut,
      });
    });
  });
}

function parseTeensySizeOutput(output: string) {
  // Parse teensy_size output:
  // FLASH: code:14944, data:3924, headers:8900   free for files:8098696
  //  RAM1: variables:4448, code:12392, padding:20376   free for local variables:487072
  //  RAM2: variables:12416  free for malloc/new:511872
  const flashCode = output.match(/FLASH:\s*code:(\d+),\s*data:(\d+),\s*headers:(\d+)/i);
  const ram1 = output.match(/RAM1:\s*variables:(\d+),\s*code:(\d+),\s*padding:(\d+)/i);
  const ram2 = output.match(/RAM2:\s*variables:(\d+)/i);

  const flashUsedBytes = flashCode
    ? Number(flashCode[1]) + Number(flashCode[2]) + Number(flashCode[3])
    : undefined;
  const itcmBytes = ram1 ? Number(ram1[2]) : undefined;
  const dtcmBytes = ram1 ? Number(ram1[1]) : undefined;
  const dmamemBytes = ram2 ? Number(ram2[1]) : undefined;
  const ramUsedBytes =
    dtcmBytes !== undefined ? dtcmBytes + (dmamemBytes ?? 0) : undefined;

  return {
    flashUsedBytes,
    itcmBytes,
    dtcmBytes,
    dmamemBytes,
    ramUsedBytes,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));
  app.use(
    (
      err: Error & { status?: number; type?: string },
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err && (err.status === 413 || err.type === 'entity.too.large')) {
        serverLog('warn', 'http', 'Request payload exceeded 12mb limit', { error: err.message });
        res.status(413).json({
          ok: false,
          error: 'Ukuran data/gambar terlalu besar (maksimum 12 MB). Kompres gambar terlebih dahulu.',
        });
        return;
      }
      if (err && (err instanceof SyntaxError || err.status === 400)) {
        serverLog('warn', 'http', 'Malformed JSON request body', { error: err.message });
        res.status(400).json({ ok: false, error: 'Malformed JSON request body' });
        return;
      }
      next(err);
    }
  );

  app.get('/api/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(
      `event: connected\ndata: ${JSON.stringify({ timestamp: Date.now() })}\n\n`
    );
    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      status: 'ready',
      port: PORT,
      timestamp: Date.now(),
    });
  });

  app.post('/api/project/verify', (req, res) => {
    if (!isValidProjectPayload(req.body)) {
      res.status(400).json({ error: 'Invalid FSM project payload' });
      return;
    }
    const problems = validateFsmProject(req.body);
    const errorsCount = problems.filter((p) => p.severity === 'error').length;
    const warningsCount = problems.filter((p) => p.severity === 'warning').length;
    const metrics = computeMemoryMetrics(req.body);
    res.json({
      ok: errorsCount === 0,
      problems,
      errorsCount,
      warningsCount,
      metrics,
    });
  });

  app.post('/api/project/generate', async (req, res) => {
    if (!isValidProjectPayload(req.body)) {
      res.status(400).json({ error: 'Invalid FSM project payload' });
      return;
    }
    try {
      const { bundle } = await ensureSketchFiles(req.body);
      const metrics = computeMemoryMetrics(req.body);
      res.json({ ok: true, bundle, metrics });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Code generation failed',
      });
    }
  });

  app.get('/api/ports', async (_req, res) => {
    const result = await runProcess(
      'arduino-cli',
      ['board', 'list', '--format', 'json'],
      undefined,
      15_000
    );
    if (result.enoent) {
      res.json({
        cliAvailable: false,
        ports: [] as SerialPortInfo[],
        message: 'arduino-cli not installed on host PATH',
      });
      return;
    }

    try {
      const parsed = JSON.parse(result.stdout || '{}') as {
        detected_ports?: Array<{
          port?: { address?: string; label?: string; protocol?: string };
          matching_boards?: Array<{ name?: string; fqbn?: string }>;
        }>;
      };
      const ports: SerialPortInfo[] = (parsed.detected_ports ?? [])
        .filter((item) => item.port?.address)
        .map((item) => ({
          address: item.port?.address ?? '',
          label: item.port?.label ?? item.port?.address ?? '',
          protocol: item.port?.protocol ?? 'serial',
          boardName: item.matching_boards?.[0]?.name,
          fqbn: item.matching_boards?.[0]?.fqbn,
        }));
      res.json({ cliAvailable: true, ports });
    } catch {
      res.json({ cliAvailable: true, ports: [] as SerialPortInfo[] });
    }
  });

  app.post('/api/build', async (req, res) => {
    const jobId = makeJobId('build');
    const startedAt = Date.now();
    const isClean =
      req.query.clean === 'true' ||
      Boolean((req.body as { clean?: unknown } | null)?.clean);

    if (activeJob) {
      const msg = `[Build] Another ${activeJob.kind} job (${activeJob.id}) is currently running. Please wait.`;
      serverLog('warn', jobId, msg);
      res.status(409).json({ ok: false, busy: true, error: msg });
      return;
    }

    if (!isValidProjectPayload(req.body)) {
      res.status(400).json({ error: 'Invalid FSM project payload' });
      return;
    }

    const problems = validateFsmProject(req.body);
    const errors = problems.filter((p) => p.severity === 'error');
    if (errors.length > 0) {
      const logLines = [
        `[DRC][${jobId}] Build aborted: ${errors.length} critical validation error(s) detected.`,
        ...errors.map((e) => `  [${e.code}] ${e.title}: ${e.message}`),
      ];
      for (const line of logLines) {
        broadcastSse('build-log', { stream: 'stderr', line });
      }
      serverLog('warn', jobId, 'Build blocked by DRC', { errorsCount: errors.length });
      res.status(422).json({
        ok: false,
        jobId,
        blockedByDrc: true,
        problems,
        logs: logLines,
      });
      return;
    }

    activeJob = { id: jobId, kind: 'build', startedAt };
    try {
      const logs: string[] = [];
      const emit = (stream: 'stdout' | 'stderr', line: string) => {
        logs.push(line);
        broadcastSse('build-log', { stream, line });
      };

      if (isClean) {
        emit('stdout', `[${jobId}] Clean build requested — clearing build output directory.`);
        await fs.rm(BUILD_DIR, { recursive: true, force: true }).catch(() => {});
        await fs.mkdir(BUILD_DIR, { recursive: true });
      }

      const { filesUpdated } = await ensureSketchFiles(req.body);
      emit(
        'stdout',
        `[${jobId}] Sketch sync: ${
          filesUpdated.length > 0 ? `updated ${filesUpdated.join(', ')}` : 'no file changes (cache friendly)'
        }.`
      );
      serverLog('info', jobId, 'Starting arduino-cli compile', {
        project: req.body.name,
        clean: isClean,
        filesUpdated,
      });

      const cmdArgs = [
        'compile',
        '--fqbn',
        'teensy:avr:teensy41',
        '--output-dir',
        BUILD_DIR,
        ...(isClean ? ['--clean'] : []),
        SKETCH_DIR,
      ];
      emit('stdout', `$ arduino-cli ${cmdArgs.join(' ')}`);

      const cliRes = await runProcess('arduino-cli', cmdArgs, emit, 180_000);
      const durationMs = Date.now() - startedAt;

      if (cliRes.enoent) {
        emit('stderr', `[${jobId}] arduino-cli binary not found on host PATH.`);
        serverLog('error', jobId, 'arduino-cli missing', { durationMs });
        res.status(503).json({
          ok: false,
          jobId,
          durationMs,
          compiler: 'arduino-cli',
          cliInstalled: false,
          logs,
        });
        return;
      }

      const baseMetrics = computeMemoryMetrics(req.body);
      const parsedMem = parseTeensySizeOutput(
        cliRes.stdout + '\n' + cliRes.stderr
      );
      const metrics = {
        ...baseMetrics,
        ...(parsedMem.flashUsedBytes !== undefined
          ? { flashUsedBytes: parsedMem.flashUsedBytes }
          : {}),
        ...(parsedMem.itcmBytes !== undefined
          ? { itcmBytes: parsedMem.itcmBytes }
          : {}),
        ...(parsedMem.dtcmBytes !== undefined
          ? { dtcmBytes: parsedMem.dtcmBytes }
          : {}),
        ...(parsedMem.dmamemBytes !== undefined
          ? { dmamemBytes: parsedMem.dmamemBytes }
          : {}),
        ...(parsedMem.ramUsedBytes !== undefined
          ? { ramUsedBytes: parsedMem.ramUsedBytes }
          : {}),
      };

      const hexPath = assertConfined(
        path.join(BUILD_DIR, 'sketch.ino.hex'),
        BUILD_DIR
      );
      const hexExists = await fs
        .access(hexPath)
        .then(() => true)
        .catch(() => false);

      serverLog(cliRes.code === 0 ? 'info' : 'error', jobId, 'Compile finished', {
        exitCode: cliRes.code,
        timedOut: cliRes.timedOut,
        durationMs,
        hexReady: hexExists,
      });

      res.status(cliRes.code === 0 ? 200 : cliRes.timedOut ? 504 : 422).json({
        ok: cliRes.code === 0,
        jobId,
        durationMs,
        clean: isClean,
        timedOut: cliRes.timedOut,
        compiler: 'arduino-cli (teensy:avr:teensy41)',
        cliInstalled: true,
        exitCode: cliRes.code,
        hexReady: hexExists,
        logs,
        metrics,
      });
    } catch (err) {
      serverLog('error', jobId, 'Unexpected build exception', {
        error: err instanceof Error ? err.message : String(err),
      });
      res.status(500).json({
        ok: false,
        jobId,
        error: err instanceof Error ? err.message : 'Build failed',
      });
    } finally {
      activeJob = null;
    }
  });

  app.get('/api/firmware', async (_req, res) => {
    try {
      const hexPath = assertConfined(
        path.join(BUILD_DIR, 'sketch.ino.hex'),
        BUILD_DIR
      );
      await fs.access(hexPath);
      res.download(hexPath, 'teensy41_fsm_firmware.hex');
    } catch (err) {
      serverLog('warn', 'firmware', 'Firmware .hex requested but missing', {
        error: err instanceof Error ? err.message : String(err),
      });
      res.status(404).json({
        error: 'No compiled .hex firmware found. Run Build first.',
      });
    }
  });

  app.post('/api/flash', async (req, res) => {
    const jobId = makeJobId('flash');
    const startedAt = Date.now();

    if (activeJob) {
      const msg = `[Flash] Another ${activeJob.kind} job (${activeJob.id}) is currently running. Please wait.`;
      serverLog('warn', jobId, msg);
      res.status(409).json({ ok: false, busy: true, error: msg });
      return;
    }

    const port =
      typeof (req.body as { port?: unknown })?.port === 'string'
        ? (req.body as { port: string }).port.trim()
        : '';

    if (!PORT_ALLOWLIST_REGEX.test(port)) {
      res.status(400).json({
        ok: false,
        jobId,
        error:
          'No valid hardware port selected. Connect a Teensy 4.1 USB port first.',
      });
      return;
    }

    activeJob = { id: jobId, kind: 'flash', startedAt };
    try {
      const logs: string[] = [];
      const emit = (stream: 'stdout' | 'stderr', line: string) => {
        logs.push(line);
        broadcastSse('build-log', { stream, line });
      };

      const uploadArgs = [
        'upload',
        '-p',
        port,
        '--fqbn',
        'teensy:avr:teensy41',
        '--input-dir',
        BUILD_DIR,
      ];
      emit('stdout', `$ arduino-cli ${uploadArgs.join(' ')}`);
      serverLog('info', jobId, 'Starting upload', { port });

      const cliRes = await runProcess('arduino-cli', uploadArgs, emit, 60_000);
      const durationMs = Date.now() - startedAt;
      serverLog(cliRes.code === 0 ? 'info' : 'error', jobId, 'Upload finished', {
        exitCode: cliRes.code,
        timedOut: cliRes.timedOut,
        durationMs,
      });

      res.status(cliRes.code === 0 ? 200 : cliRes.timedOut ? 504 : 500).json({
        ok: cliRes.code === 0,
        jobId,
        durationMs,
        timedOut: cliRes.timedOut,
        exitCode: cliRes.code,
        logs,
      });
    } catch (err) {
      serverLog('error', jobId, 'Unexpected flash exception', {
        error: err instanceof Error ? err.message : String(err),
      });
      res.status(500).json({
        ok: false,
        jobId,
        error: err instanceof Error ? err.message : 'Flash failed',
      });
    } finally {
      activeJob = null;
    }
  });

  app.post('/api/ai/fsm-assistant', async (req, res) => {
    const jobId = makeJobId('ai');
    const startedAt = Date.now();

    const parsed = validateAiRequestPayload(req.body);
    if (!parsed.ok) {
      serverLog('warn', jobId, 'Invalid AI assistant request', { error: parsed.error });
      res.status(400).json({ ok: false, jobId, error: parsed.error });
      return;
    }

    const aiReq = parsed.value;
    serverLog('info', jobId, 'Starting AI FSM assistant request', {
      mode: aiReq.mode,
      hasImage: Boolean(aiReq.image),
      imageMime: aiReq.image?.mimeType,
      promptLen: aiReq.prompt.length,
      nodesCount: aiReq.currentProject.nodes?.length ?? 0,
    });

    try {
      const result = await runAiFsmAssistant(aiReq, (level, message, meta) => {
        serverLog(level, jobId, message, meta);
      });
      const durationMs = Date.now() - startedAt;
      serverLog('info', jobId, 'AI FSM assistant request completed', {
        modeUsed: result.modeUsed,
        model: result.model,
        findingsCount: result.findings.length,
        hasProposedProject: Boolean(result.proposedProject),
        proposedErrors: result.proposedDrc?.errorsCount ?? null,
        proposedWarnings: result.proposedDrc?.warningsCount ?? null,
        durationMs,
      });
      res.json({ ...result, jobId, durationMs });
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const mapped = normalizeErrorForClient(err);
      serverLog('error', jobId, 'AI FSM assistant request failed', {
        status: mapped.status,
        error: mapped.message,
        durationMs,
      });
      res.status(mapped.status).json({
        ok: false,
        jobId,
        durationMs,
        error: mapped.message,
      });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FSM Visual server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start FSM Visual server:', err);
  process.exit(1);
});
