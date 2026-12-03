// Board finder (server/sourcing/finder.js): which names it tries, what it accepts, how found boards
// reach the DFW run and how a wrong one is undone. Fake client only: no live network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { candidateKeys, domainLabel, findBoard, isTransient, unreadEmployers, takenBoards, withFoundBoards } from '../../server/sourcing/finder.js';
import { runPipeline } from '../../server/sourcing/pipeline.js';
import { openStore } from '../../server/sourcing/store.js';
import { RobotsDisallowedError } from '../../server/sourcing/http.js';
import * as greenhouse from '../../server/sourcing/ats/greenhouse.js';
import * as lever from '../../server/sourcing/ats/lever.js';
import * as workable from '../../server/sourcing/ats/workable.js';
import { fakeHttp } from './helpers.js';

const gh = (id, title, location) => ({ id, title, location: { name: location }, absolute_url: `https://boards.greenhouse.io/x/jobs/${id}`, updated_at: '2026-11-30T10:00:00Z', content: 'x' });
const lv = (id, title, location) => ({ id: String(id), text: title, categories: { location }, hostedUrl: `https://jobs.lever.co/x/${id}`, createdAt: 1764500000000 });
const http404 = (url) => Object.assign(new Error(`HTTP 404 for ${url}`), { status: 404 });

test('website label is the registrable one, not a subdomain', () => {
  assert.equal(domainLabel('global.kfc.com'), 'kfc');
  assert.equal(domainLabel('investors.michaels.com'), 'michaels');
  assert.equal(domainLabel('www.acme.co.uk'), 'acme');
  assert.equal(domainLabel('tylertech.com'), 'tylertech');
  assert.equal(domainLabel(''), '');
  assert.equal(domainLabel('global.fujitsu'), '', 'a brand TLD leaves a generic word');
});

test('candidate keys: full name (strong when two or more words) and the website label (weak); short keys left out', () => {
  assert.deepEqual(candidateKeys({ name: 'Tyler Technologies, Inc.', domain: 'www.tylertech.com' }),
    [{ key: 'tylertechnologies', strong: true }, { key: 'tyler-technologies', strong: true }, { key: 'tylertech', strong: false }]);
  assert.deepEqual(candidateKeys({ name: 'Encore Wire Corp', domain: 'encorewire.com' }), [{ key: 'encorewire', strong: true }, { key: 'encore-wire', strong: true }]);
  assert.deepEqual(candidateKeys({ name: 'Globex', domain: 'global.globex.com' }), [{ key: 'globex', strong: false }]);
  assert.deepEqual(candidateKeys({ name: 'TI', domain: 'ti.com' }), []);
});

test('a board needs jobs in DFW itself: two for a weak key, one for a strong key; Texas elsewhere is not enough', async () => {
  const http = fakeHttp({
    [greenhouse.feedUrl('encore')]: { jobs: [gh(1, 'QA Analyst', 'Houston, TX'), gh(2, 'QA Analyst', 'Austin, TX'), gh(3, 'Support Engineer', 'Plano, TX')] },
    [lever.feedUrl('encorewire')]: [lv(1, 'Support Engineer', 'McKinney, TX'), lv(2, 'Accountant', 'McKinney, TX')],
  });
  const r = await findBoard({ name: 'Encore Wire', domain: 'encorewire.com' }, { http, adapters: { greenhouse, lever } });
  assert.deepEqual(r, { ats: 'lever', boardKey: 'encorewire', total: 2, dfwJobs: 2, sampleUrl: 'https://jobs.lever.co/x/1' });
  const weakOne = fakeHttp({ [lever.feedUrl('globex')]: [lv(1, 'Support Engineer', 'Dallas, TX')] });
  assert.equal(await findBoard({ name: 'Globex', domain: 'globex.com' }, { http: weakOne, adapters: { lever } }), null);
  const strongOne = fakeHttp({ [lever.feedUrl('globexsystems')]: [lv(1, 'Support Engineer', 'Dallas, TX')] });
  assert.equal((await findBoard({ name: 'Globex Systems', domain: null }, { http: strongOne, adapters: { lever } })).boardKey, 'globexsystems');
});

test('a board another employer already holds is never offered', async () => {
  const http = fakeHttp({ [lever.feedUrl('globexsystems')]: [lv(1, 'Support Engineer', 'Dallas, TX')] });
  const r = await findBoard({ name: 'Globex Systems', domain: null }, { http, adapters: { lever }, taken: new Set(['lever|globexsystems']) });
  assert.equal(r, null);
  assert.ok(!http.calls.some((c) => c.url === lever.feedUrl('globexsystems')), 'the taken key is not even fetched');
});

