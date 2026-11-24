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
const events = (store, id) => store.applications.get(id).events.map((e) => `${e.kind}:${e.from_stage ?? ''}>${e.to_stage ?? ''}:${e.detail ?? ''}`);

test('Applied opens one application, a repeat does not make a second, and the job title comes along', () => {
  const { store, apps, a } = fresh();
  const act = store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
  const list = apps.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].stage, 'applied');
  assert.equal(list[0].action_id, act);
  assert.equal(list[0].title, 'Analyst 1');
  assert.equal(list[0].applied_at, AT);
  assert.deepEqual(events(store, list[0].id), ['created:>applied:clearlist']);
});

test('Undo closes an untouched application (kept, outcome undone); applying again opens a new one', () => {
  const { store, apps, a } = fresh();
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'cleared', at: AT });
  let list = apps.list();
  assert.equal(list.length, 1, 'nothing is deleted');
  assert.equal(list[0].stage, 'closed');
  assert.equal(list[0].outcome, 'undone');
  assert.equal(apps.openFor(a.dedupe_key), null);
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
  list = apps.list();
  assert.equal(list.length, 2);
  assert.equal(list[0].stage, 'applied', 'open ones sort first');
  // Choosing a different decision instead of Undo behaves the same.
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'saved', at: AT });
  assert.equal(apps.openFor(a.dedupe_key), null);
});

test('once you have worked on an application, a Today decision no longer closes it', () => {
  for (const touch of [
    (apps, id) => apps.setStage(id, { stage: 'screen', at: AT }),
    (apps, id) => apps.setFollowUp(id, '2026-11-28', { at: AT }),
    (apps, id) => apps.addNote(id, 'Called the recruiter', { at: AT }),
  ]) {
    const { store, apps, a } = fresh();
    store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
    const id = apps.openFor(a.dedupe_key).id;
    touch(apps, id);
    store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'cleared', at: AT });
    assert.notEqual(apps.openFor(a.dedupe_key), null);
  }
});

test('imports and manual applications are never closed by a Today decision, and an import is idempotent', () => {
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

test('stages: validated, closing needs an outcome, every move is an event, reopening needs no other open one', () => {
  const { store, apps, a } = fresh();
  const { id } = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  assert.throws(() => apps.setStage(id, { stage: 'hired' }), /unknown stage/);
  assert.throws(() => apps.setStage(id, { stage: 'closed' }), /needs an outcome/);
  assert.throws(() => apps.setStage(id, { stage: 'closed', outcome: 'ghosted' }), /needs an outcome/);
  assert.throws(() => apps.setStage(id, { stage: 'screen', outcome: 'rejected' }), /only a closed/);
  assert.throws(() => apps.setStage(999, { stage: 'screen' }), /no application 999/);
  apps.setStage(id, { stage: 'interview', at: AT });
  apps.setStage(id, { stage: 'interview', at: AT }); // no change, no event
  apps.setStage(id, { stage: 'closed', outcome: 'rejected', at: AT });
  assert.equal(apps.get(id).outcome, 'rejected');
  // While closed, a new application can open; then the old one cannot reopen beside it.
  const second = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  assert.equal(second.created, true);
  assert.throws(() => apps.setStage(id, { stage: 'screen', at: AT }), /already has an open application/);
  apps.setStage(second.id, { stage: 'closed', outcome: 'withdrew', at: AT });
  apps.setStage(id, { stage: 'offer', at: AT });
  assert.equal(apps.get(id).outcome, null, 'reopening clears the outcome');
  assert.deepEqual(events(store, id), ['created:>applied:manual', 'stage:applied>interview:', 'stage:interview>closed:rejected', 'stage:closed>offer:']);
});

test('follow-ups are real dates or cleared; notes are trimmed, capped and kept in order', () => {
  const { store, apps, a } = fresh();
  const { id } = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  for (const bad of ['2026-02-30', '2026-13-01', '11/28/2026', '', 20261128, undefined]) assert.throws(() => apps.setFollowUp(id, bad), /YYYY-MM-DD/, String(bad));
  apps.setFollowUp(id, '2028-02-29', { at: AT });
  assert.equal(apps.get(id).follow_up_on, '2028-02-29');
  apps.setFollowUp(id, null, { at: AT });
  assert.equal(apps.get(id).follow_up_on, null);
  for (const bad of ['', '   ', null, 5]) assert.throws(() => apps.addNote(id, bad), /needs text/);
  apps.addNote(id, '  first  ', { at: AT });
  apps.addNote(id, 'x'.repeat(5000), { at: AT });
  const notes = apps.get(id).events.filter((e) => e.kind === 'note');
  assert.deepEqual(notes.map((n) => n.detail.length), [5, 2000]);
  assert.equal(apps.list()[0].last_note.length, 2000);
  assert.deepEqual(events(store, id).slice(1, 3), ['follow_up:>:2028-02-29', 'follow_up:>:']);
});

test('the database itself refuses a second open application for a job', () => {
  const { store, a } = fresh();
  store.applications.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  assert.throws(() => store.db.prepare("INSERT INTO applications (dedupe_key, stage, applied_at, created_at, updated_at) VALUES (?, 'screen', ?, ?, ?)").run(a.dedupe_key, AT, AT, AT), /UNIQUE/);
});

test('a failed application step rolls back the decision with it', () => {
  const { store, a } = fresh();
  store.db.exec("CREATE TRIGGER boom BEFORE INSERT ON applications BEGIN SELECT RAISE(ABORT, 'boom'); END;");
  assert.throws(() => store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT }), /boom/);
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM user_actions').get().n, 0);
  assert.equal(store.db.isTransaction, false);
});

