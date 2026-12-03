// Clearlist's secret store (auto-apply plan D, milestone M2): ATS account passwords and the mail
// credential, kept in Windows Credential Manager as generic credentials named "Clearlist/<name>",
// for this Windows user on this PC only. Nothing secret goes to SQLite, logs, .env or any HTTP
// route; the only way to see a secret is `node tools/vault.js show <name>` in a terminal.
// Protects against another Windows user or a copied disk, not against malware running as you.
//
// The backend is a PowerShell script (wincred.ps1) that calls advapi32 Cred* through P/Invoke, so
// there is no new dependency. Requests go over stdin, never the command line. Tests inject an
// in-memory backend.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PREFIX = 'Clearlist/';
// e.g. workday:acme, greenhouse:acme, mail:gmail. Lower case, so names cannot collide by case.
export const NAME = /^[a-z0-9][a-z0-9:._-]{0,99}$/;
const MAX_BYTES = 2560; // Credential Manager's limit for a generic credential

export class VaultError extends Error {}

export function nameProblem(name) {
  return NAME.test(String(name || '')) ? null : `"${name}" is not a secret name: lower-case letters, digits and : . _ - only, up to 100 characters, for example workday:acme`;
}

function check(name) {
  const p = nameProblem(name);
  if (p) throw new VaultError(p);
  return `${PREFIX}${name}`;
}

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'wincred.ps1');
// The full path, so a powershell.exe earlier on PATH (or in the working folder) is never run.
const powershell = (env = process.env) => path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

/** The Credential Manager backend: one PowerShell run per call, request on stdin. */
export function winCredBackend({ run = spawnSync, platform = process.platform, env = process.env } = {}) {
  function call(req) {
    if (platform !== 'win32') throw new VaultError('The secret store uses Windows Credential Manager, so it works on Windows only.');
    const r = run(powershell(env), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { input: JSON.stringify(req), encoding: 'utf8', windowsHide: true, timeout: 60_000 });
    if (r.error) throw new VaultError(`Could not start PowerShell: ${r.error.message}`);
    let reply;
    try { reply = JSON.parse(String(r.stdout || '').trim()); } catch {
      // stderr carries PowerShell's own error (policy, Add-Type), never the request.
      const why = String(r.stderr || '').split(/\r?\n/).find((l) => l.trim());
      throw new VaultError(`Credential Manager gave no answer (exit ${r.status})${why ? `: ${why.trim().slice(0, 200)}` : '.'}`);
    }
    if (!reply.ok) throw new VaultError(`Credential Manager: ${reply.error}`);
    return reply;
  }
  return {
    set: (target, secret) => { call({ op: 'set', target, secret }); },
    get: (target) => { const r = call({ op: 'get', target }); return r.found ? r.secret : null; },
    delete: (target) => call({ op: 'delete', target }).deleted === true,
    // The script lists only Clearlist/ entries, so no prefix is sent.
    list: () => call({ op: 'list' }).targets || [],
  };
}

/** An in-memory backend for tests. */
export function memoryBackend() {
  const m = new Map();
  return {
    set: (t, s) => { m.set(t, s); },
    get: (t) => (m.has(t) ? m.get(t) : null),
    delete: (t) => m.delete(t),
    list: (prefix) => [...m.keys()].filter((k) => k.startsWith(prefix)),
    _map: m,
  };
}

export function createVault({ backend = winCredBackend() } = {}) {
  return {
    /** Secret names (never values), sorted. */
    list: () => backend.list(PREFIX).map((t) => t.slice(PREFIX.length)).sort(),
    /** The secret, or null when there is none. */
    get: (name) => backend.get(check(name)),
    has: (name) => backend.get(check(name)) != null,
    set(name, secret) {
      const target = check(name);
      const s = String(secret ?? '');
      if (!s) throw new VaultError('An empty secret is not stored.');
      if (/[\r\n\0]/.test(s)) throw new VaultError('A secret cannot contain line breaks.');
      if (Buffer.byteLength(s, 'utf8') > MAX_BYTES) throw new VaultError(`A secret can be at most ${MAX_BYTES} bytes.`);
      backend.set(target, s);
    },
    /** Whether something was deleted. */
    delete: (name) => backend.delete(check(name)),
  };
}
