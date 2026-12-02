// Auto-apply milestone M2: the secret store (plan D). Windows Credential Manager behind
// server/secrets/vault.js, a terminal tool (tools/vault.js), and a data folder outside OneDrive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createVault, memoryBackend, winCredBackend, nameProblem, PREFIX, VaultError } from '../../server/secrets/vault.js';
import { dataDirProblem, repoRoot } from '../../server/config.js';
import { main } from '../../tools/vault.js';

const canary = () => `canary-${crypto.randomUUID()}`;

test('names are lower-case words with : . _ -; anything else is refused', () => {
  for (const ok of ['workday:acme', 'mail:gmail', 'greenhouse:acme-co', 'x', 'a.b_c-1']) assert.equal(nameProblem(ok), null, ok);
  for (const bad of ['', 'Workday:Acme', ':x', '../x', 'a/b', 'a b', 'x'.repeat(101), 'a\\b', undefined]) assert.ok(nameProblem(bad), String(bad));
});

test('round trip through a vault: set, get, list names only, delete', () => {
  const backend = memoryBackend();
  const v = createVault({ backend });
  const s = canary();
  v.set('workday:acme', s);
  assert.equal(v.get('workday:acme'), s);
  assert.ok(v.has('workday:acme'));
  assert.deepEqual([...backend._map.keys()], [`${PREFIX}workday:acme`], 'stored under the Clearlist/ prefix');
  v.set('mail:gmail', 'x');
  assert.deepEqual(v.list(), ['mail:gmail', 'workday:acme']);
  assert.ok(!JSON.stringify(v.list()).includes(s), 'list never shows a value');
  assert.equal(v.delete('workday:acme'), true);
  assert.equal(v.delete('workday:acme'), false);
  assert.equal(v.get('workday:acme'), null);
});

test('bad secrets and names are refused before anything is stored', () => {
  const backend = memoryBackend();
  const v = createVault({ backend });
  assert.throws(() => v.set('x', ''), VaultError);
  assert.throws(() => v.set('x', 'a\nb'), /line breaks/);
  assert.throws(() => v.set('x', 'é'.repeat(1281)), /2560 bytes/);
  assert.throws(() => v.set('../x', 'a'), /not a secret name/);
  assert.throws(() => v.get('A'), /not a secret name/);
  assert.equal(backend._map.size, 0);
});

test('the Credential Manager backend sends the secret on stdin, never as an argument', () => {
  const calls = [];
  const run = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    const req = JSON.parse(opts.input);
    if (req.op === 'get') return { status: 0, stdout: JSON.stringify({ ok: true, found: true, secret: 'S' }) };
    if (req.op === 'list') return { status: 0, stdout: JSON.stringify({ ok: true, targets: ['Clearlist/a'] }) };
    if (req.op === 'delete') return { status: 0, stdout: JSON.stringify({ ok: true, deleted: true }) };
    return { status: 0, stdout: '{"ok":true}' };
  };
  const b = winCredBackend({ run, platform: 'win32' });
  const s = canary();
  b.set('Clearlist/a', s);
  assert.equal(calls[0].cmd, 'powershell');
  assert.ok(!calls[0].args.join(' ').includes(s), 'not on the command line');
  assert.deepEqual(JSON.parse(calls[0].opts.input), { op: 'set', target: 'Clearlist/a', secret: s });
  assert.ok(calls[0].args.includes('-NonInteractive') && calls[0].args.some((a) => a.endsWith('wincred.ps1')));
  assert.equal(b.get('Clearlist/a'), 'S');
  assert.deepEqual(b.list('Clearlist/'), ['Clearlist/a']);
  assert.equal(b.delete('Clearlist/a'), true);
});

test('backend failures are clear errors, never a silent empty answer', () => {
  assert.throws(() => winCredBackend({ platform: 'linux' }).get('Clearlist/a'), /Windows only/);
  assert.throws(() => winCredBackend({ platform: 'win32', run: () => ({ status: 1, stdout: 'garbage' }) }).get('Clearlist/a'), /no answer \(exit 1\)/);
  assert.throws(() => winCredBackend({ platform: 'win32', run: () => ({ status: 0, stdout: '{"ok":false,"error":"CredRead failed: 5"}' }) }).get('Clearlist/a'), /CredRead failed: 5/);
  assert.throws(() => winCredBackend({ platform: 'win32', run: () => ({ error: new Error('ENOENT') }) }).get('Clearlist/a'), /Could not start PowerShell/);
});