test('a transient failure on any ATS wins over a match elsewhere; 404s and non-job pages mean "not here"', async () => {
  const down = Object.assign(new Error('HTTP 503 for x'), { status: 503 });
  const http = fakeHttp({ [greenhouse.feedUrl('initechsystems')]: down, [lever.feedUrl('initechsystems')]: [lv(1, 'Support Engineer', 'Dallas, TX')] });
  const r = await findBoard({ name: 'Initech Corp Systems', domain: null }, { http, adapters: { greenhouse, lever } });
  assert.match(r.error, /greenhouse:initechsystems HTTP 503/);
  assert.ok(isTransient(Object.assign(new Error('HTTP 403 for x'), { status: 403 })), 'a bot wall is not "no board"');
  assert.ok(isTransient(new TypeError('fetch failed')));
  assert.ok(isTransient(new RobotsDisallowedError('https://x.breezy.hr/json', 'robots.txt unreachable')));
  assert.ok(!isTransient(new RobotsDisallowedError('https://x/json', 'Disallow: /')), 'a real Disallow is final');
  assert.ok(!isTransient(http404('x')));
  assert.ok(!isTransient(new SyntaxError('Unexpected token < in JSON')));
});

test('workable boards are read through the finder like the others', async () => {
  const url = workable.feedUrl('acmedallas');
  const http = fakeHttp({ [url]: { name: 'Acme', jobs: [{ shortcode: 'A1', title: 'QA Analyst', city: 'Irving', state: 'Texas', country: 'United States', url: 'https://apply.workable.com/j/A1', published_on: '2026-11-30' }] } });
  const r = await findBoard({ name: 'Acme Dallas', domain: null }, { http, adapters: { workable } });
  assert.equal(r?.boardKey, 'acmedallas');
});

test('unread employers and taken boards come from the store; national employers left out', () => {
  const store = openStore(':memory:');
  const a = store.upsertEmployer({ slug: 'acme', name: 'Acme', provenance: { source: 'wikipedia' } });
  store.upsertEmployer({ slug: 'globex', name: 'Globex', provenance: [{ source: 'sec-edgar' }] });
  store.upsertEmployer({ slug: 'gh-hooli', name: 'Hooli', provenance: { source: 'national' } });
  const b = store.upsertBoard(a, { ats: 'greenhouse', boardKey: 'acme', supported: true, discoveredVia: 'discovery' });
  store.markBoard(b.id, { status: 'ok', jobCount: 3 });
  assert.deepEqual(unreadEmployers(store.db).map((e) => e.slug), ['globex']);
  assert.deepEqual([...takenBoards(store.db)], ['greenhouse|acme']);
});

test('only approved found boards become hints; removing one retires its board; a bad file is ignored', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-found-'));
  const file = path.join(dir, 'found-boards.json');
  const seeds = [{ slug: 'acme', name: 'Acme', domain: 'acme.test', provenance: { source: 'wikipedia' } }];
  assert.deepEqual(withFoundBoards(seeds, file), seeds, 'no file: no change');
  fs.writeFileSync(file, JSON.stringify({ boards: [{ slug: 'acme', ats: 'greenhouse', boardKey: 'acmecorp', approved: true }, { slug: 'acme', ats: 'lever', boardKey: 'acme', approved: false }] }));
  const hinted = withFoundBoards(seeds, file);
  assert.deepEqual(hinted[0].boardHints, [{ ats: 'greenhouse', boardKey: 'acmecorp', via: 'found-board' }]);

  const store = openStore(':memory:');
  const http = fakeHttp({ [greenhouse.feedUrl('acmecorp')]: { jobs: [gh(1, 'QA Analyst', 'Dallas, TX')] } });
  const noDiscovery = async () => ({ status: 'not_found', visited: [], boards: [] });
  await runPipeline({ employers: hinted, store, http, discover: noDiscovery, runId: 'r1' });
  assert.equal(store.db.prepare("SELECT status FROM employer_boards WHERE board_key = 'acmecorp'").get().status, 'ok');
  // The entry turned out wrong and was deleted: the next run retires the board and closes its jobs.
  fs.writeFileSync(file, JSON.stringify({ boards: [] }));
  await runPipeline({ employers: withFoundBoards(seeds, file), store, http, discover: noDiscovery, runId: 'r2' });
  assert.equal(store.db.prepare("SELECT status FROM employer_boards WHERE board_key = 'acmecorp'").get().status, 'retired');
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM sourced_jobs WHERE closed_at IS NULL').get().n, 0);

  fs.writeFileSync(file, '{ not json');
  const warnings = [];
  assert.deepEqual(withFoundBoards(seeds, file, { warn: (m) => warnings.push(m) }), seeds);
  assert.equal(warnings.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