test('review: an import merged into an open application is remembered, so a re-run never opens a second', () => {
  const { store, apps, a, b } = fresh();
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'applied', at: AT });
  const first = apps.start({ dedupeKey: a.dedupe_key, source: 'resume_copilot', externalRef: 18, at: AT });
  assert.equal(first.created, false);
  // Undo on Today no longer closes it: another program says you applied.
  store.recordAction({ dedupeKey: a.dedupe_key, jobId: a.id, action: 'cleared', at: AT });
  assert.equal(apps.openFor(a.dedupe_key).id, first.id);
  apps.setStage(first.id, { stage: 'closed', outcome: 'rejected', at: AT });
  assert.deepEqual(apps.start({ dedupeKey: a.dedupe_key, source: 'resume_copilot', externalRef: '18', at: AT }), { id: first.id, created: false });
  assert.equal(apps.list().length, 1);
  // Two ids for one job link to the same application.
  const x = apps.start({ dedupeKey: b.dedupe_key, source: 'resume_copilot', externalRef: 30, at: AT });
  assert.equal(apps.start({ dedupeKey: b.dedupe_key, source: 'resume_copilot', externalRef: 31, at: AT }).id, x.id);
  for (const bad of ['', '   ', {}, [1], 1.5, -1, true]) assert.throws(() => apps.start({ dedupeKey: b.dedupe_key, source: 'resume_copilot', externalRef: bad, at: AT }), /external id/, JSON.stringify(bad));
});

test('review: closed outcomes can be corrected beside an open one; ids, dates and notes are strict', () => {
  const { apps, a } = fresh();
  const one = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  apps.setStage(one.id, { stage: 'closed', outcome: 'no_response', at: AT });
  const two = apps.start({ dedupeKey: a.dedupe_key, source: 'manual', at: AT });
  assert.equal(apps.setStage(one.id, { stage: 'closed', outcome: 'rejected', at: AT }).outcome, 'rejected');
  assert.throws(() => apps.setStage(one.id, { stage: 'screen', at: AT }), /already has an open/);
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
  assert.deepEqual([imported.title, imported.company, imported.url], ['Support Analyst', 'Initech', 'https://initech.example/j/4']);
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
