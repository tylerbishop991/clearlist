// The answer bank and standing consent, from a terminal (auto-apply plan M4). No web route yet.
//   node tools/answer-bank.js show                       the bank and the consent in force
//   node tools/answer-bank.js set <key> <value>          answer a bank key (true/false, text, or a,b,c)
//   node tools/answer-bank.js years <skill> <n>          years for a skill your résumé bank confirms
//   node tools/answer-bank.js salary <family> <min> <max>   a role family's range
//   node tools/answer-bank.js salary-mode <midpoint|low|skip>
//   node tools/answer-bank.js list-add <list> <employer>  employers_worked_for, relatives_at, knockout_employers
//   node tools/answer-bank.js knockout-confirm <key>      confirm a proposed knockout
//   node tools/answer-bank.js export <file> | import <file>
//   node tools/answer-bank.js consent show | grant | narrow --drop-ats <ats> | --min-fit <n> | revoke
// The consent phrase is typed at a terminal only, never taken from the command line or a pipe.
import path from 'node:path';
import readline from 'node:readline';
import { dataDir, dataDirProblem, loadSettings } from '../server/config.js';
import { isMain } from '../server/is-main.js';
import { BANK_KEYS, SALARY_MODES } from '../server/autoapply/bank-keys.js';
import { LIST_KEYS, usableKey } from '../server/autoapply/answer-bank.js';
import { bankStore } from '../server/autoapply/bank-store.js';
import { confirmedSkills } from '../server/autoapply/confirmed-skills.js';
import { CONSENT_VERSIONS, consentStore } from '../server/autoapply/consent.js';

const USAGE = 'usage: node tools/answer-bank.js show | set <key> <value> | years <skill> <n> | salary <family> <min> <max> | salary-mode <mode> | list-add <list> <employer> | knockout-confirm <key> | export <file> | import <file> | consent show|grant|narrow|revoke';

/** Parse a CLI value for a bank key's type. Returns { value } or { problem }. */
export function parseValue(key, text) {
  const spec = Object.hasOwn(BANK_KEYS, key) ? BANK_KEYS[key] : null;
  if (!spec) return { problem: `${key} is not a bank key. Keys: ${Object.keys(BANK_KEYS).join(', ')}` };
  if (spec.type === 'boolean') {
    if (/^(true|yes|y)$/i.test(text)) return { value: true };
    if (/^(false|no|n)$/i.test(text)) return { value: false };
    return { problem: `${key} takes yes or no` };
  }
  if (spec.type === 'int') return /^\d+$/.test(text) ? { value: Number(text) } : { problem: `${key} takes a whole number` };
  if (spec.type === 'list' || spec.type === 'enum-list') return { value: text.split(',').map((s) => s.trim()).filter(Boolean) };
  return { value: text };
}

function readLine(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(prompt, (a) => { rl.close(); resolve(a); });
  });
}

