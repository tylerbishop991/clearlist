import { test } from 'node:test';
import assert from 'node:assert/strict';
import { skillsModel, payBins, slug, PAY_BINS } from '../../server/daily/skills-model.js';

const post = (key, company, skills, pay = null) => ({ key, company, skills, pay });
const profile = { skills: { python: { level: 'intermediate', years: 4, evidence: ' Jenkins batch stages ' }, aws: { level: 'basic', years: 0.7 }, sql: { level: 'advanced' }, jira: { level: 'intermediate', years: '' } } };

test('skills model: zones split by demand and your level, with pay, today and employers per skill', () => {
  const postings = [
    post('a', 'Acme', ['Python', 'AWS', 'Networking'], 100000),
    post('b', 'Acme', ['Python', 'AWS', 'Networking', 'Python'], 120000),
    post('c', 'Initech', ['Python', 'Networking', 'Jira'], null),
    post('d', 'Globex', ['AWS', 'Networking'], 200000),
    post('e', 'Globex', ['Python', 'Networking', 'AWS'], 90000),
    post('f', 'Hooli', ['Python', 'AWS', 'Docker'], null),
    ...['g', 'h', 'i', 'j', 'k'].map((k) => post(k, 'Hooli', ['Docker'])),
  ];
  const m = skillsModel({ postings, todayKeys: new Set(['a', 'c']), profile });
  const by = Object.fromEntries(m.rows.map((r) => [r.name, r]));
  assert.equal(m.total, 11);
  assert.equal(by.Python.n, 5, 'a posting naming a skill twice counts once');
  assert.equal(by.Python.zone, 'push');
  assert.equal(by.AWS.zone, 'grow', 'asked a lot, basic');
  assert.equal(by.Networking.zone, 'grow', 'asked a lot, missing');
  assert.equal(by.Docker.level, null);
  assert.equal(by.SQL.n, 0); assert.equal(by.SQL.zone, 'keep', 'strong, nobody asks: keep');
  assert.equal(by.Jira.zone, 'keep');
  assert.equal(by.Jira.years, null, 'blank years are unknown, not zero');
  assert.equal(by.Python.evidence, 'Jenkins batch stages');
  assert.equal(by.Python.today, 2);
  assert.deepEqual(by.Python.cos, ['Acme', 'Globex', 'Hooli', 'Initech']);
  assert.equal(by.Python.pay, 100000); assert.equal(by.Python.payN, 3);
  assert.equal(m.payN, 4); assert.equal(m.payMedian, 120000);
  assert.equal(m.rows[0].name, 'Docker', 'most asked first');
  assert.equal(by.Python.slug, 'python');
});

test('skills model: rare unowned skills are left out; no profile means nothing is push or keep', () => {
  const postings = [post('a', 'Acme', ['Rare', 'Python']), ...['b', 'c', 'd', 'e'].map((k) => post(k, 'Acme', ['Python']))];
  const m = skillsModel({ postings, profile: null });
  assert.deepEqual(m.rows.map((r) => r.name), ['Python']);
  assert.ok(m.rows.every((r) => r.zone === 'grow' || r.zone === 'skip'));
  assert.equal(skillsModel({ postings: [], profile }).rows.every((r) => r.zone === 'keep' || r.zone === 'skip'), true, 'an empty market never says push or grow');
});

test('pay bins and slugs', () => {
  const b = payBins([PAY_BINS.lo, PAY_BINS.lo - 1, 1e9, 150000, NaN]);
  assert.equal(b.length, PAY_BINS.n);
  assert.equal(b[0], 1); assert.equal(b[PAY_BINS.n - 1], 1, 'above the top lands in the last band');
  assert.equal(b.reduce((x, y) => x + y, 0), 3, 'below the floor and not-a-number are left out');
  assert.equal(slug('CI/CD'), 'ci-cd'); assert.equal(slug('C#/.NET'), 'c-net'); assert.equal(slug('***'), 'skill');
});
