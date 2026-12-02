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
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { main, keyStep, normalisePiped, readHidden } from '../../tools/vault.js';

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
  const b = winCredBackend({ run, platform: 'win32', env: { SystemRoot: 'C:\\Windows' } });
  const s = canary();
  b.set('Clearlist/a', s);
  assert.equal(calls[0].cmd, path.join('C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), 'the full path, never PATH');
  assert.ok(calls[0].args.join(' ').includes('-ExecutionPolicy Bypass'));
  assert.ok(!calls[0].args.join(' ').includes(s), 'not on the command line');
  assert.deepEqual(JSON.parse(calls[0].opts.input), { op: 'set', target: 'Clearlist/a', secret: s });
  assert.ok(calls[0].args.includes('-NonInteractive') && calls[0].args.some((a) => a.endsWith('wincred.ps1')));
  assert.equal(b.get('Clearlist/a'), 'S');
  assert.deepEqual(b.list(), ['Clearlist/a']);
  assert.deepEqual(JSON.parse(calls.at(-1).opts.input), { op: 'list' });
  assert.equal(b.delete('Clearlist/a'), true);
});

test('backend failures are clear errors, never a silent empty answer', () => {
  assert.throws(() => winCredBackend({ platform: 'linux' }).get('Clearlist/a'), /Windows only/);
  assert.throws(() => winCredBackend({ platform: 'win32', run: () => ({ status: 1, stdout: 'garbage' }) }).get('Clearlist/a'), /no answer \(exit 1\)/);
  assert.throws(() => winCredBackend({ platform: 'win32', run: () => ({ status: 1, stdout: '', stderr: '\r\nAdd-Type : compile failed\r\nmore' }) }).get('Clearlist/a'), /exit 1\): Add-Type : compile failed$/, 'the first stderr line says why');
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

test('a link into a OneDrive folder is followed and refused', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-od-'));
  try {
    fs.mkdirSync(path.join(base, 'OneDrive', 'data'), { recursive: true });
    const link = path.join(base, 'local-data');
    fs.symlinkSync(path.join(base, 'OneDrive', 'data'), link, 'junction');
    assert.match(dataDirProblem(link, {}), /OneDrive/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('tools/vault.js: piped input needs --stdin; without it and without a terminal, nothing is read', async () => {
  const v = createVault({ backend: memoryBackend() });
  const s = canary();
  let t = io(v, { isTTY: false, readPipe: async () => s });
  assert.equal(await main(['set', 'mail:gmail'], t.io), 1, 'no silent fallback to an echoing read');
  assert.match(t.err.join(), /not a terminal/);
  assert.deepEqual(v.list(), []);
  t = io(v, { isTTY: false, readPipe: async () => s });
  assert.equal(await main(['set', 'mail:gmail', '--stdin'], t.io), 0, t.err.join());
  assert.equal(v.get('mail:gmail'), s);
  assert.ok(t.out[0].includes(`(${s.length} characters)`), 'says how much was stored, never what');
  assert.ok(!t.out.join().includes(s));
  t = io(v);
  assert.equal(await main(['list', '--stdin'], t.io), 2, '--stdin is for set only');
});

test('piped secrets: decoded once as UTF-8, BOM and line ending dropped, re-encoded input refused', () => {
  const s = 'pä55✓';
  const bytes = Buffer.from(`\uFEFF${s}\r\n`, 'utf8');
  assert.equal(normalisePiped(bytes), s);
  // A character split across chunks still decodes, because the whole input is decoded at once.
  assert.equal(normalisePiped(Buffer.concat([bytes.subarray(0, 5), bytes.subarray(5)])), s);
  assert.equal(normalisePiped(Buffer.from('first\nsecond')), 'first');
  assert.throws(() => normalisePiped(Buffer.from([0x70, 0xe4, 0x35])), /not valid UTF-8/, 'Latin-1 bytes from a re-encoding shell');
  assert.throws(() => normalisePiped(Buffer.from('a\tb')), /control characters/);
});

test('hidden prompt keys: escape sequences skipped, backspace removes a whole character, Enter, Ctrl+C, EOF', () => {
  const type = (keys) => {
    let st = { text: '', esc: null };
    for (const k of keys) { st = keyStep(st, k); if (st.done || st.cancel || st.eof) break; }
    return st;
  };
  assert.equal(type([...'ab\u001b[Dc\r']).text, 'abc', 'left arrow is not part of the secret');
  assert.equal(type([...'a\u001b[3~b\r']).text, 'ab', 'delete key sequence skipped');
  assert.equal(type([...'a😀', '\u007f', '\r']).text, 'a', 'backspace removes the emoji, not half of it');
  assert.equal(type([...'ab', '\u0008', '\r']).text, 'a');
  assert.ok(type([...'x\r']).done);
  assert.ok(type([...'x\u0003']).cancel);
  assert.ok(type(['\u0004']).eof, 'Ctrl+D on an empty line');
  assert.ok(type(['\u001a']).eof, 'Ctrl+Z on an empty line');
  assert.equal(type([...'x\u0004\r']).text, 'x', 'Ctrl+D after text is ignored');
});

// The script itself, run for real: bad targets are refused inside the script, and a failed set
// never repeats the secret.
test('wincred.ps1 refuses bad targets and never echoes a secret in an error', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = path.join(repoRoot, 'server', 'secrets', 'wincred.ps1');
  const ask = (req) => {
    const input = typeof req === 'string' ? req : JSON.stringify(req);
    const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { input, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
    return { reply: JSON.parse(r.stdout), stdout: r.stdout, stderr: r.stderr };
  };
  const s = canary();
  for (const target of ['Clearlist/Upper', 'Other/x', 'Clearlist/../x', 'Clearlist/x\n', undefined]) {
    const { reply, stdout, stderr } = ask({ op: 'set', target, secret: s });
    assert.equal(reply.ok, false, String(target));
    assert.match(reply.error, /bad target/);
    assert.ok(!stdout.includes(s) && !stderr.includes(s), 'the secret is not repeated');
  }
  const big = ask({ op: 'set', target: 'Clearlist/test:too-big', secret: `${s}${'x'.repeat(2600)}` });
  assert.equal(big.reply.ok, false);
  assert.ok(!big.stdout.includes(s) && !big.stderr.includes(s));
  const broken = ask(`{"op":"set","secret":"${s}"`);
  assert.match(broken.reply.error, /not JSON/);
  assert.ok(!broken.stdout.includes(s), 'broken JSON is refused without being repeated');
  assert.match(ask({ op: 'export', target: 'Clearlist/x' }).reply.error, /unknown op/);
});

test('hidden prompt keys: Windows F1-F5, SS3 keys and a lone Esc never change the secret', () => {
  const type = (keys) => {
    let st = { text: '', esc: null };
    for (const k of keys) st = keyStep(st, k);
    return st.text;
  };
  for (const f of ['A', 'B', 'C', 'D', 'E']) assert.equal(type([...`pw\u001b[[${f}`]), 'pw', `F-key ESC [ [ ${f}`);
  assert.equal(type([...'pw\u001bOP']), 'pw', 'F1 as ESC O P');
  assert.equal(type([...'pw\u001b[15~x']), 'pwx', 'F5 with parameters');
  assert.equal(type([...'p\u001bw']), 'pw', 'a lone Esc keeps the next key');
});

test('tools/vault.js: --stdin at a terminal is refused, since the keyboard would echo', async () => {
  const v = createVault({ backend: memoryBackend() });
  let read = false;
  const t = io(v, { isTTY: true, readPipe: async () => { read = true; return 'x'; } });
  assert.equal(await main(['set', 'mail:gmail', '--stdin'], t.io), 1);
  assert.match(t.err.join(), /hidden prompt/);
  assert.equal(read, false);
  assert.deepEqual(v.list(), []);
});

function fakeTerminal() {
  const stdin = new EventEmitter();
  stdin.raw = false;
  stdin.paused = true;
  stdin.setRawMode = (on) => { stdin.raw = on; };
  stdin.setEncoding = () => {};
  stdin.resume = () => { stdin.paused = false; };
  stdin.pause = () => { stdin.paused = true; };
  const shown = [];
  return { stdin, stdout: { write: (s) => shown.push(s) }, shown };
}

test('hidden prompt: typed-ahead input carries to the second prompt, a split CR LF is one Enter, raw mode always ends', async () => {
  // Pasted "abc<CR>abc<CR>" in one chunk: both prompts are answered.
  let term = fakeTerminal();
  const carry = { rest: '' };
  let p = readHidden('Secret: ', carry, term);
  term.stdin.emit('data', 'abc\rab');
  assert.equal(await p, 'abc');
  assert.equal(term.stdin.raw, false, 'raw mode off between prompts');
  assert.equal(term.stdin.listenerCount('data'), 0, 'no listener left behind');
  p = readHidden('Again: ', carry, term);
  term.stdin.emit('data', 'c\r');
  assert.equal(await p, 'abc');
  assert.ok(!term.shown.join('').includes('abc'), 'nothing typed is shown');

  // CR and LF in separate chunks: the LF does not answer the second prompt with nothing.
  term = fakeTerminal();
  const c2 = { rest: '' };
  p = readHidden('Secret: ', c2, term);
  term.stdin.emit('data', 'xy\r');
  assert.equal(await p, 'xy');
  p = readHidden('Again: ', c2, term);
  term.stdin.emit('data', '\n');
  term.stdin.emit('data', 'xy\r');
  assert.equal(await p, 'xy');

  // Ctrl+C and a closed input both reject and leave the terminal in normal mode.
  for (const end of [(s) => s.emit('data', 'ab\u0003'), (s) => s.emit('end')]) {
    term = fakeTerminal();
    p = readHidden('Secret: ', { rest: '' }, term);
    assert.equal(term.stdin.raw, true);
    end(term.stdin);
    await assert.rejects(p, /nothing was stored/);
    assert.equal(term.stdin.raw, false);
    assert.equal(term.stdin.listenerCount('data') + term.stdin.listenerCount('end'), 0);
  }

  // setRawMode throwing (not really a terminal) rejects instead of reading with echo on.
  term = fakeTerminal();
  term.stdin.setRawMode = (on) => { if (on) throw new Error('not a TTY'); };
  await assert.rejects(readHidden('Secret: ', { rest: '' }, term), /not a TTY/);
  assert.equal(term.stdin.listenerCount('data'), 0);
});

test('a data folder not created yet, under a link into OneDrive, is refused', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-od-'));
  try {
    fs.mkdirSync(path.join(base, 'OneDrive'), { recursive: true });
    const link = path.join(base, 'local');
    fs.symlinkSync(path.join(base, 'OneDrive'), link, 'junction');
    assert.match(dataDirProblem(path.join(link, 'new', 'deeper'), {}), /OneDrive/);
    assert.equal(dataDirProblem(path.join(base, 'plain', 'new'), {}), null);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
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
