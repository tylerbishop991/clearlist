import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';

const AT = '2026-11-21T15:00:00.000Z';
function fresh() {
  const store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  store.syncBoardJobs(emp, 'greenhouse', 'acme', ['1', '2'].map((id) => makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: id, company: 'Acme',
    title: `Analyst ${id}`, location: 'Dallas, TX', url: `https://jobs.example/${id}`, postedAt: AT, description: 'x' })));
  const jobs = store.db.prepare('SELECT id, dedupe_key FROM sourced_jobs ORDER BY id').all();
  return { store, apps: store.applications, a: jobs[0], b: jobs[1] };
}
const events = (store, id) => store.applications.get(id).events.map((e) => `${e.kind}:${e.detail ?? ''}`);
const all = (store) => store.db.prepare('SELECT * FROM applications ORDER BY id').all();

test('Applied opens one application, a repeat does not make a second, and the job title comes along', () => {
  const { store, apps, a } = fresh();
  const act = store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
  const list = apps.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].outcome, null, 'waiting');
  assert.equal(list[0].action_id, act);
  assert.equal(list[0].title, 'Analyst 1');
  assert.equal(list[0].applied_at, AT);
  assert.deepEqual(list[0].steps, []);
  assert.deepEqual(events(store, list[0].id), ['created:clearlist']);
});

test('Undo ends an untouched application (kept as undone, left off the list); applying again opens a new one', () => {
  const { store, apps, a } = fresh();
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'cleared', at: AT });
  assert.equal(all(store).length, 1, 'nothing is deleted');
  assert.equal(all(store)[0].outcome, 'undone');
  assert.equal(apps.list().length, 0, 'a taken-back Applied is not an application you made');
  assert.equal(apps.openFor(a.dedupe_key), null);
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
  assert.equal(all(store).length, 2);
  assert.equal(apps.list().length, 1);
  // Choosing a different decision instead of Undo behaves the same.
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'saved', at: AT });
  assert.equal(apps.openFor(a.dedupe_key), null);
});

test('once you have worked on an application, a Today decision no longer ends it', () => {
  for (const work of [
    (apps, id) => apps.addStep(id, { name: 'Recruiter screen', at: AT }),
    (apps, id) => apps.setFollowUp(id, '2026-11-28', { at: AT }),
    (apps, id) => apps.addNote(id, 'Called the recruiter', { at: AT }),
    (apps, id) => apps.setPeople(id, { recruiter: 'Dana', at: AT }),
    (apps, id) => apps.setOutcome(id, 'offer', { at: AT }),
  ]) {
    const { store, apps, a } = fresh();
    store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
    const id = apps.openFor(a.dedupe_key).id;
    work(apps, id);
    store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'cleared', at: AT });
    assert.notEqual(apps.openFor(a.dedupe_key), null, String(work));
  }
});

test('imports and manual applications are never ended by a Today decision, and an import is idempotent', () => {
  const { store, apps, a, b } = fresh();
  const one = apps.start({ dedupeKey: a.dedupe_key, source: 'resume_copilot', externalRef: 17, appliedAt: '2026-10-01T00:00:00.000Z', at: AT });
  assert.deepEqual(apps.start({ dedupeKey: a.dedupe_key, source: 'resume_copilot', externalRef: '17', at: AT }), { id: one.id, created: false });
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'saved', at: AT });
  assert.equal(apps.openFor(a.dedupe_key).id, one.id);
  // Applied on a job that already has an imported application reuses it.
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
  assert.equal(apps.list().length, 1);
  apps.start({ dedupeKey: b.dedupe_key, source: 'manual', at: AT });
  assert.equal(apps.list().length, 2);
  assert.throws(() => apps.start({ dedupeKey: b.dedupe_key, source: 'linkedin', at: AT }), /unknown source/);
  assert.throws(() => apps.start({ source: 'manual', at: AT }), /dedupeKey/);
});

