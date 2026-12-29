import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bankStore } from '../../server/autoapply/bank-store.js';
import { confirmedSkills } from '../../server/autoapply/confirmed-skills.js';
import { defaultBank } from '../../server/autoapply/answer-bank.js';
import { main } from '../../tools/answer-bank.js';
import { CONSENT_V1 } from '../../server/autoapply/consent.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cl-bank-'));
const AT = '2026-12-03T22:00:00.000Z';
const NO_ENV = {};

// A small résumé bank: SQL and Linux confirmed under a confirmed job; Kubernetes only under an
// unconfirmed one, and Python only as a proposed fact.
function writeResumeBank(dir) {
  const fact = (id, roleId, quote, extra = {}) => ({ id, status: 'confirmed', kind: 'work', roleId, claim: quote, verbCeiling: 2, tools: [], source: { file: 'r.txt', quote }, ...extra });
  const bank = {
    version: 1,
    roles: [
      { id: 'R1', status: 'confirmed', kind: 'job', employer: 'Northwind', title: 'Support Analyst', start: '2022-06', end: null },
      { id: 'R2', status: 'proposed', kind: 'job', employer: 'Unconfirmed Co', title: 'Engineer', start: '2019-01', end: '2019-12' },
    ],
    facts: [
      fact('F1', 'R1', 'Wrote SQL queries to find stuck shipments'),
      fact('F2', null, 'Linux basics', { kind: 'skill' }),
      fact('F3', 'R2', 'Built Kubernetes clusters'),
      { ...fact('F4', 'R1', 'Python scripts'), status: 'proposed' },
    ],
  };
  fs.mkdirSync(path.join(dir, 'resume'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'resume', 'bank.json'), JSON.stringify(bank));
}

test('confirmed skills come from the résumé bank only; no bank means none', () => {
  const dir = tmp();
  const none = confirmedSkills({ dir, env: NO_ENV });
  assert.equal(none.ids.size, 0);
  assert.match(none.problem, /no résumé bank/);
  writeResumeBank(dir);
  const { ids, problem } = confirmedSkills({ dir, env: NO_ENV });
  assert.equal(problem, null);
  assert.ok(ids.has('sql') && ids.has('linux'));
  assert.ok(!ids.has('kubernetes') && !ids.has('python'));
  fs.writeFileSync(path.join(dir, 'resume', 'bank.json'), '[]');
  assert.match(confirmedSkills({ dir, env: NO_ENV }).problem, /could not be read/);
});

test('the store loads a fresh bank, saves through validation, and keeps ten backups', () => {
  const dir = tmp();
  const s = bankStore({ dir, confirmedSkills: new Set(['sql']) });
  assert.deepEqual(s.load(), defaultBank());
  assert.throws(() => s.save({ ...defaultBank(), years: { python: { years: 2, confirmedAt: AT } } }), /does not confirm/);
  assert.equal(fs.existsSync(s.path), false, 'a refused save writes nothing');
  for (let i = 0; i < 13; i++) {
    s.save({ ...defaultBank(), years: { sql: { years: i + 1, confirmedAt: AT } } }, { at: `2026-12-03T22:00:${String(i).padStart(2, '0')}.000Z` });
  }
  assert.equal(s.load().years.sql.years, 13);
  assert.equal(fs.readdirSync(dir).filter((n) => n.startsWith('answer-bank.json.bak-')).length, 10);
  fs.writeFileSync(s.path, '{oops');
  assert.throws(() => s.load(), /not valid JSON/);
});

test('a saved year whose skill later loses confirmation makes the bank fail to load, rather than be used', () => {
  const dir = tmp();
  let skills = new Set(['sql']);
  const s = bankStore({ dir, confirmedSkills: () => skills });
  s.save({ ...defaultBank(), years: { sql: { years: 3, confirmedAt: AT } } });
  skills = new Set();
  const { bank, droppedYears } = s.loadWithNotes();
  assert.deepEqual(bank.years, {});
  assert.deepEqual(droppedYears, ['sql']);
  assert.throws(() => s.save({ ...bank, years: { sql: { years: 3, confirmedAt: AT } } }), /does not confirm/, 'a save still refuses it');
});

test('export and import round-trip through validation; an import never carries consent', () => {
  const dir = tmp();
  const s = bankStore({ dir, confirmedSkills: new Set(['sql']) });
  s.save({ ...defaultBank(), answers: { over_18: { value: true, confirmedAt: AT } }, years: { sql: { years: 3, confirmedAt: AT } } });
  const file = path.join(tmp(), 'bank.json');
  s.exportTo(file);
  assert.throws(() => s.exportTo(file), /EEXIST/, 'never overwrites');
  const other = bankStore({ dir: tmp(), confirmedSkills: new Set(['sql']) });
  assert.deepEqual(other.importFrom(file), { bank: s.load(), carried: { approvedFreeText: 0, confirmedKnockouts: 0 } });
  const withConsent = { ...JSON.parse(fs.readFileSync(file, 'utf8')), consent: { state: 'granted' } };
  fs.writeFileSync(file, JSON.stringify(withConsent));
  assert.throws(() => other.importFrom(file), /consent is not a bank section/);
  fs.writeFileSync(file, JSON.stringify({ answers: {} }));
  assert.throws(() => other.importFrom(file), /not an answer-bank export/);
  assert.throws(() => other.importFrom(path.join(dir, 'nope.json')), /does not exist/);
});

