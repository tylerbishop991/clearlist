// The lean national pass (runPipeline({ lean: true }), cli --kind national): what it stores, what it
// leaves alone, and that the DFW status, Companies page and board health never see it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runPipeline } from '../../server/sourcing/pipeline.js';
import { openStore } from '../../server/sourcing/store.js';
import { coverage, companies, insightsInputs } from '../../server/sourcing/reads.js';
import { runStatus, collectionProblems } from '../../server/daily/status.js';
import * as greenhouse from '../../server/sourcing/ats/greenhouse.js';
import { fakeHttp } from './helpers.js';

const gh = (id, title, location) => ({ id, title, location: { name: location }, absolute_url: `https://boards.greenhouse.io/x/jobs/${id}`, updated_at: '2026-11-30T10:00:00Z', first_published: '2026-11-29T10:00:00Z', content: '&lt;p&gt;Work.&lt;/p&gt;' });
const feed = { jobs: [
  gh(1, 'Application Support Analyst', 'Dallas, TX'),
  gh(2, 'QA Engineer II', 'Remote, United States'),
  gh(3, 'Site Reliability Engineer', 'Chicago, IL'),
  gh(4, 'Support Engineer', 'Atlantis'),
  gh(5, 'Senior Marketing Manager', 'Remote - US'),
] };
const national = (slug, boardKey = slug) => ({ slug: `gh-${slug}`, name: slug.toUpperCase(), provenance: { source: 'national', via: 'common-crawl' }, boardHints: [{ ats: 'greenhouse', boardKey }] });
const noDiscovery = async () => { throw new Error('the national pass must not run careers discovery'); };

test('the lean pass stores only role-family jobs that can be shown or are unplaced, and no rejections or run row', async () => {
  const store = openStore(':memory:');
  const http = fakeHttp({ [greenhouse.feedUrl('acme')]: feed });
  const stats = await runPipeline({ employers: [national('acme')], store, http, discover: noDiscovery, runId: 'n1', lean: true });
  const stored = store.db.prepare('SELECT title, loc_class FROM sourced_jobs ORDER BY title').all().map((r) => `${r.title}|${r.loc_class}`);
  assert.deepEqual(stored, ['Application Support Analyst|dfw', 'QA Engineer II|remote_us', 'Support Engineer|unknown']);
  assert.equal(stats.totals.notStored, 1, 'the Chicago SRE is counted, not stored');
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM rejections').get().n, 0);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM sourcing_runs').get().n, 0);
  // Listed again the next night: nothing closes, and the Chicago job is still not stored.
  const again = await runPipeline({ employers: [national('acme')], store, http, discover: noDiscovery, runId: 'n2', lean: true });
  assert.equal(again.totals.closed, 0);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM sourced_jobs WHERE closed_at IS NULL').get().n, 3);
});

test('a board a DFW employer already reads is skipped, so its jobs never change owner', async () => {
  const store = openStore(':memory:');
  const http = fakeHttp({ [greenhouse.feedUrl('acme')]: feed });
  const dfw = { slug: 'acme', name: 'Acme', domain: 'acme.test', provenance: { source: 'wikipedia' }, boardHints: [{ ats: 'greenhouse', boardKey: 'acme' }] };
  await runPipeline({ employers: [dfw], store, http, discover: noDiscovery, runId: 'd1' });
  const keys = store.db.prepare('SELECT employer_id, dedupe_key FROM sourced_jobs ORDER BY id').all();
  const stats = await runPipeline({ employers: [national('acme')], store, http, discover: noDiscovery, runId: 'n1', lean: true });
  assert.equal(stats.totals.boards.owned, 1);
  assert.deepEqual(store.db.prepare('SELECT employer_id, dedupe_key FROM sourced_jobs ORDER BY id').all(), keys);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM employer_boards WHERE board_key = 'acme'").get().n, 1);
});

test('a board the national pass read first stays with it when a DFW employer finds it later: no key changes, decisions kept', async () => {
  const store = openStore(':memory:');
  const http = fakeHttp({ [greenhouse.feedUrl('acme')]: feed });
  await runPipeline({ employers: [national('acme')], store, http, discover: noDiscovery, runId: 'n1', lean: true });
  const before = store.db.prepare('SELECT id, employer_id, dedupe_key, company FROM sourced_jobs ORDER BY id').all();
  store.recordAction({ dedupeKey: before[0].dedupe_key, action: 'not_for_me' });
  // The DFW employer's careers page leads to the same board.
  const dfw = { slug: 'acme-inc', name: 'Acme Inc', domain: 'acme.test', provenance: { source: 'wikipedia' } };
  const found = async () => ({ status: 'found', visited: [], boards: [{ ats: 'greenhouse', boardKey: 'acme', supported: true }] });
  const stats = await runPipeline({ employers: [dfw], store, http, discover: found, runId: 'd1' });
  assert.equal(stats.totals.boards.owned, 1);
  assert.deepEqual(store.db.prepare('SELECT id, employer_id, dedupe_key, company FROM sourced_jobs ORDER BY id').all(), before);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM user_actions a JOIN sourced_jobs j ON j.dedupe_key = a.dedupe_key').get().n, 1);
  // Two DFW employers sharing a board keep today's behaviour: both still read it.
  const twin = { slug: 'acme-tx', name: 'Acme Inc', domain: 'acme2.test', provenance: { source: 'sec-edgar' }, boardHints: [{ ats: 'greenhouse', boardKey: 'beta' }] };
  const dfw2 = { ...dfw, boardHints: [{ ats: 'greenhouse', boardKey: 'beta' }] };
  const http2 = fakeHttp({ [greenhouse.feedUrl('beta')]: feed });
  const s2 = await runPipeline({ employers: [dfw2, twin], store, http: http2, discover: noDiscovery, runId: 'd2' });
  assert.equal(s2.totals.boards.ok, 2);
});

