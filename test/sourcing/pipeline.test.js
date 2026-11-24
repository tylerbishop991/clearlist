import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPipeline, toCandidates } from '../../server/sourcing/pipeline.js';
import { openStore } from '../../server/sourcing/store.js';
import * as greenhouse from '../../server/sourcing/ats/greenhouse.js';
import * as lever from '../../server/sourcing/ats/lever.js';
import { jsonFixture, fakeHttp } from './helpers.js';

const seed = (slug, extra = {}) => ({ slug, name: slug.toUpperCase(), domain: `${slug}.test`, provenance: { source: 'test' }, ...extra });

test('end to end: discovery -> adapter -> store, with failures isolated per employer', async () => {
  const store = openStore(':memory:');
  const http = fakeHttp({
    [greenhouse.feedUrl('acme')]: jsonFixture('ats/greenhouse.json'),
    [lever.feedUrl('globex')]: new Error('HTTP 500 for lever'),
  });
  const discover = async (e) => {
    if (e.slug === 'acme') return { status: 'found', visited: [], boards: [{ ats: 'greenhouse', boardKey: 'acme', supported: true, url: 'https://boards.greenhouse.io/acme' }] };
    if (e.slug === 'globex') return { status: 'found', visited: [], boards: [{ ats: 'lever', boardKey: 'globex', supported: true }] };
    if (e.slug === 'initech') return { status: 'unsupported', visited: [], boards: [{ ats: 'icims', boardKey: 'careers-initech', supported: false }] };
    throw new Error('discovery exploded');
  };

  const stats = await runPipeline({ employers: [seed('acme'), seed('globex'), seed('initech'), seed('hooli')], store, http, discover, runId: 'r1', concurrency: 2 });

  assert.equal(stats.totals.employers, 4);
  assert.equal(stats.totals.boards.ok, 1);
  assert.equal(stats.totals.boards.error, 1);
  assert.equal(stats.totals.fetched, 3);
  assert.equal(stats.totals.relevant, 2, 'marketing manager filtered out');
  assert.equal(stats.totals.eligible, 2);
  assert.equal(stats.totals.unsupportedAts.icims, 1);
  assert.match(stats.employers.find((e) => e.slug === 'hooli').errors[0], /discovery exploded/);

  const open = store.openJobs({ maxAgeDays: 100000 });
  assert.equal(open.length, 2);
  const run = store.db.prepare('SELECT stats FROM sourcing_runs WHERE run_id = ?').get('r1');
  assert.equal(JSON.parse(run.stats).totals.inserted, 2);

  const rejects = store.db.prepare('SELECT title, reason FROM rejections').all();
  assert.deepEqual(rejects.map((r) => r.title), ['Senior Marketing Manager'], 'title rejects are stored with a reason');
  assert.equal(stats.totals.rejected, 1);

  const cands = toCandidates(open);
  assert.ok(cands.every((c) => c.source === 'Direct:greenhouse' && c.url && c.jd));
});

test('a known working board skips discovery; a broken hint falls back to discovery', async () => {
  const store = openStore(':memory:');
  let discoveries = 0;
  const discover = async () => {
    discoveries++;
    return { status: 'found', visited: [], boards: [{ ats: 'greenhouse', boardKey: 'acme', supported: true }] };
  };
  const http = fakeHttp({ [greenhouse.feedUrl('acme')]: jsonFixture('ats/greenhouse.json') });
  const hinted = seed('acme', { boardHints: [{ ats: 'workday', boardKey: 'acme|wd5|Wrong' }] });

  const s1 = await runPipeline({ employers: [hinted], store, http, discover, runId: 'r1' });
  assert.equal(discoveries, 1, 'hint failed (404) so discovery ran');
  assert.equal(s1.totals.boards.ok, 1);
  assert.equal(s1.totals.boards.error, 1);

  const s2 = await runPipeline({ employers: [hinted], store, http, discover, runId: 'r2' });
  assert.equal(discoveries, 1, 'second run reuses the working board without rediscovery');
  assert.equal(s2.totals.updated, 2);
});

test('a posting still on the board but now set aside by the title rules is filtered, not closed; a vanished one waits a day', async () => {
  const store = openStore(':memory:');
  const discover = async () => ({ status: 'found', visited: [], boards: [{ ats: 'greenhouse', boardKey: 'acme', supported: true }] });
  const http = fakeHttp({ [greenhouse.feedUrl('acme')]: jsonFixture('ats/greenhouse.json') });
  await runPipeline({ employers: [seed('acme')], store, http, discover, runId: 'r1' });
  const emp = store.db.prepare('SELECT id FROM employers').get().id;
  // Pretend earlier title rules kept the marketing role (7002), and that 7999 was on the board then.
  const ins = store.db.prepare("INSERT INTO sourced_jobs (employer_id, ats, board_key, external_id, title, url, dedupe_key, first_seen_at, last_seen_at) VALUES (?, 'greenhouse', 'acme', ?, ?, 'u', ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')");
  ins.run(emp, '7002', 'Senior Marketing Manager', 'k7002');
  ins.run(emp, '7999', 'Gone Analyst', 'k7999');
  const s = await runPipeline({ employers: [seed('acme')], store, http, discover, runId: 'r2' });
  const state = (id) => store.db.prepare('SELECT closed_at IS NOT NULL closed, closed_reason, missing_since IS NOT NULL missing FROM sourced_jobs WHERE external_id = ?').get(id);
  assert.deepEqual({ ...state('7002') }, { closed: 1, closed_reason: 'filtered', missing: 0 });
  assert.deepEqual({ ...state('7999') }, { closed: 0, closed_reason: null, missing: 1 }, 'missing once is not closed');
  assert.deepEqual([s.totals.closed, s.totals.filtered], [0, 1]);
  const ev = store.db.prepare("SELECT e.event FROM job_events e JOIN sourced_jobs j ON j.id = e.job_id WHERE j.external_id = '7002'").all().map((r) => r.event);
  assert.deepEqual(ev, ['filtered']);
  assert.equal(store.db.prepare("SELECT good_total FROM employer_boards").get().good_total, 3);
});