test('steps: free names, optional date and time, branches from an earlier step of the same application only', () => {
  const { store, apps, a, b } = fresh();
  const { id } = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  const other = apps.start({ dedupeKey: b.dedupe_key, source: 'manual', at: AT }).id;
  const screen = apps.addStep(id, { name: '  Recruiter screen ', date: '2026-11-19', at: AT });
  const r1 = apps.addStep(id, { name: 'Round 1 · technical', date: '2026-11-26', time: '14:00', at: AT });
  const take = apps.addStep(id, { name: 'Take-home', date: '2026-11-30', parentId: r1.id, at: AT });
  const hm = apps.addStep(id, { name: 'Hiring manager', at: AT });
  assert.deepEqual([screen.name, screen.on_date, screen.on_time, screen.parent_id], ['Recruiter screen', '2026-11-19', null, null]);
  assert.equal(take.parent_id, r1.id);
  assert.equal(hm.on_date, null, 'a step can wait for a date');
  assert.deepEqual(apps.get(id).steps.map((s) => s.name), ['Recruiter screen', 'Round 1 · technical', 'Take-home', 'Hiring manager']);
  const otherStep = apps.addStep(other, { name: 'Screen', at: AT });
  for (const [input, msg] of [
    [{ name: '' }, /needs a name/], [{ name: '   ' }, /needs a name/], [{ name: 7 }, /must be text/], [{}, /must be text/],
    [{ name: 'x', date: '2026-02-30' }, /YYYY-MM-DD/], [{ name: 'x', date: 'Thursday' }, /YYYY-MM-DD/],
    [{ name: 'x', date: '2026-11-26', time: '2pm' }, /HH:MM/], [{ name: 'x', date: '2026-11-26', time: '24:00' }, /HH:MM/],
    [{ name: 'x', time: '14:00' }, /needs a date/],
    [{ name: 'x', parentId: otherStep.id }, /same application/], [{ name: 'x', parentId: 9999 }, /same application/],
    [{ name: 'x', parentId: '1' }, /same application/], [{ name: 'x', parentId: 0 }, /same application/],
  ]) assert.throws(() => apps.addStep(id, { ...input, at: AT }), msg, JSON.stringify(input));
  assert.throws(() => apps.addStep(4242, { name: 'x' }), /no application 4242/);
  assert.equal(apps.addStep(id, { name: 'y'.repeat(500), at: AT }).name.length, 80, 'long names are cut, not refused');
  assert.deepEqual(events(store, id).slice(1, 3), ['step:Recruiter screen · 2026-11-19', 'step:Round 1 · technical · 2026-11-26 · 14:00']);
  assert.equal(apps.get(id).events.find((e) => e.kind === 'step').step_id, screen.id);
});

test('steps: an application holds a bounded number of them', () => {
  const { apps, a } = fresh();
  const { id } = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  for (let i = 0; i < 40; i += 1) apps.addStep(id, { name: `Step ${i}`, at: AT });
  assert.throws(() => apps.addStep(id, { name: 'one more', at: AT }), /at most 40/);
});

test('outcomes: offer stays open, rejected and no reply end it; an ended one comes back only alone', () => {
  const { store, apps, a } = fresh();
  const { id } = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  for (const bad of ['hired', 'undone', 'closed', '', 1]) assert.throws(() => apps.setOutcome(id, bad), /an outcome is one of/, String(bad));
  assert.throws(() => apps.setOutcome(999, 'offer'), /no application 999/);
  apps.setOutcome(id, 'offer', { at: AT });
  apps.setOutcome(id, 'offer', { at: AT }); // no change, no event
  assert.equal(apps.openFor(a.dedupe_key).id, id, 'an offer is still open');
  apps.setOutcome(id, 'rejected', { at: AT });
  assert.equal(apps.openFor(a.dedupe_key), null);
  // While ended, a new application can open; then the old one cannot come back beside it.
  const second = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  assert.equal(second.created, true);
  assert.throws(() => apps.setOutcome(id, null, { at: AT }), /already has an open application/);
  assert.throws(() => apps.setOutcome(id, 'offer', { at: AT }), /already has an open application/);
  assert.equal(apps.setOutcome(id, 'no_reply', { at: AT }).outcome, 'no_reply', 'an ended one can be corrected to another ending');
  apps.setOutcome(second.id, 'no_reply', { at: AT });
  assert.equal(apps.setOutcome(id, null, { at: AT }).outcome, null, 'waiting again');
  assert.deepEqual(events(store, id), ['created:manual', 'outcome:offer', 'outcome:rejected', 'outcome:no_reply', 'outcome:waiting']);
  assert.deepEqual(apps.list().map((r) => r.id), [id, second.id], 'open ones first');
  assert.deepEqual(apps.list({ includeClosed: false }).map((r) => r.id), [id]);
});

