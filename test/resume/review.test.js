import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanReview, CRITERIA, reviewerPrompt, REVIEW_SCHEMA } from '../../server/resume/review.js';

const PAGE = '# Sam Sample\nQA Analyst | Regression testing\n\n## Experience\n- Logged defects in Jira and tracked them to closure, cutting repeat defects by roughly 25%.\n- Validated about 1,000 network features migrated from C# to Java.';

test('the reviewer keeps only quotes that are really on the page, and one score per criterion', () => {
  const value = { overall: 'Clear and specific.', criteria: [
    { id: 'verbs', score: 4, evidence: ['Logged defects in Jira', 'Spearheaded a test transformation'], reason: 'Action verbs.', fix: 'None.' },
    { id: 'results', score: 7, evidence: ['cutting repeat defects by roughly 25%'], reason: 'One result.', fix: 'Add true outcomes if known.' },
  ] };
  const r = cleanReview(value, PAGE);
  assert.equal(r.criteria.length, CRITERIA.length);
  assert.deepEqual(r.criteria.find((c) => c.id === 'verbs').evidence, ['Logged defects in Jira'], 'an invented quote is dropped');
  assert.equal(r.dropped, 1);
  assert.equal(r.criteria.find((c) => c.id === 'results').score, null, 'a score outside 1 to 4 is not counted');
  assert.equal(r.total, 4);
  assert.equal(r.max, 36, 'always out of 36');
  assert.equal(r.ungraded, 8, 'and says how many were not graded');
  assert.equal(r.criteria.find((c) => c.id === 'skills').reason, 'Not graded.');
});

test('the reviewer prompt carries the rubric, its sources and the honesty rules', () => {
  const p = reviewerPrompt();
  for (const c of CRITERIA) assert.ok(p.includes('**' + c.id + '**'), `criterion ${c.id} is in the rubric`);
  assert.match(p, /Tusculum University/); assert.match(p, /unomaha\.edu/); assert.match(p, /wpi\.edu/);
  assert.match(p, /Never suggest adding a claim, number, tool, title or result/);
  assert.match(p, /Never suggest a stronger verb of ownership/);
  assert.deepEqual(REVIEW_SCHEMA.properties.criteria.items.properties.id.enum, CRITERIA.map((c) => c.id));
});

test('a review runs in the background, is saved beside the bank, and goes stale when the page changes', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const { workshop } = await import('../../server/resume/workshop.js');
  const { bankWithFinalTrack } = await import('../tune/sample-tracks.js');
  const NOW = new Date('2026-11-21T14:00:00Z');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-review-'));
  fs.mkdirSync(path.join(dir, 'resume'));
  fs.writeFileSync(path.join(dir, 'resume', 'bank.json'), JSON.stringify(bankWithFinalTrack(NOW)));
  let asked = null;
  const llm = () => ({ spent: 0.1, billing: 'plan', call: async (step, req) => { asked = { step, ...req }; return { value: { overall: 'Fine.', criteria: CRITERIA.map((c) => ({ id: c.id, score: 3, evidence: [], reason: 'ok', fix: '' })) }, usage: {} }; } });
  const w = workshop({ dir, llm, now: () => NOW });
  assert.throws(() => w.start('review', { track: 'nope' }), /which version/);
  const started = w.start('review', { track: 'qa' });
  assert.equal(started.state, 'running');
  for (let i = 0; i < 50 && w.run.state === 'running'; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(w.run.state, 'done', w.run.message);
  assert.equal(asked.step, 'review');
  assert.match(asked.user, /Grade this résumé for these target job titles/);
  assert.doesNotMatch(asked.user, /\[DRAFT/);
  const r = w.reviews().qa;
  assert.equal(r.total, 27); assert.equal(r.max, 36); assert.equal(r.stale, false);
  assert.ok(fs.existsSync(path.join(dir, 'resume', 'reviews.json')));
  w.setIdentity({ name: 'Sam Q. Sample', contact: ['Dallas, TX'] });
  assert.equal(w.reviews().qa.stale, true, 'an edited page shows its grade as out of date');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('quotes: hyphens kept, fragments and cross-line or non-verbatim quotes dropped', () => {
  const page = '# Sam\n## Experience\n- Built end-to-end tests in T-SQL for 2021-2023 releases.\n- Logged defects in Jira.';
  const r = cleanReview({ overall: '', criteria: [{ id: 'verbs', score: 3, evidence: ['end-to-end tests in T-SQL', 'the', 'tes', 'regression tests in T SQL', 'Logged defects in Jira.', 'releases. Logged defects'], reason: '', fix: '' }] }, page);
  assert.deepEqual(r.criteria[0].evidence, ['end-to-end tests in T-SQL', 'Logged defects in Jira.']);
  assert.equal(r.dropped, 4);
});

test('a damaged reviews.json is ignored, never a broken page', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const { loadReviews, saveReview } = await import('../../server/resume/review.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-rvj-')); fs.mkdirSync(path.join(dir, 'resume'));
  const f = path.join(dir, 'resume', 'reviews.json');
  for (const bad of ['null', '[]', '{"qa":{}}', '{"qa":{"criteria":"x","at":1}}', 'not json']) { fs.writeFileSync(f, bad); assert.deepEqual(loadReviews(dir), {}, bad); }
  fs.writeFileSync(f, 'null');
  saveReview(dir, 'qa', { criteria: [], at: '2026-11-26T00:00:00Z', total: 0, max: 36, usage: { costUsd: 1 } });
  assert.deepEqual(Object.keys(loadReviews(dir)), ['qa'], 'a save over a damaged file works');
  assert.equal(loadReviews(dir).qa.usage, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});