test('an employer that has since been given a website is rediscovered at once, not after the cooldown', async () => {
  const store = openStore(':memory:');
  let discoveries = 0;
  const discover = async (e) => { discoveries++; return e.domain ? { status: 'found', visited: [{ url: `https://${e.domain}/careers`, status: 200 }], boards: [{ ats: 'greenhouse', boardKey: 'acme', supported: true }] } : { status: 'not_found', visited: [], boards: [] }; };
  const http = fakeHttp({ [greenhouse.feedUrl('acme')]: jsonFixture('ats/greenhouse.json') });
  await runPipeline({ employers: [seed('acme', { domain: null })], store, http, discover, runId: 'r1' });
  assert.equal(store.lastDiscoveryPages(store.db.prepare('SELECT id FROM employers').get().id), 0);
  const s = await runPipeline({ employers: [seed('acme')], store, http, discover, runId: 'r2' });
  assert.equal(discoveries, 2, 'no 7-day wait');
  assert.equal(s.totals.boards.ok, 1);
  await runPipeline({ employers: [seed('acme')], store, http, discover, runId: 'r3' });
  assert.equal(discoveries, 2, 'once it has a working board, no more discovery');
});

test('a failing seed hint that was dropped retires its board (never fetched, never reported); a working one stays; bringing it back revives it', async () => {
  const store = openStore(':memory:');
  const discover = async () => ({ status: 'not_found', visited: [], boards: [] });
  const http = fakeHttp({ [greenhouse.feedUrl('acme')]: jsonFixture('ats/greenhouse.json') });
  const hinted = seed('acme', { boardHints: [{ ats: 'greenhouse', boardKey: 'acme' }] });
  await runPipeline({ employers: [hinted], store, http, discover, runId: 'r1' });
  await runPipeline({ employers: [seed('acme', { boardHints: [] })], store, http, discover, runId: 'r1b' });
  assert.equal(store.db.prepare('SELECT status FROM employer_boards').get().status, 'ok', 'a working board is kept');
  store.db.exec("UPDATE employer_boards SET status = 'error', last_error = 'HTTP 404'");
  await runPipeline({ employers: [seed('acme', { boardHints: [] })], store, http, discover, runId: 'r2' });
  assert.equal(store.db.prepare('SELECT status FROM employer_boards').get().status, 'retired');
  const before = http.calls.length;
  await runPipeline({ employers: [seed('acme', { boardHints: [] })], store, http, discover, runId: 'r3' });
  assert.equal(http.calls.filter((c, i) => i >= before && c.url === greenhouse.feedUrl('acme')).length, 0, 'not fetched');
  await runPipeline({ employers: [hinted], store, http, discover, runId: 'r4' });
  assert.equal(store.db.prepare('SELECT status FROM employer_boards').get().status, 'ok');
});

test('retiring: only a 404 retires a dropped hint (a 503 is a hiccup); its open jobs close; discovery finding it again brings it back', async () => {
  const store = openStore(':memory:');
  let boards = [];
  const discover = async () => ({ status: boards.length ? 'found' : 'not_found', visited: [], boards });
  const http = fakeHttp({ [greenhouse.feedUrl('acme')]: jsonFixture('ats/greenhouse.json') });
  const hinted = seed('acme', { boardHints: [{ ats: 'greenhouse', boardKey: 'acme' }] });
  await runPipeline({ employers: [hinted], store, http, discover, runId: 'r1' });
  const status = () => store.db.prepare('SELECT status, discovered_via FROM employer_boards').get();
  store.db.exec("UPDATE employer_boards SET status = 'error', last_error = 'HttpError: HTTP 503 for x'");
  const unhinted = seed('acme', { boardHints: [] });
  // The fetch runs again and succeeds, so it is ok: a hiccup did not retire it.
  await runPipeline({ employers: [unhinted], store, http, discover, runId: 'r2' });
  assert.equal(status().status, 'ok');
  store.db.exec("UPDATE employer_boards SET status = 'error', last_error = 'HttpError: HTTP 404 for x'");
  await runPipeline({ employers: [unhinted], store, http, discover, runId: 'r3' });
  assert.equal(status().status, 'retired');
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM sourced_jobs WHERE closed_at IS NULL").get().n, 0, 'its jobs close');
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM sourced_jobs WHERE closed_reason = 'retired'").get().n, 2);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM job_events WHERE event = 'closed'").get().n, 0, 'not counted as the employer closing them');
  // Careers discovery finds the same board again: it is live, under its new origin.
  boards = [{ ats: 'greenhouse', boardKey: 'acme', supported: true }];
  await runPipeline({ employers: [unhinted], store, http, discover, runId: 'r4', rediscover: true });
  assert.deepEqual({ ...status() }, { status: 'ok', discovered_via: 'discovery' });
});
