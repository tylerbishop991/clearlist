// Clearlist's secret store, from a terminal only (auto-apply plan D). There is no web route.
//   node tools/vault.js list                  names of stored secrets (never values)
//   node tools/vault.js show <name>           print one secret (to a terminal only)
//   node tools/vault.js set <name>            store a secret, typed twice without being shown
//   node tools/vault.js set <name> --stdin    store a secret piped in (first line only)
//   node tools/vault.js delete <name>         remove one secret
// Names look like workday:acme or mail:gmail. A secret is never taken from the command line,
// where it would land in shell history and the process list.
//
// Recovery: entries are encrypted to your Windows sign-in. If an administrator resets your
// password (rather than you changing it), Windows can no longer read them: set each one again.
import { createVault, nameProblem } from '../server/secrets/vault.js';
import { isMain } from '../server/is-main.js';

const USAGE = 'usage: node tools/vault.js list | show <name> | set <name> [--stdin] | delete <name>';

/**
 * One step of the hidden prompt, as a pure function so it can be tested: the typed text so far,
 * the pending escape sequence state, and the next character. Returns the new state, plus
 * `done` (Enter), `cancel` (Ctrl+C) or `eof` (Ctrl+D / Ctrl+Z on an empty line).
 * Arrow keys and other escape sequences (ESC [ ... final byte, ESC O x, and Windows' F1-F5 as
 * ESC [ [ x) are skipped, not stored. A lone Esc followed by an ordinary key keeps that key.
 * Backspace removes one whole character, even one outside the Basic Multilingual Plane.
 */
export function keyStep(state, ch) {
  const { text, esc } = state;
  if (esc === 'start') {
    if (ch === '[') return { text, esc: 'csi' };
    if (ch === 'O') return { text, esc: 'ss3' };
    return keyStep({ text, esc: null }, ch);
  }
  if (esc === 'ss3') return { text, esc: null };
  if (esc === 'csi' && ch === '[') return { text, esc: 'ss3' };
  if (esc === 'csi' || esc === 'csi-params') return { text, esc: ch >= '@' && ch <= '~' ? null : 'csi-params' };
  if (ch === '\u001b') return { text, esc: 'start' };
  if (ch === '\r' || ch === '\n') return { text, esc: null, done: true };
  if (ch === '\u0003') return { text, esc: null, cancel: true };
  if ((ch === '\u0004' || ch === '\u001a') && !text) return { text, esc: null, eof: true };
  if (ch === '\u0008' || ch === '\u007f') return { text: [...text].slice(0, -1).join(''), esc: null };
  if (ch < ' ') return state;
  return { text: text + ch, esc: null };
}

/**
 * Read a line without echoing it. Raw mode is always restored, even on Ctrl+C or a crash.
 * `carry` holds what was typed or pasted after Enter, for the next prompt; a newline straight
 * after the carriage return that ended the last line is the same keypress and is dropped.
 */
export function readHidden(prompt, carry, { stdin = process.stdin, stdout = process.stdout } = {}) {
  return new Promise((resolve, reject) => {
    stdout.write(prompt);
    let state = { text: '', esc: null };
    let pending = carry.rest;
    let skipLf = carry.afterCr === true;
    carry.rest = '';
    carry.afterCr = false;
    const restore = () => { try { stdin.setRawMode(false); } catch { /* already closed */ } };
    process.once('exit', restore);
    const done = (err) => {
      stdin.off('data', onData);
      stdin.off('end', onEnd);
      restore();
      process.off('exit', restore);
      stdin.pause();
      stdout.write('\n');
      if (err) reject(err); else resolve(state.text);
    };
    function onData(chunk) {
      const chars = [...chunk];
      if (skipLf && chars[0] === '\n') chars.shift();
      skipLf = false;
      for (let i = 0; i < chars.length; i += 1) {
        state = keyStep(state, chars[i]);
        if (state.done) { carry.rest = chars.slice(i + 1).join(''); carry.afterCr = chars[i] === '\r'; return done(); }
        if (state.cancel) return done(new Error('Cancelled; nothing was stored.'));
        if (state.eof) return done(new Error('No secret typed; nothing was stored.'));
      }
      return undefined;
    }
    function onEnd() { done(new Error('Input closed; nothing was stored.')); }
    try {
      stdin.setRawMode(true);
      stdin.setEncoding('utf8');
      stdin.on('data', onData);
      stdin.on('end', onEnd);
      stdin.resume();
      if (pending) { const p = pending; pending = ''; onData(p); }
    } catch (e) {
      restore();
      process.off('exit', restore);
      reject(e);
    }
  });
}

