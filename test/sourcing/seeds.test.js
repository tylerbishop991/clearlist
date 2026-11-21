import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEdgarRecord, buildSeed, slugify, edgarUrl } from '../../server/sourcing/seeds.js';

const rec = (over = {}) => ({
  name: 'EXAMPLE CORP',
  sic: '7372',
  sicDescription: 'Services-Prepackaged Software',
  category: 'Large accelerated filer',
  tickers: ['EXM'],
  addresses: { business: { city: 'PLANO', stateOrCountry: 'TX' } },
  ...over,
});

test('DFW large filer is included', () => {
  const r = evaluateEdgarRecord(rec());
  assert.equal(r.include, true);
  assert.deepEqual(r.reasons, []);
});

test('exclusion reasons: out of area, shell SIC, merger entity, small filer', () => {
  assert.match(evaluateEdgarRecord(rec({ addresses: { business: { city: 'HOUSTON', stateOrCountry: 'TX' } } })).reasons[0], /not in the DFW city list/);
  assert.match(evaluateEdgarRecord(rec({ addresses: { business: { city: 'DALLAS', stateOrCountry: 'GA' } } })).reasons[0], /not TX/);
  assert.ok(evaluateEdgarRecord(rec({ sic: '6770' })).reasons.some((x) => /blank check/.test(x)));
  assert.ok(evaluateEdgarRecord(rec({ name: 'Maverick Merger Sub 2, LLC' })).reasons.some((x) => /merger or shell/.test(x)));
  assert.ok(evaluateEdgarRecord(rec({ category: 'Non-accelerated filer<br>Smaller reporting company' })).reasons.some((x) => /not an accelerated filer/.test(x)));
});

test('accelerated smaller reporting company still qualifies', () => {
  assert.equal(evaluateEdgarRecord(rec({ category: 'Accelerated filer<br>Smaller reporting company' })).include, true);
});

test('seed carries provenance pointing at the EDGAR record', () => {
  const { seed } = buildSeed({ name: 'AT&T', cik: 732717, domain: 'att.com' }, rec(), '2026-11-20T00:00:00Z');
  assert.equal(seed.slug, 'at-and-t');
  assert.equal(seed.provenance.url, 'https://data.sec.gov/submissions/CIK0000732717.json');
  assert.equal(seed.provenance.sic, '7372');
  assert.equal(seed.city, 'PLANO');
  assert.equal(slugify('D.R. Horton'), 'd-r-horton');
  assert.equal(edgarUrl(6201), 'https://data.sec.gov/submissions/CIK0000006201.json');
});
