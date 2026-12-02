// Clearlist's secret store, from a terminal only (auto-apply plan D). There is no web route.
//   node tools/vault.js list              names of stored secrets (never values)
//   node tools/vault.js show <name>       print one secret (to a terminal only)
//   node tools/vault.js set <name>        store a secret: typed hidden, or piped on stdin
//   node tools/vault.js delete <name>     remove one secret
// Names look like workday:acme or mail:gmail. A secret is never taken from the command line,
// where it would land in shell history and the process list.
import { createVault, nameProblem } from '../server/secrets/vault.js';
import { dataDir, dataDirProblem } from '../server/config.js';
import { isMain } from '../server/is-main.js';

const USAGE = 'usage: node tools/vault.js list | show <name> | set <name> | delete <name>';

/** Read a line without echoing it. */
function readHidden(prompt, { stdin = process.stdin, stdout = process.stdout } = {}) {
  return new Promise((resolve, reject) => {
    stdout.write(prompt);
    let s = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const done = (err) => { stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData); stdout.write('\n'); if (err) reject(err); else resolve(s); };
    function onData(chunk) {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done();
        if (ch === '\u0003') return done(new Error('cancelled'));
        if (ch === '\u0008' || ch === '\u007f') s = s.slice(0, -1);
        else if (ch >= ' ') s += ch;
      }
      return undefined;
    }
    stdin.on('data', onData);
  });
}

async function readPiped(stdin = process.stdin) {
  let s = '';
  for await (const c of stdin) s += c;
  return s.replace(/\r?\n$/, '');
}

/**
 * Run one command. `io` is injectable for tests: { vault, out, err, isTTY, outIsTTY, readSecret }.
 * Returns the exit code.
 */
export async function main(argv, io = {}) {
  const out = io.out || ((s) => process.stdout.write(`${s}\n`));
  const err = io.err || ((s) => process.stderr.write(`${s}\n`));
  const env = io.env || process.env;
  const problem = dataDirProblem(dataDir(env), env);
  if (problem) { err(problem); return 1; }
  const [cmd, name, ...rest] = argv;
  if (rest.length) { err(`${USAGE}\nA secret is never given on the command line: run "set <name>" and type it, or pipe it in.`); return 2; }
  if (cmd !== 'list' && (!['show', 'set', 'delete'].includes(cmd) || !name)) { err(USAGE); return 2; }
  if (cmd !== 'list') { const p = nameProblem(name); if (p) { err(p); return 2; } }
  const vault = io.vault || createVault();
  try {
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
    else if (isTTY) {
      secret = await readHidden(`Secret for ${name} (not shown): `);
      const again = await readHidden('Again: ');
      if (secret !== again) { err('The two entries differ; nothing was stored.'); return 1; }
    } else secret = await readPiped();
    vault.set(name, secret);
    out(`Stored ${name} in Windows Credential Manager.`);
    return 0;
  } catch (e) {
    err(e.message);
    return 1;
  }
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
