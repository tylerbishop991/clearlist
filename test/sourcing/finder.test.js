// Board finder (server/sourcing/finder.js): which names it tries, what it accepts, how found boards
// reach the DFW run. Fake client only: no live network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { candidateKeys, findBoard, unreadEmployers, withFoundBoards } from '../../server/sourcing/finder.js';
import { openStore } from '../../server/sourcing/store.js';
import * as greenhouse from '../../server/sourcing/ats/greenhouse.js';
import * as lever from '../../server/sourcing/ats/lever.js';
import { fakeHttp } from './helpers.js';

const gh = (id, title, location) => ({ id, title, location: { name: location }, absolute_url: `https://boards.greenhouse.io/x/jobs/${id}`, updated_at: '2026-11-30T10:00:00Z', content: 'x' });
const lv = (id, title, location) => ({ id: String(id), text: title, categories: { location }, hostedUrl: `https://jobs.lever.co/x/${id}`, createdAt: 1764500000000 });

test('candidate keys: the name without legal suffixes, joined and dashed, and the website label; short keys left out', () => {
  assert.deepEqual(candidateKeys({ name: 'Tyler Technologies, Inc.', domain: 'www.tylertech.com' }), ['tylertechnologies', 'tyler-technologies', 'tylertech']);
  assert.deepEqual(candidateKeys({ name: 'AT&T Inc.', domain: 'att.com' }), ['atandt', 'at-and-t']);
  assert.deepEqual(candidateKeys({ name: 'The Container Store Group', domain: null }), ['containerstore', 'container-store']);
  assert.deepEqual(candidateKeys({ name: 'TI', domain: 'ti.com' }), []);
});

test('a board is accepted only when it lists a job in DFW or Texas; the one with most Texas jobs wins', async () => {
  const http = fakeHttp({
    // Someone else's account under the same name: jobs, none in Texas.
    [greenhouse.feedUrl('acmecorp')]: { jobs: [gh(1, 'QA Analyst', 'Boston, MA')] },
    [lever.feedUrl('acmecorp')]: [lv(1, 'Support Engineer', 'Plano, TX'), lv(2, 'Accountant', 'Austin, TX')],
    [lever.feedUrl('acme')]: [lv(3, 'Support Engineer', 'Dallas, TX')],
  });
  const r = await findBoard({ name: 'AcmeCorp', domain: 'acme.com' }, { http, adapters: { greenhouse, lever } });
  assert.deepEqual(r, { ats: 'lever', boardKey: 'acmecorp', total: 2, texasJobs: 2, sampleUrl: 'https://jobs.lever.co/x/1' });
  const none = await findBoard({ name: 'Globex Holdings', domain: 'globex.com' }, { http: fakeHttp({ [greenhouse.feedUrl('globex')]: { jobs: [gh(1, 'QA Analyst', 'Boston, MA')] } }), adapters: { greenhouse, lever } });
  assert.equal(none, null);
});

test('a failure other than "not here" is reported for a retry, not taken as no board', async () => {
  const err = Object.assign(new Error('HTTP 503 for x'), { status: 503 });
  const http = fakeHttp({ [greenhouse.feedUrl('initech')]: err, [lever.feedUrl('initech')]: new Error('Unexpected token < in JSON') });
  const r = await findBoard({ name: 'Initech', domain: null }, { http, adapters: { greenhouse, lever } });
  assert.match(r.error, /greenhouse:initech HTTP 503/);
});

test('unread employers: DFW-list employers with no board read, national ones left out', () => {
  const store = openStore(':memory:');
  const a = store.upsertEmployer({ slug: 'acme', name: 'Acme', provenance: { source: 'wikipedia' } });
  store.upsertEmployer({ slug: 'globex', name: 'Globex', provenance: [{ source: 'sec-edgar' }] });
  store.upsertEmployer({ slug: 'gh-hooli', name: 'Hooli', provenance: { source: 'national' } });
  const b = store.upsertBoard(a, { ats: 'greenhouse', boardKey: 'acme', supported: true, discoveredVia: 'discovery' });
  store.markBoard(b.id, { status: 'ok', jobCount: 3 });
  assert.deepEqual(unreadEmployers(store.db).map((e) => e.slug), ['globex']);
});

test('found boards become seed hints for their employer, once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-found-'));
  const file = path.join(dir, 'found-boards.json');
  const seeds = [{ slug: 'acme', name: 'Acme' }, { slug: 'globex', name: 'Globex', boardHints: [{ ats: 'lever', boardKey: 'globex' }] }];
  assert.deepEqual(withFoundBoards(seeds, file), seeds, 'no file: no change');
  fs.writeFileSync(file, JSON.stringify({ boards: [{ slug: 'acme', ats: 'greenhouse', boardKey: 'acmecorp' }, { slug: 'globex', ats: 'lever', boardKey: 'globex' }] }));
  const out = withFoundBoards(seeds, file);
  assert.deepEqual(out[0].boardHints, [{ ats: 'greenhouse', boardKey: 'acmecorp' }]);
  assert.equal(out[1], seeds[1], 'a hint the seed already has is not added twice');
  fs.writeFileSync(file, '{ not json');
  assert.throws(() => withFoundBoards(seeds, file), /cannot read/);
  fs.rmSync(dir, { recursive: true, force: true });
});
