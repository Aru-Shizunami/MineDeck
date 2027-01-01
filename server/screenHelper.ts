import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export function expandHomeDir(inputPath: string): string {
  const trimmed = inputPath.trim();
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/')) return path.join(os.homedir(), trimmed.slice(2));
  return trimmed;
}

export function sanitizeScreenSession(raw: string | undefined): string {
  const cleaned = (raw || '').trim();
  if (!cleaned) return '';
  if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(cleaned)) return '';
  return cleaned;
}

export function readServerProperties(serverDir: string): Record<string, string> {
  const propPath = path.join(serverDir, 'server.properties');
  const map: Record<string, string> = {};
  if (!fs.existsSync(propPath)) return map;
  try {
    const content = fs.readFileSync(propPath, 'utf8');
    for (const raw of content.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const idx = line.indexOf('=');
      if (idx <= 0) continue;
      map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  } catch {
    // ignore read errors
  }
  return map;
}

export function checkTcpPortOpen(port: number, host = '127.0.0.1', timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let settled = false;
    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve(open);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(port, host);
  });
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isScreenSessionActive(sessionName: string): boolean {
  const safe = sanitizeScreenSession(sessionName);
  if (!safe) return false;
  let output = '';
  try {
    output = execFileSync('screen', ['-list'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const e = err as { stdout?: string | Buffer; stderr?: string | Buffer };
    output = `${String(e.stdout || '')}\n${String(e.stderr || '')}`;
  }
  const pattern = new RegExp(`^\\s*\\d+\\.${escapeRegExp(safe)}\\s`, 'm');
  return pattern.test(output);
}

/**
 * Safely injects a Minecraft console command into a GNU Screen session without shell
 * interpretation and without triggering GNU Screen caret (^C, ^M, etc.) control escapes.
 */
export function sendScreenCommand(sessionName: string, rawCommand: string): void {
  const safe = sanitizeScreenSession(sessionName);
  if (!safe) throw new Error('Nama sesi screen tidak valid.');
  const clean = rawCommand.replace(/[\x00-\x1f\x7f]/g, '').trim().replace(/^\//, '');
  if (!clean) throw new Error('Perintah kosong.');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'minedeck-scr-'));
  const tmpFile = path.join(tmpDir, 'cmd.txt');
  try {
    fs.writeFileSync(tmpFile, `${clean}\n`, { encoding: 'utf8', mode: 0o600 });
    execFileSync('screen', ['-S', safe, '-p', '0', '-X', 'readbuf', tmpFile], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    execFileSync('screen', ['-S', safe, '-p', '0', '-X', 'paste', '.'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

export function startScreenServer(opts: {
  sessionName: string;
  serverDir: string;
  javaBin: string;
  minRamMb: number;
  maxRamMb: number;
  extraArgs: string[];
  jarPath: string;
}): void {
  const safe = sanitizeScreenSession(opts.sessionName);
  if (!safe) throw new Error('Nama sesi screen tidak valid.');
  const args = [
    '-dmS',
    safe,
    opts.javaBin,
    `-Xms${Math.max(256, opts.minRamMb)}M`,
    `-Xmx${Math.max(512, opts.maxRamMb)}M`,
    ...opts.extraArgs,
    '-jar',
    opts.jarPath,
    'nogui',
  ];
  execFileSync('screen', args, {
    cwd: opts.serverDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function killScreenSession(sessionName: string): void {
  const safe = sanitizeScreenSession(sessionName);
  if (!safe) throw new Error('Nama sesi screen tidak valid.');
  execFileSync('screen', ['-S', safe, '-X', 'quit'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