test('a data folder inside OneDrive is refused', () => {
  const env = { OneDrive: 'C:\\Users\\t\\OneDrive', OneDriveCommercial: 'C:\\Users\\t\\OneDrive - Acme' };
  assert.match(dataDirProblem('C:\\Users\\t\\OneDrive\\clearlist-data', env), /OneDrive/);
  assert.match(dataDirProblem('c:\\users\\t\\onedrive\\Documents\\x', env), /OneDrive/, 'case does not matter');
  assert.match(dataDirProblem('C:\\Users\\t\\OneDrive - Acme\\x', env), /OneDrive/);
  assert.match(dataDirProblem('D:\\Sync\\OneDrive\\data', {}), /OneDrive/, 'a OneDrive folder the environment does not name');
  assert.equal(dataDirProblem('C:\\Users\\t\\clearlist-data', env), null);
  assert.equal(dataDirProblem('C:\\Users\\t\\OneDriveNot\\x', {}), null);
  assert.equal(dataDirProblem(path.join(os.tmpdir(), 'x'), {}), null);
});

function io(vault, extra = {}) {
  const out = [];
  const err = [];
  return { out, err, io: { vault, out: (s) => out.push(s), err: (s) => err.push(s), env: { CLEARLIST_DATA: path.join(os.tmpdir(), 'clearlist-vault-test') }, ...extra } };
}

test('tools/vault.js: set from a hidden prompt or a pipe, show to a terminal only, list, delete', async () => {
  const v = createVault({ backend: memoryBackend() });
  const s = canary();
  let t = io(v, { readSecret: async () => s });
  assert.equal(await main(['set', 'workday:acme'], t.io), 0);
  assert.ok(![...t.out, ...t.err].join('\n').includes(s), 'set never echoes the secret');
  t = io(v);
  assert.equal(await main(['list'], t.io), 0);
  assert.deepEqual(t.out, ['workday:acme']);
  t = io(v, { outIsTTY: false });
  assert.equal(await main(['show', 'workday:acme'], t.io), 1, 'not into a pipe or file');
  assert.ok(!t.out.join().includes(s));
  t = io(v, { outIsTTY: true });
  assert.equal(await main(['show', 'workday:acme'], t.io), 0);
  assert.deepEqual(t.out, [s]);
  t = io(v, { outIsTTY: true });
  assert.equal(await main(['show', 'workday:none'], t.io), 1);
  t = io(v);
  assert.equal(await main(['delete', 'workday:acme'], t.io), 0);
  assert.match(t.out[0], /Deleted/);
  t = io(v);
  assert.equal(await main(['list'], t.io), 0);
  assert.match(t.out[0], /no secrets/);
});

test('tools/vault.js: never takes a secret from the command line; bad names and commands are usage errors', async () => {
  const v = createVault({ backend: memoryBackend() });
  let t = io(v);
  assert.equal(await main(['set', 'workday:acme', 'hunter2'], t.io), 2);
  assert.match(t.err.join(), /never given on the command line/);
  assert.deepEqual(v.list(), []);
  t = io(v);
  assert.equal(await main(['set', 'Bad Name'], t.io), 2);
  t = io(v);
  assert.equal(await main(['export'], t.io), 2);
  t = io(v);
  assert.equal(await main([], t.io), 2);
  t = io(v, { readSecret: async () => '' });
  assert.equal(await main(['set', 'x'], t.io), 1, 'an empty secret is refused');
});

test('tools/vault.js refuses to run with the data folder in OneDrive', async () => {
  const v = createVault({ backend: memoryBackend() });
  const t = io(v, { env: { CLEARLIST_DATA: 'C:\\Users\\t\\OneDrive\\clearlist-data', OneDrive: 'C:\\Users\\t\\OneDrive' } });
  assert.equal(await main(['list'], t.io), 1);
  assert.match(t.err.join(), /OneDrive/);
});

// The acceptance round trip on this PC: a real Credential Manager entry, then gone. Also checks a
// known test secret lands nowhere on disk: not in the data folder, logs or .env.
test('Windows Credential Manager round trip on this PC, and the secret is nowhere on disk', { skip: process.platform !== 'win32' && 'Windows only' }, async () => {
  const v = createVault();
  const name = `test:${crypto.randomBytes(6).toString('hex')}`;
  const s = `${canary()}-ü✓`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-vault-data-'));
  try {
    const t = io(v, { readSecret: async () => s, env: { CLEARLIST_DATA: dataDir } });
    assert.equal(await main(['set', name], t.io), 0, t.err.join());
    assert.equal(v.get(name), s, 'read back exactly, including non-ASCII');
    assert.ok(v.list().includes(name));
    const files = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else files.push(f); } };
    walk(dataDir);
    for (const f of [...files, path.join(repoRoot, '.env')]) {
      if (fs.existsSync(f)) assert.ok(!fs.readFileSync(f, 'utf8').includes(s), `${f} holds the secret`);
    }
  } finally {
    v.delete(name);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  assert.equal(v.get(name), null, 'deleted');
  assert.ok(!v.list().includes(name));
});
