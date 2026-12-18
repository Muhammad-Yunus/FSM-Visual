import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { computeMemoryMetrics, generateTeensyCode } from './src/engine/codegen.ts';
import { validateFsmProject } from './src/engine/drc.ts';
import type { FsmProject, SerialPortInfo } from './src/types/fsm.ts';

const PORT = 3000;
const WORKSPACE_ROOT = path.resolve(process.cwd(), 'workspace');
const SKETCH_DIR = path.resolve(WORKSPACE_ROOT, 'sketch');
const BUILD_DIR = path.resolve(process.cwd(), 'build');

const PORT_ALLOWLIST_REGEX =
  /^(\/dev\/tty[A-Za-z0-9._-]+|\/dev\/cu\.[A-Za-z0-9._-]+|COM\d{1,3}|usb:[A-Za-z0-9._:/-]+)$/;

const sseClients = new Set<express.Response>();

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

  await Promise.all([
    fs.writeFile(dirInoFile, bundle.ino, 'utf8'),
    fs.writeFile(cppFile, bundle.cpp, 'utf8'),
    fs.writeFile(pinHeaderFile, bundle.pinConfigH, 'utf8'),
  ]);

  return { bundle, cppFile, dirInoFile };
}

interface SpawnResult {
  code: number;
  stdout: string;
  stderr: string;
  enoent: boolean;
}

function runProcess(
  command: string,
  args: string[],
  onLine?: (stream: 'stdout' | 'stderr', line: string) => void
): Promise<SpawnResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    const child = spawn(command, args, { shell: false });

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      resolve({
        code: -1,
        stdout,
        stderr: err.message,
        enoent: err.code === 'ENOENT',
      });
    });

    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stdout += text;
      if (onLine) {
        for (const line of text.split(/\r?\n/)) {
          if (line) onLine('stdout', line);
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderr += text;
      if (onLine) {
        for (const line of text.split(/\r?\n/)) {
          if (line) onLine('stderr', line);
        }
      }
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      resolve({
        code: code ?? 0,
        stdout,
        stderr,
        enoent: false,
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
  app.use(express.json({ limit: '2mb' }));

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
    const result = await runProcess('arduino-cli', [
      'board',
      'list',
      '--format',
      'json',
    ]);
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
    if (!isValidProjectPayload(req.body)) {
      res.status(400).json({ error: 'Invalid FSM project payload' });
      return;
    }

    const problems = validateFsmProject(req.body);
    const errors = problems.filter((p) => p.severity === 'error');
    if (errors.length > 0) {
      const logLines = [
        `[DRC] Build aborted: ${errors.length} critical validation error(s) detected.`,
        ...errors.map((e) => `  [${e.code}] ${e.title}: ${e.message}`),
      ];
      for (const line of logLines) {
        broadcastSse('build-log', { stream: 'stderr', line });
      }
      res.status(422).json({
        ok: false,
        blockedByDrc: true,
        problems,
        logs: logLines,
      });
      return;
    }

    try {
      await ensureSketchFiles(req.body);
      const logs: string[] = [];
      const emit = (stream: 'stdout' | 'stderr', line: string) => {
        logs.push(line);
        broadcastSse('build-log', { stream, line });
      };

      const cmdArgs = [
        'compile',
        '--fqbn',
        'teensy:avr:teensy41',
        '--output-dir',
        BUILD_DIR,
        SKETCH_DIR,
      ];
      emit('stdout', `$ arduino-cli ${cmdArgs.join(' ')}`);

      const cliRes = await runProcess('arduino-cli', cmdArgs, emit);
      if (cliRes.enoent) {
        emit('stderr', '[Build] arduino-cli binary not found on host PATH.');
        res.status(503).json({
          ok: false,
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

      res.status(cliRes.code === 0 ? 200 : 422).json({
        ok: cliRes.code === 0,
        compiler: 'arduino-cli (teensy:avr:teensy41)',
        cliInstalled: true,
        exitCode: cliRes.code,
        hexReady: hexExists,
        logs,
        metrics,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Build failed',
      });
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
    } catch {
      res.status(404).json({
        error: 'No compiled .hex firmware found. Run Build first.',
      });
    }
  });

  app.post('/api/flash', async (req, res) => {
    const port =
      typeof (req.body as { port?: unknown })?.port === 'string'
        ? (req.body as { port: string }).port.trim()
        : '';

    if (!PORT_ALLOWLIST_REGEX.test(port)) {
      res.status(400).json({
        ok: false,
        error:
          'No valid hardware port selected. Connect a Teensy 4.1 USB port first.',
      });
      return;
    }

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

    const cliRes = await runProcess('arduino-cli', uploadArgs, emit);
    res.status(cliRes.code === 0 ? 200 : 500).json({
      ok: cliRes.code === 0,
      exitCode: cliRes.code,
      logs,
    });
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