/**
 * A piped secret: the whole input decoded once as UTF-8 (so a character split across chunks is
 * not corrupted), a leading byte-order mark dropped (Windows PowerShell 5.1 adds one), and the
 * first line taken. Refused if it is not valid UTF-8 or holds control characters, since that
 * usually means the shell re-encoded it (Windows PowerShell 5.1 pipes as ASCII by default).
 */
export function normalisePiped(buf) {
  let s = Buffer.from(buf).toString('utf8');
  if (s.startsWith('\uFEFF')) s = s.slice(1);
  s = s.split(/\r?\n/)[0];
  if (s.includes('\uFFFD')) throw new Error('The piped secret is not valid UTF-8, so the shell probably re-encoded it. Type it at the prompt instead: node tools/vault.js set <name>');
  if (/[\u0000-\u001f\u007f]/.test(s)) throw new Error('The piped secret holds control characters; type it at the prompt instead.');
  return s;
}

async function readPiped(stdin = process.stdin) {
  const chunks = [];
  for await (const c of stdin) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return normalisePiped(Buffer.concat(chunks));
}

/**
 * Run one command. `io` is injectable for tests:
 * { vault, out, err, isTTY, outIsTTY, readSecret, readPipe }. Returns the exit code.
 */
export async function main(argv, io = {}) {
  const out = io.out || ((s) => process.stdout.write(`${s}\n`));
  const err = io.err || ((s) => process.stderr.write(`${s}\n`));
  const fromStdin = argv.includes('--stdin');
  const [cmd, name, ...rest] = argv.filter((a) => a !== '--stdin');
  if (rest.length) { err(`${USAGE}\nA secret is never given on the command line: run "set <name>" and type it, or pipe it in with --stdin.`); return 2; }
  if (cmd !== 'list' && (!['show', 'set', 'delete'].includes(cmd) || !name)) { err(USAGE); return 2; }
  if (fromStdin && cmd !== 'set') { err(USAGE); return 2; }
  if (cmd !== 'list') { const p = nameProblem(name); if (p) { err(p); return 2; } }
  try {
    const vault = io.vault || createVault();
    if (cmd === 'list') {
      const names = vault.list();
      out(names.length ? names.join('\n') : '(no secrets stored)');
      return 0;
    }
    if (cmd === 'show') {
      const outIsTTY = io.outIsTTY ?? process.stdout.isTTY;
      if (!outIsTTY) { err('show prints to a terminal only, so a secret does not end up in a file or log.'); return 1; }
      const v = vault.get(name);
      if (v == null) { err(`No secret named ${name}.`); return 1; }
      out(v);
      return 0;
    }
    if (cmd === 'delete') {
      out(vault.delete(name) ? `Deleted ${name}.` : `No secret named ${name}.`);
      return 0;
    }
    // set
    const isTTY = io.isTTY ?? process.stdin.isTTY;
    let secret;
    if (io.readSecret) secret = await io.readSecret();
    else if (fromStdin) {
      // At a terminal, --stdin would read the keyboard with echo on: the secret would show.
      if (isTTY) { err('--stdin is for a piped secret. At a terminal, leave it off and type the secret at the hidden prompt.'); return 1; }
      secret = await (io.readPipe || readPiped)();
    }
    else if (isTTY) {
      const carry = { rest: '' };
      secret = await readHidden(`Secret for ${name} (not shown): `, carry);
      const again = await readHidden('Again: ', carry);
      if (secret !== again) { err('The two entries differ; nothing was stored.'); return 1; }
    } else {
      // Not a terminal and no --stdin: under Git Bash (mintty) a real keyboard looks like a pipe,
      // and typing here would echo the secret. Refuse rather than guess.
      err('Standard input is not a terminal, so the secret could not be typed hidden. Run this in PowerShell or Windows Terminal, or pipe the secret in with --stdin.');
      return 1;
    }
    vault.set(name, secret);
    out(`Stored ${name} in Windows Credential Manager (${[...secret].length} characters).`);
    return 0;
  } catch (e) {
    err(e.message);
    return 1;
  }
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