test('follow-ups are real dates with an optional note, or cleared; notes are trimmed, capped and newest first', () => {
  const { store, apps, a } = fresh();
  const { id } = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  for (const bad of ['2026-02-30', '2026-13-01', '11/28/2026', '', 20261128, undefined]) assert.throws(() => apps.setFollowUp(id, bad), /YYYY-MM-DD/, String(bad));
  assert.throws(() => apps.setFollowUp(id, '2026-11-28', { text: 5 }), /must be text/);
  apps.setFollowUp(id, '2028-02-29', { text: ' Ask about the panel ', at: AT });
  assert.deepEqual([apps.get(id).follow_up_on, apps.get(id).follow_up_note], ['2028-02-29', 'Ask about the panel']);
  apps.setFollowUp(id, '2028-02-29', { text: ' Ask about the panel', at: AT }); // same, no event
  apps.setFollowUp(id, null, { text: 'ignored', at: AT });
  assert.deepEqual([apps.get(id).follow_up_on, apps.get(id).follow_up_note], [null, null]);
  for (const bad of ['', '   ', null, 5]) assert.throws(() => apps.addNote(id, bad), /needs text/);
  apps.addNote(id, '  first  ', { at: AT });
  apps.addNote(id, 'x'.repeat(5000), { at: AT });
  assert.deepEqual(apps.list()[0].notes.map((n) => n.text.length), [2000, 5]);
  assert.deepEqual(events(store, id).slice(1, 3), ['follow_up:2028-02-29 · Ask about the panel', 'follow_up:cleared']);
});

test('people: recruiter and referral set, kept when left out, cleared with null or blank', () => {
  const { store, apps, a } = fresh();
  const { id } = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  assert.throws(() => apps.setPeople(id, {}), /say what to save/);
  assert.throws(() => apps.setPeople(id, { recruiter: 3 }), /must be text/);
  apps.setPeople(id, { recruiter: ' Dana Lee ', referral: 'a former colleague', at: AT });
  apps.setPeople(id, { referral: 'a former colleague', at: AT }); // no change, no event
  assert.deepEqual([apps.get(id).recruiter, apps.get(id).referral], ['Dana Lee', 'a former colleague']);
  apps.setPeople(id, { recruiter: '  ', at: AT });
  apps.setPeople(id, { referral: null, at: AT });
  assert.deepEqual([apps.get(id).recruiter, apps.get(id).referral], [null, null]);
  assert.deepEqual(events(store, id).slice(1), ['people:recruiter: Dana Lee · referral: a former colleague', 'people:recruiter: none', 'people:referral: none']);
});

test('the database itself refuses a second open application for a job', () => {
  const { store, a } = fresh();
  store.applications.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  const insert = (outcome) => store.db.prepare('INSERT INTO applications (dedupe_key, outcome, applied_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(a.dedupe_key, outcome, AT, AT, AT);
  assert.throws(() => insert(null), /UNIQUE/);
  assert.throws(() => insert('offer'), /UNIQUE/);
  insert('rejected');
  insert('undone');
});

test('a failed application step rolls back the decision with it', () => {
  const { store, a } = fresh();
  store.db.exec("CREATE TRIGGER boom BEFORE INSERT ON applications BEGIN SELECT RAISE(ABORT, 'boom'); END;");
  assert.throws(() => store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT }), /boom/);
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM user_actions').get().n, 0);
  assert.equal(store.db.isTransaction, false);
});

