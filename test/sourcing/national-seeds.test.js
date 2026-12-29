import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeJob } from '../../server/sourcing/normalize.js';
import { feedUrl } from '../../server/sourcing/ats/greenhouse.js';
import { loadSeeds } from '../../server/sourcing/seeds.js';
import { validKey, parseFeashliaa, parseLastRound, splitCsvLine, mergeCandidates, checkBoard, seedSlug, toSeed, SEED_ADAPTERS } from '../../server/sourcing/national-seeds.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('board keys: plain characters only; Workday keys have three parts', () => {
  assert.equal(validKey('greenhouse', 'acme'), true);
  assert.equal(validKey('greenhouse', 'acme/../x'), false);
  assert.equal(validKey('greenhouse', '?x=1'), false);
  assert.equal(validKey('workday', 'acme|wd5|External'), true);
  assert.equal(validKey('workday', 'acme|wd5'), false);
  assert.equal(validKey('workday', 'acme|wd5|a/b'), false);
});

test('feashliaa lists: an array of keys, bad entries dropped', () => {
  assert.deepEqual(parseFeashliaa('lever', ['acme', 42, 'bad key', 'beta-co']).map((c) => c.boardKey), ['acme', 'beta-co']);
  assert.throws(() => parseFeashliaa('lever', { acme: 1 }), /not an array/);
});

test('LastRound CSV: quoted names, unreadable ATSs left out', () => {
  assert.deepEqual(splitCsvLine('ashby,"Acme, ""The"" Co",acme,2026-07-12'), ['ashby', 'Acme, "The" Co', 'acme', '2026-07-12']);
  const rows = parseLastRound('ats_vendor,company_name,board_slug,last_crawled\r\nashby,"Acme, Inc",acme,2026-07-12\r\nsmartrecruiters,X,x,2026-07-12\r\nGreenhouse,Beta,beta,2026-07-12\r\n');
  assert.deepEqual(rows.map((r) => [r.ats, r.boardKey, r.name]), [['ashby', 'acme', 'Acme, Inc'], ['greenhouse', 'beta', 'Beta']]);
  assert.throws(() => parseLastRound('a,b\n1,2'), /board_slug/);
});

test('candidates merge without case, keep every source and the first name found', () => {
  const merged = mergeCandidates(parseFeashliaa('greenhouse', ['Acme', 'beta']), parseLastRound('ats_vendor,company_name,board_slug\ngreenhouse,Acme Corp,acme'));
  assert.equal(merged.length, 2);
  const acme = merged.find((c) => c.boardKey === 'Acme');
  assert.deepEqual(acme.via, ['feashliaa', 'lastround']);
  assert.equal(acme.name, 'Acme Corp');
});

test('a board counts only role-family jobs in DFW or US-remote, and is read without detail pages', async () => {
  let opts;
  const job = (id, title, location) => makeJob({ ats: 'lever', boardKey: 'acme', externalId: id, company: 'Acme', title, location, url: `https://x/${id}` });
  const adapters = {
    lever: {
      fetchJobs: async (key, o) => {
        opts = o;
        return { total: 4, jobs: [job(1, 'QA Analyst', 'Dallas, TX'), job(2, 'QA Analyst', 'Boston, MA'), job(3, 'Account Executive', 'Remote - US'), job(4, 'Site Reliability Engineer', 'Remote - US')] };
      },
    },
  };
  const r = await checkBoard({ ats: 'lever', boardKey: 'acme', name: 'Acme' }, { http: {}, adapters });
  assert.deepEqual(r, { total: 4, eligible: 2, sampleUrl: 'https://x/1' });
  assert.equal(opts.maxDetails, 0);
  assert.equal(opts.content, false);
  await assert.rejects(checkBoard({ ats: 'icims', boardKey: 'x' }, { http: {}, adapters }), /no reader/);
});

test('Greenhouse descriptions can be left out of a read', () => {
  assert.match(feedUrl('acme'), /content=true$/);
  assert.match(feedUrl('acme', { content: false }), /content=false$/);
});

test('a validated board becomes a national seed the national pass accepts', () => {
  assert.ok(SEED_ADAPTERS.workable && SEED_ADAPTERS.rippling && SEED_ADAPTERS.workday);
  assert.equal(SEED_ADAPTERS.smartrecruiters, undefined, 'smartrecruiters stays out: api.smartrecruiters.com/robots.txt disallows crawlers');
  assert.equal(seedSlug('workday', 'Acme|wd5|External_Careers'), 'wd-acme-wd5-external-careers');
  assert.equal(seedSlug('greenhouse', 'acme'), 'gh-acme');
  assert.equal(seedSlug('workable', 'Acme-Co'), 'wk-acme-co');
  assert.equal(seedSlug('rippling', 'Acme_Labs'), 'rp-acme-labs');
  const lr = parseLastRound('ats_vendor,company_name,board_slug\nworkable,Workable Co,workableco\nrippling,Rippling Co,ripplingco\nsmartrecruiters,Blocked Co,blocked');
  assert.deepEqual(lr.map((r) => [r.ats, r.boardKey]), [['workable', 'workableco'], ['rippling', 'ripplingco']]);
  const seed = toSeed({ ats: 'greenhouse', boardKey: 'acme', name: null, via: ['feashliaa'] }, { total: 9, eligible: 2, sampleUrl: 'https://x/1' }, '2026-12-02T00:00:00.000Z');
  assert.equal(seed.name, 'acme');
  assert.equal(seed.provenance.source, 'national');
  assert.deepEqual(seed.boardHints, [{ ats: 'greenhouse', boardKey: 'acme' }]);
  // The cli keeps only seeds whose provenance says national.
  assert.ok(JSON.stringify(seed.provenance).includes('"source":"national"'));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'seeds-')), 'n.json');
  fs.writeFileSync(file, JSON.stringify({ employers: [seed] }));
  assert.deepEqual(loadSeeds(file), [seed]);
});

test('boards already loaded from an earlier seed list stay candidates; DFW boards do not', async () => {
  const { openStore } = await import('../../server/sourcing/store.js');
  const { dfwBoards } = await import('../../server/sourcing/national-seeds.js');
  const store = openStore(':memory:');
  const dfw = store.upsertEmployer({ slug: 'acme', name: 'Acme', provenance: { source: 'wikipedia' } });
  const nat = store.upsertEmployer({ slug: 'gh-beta', name: 'beta', provenance: { source: 'national', via: ['feashliaa'] } });
  store.upsertBoard(dfw, { ats: 'greenhouse', boardKey: 'Acme', url: null, supported: true, discoveredVia: 'test' });
  store.upsertBoard(nat, { ats: 'greenhouse', boardKey: 'beta', url: null, supported: true, discoveredVia: 'seed-hint' });
  assert.deepEqual([...dfwBoards(store.db)], ['greenhouse|acme']);
});

test('a CSV with a byte-order mark still parses; Workday chooses its own searches', async () => {
  assert.equal(parseLastRound('﻿ats_vendor,company_name,board_slug\nlever,Acme,acme').length, 1);
  let opts;
  await checkBoard({ ats: 'workday', boardKey: 'a|wd1|b' }, { http: {}, adapters: { workday: { fetchJobs: async (k, o) => { opts = o; return { jobs: [], total: 0 }; } } } });
  assert.equal(opts.queries, undefined);
  assert.equal(opts.maxPages, undefined);
  assert.equal(opts.maxDetails, 0);
});
