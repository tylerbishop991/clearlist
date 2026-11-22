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