function cli(dir, extra = {}) {
  const lines = { out: [], err: [] };
  const io = { dir, env: NO_ENV, settings: {}, out: (s) => lines.out.push(s), err: (s) => lines.err.push(s), now: () => new Date(AT), ...extra };
  return { run: (...argv) => main(argv, io), lines };
}

test('CLI: set, years, salary, lists, knockouts and show', async () => {
  const dir = tmp();
  writeResumeBank(dir);
  const { run, lines } = cli(dir);
  assert.equal(await run('set', 'over_18', 'yes'), 0);
  assert.equal(await run('set', 'location', 'The', 'Colony,', 'TX'), 0);
  assert.equal(await run('set', 'work_modes', 'remote,hybrid'), 0);
  assert.equal(await run('set', 'over_18', 'maybe'), 2);
  assert.equal(await run('set', 'ssn', 'x'), 2);
  assert.equal(await run('years', 'sql', '4'), 0);
  assert.equal(await run('years', 'kubernetes', '2'), 1, 'an unconfirmed skill is refused');
  assert.equal(await run('years', 'sql', '0'), 1);
  assert.equal(await run('years', '__proto__', '3'), 2, 'a prototype name is refused, not "saved"');
  assert.equal(await run('salary', 'constructor', '1', '2'), 2);
  assert.equal(await run('set', 'constructor', 'x'), 2);
  const baks = () => fs.readdirSync(dir).filter((n) => n.startsWith('answer-bank.json.bak-')).length;
  const before = baks();
  assert.equal(await run('knockout-confirm', 'location'), 1);
  assert.equal(baks(), before, 'a refused knockout-confirm writes nothing');
  assert.equal(await run('salary', 'app_support', '70000', '85000'), 0);
  assert.equal(await run('salary-mode', 'midpoint'), 0);
  assert.equal(await run('salary-mode', 'max'), 2);
  assert.equal(await run('list-add', 'employers_worked_for', 'HCLTech'), 0);
  assert.equal(await run('list-add', 'enemies', 'X'), 2);
  assert.equal(await run('knockout-confirm', 'over_18'), 0);
  assert.equal(await run('knockout-confirm', 'over_18'), 1, 'already confirmed');
  lines.out.length = 0;
  assert.equal(await run('show'), 0);
  const shown = JSON.parse(lines.out[0]);
  assert.equal(shown.bank.answers.location.value, 'The Colony, TX');
  assert.equal(shown.bank.years.sql.years, 4);
  assert.equal(shown.bank.years.kubernetes, undefined);
  assert.equal(shown.bank.knockouts.find((k) => k.key === 'over_18').status, 'confirmed');
  assert.equal(shown.consent.state, 'none');
  assert.equal(await run('bogus'), 2);
});

test('CLI consent: typed at a terminal only, the exact phrase, then narrow and revoke', async () => {
  const dir = tmp();
  const piped = cli(dir, { isTTY: false, readLine: async () => CONSENT_V1.phrase });
  assert.equal(await piped.run('consent', 'grant'), 1);
  assert.match(piped.lines.err[0], /terminal only/);
  const wrong = cli(dir, { isTTY: true, readLine: async () => 'ok' });
  assert.equal(await wrong.run('consent', 'grant'), 1);
  const { run, lines } = cli(dir, { isTTY: true, readLine: async () => CONSENT_V1.phrase });
  assert.equal(await run('consent', 'grant'), 0);
  assert.ok(lines.out[0].includes(CONSENT_V1.text));
  assert.equal(await run('consent', 'narrow', '--drop-ats', 'ashby', '--min-fit', '70'), 0);
  assert.equal(await run('consent', 'narrow', '--min-fit', '65'), 1, 'lowering the threshold is widening');
  assert.equal(await run('consent', 'narrow', '--wat'), 2);
  lines.out.length = 0;
  await run('consent', 'show');
  const cur = JSON.parse(lines.out[0]);
  assert.deepEqual(cur.scope, { ats: ['greenhouse', 'lever'], attestations: ['privacy_ack', 'truthfulness_reuse'], minFit: 70 });
  assert.equal(await run('consent', 'revoke'), 0);
  assert.equal(await run('consent', 'revoke'), 1);
});

test('CLI export refuses a OneDrive destination and import keeps the old bank as a backup', async () => {
  const dir = tmp();
  const { run, lines } = cli(dir);
  await run('set', 'over_18', 'yes');
  const od = path.join(os.homedir(), 'OneDrive', 'bank-export-test.json');
  assert.equal(await run('export', od), 1);
  assert.match(lines.err.at(-1), /OneDrive/);
  const file = path.join(tmp(), 'b.json');
  assert.equal(await run('export', file), 0);
  assert.equal(await run('knockout-confirm', 'over_18'), 0);
  const file2 = path.join(tmp(), 'b2.json');
  assert.equal(await run('export', file2), 0);
  assert.equal(await run('import', file2), 0);
  assert.match(lines.out.at(-1), /1 confirmed knockout/);
  assert.equal(await run('import', file), 0);
  assert.ok(fs.readdirSync(dir).some((n) => n.startsWith('answer-bank.json.bak-')));
});