test('a failed write leaves no half: the step, its event and the touch land together or not at all', () => {
  const { store, apps, a } = fresh();
  const { id } = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  store.db.exec("CREATE TRIGGER boom BEFORE INSERT ON application_events WHEN NEW.kind = 'step' BEGIN SELECT RAISE(ABORT, 'boom'); END;");
  assert.throws(() => apps.addStep(id, { name: 'Screen', at: '2026-11-22T00:00:00.000Z' }), /boom/);
  assert.deepEqual(apps.get(id).steps, []);
  assert.equal(apps.get(id).updated_at, AT);
});

test('review: an import merged into an open application is remembered, so a re-run never opens a second', () => {
  const { store, apps, a, b } = fresh();
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
  const first = apps.start({ dedupeKey: a.dedupe_key, source: 'resume_copilot', externalRef: 18, at: AT });
  assert.equal(first.created, false);
  // Undo on Today no longer ends it: another program says you applied.
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'cleared', at: AT });
  assert.equal(apps.openFor(a.dedupe_key).id, first.id);
  apps.setOutcome(first.id, 'rejected', { at: AT });
  assert.deepEqual(apps.start({ dedupeKey: a.dedupe_key, source: 'resume_copilot', externalRef: '18', at: AT }), { id: first.id, created: false });
  assert.equal(apps.list().length, 1);
  // Two ids for one job link to the same application.
  const x = apps.start({ dedupeKey: b.dedupe_key, source: 'resume_copilot', externalRef: 30, at: AT });
  assert.equal(apps.start({ dedupeKey: b.dedupe_key, source: 'resume_copilot', externalRef: 31, at: AT }).id, x.id);
  for (const bad of ['', '   ', {}, [1], 1.5, -1, true]) assert.throws(() => apps.start({ dedupeKey: b.dedupe_key, source: 'resume_copilot', externalRef: bad, at: AT }), /external id/, JSON.stringify(bad));
});

test('review: ids, dates and notes are strict', () => {
  const { apps, a } = fresh();
  const two = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  for (const id of [true, '1', ' 1 ', [1], 0, 1.5]) assert.throws(() => apps.addNote(id, 'x'), /no application/, JSON.stringify(id));
  assert.equal(apps.get('1'), null);
  assert.throws(() => apps.start({ dedupeKey: 'k', source: 'manual', appliedAt: 'last tuesday' }), /appliedAt/);
  assert.throws(() => apps.start({ dedupeKey: 'k', source: 'manual', appliedAt: 20261001 }), /appliedAt/);
  assert.equal(apps.get(apps.start({ dedupeKey: 'k', source: 'manual', appliedAt: '2026-10-01', at: AT }).id).applied_at, '2026-10-01T00:00:00.000Z');
  // Notes: never half an emoji, and a NUL cannot hide text.
  apps.addNote(two.id, `${'x'.repeat(1999)}😀tail`, { at: AT });
  apps.addNote(two.id, 'before\0after', { at: AT });
  const notes = apps.get(two.id).events.filter((e) => e.kind === 'note').map((e) => e.detail);
  assert.equal(notes[0].endsWith('😀'), true);
  assert.equal(notes[1], 'beforeafter');
});

test('review: an application lists its open copy, or the source\'s own title for a job never sourced', () => {
  const { store, apps, a } = fresh();
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
  // The applied copy closes and the job is reposted under a new id with a new link.
  store.db.prepare('UPDATE sourced_jobs SET closed_at = ? WHERE id = ?').run(AT, a.id);
  store.db.prepare(`INSERT INTO sourced_jobs (employer_id, ats, board_key, external_id, dedupe_key, company, title, location, url, first_seen_at, last_seen_at)
    SELECT employer_id, ats, board_key, 'repost', dedupe_key, company, title, location, 'https://jobs.example/repost', ?, ? FROM sourced_jobs WHERE id = ?`).run(AT, AT, a.id);
  const [row] = apps.list();
  assert.equal(row.url, 'https://jobs.example/repost');
  assert.equal(row.closed_at, null);
  const { id } = apps.start({ dedupeKey: 'never-sourced', source: 'resume_copilot', externalRef: 4, title: ' Support Analyst ', company: 'Initech', url: 'https://initech.example/j/4', at: AT });
  const imported = apps.list().find((r) => r.id === id);
  assert.deepEqual([imported.title, imported.company, imported.url, imported.score], ['Support Analyst', 'Initech', 'https://initech.example/j/4', null]);
  assert.equal(apps.list({ includeClosed: false }).length, 2);
});