/** Run one command. `io` is injectable for tests: { dir, env, out, err, isTTY, readLine, now }. */
export async function main(argv, io = {}) {
  const out = io.out || ((s) => process.stdout.write(`${s}\n`));
  const err = io.err || ((s) => process.stderr.write(`${s}\n`));
  const env = io.env || process.env;
  const now = io.now || (() => new Date());
  const [cmd, ...args] = argv;
  if (!cmd) { err(USAGE); return 2; }
  try {
    const dir = io.dir || dataDir(env);
    const problem = dataDirProblem(dir, env);
    if (problem) { err(problem); return 1; }
    const settings = io.settings || loadSettings({ dir, env });
    const skills = () => confirmedSkills({ dir, settings, env }).ids;
    const store = bankStore({ dir, confirmedSkills: skills });
    const consent = consentStore({ dir });
    const at = () => now().toISOString();

    const edit = (fn) => { const b = store.load(); fn(b); return store.save(b, { at: at() }); };

    switch (cmd) {
      case 'show': {
        const { bank, droppedYears } = store.loadWithNotes();
        out(JSON.stringify({ bank, consent: consent.current(), ...(droppedYears.length ? { droppedYears } : {}) }, null, 2));
        if (droppedYears.length) err(`Years for ${droppedYears.join(', ')} are not used: your résumé bank no longer confirms them. The next save removes them.`);
        return 0;
      }
      case 'set': {
        const [key, ...rest] = args;
        if (!key || !rest.length) { err(USAGE); return 2; }
        const p = parseValue(key, rest.join(' '));
        if (p.problem) { err(p.problem); return 2; }
        edit((b) => { b.answers[key] = { value: p.value, confirmedAt: at() }; });
        out(`Saved ${key}.`);
        return 0;
      }
      case 'years': {
        const [skill, n] = args;
        if (!skill || !usableKey(skill) || !/^\d+$/.test(n || '')) { err(USAGE); return 2; }
        edit((b) => { b.years[skill] = { years: Number(n), confirmedAt: at() }; });
        out(`Saved ${n} years of ${skill}.`);
        return 0;
      }
      case 'salary': {
        const [family, min, max] = args;
        if (!family || !usableKey(family) || !/^\d+$/.test(min || '') || !/^\d+$/.test(max || '')) { err(USAGE); return 2; }
        edit((b) => { b.salary.families[family] = { min: Number(min), max: Number(max), confirmedAt: at() }; });
        out(`Saved the ${family} range.`);
        return 0;
      }
      case 'salary-mode': {
        if (!SALARY_MODES.includes(args[0])) { err(`salary-mode is one of ${SALARY_MODES.join(', ')}`); return 2; }
        edit((b) => { b.salary.mode = args[0]; });
        out(`Salary mode: ${args[0]}.`);
        return 0;
      }
      case 'list-add': {
        const [list, ...name] = args;
        if (!LIST_KEYS.includes(list) || !name.length) { err(`list-add <${LIST_KEYS.join('|')}> <employer>`); return 2; }
        edit((b) => { b.lists[list] = [...b.lists[list], name.join(' ')]; });
        out(`Added to ${list}.`);
        return 0;
      }
      case 'knockout-confirm': {
        const b = store.load();
        if (!b.knockouts.some((k) => k.key === args[0] && k.status === 'proposed')) { err(`No proposed knockout for ${args[0]}.`); return 1; }
        b.knockouts = b.knockouts.map((k) => (k.key === args[0] && k.status === 'proposed' ? { ...k, status: 'confirmed', confirmedAt: at() } : k));
        store.save(b, { at: at() });
        out(`Confirmed the ${args[0]} knockout.`);
        return 0;
      }
      case 'export': {
        if (!args[0]) { err(USAGE); return 2; }
        const dest = path.resolve(args[0]);
        const p = dataDirProblem(path.dirname(dest), env);
        if (p) { err(p.replace(/data folder/, 'export folder')); return 1; }
        out(`Exported to ${store.exportTo(dest)}.`);
        return 0;
      }
      case 'import': {
        if (!args[0]) { err(USAGE); return 2; }
        const { carried } = store.importFrom(path.resolve(args[0]), { at: at() });
        out('Imported; the previous bank is kept as a backup. Consent is never imported.');
        if (carried.approvedFreeText || carried.confirmedKnockouts) {
          out(`The file came with ${carried.approvedFreeText} approved free-text answer(s) and ${carried.confirmedKnockouts} confirmed knockout(s); check them with "show".`);
        }
        return 0;
      }
      case 'consent':
        return await consentCmd(args, { consent, out, err, io, now });
      default:
        err(USAGE);
        return 2;
    }
  } catch (e) {
    err(e.message);
    return 1;
  }
}

async function consentCmd([sub, ...args], { consent, out, err, io, now }) {
  if (sub === 'show' || !sub) { out(JSON.stringify(consent.current(), null, 2)); return 0; }
  if (sub === 'grant') {
    const v = CONSENT_VERSIONS[1];
    const isTTY = io.isTTY ?? process.stdin.isTTY;
    if (!isTTY) { err('Consent is typed at a terminal only. Run this in PowerShell or Windows Terminal.'); return 1; }
    out(`Consent version ${v.version}:\n\n${v.text}\n\nTo accept, type exactly:\n  ${v.phrase}\n`);
    const typed = await (io.readLine || readLine)('> ');
    consent.grant({ version: v.version, phrase: typed, now: now() });
    out('Consent recorded.');
    return 0;
  }
  if (sub === 'narrow') {
    const cur = consent.current();
    if (cur.state !== 'granted') { err('There is no consent in force to narrow.'); return 1; }
    const scope = { ...cur.scope };
    for (let i = 0; i < args.length; i += 2) {
      const [flag, val] = [args[i], args[i + 1]];
      if (flag === '--drop-ats' && val) scope.ats = scope.ats.filter((a) => a !== val);
      else if (flag === '--drop-attestation' && val) scope.attestations = scope.attestations.filter((a) => a !== val);
      else if (flag === '--min-fit' && /^\d+$/.test(val || '')) scope.minFit = Number(val);
      else { err('narrow --drop-ats <ats> | --drop-attestation <class> | --min-fit <n>'); return 2; }
    }
    consent.narrow({ scope, now: now() });
    out('Consent narrowed.');
    return 0;
  }
  if (sub === 'revoke') { consent.revoke({ now: now() }); out('Consent revoked.'); return 0; }
  err(USAGE);
  return 2;
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