test('a national board that answers 404 is retired at once and its jobs close', async () => {
  const store = openStore(':memory:');
  const routes = { [greenhouse.feedUrl('acme')]: feed };
  const http = fakeHttp(routes);
  await runPipeline({ employers: [national('acme')], store, http, discover: noDiscovery, runId: 'n1', lean: true });
  routes[greenhouse.feedUrl('acme')] = new Error(`HTTP 404 for ${greenhouse.feedUrl('acme')}`);
  const stats = await runPipeline({ employers: [national('acme')], store, http: fakeHttp(routes), discover: noDiscovery, runId: 'n2', lean: true });
  assert.equal(stats.totals.boards.retired, 1);
  assert.equal(store.db.prepare('SELECT status FROM employer_boards').get().status, 'retired');
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM sourced_jobs WHERE closed_at IS NULL').get().n, 0);
  // The seed list still hints it the next night: it stays retired and is not fetched.
  const http3 = fakeHttp(routes);
  const s3 = await runPipeline({ employers: [national('acme')], store, http: http3, discover: noDiscovery, runId: 'n3', lean: true });
  assert.equal(http3.calls.length, 0);
  assert.equal(s3.totals.boards.error, 0);
  assert.equal(store.db.prepare('SELECT status FROM employer_boards').get().status, 'retired');
});

test('Companies, coverage and board health leave national employers out', async () => {
  const store = openStore(':memory:');
  const http = fakeHttp({ [greenhouse.feedUrl('acme')]: feed, [greenhouse.feedUrl('globex')]: feed });
  const dfw = { slug: 'acme', name: 'Acme', domain: 'acme.test', provenance: [{ source: 'wikipedia' }], boardHints: [{ ats: 'greenhouse', boardKey: 'acme' }] };
  await runPipeline({ employers: [dfw], store, http, discover: noDiscovery, runId: 'd1' });
  const before = { cov: coverage(store.db), cos: companies(store.db).map((c) => c.slug), boards: insightsInputs(store.db).boards };
  await runPipeline({ employers: [national('globex')], store, http, discover: noDiscovery, runId: 'n1', lean: true });
  assert.ok(store.db.prepare("SELECT 1 FROM employers WHERE slug = 'gh-globex'").get(), 'the national employer is stored');
  assert.deepEqual(coverage(store.db), before.cov);
  assert.deepEqual(companies(store.db).map((c) => c.slug), before.cos);
  assert.deepEqual(insightsInputs(store.db).boards, before.boards);
  // A merged provenance (an array) naming the national source counts as national too.
  store.db.prepare("UPDATE employers SET provenance = ? WHERE slug = 'gh-globex'").run(JSON.stringify([{ source: 'national' }, { source: 'x' }]));
  assert.deepEqual(companies(store.db).map((c) => c.slug), before.cos);
});

test('national run files never change the status banner, freshness or reader alerts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-national-'));
  const logs = path.join(dir, 'logs');
  fs.mkdirSync(logs);
  const now = new Date().toISOString();
  const run = (employers, boardsOk) => JSON.stringify({ runId: 'x', totals: { employers, boards: { ok: boardsOk, error: 0 }, fetched: 100, byAts: { greenhouse: { boards: boardsOk, fetched: 100, relevant: 5 } } } });
  fs.writeFileSync(path.join(logs, 'sourcing-run-a.json'), run(500, 250));
  fs.writeFileSync(path.join(logs, 'match-run-a.json'), '{}');
  const before = { status: runStatus({ dir, now }), problems: collectionProblems(logs) };
  // A national run: far more employers, written later, plus its live log.
  fs.writeFileSync(path.join(logs, 'national-run-b.json'), run(1500, 1400));
  fs.writeFileSync(path.join(logs, `national-${now.slice(0, 10)}.jsonl`), '{}\n');
  assert.deepEqual(runStatus({ dir, now }), before.status);
  assert.deepEqual(collectionProblems(logs), before.problems);
  fs.rmSync(dir, { recursive: true, force: true });
});