test('review: a failure keeps its real error, and inside a caller\'s transaction undoes only its own step', () => {
  const { store, a } = fresh();
  store.db.exec("CREATE TRIGGER boom BEFORE INSERT ON applications BEGIN SELECT RAISE(ROLLBACK, 'disk is full'); END;");
  assert.throws(() => store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT }), /disk is full/);
  assert.equal(store.db.isTransaction, false);
  store.db.exec('DROP TRIGGER boom');
  store.db.exec("CREATE TRIGGER boom BEFORE INSERT ON applications BEGIN SELECT RAISE(ABORT, 'boom'); END;");
  store.db.exec('BEGIN');
  assert.throws(() => store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT }), /boom/);
  store.db.exec('COMMIT');
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM user_actions').get().n, 0, 'no decision without its application');
});

test('review: an undone application cannot be worked on or revived by id', () => {
  const { store, apps, a } = fresh();
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
  const id = apps.openFor(a.dedupe_key).id;
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'cleared', at: AT });
  for (const work of [() => apps.setOutcome(id, 'rejected'), () => apps.setOutcome(id, null), () => apps.addStep(id, { name: 'x' }), () => apps.addNote(id, 'x'), () => apps.setFollowUp(id, '2026-12-01'), () => apps.setPeople(id, { recruiter: 'x' })]) {
    assert.throws(work, /taken back/);
  }
  assert.equal(apps.list().length, 0);
});

test('review: a copy with the pre-release applications tables is refused with a plain reason', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const { MIGRATIONS } = await import('../../server/sourcing/store.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-old3-'));
  const file = path.join(dir, 'old.db');
  const db = new DatabaseSync(file);
  db.exec(MIGRATIONS[0].sql); db.exec(MIGRATIONS[1].sql);
  db.exec("CREATE TABLE applications (id INTEGER PRIMARY KEY, dedupe_key TEXT NOT NULL, stage TEXT NOT NULL); PRAGMA user_version = 3;");
  db.close();
  assert.throws(() => openStore(file), /pre-release applications tables/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a follow-up marked done is recorded as done with what it was; done needs a follow-up and no new date', () => {
  const { store, apps, a } = fresh();
  const { id } = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  assert.throws(() => apps.setFollowUp(id, null, { done: true, at: AT }), /no follow-up to mark done/);
  apps.setFollowUp(id, '2026-11-19', { text: 'Chase the recruiter', at: AT });
  assert.throws(() => apps.setFollowUp(id, '2026-11-30', { done: true, at: AT }), /no new date/);
  apps.setFollowUp(id, null, { done: true, at: AT });
  assert.deepEqual([apps.get(id).follow_up_on, apps.get(id).follow_up_note], [null, null]);
  assert.equal(events(store, id).at(-1), 'follow_up:done: 2026-11-19 · Chase the recruiter');
});

test('résumé sent: saved like the other details, kept when left out, cleared with null or blank', () => {
  const { store, apps, a } = fresh();
  const { id } = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  assert.throws(() => apps.setPeople(id, { resume: 7 }), /the résumé sent must be text/);
  apps.setPeople(id, { resume: ' Backend QA track ', at: AT });
  apps.setPeople(id, { recruiter: 'Dana Lee', at: AT });
  assert.deepEqual([apps.get(id).resume, apps.get(id).recruiter], ['Backend QA track', 'Dana Lee'], 'left out = kept');
  apps.setPeople(id, { resume: 'x'.repeat(300), at: AT });
  assert.equal(apps.get(id).resume.length, 120, 'cut to the field limit');
  apps.setPeople(id, { resume: '', at: AT });
  assert.equal(apps.get(id).resume, null);
  assert.ok(events(store, id).includes('people:resume: Backend QA track'), 'recorded as an event');
});
