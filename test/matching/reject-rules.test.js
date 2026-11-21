import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { matchJob } from '../../server/matching/engine.js';
import { rejectReasons, rejectRuleProblems, resolveRejectRules, DEFAULT_REJECT_RULES, REJECT_RULES } from '../../server/matching/reject-rules.js';
import { extractRequirements } from '../../server/matching/requirements.js';
import { loadSettings } from '../../server/config.js';

const profile = {
  targetFamilies: ['app_support', 'qa_test', 'tech_support', 'it_ops', 'sre_devops'],
  skills: { sql: { level: 'intermediate', years: 4 }, linux: { level: 'intermediate', years: 3 }, jira: { level: 'advanced', years: 4 } },
  gaps: [], totalYears: 4, hasDegree: true, hasClearance: false,
  eligibleLocations: ['dfw', 'remote_us'], seniorityCeiling: 'senior', dealBreakers: [], maxAgeDays: 45,
};
const NOW = '2026-11-21T12:00:00.000Z';
const REQS = ['Requirements', '- 3+ years supporting production applications with SQL', '- Experience with Linux', '- Comfortable with Jira'];
const job = (over = {}) => ({
  title: 'Application Support Analyst', company: 'Example Corp', location: 'Irving, TX', loc_class: 'dfw',
  role_family: 'app_support', seniority: 'mid', posted_at: '2026-11-18T00:00:00.000Z',
  description: [...REQS, ...(over.extra || [])].join('\n'), ...over,
});
const fired = (j, rules = DEFAULT_REJECT_RULES) => rejectReasons(j, extractRequirements(j.description), rules);
const ids = (j, rules) => fired(j, rules).map((r) => r.id);
const off = (id) => ({ ...DEFAULT_REJECT_RULES, [id]: { ...DEFAULT_REJECT_RULES[id], enabled: false } });

test('the baseline posting passes every rule and is shown', () => {
  const m = matchJob(job(), profile, { now: NOW });
  assert.deepEqual(m.rejectedBy, []);
  assert.equal(m.status, 'shown');
});

test('seniority: title levels hide; descriptions, "lead generation" and "faculty and staff" do not', () => {
  assert.deepEqual(fired(job({ title: 'Senior Application Support Analyst' })), [{ id: 'seniority', reason: 'Seniority: title says "Senior"' }]);
  for (const t of ['Sr. QA Engineer', 'QA Lead', 'Staff Site Reliability Engineer', 'Principal SRE']) assert.deepEqual(ids(job({ title: t })), ['seniority'], t);
  for (const t of ['Lead Generation Support Specialist', 'Faculty and Staff IT Support Specialist', 'Application Support Analyst III']) assert.deepEqual(ids(job({ title: t })), [], t);
  assert.deepEqual(ids(job({ extra: ['- Work with senior engineers and lead projects'] })), []);
  const onlyPrincipal = { ...DEFAULT_REJECT_RULES, seniority: { enabled: true, levels: ['principal'] } };
  assert.deepEqual(ids(job({ title: 'Senior QA Engineer' }), onlyPrincipal), []);
});

test('turning seniority off shows the job again, with the senior penalty still in watch-outs', () => {
  const senior = job({ title: 'Senior Application Support Analyst', seniority: 'senior' });
  assert.equal(matchJob(senior, profile, { now: NOW }).status, 'hidden');
  const m = matchJob(senior, profile, { now: NOW, rejectRules: off('seniority') });
  assert.deepEqual(m.rejectedBy, []);
  assert.ok(m.watchOut.some((w) => /Senior title/.test(w)));
});

test('chip and hardware: title terms or two required terms hide; IT hardware support and SOC analysts stay', () => {
  assert.deepEqual(fired(job({ title: 'RTL Design Engineer' })), [{ id: 'chipHardware', reason: 'Chip or hardware engineering: title says "RTL"' }]);
  assert.deepEqual(ids(job({ title: 'Application Support Engineer', extra: ['- Experience with RTL design and Verilog simulation'] })), ['chipHardware']);
  // A support role at a component distributor names the products, not chip-design skills.
  assert.deepEqual(ids(job({ title: 'Technical Support Representative I', extra: ['- Understanding of semiconductor and embedded products'] })), []);
  assert.deepEqual(ids(job({ extra: ['- Exposure to FPGA boards'] })), []); // one term only
  for (const t of ['IT Hardware Support Technician', 'SOC Analyst']) assert.deepEqual(ids(job({ title: t })), [], t);
  assert.deepEqual(ids(job({ title: 'SoC Validation Engineer' })), ['chipHardware']);
});

test('years: the highest required years above the limit hides; preferred and company history do not', () => {
  assert.deepEqual(fired(job({ extra: ['- 8+ years of experience with SQL'] })), [{ id: 'yearsAbove', reason: 'Years asked: 8 years required, your limit is 5' }]);
  assert.deepEqual(ids(job({ extra: ['- 5 years of experience with SQL'] })), []);
  assert.deepEqual(ids(job({ extra: ['- 5-7 years of experience with SQL'] })), []);
  assert.deepEqual(ids(job({ extra: ['Preferred', '- 8+ years of experience with SQL'] })), []);
  assert.deepEqual(ids(job({ extra: ['- Our company has 75 years of experience serving customers with SQL'] })), []);
  const max8 = { ...DEFAULT_REJECT_RULES, yearsAbove: { enabled: true, max: 8 } };
  assert.deepEqual(ids(job({ extra: ['- 8+ years of experience with SQL'] }), max8), []);
  assert.deepEqual(ids(job({ extra: ['- 6+ years of experience with SQL'] })), ['yearsAbove']);
});

test('years: injected requirements are honoured', () => {
  const j = job();
  const injected = [{ text: '10+ years of experience in IT', required: true, type: 'years', skills: [], years: 10 }];
  assert.deepEqual(rejectReasons(j, injected, DEFAULT_REJECT_RULES).map((r) => r.id), ['yearsAbove']);
});

test('second language: required asks hide; "a plus", benefits and English do not', () => {
  assert.deepEqual(ids(job({ title: 'Bilingual Help Desk Technician' })), ['secondLanguage']);
  assert.deepEqual(ids(job({ title: 'Product Support Engineer (Spanish Speaking)' })), ['secondLanguage']);
  const line = fired(job({ extra: ['- Fluent in Spanish and English, written and spoken'] }));
  assert.equal(line[0].id, 'secondLanguage');
  assert.match(line[0].reason, /^Second language: "Fluent in Spanish/);
  for (const extra of [['- Bilingual a plus'], ['- Fluent in English'], ['- Fluent English; French is a strong advantage.'], ['Benefits', '- Free Spanish classes for employees']]) {
    assert.deepEqual(ids(job({ extra })), [], extra.join(' / '));
  }
});

test('mainframe: title or a required ask hides; a nice-to-have does not', () => {
  assert.deepEqual(ids(job({ title: 'Mainframe Production Support Analyst' })), ['mainframe']);
  assert.deepEqual(ids(job({ extra: ['- Experience with COBOL and JCL batch jobs'] })), ['mainframe']);
  assert.deepEqual(ids(job({ extra: ['- Mainframe exposure is a plus'] })), []);
  assert.deepEqual(ids(job({ extra: ['Preferred', '- Experience with z/OS'] })), []);
});

test('every rule can be switched off, and matchJob reports which rules hid a job', () => {
  const bad = job({ title: 'Senior Mainframe Support Engineer', extra: ['- 10+ years of experience with SQL', '- Fluent in Spanish required'] });
  const m = matchJob(bad, profile, { now: NOW });
  assert.deepEqual(m.rejectedBy, ['seniority', 'yearsAbove', 'secondLanguage', 'mainframe']);
  assert.ok(m.reasons.includes('Seniority: title says "Senior"'));
  const allOff = Object.fromEntries(REJECT_RULES.map((r) => [r.id, { ...DEFAULT_REJECT_RULES[r.id], enabled: false }]));
  assert.deepEqual(matchJob(bad, profile, { now: NOW, rejectRules: allOff }).rejectedBy, []);
});

test('review cases: words after a dash, comma or bracket in a title are not the role', () => {
  for (const t of [
    'IT Staff Augmentation Analyst', 'Staff Accountant Systems Analyst',
    'IT Support Specialist - Senior Living Community', 'SRE - Senior Care Platform', 'Application Support - Sr Living',
    'QA Analyst - Principal Financial Group', 'Service Desk Analyst, Lead the Way Program',
    'Desktop Support Technician - Silicon Valley', 'Help Desk Technician (Embedded IT Team)', 'IT Support (EDA tools)', 'Firmware QA Test Technician',
    'Support Engineer - French Polynesia', 'QA Tester - Spanish Fork, UT', 'IT Support - Japanese Bank',
  ]) assert.deepEqual(ids(job({ title: t })), [], t);
  assert.deepEqual(fired(job({ title: 'Staff Software Engineer in Test' })), [{ id: 'seniority', reason: 'Seniority: title says "Staff"' }]);
  assert.deepEqual(ids(job({ title: 'Technical Support Specialist - German Fluency' })), ['secondLanguage']);
});

test('review cases: optional or welcoming language asks, mainframe exits and non-experience years are kept', () => {
  for (const extra of [
    ['- Fluent in English; Spanish is a strong plus'], ['- Bilingual candidates encouraged to apply'],
    ['- Spanish speakers welcome'], ['- Bilingual (Spanish) highly valued'],
    ['Ideally you also have:', '- COBOL or mainframe exposure'], ['- Support our migration off the mainframe to AWS'],
    ['- For over 10 years, Acme has delivered great software and experience'], ['- 401k match after 7 years of service'],
    ['Ideally you have:', '- 8+ years experience in QA'], ['- 7 years of total IT experience OR 3 years experience with a degree'],
  ]) assert.deepEqual(ids(job({ extra })), [], extra.join(' / '));
  assert.deepEqual(ids(job({ extra: ['- 8+ years in QA automation'] })), ['yearsAbove']);
});

test('sign-off cases: common phrasings that must still hide', () => {
  for (const line of [
    '7 years of IT experience', '7+ years of technical support experience', '8 years of software QA experience',
    '6+ years of DevOps experience', '7+ years QA experience', '7+ years of Linux administration',
    'Minimum of 7 years', 'Minimum 7 years required', '7+ yrs of experience', '7 plus years of experience',
    '8+ years of experience in QA; ISTQB certification is a plus',
    '8+ years of experience in IT support, including 2 years in a lead or supervisory role',
    '8+ years of software engineering experience, with 4+ years building distributed systems',
  ]) assert.deepEqual(ids(job({ extra: [`- ${line}`] })), ['yearsAbove'], line);
  for (const t of [
    'Staff DevOps Engineer', 'Staff Reliability Engineer', 'Staff Support Engineer', 'Staff QA Analyst',
    'Staff Database Reliability Engineer', 'Staff Business Systems Analyst',
    'QA Engineer, Senior', 'Support Engineer - Senior', 'Application Support Analyst (Senior)',
    'IT Support Specialist - Lead', 'SRE, Principal', 'Application Support - Senior Analyst', 'Snr Help Desk Analyst',
  ]) assert.deepEqual(ids(job({ title: t })), ['seniority'], t);
  for (const t of ['Engineer, FPGA Design', 'QA Engineer - Design Verification']) assert.deepEqual(ids(job({ title: t })), ['chipHardware'], t);
  for (const t of ['Help Desk Technician (Spanish)', 'Technical Support Engineer - Japanese', 'Mandarin Support Engineer']) {
    assert.deepEqual(ids(job({ title: t })), ['secondLanguage'], t);
  }
  assert.deepEqual(ids(job({ extra: ['- Support mainframe batch jobs and migrate data between DB2 tables'] })), ['mainframe']);
  assert.deepEqual(ids(job({ extra: ['- 2+ years of experience; we have 20 years in business'] })), []);
});

test('defaults cannot be changed through resolved settings, and partial rules keep the rest on', () => {
  const r = resolveRejectRules({});
  r.seniority.levels.push('x');
  assert.deepEqual(DEFAULT_REJECT_RULES.seniority.levels, ['senior', 'lead', 'staff', 'principal']);
  assert.ok(Object.isFrozen(DEFAULT_REJECT_RULES.seniority.levels));
  assert.deepEqual(ids(job({ title: 'Senior QA Engineer' }), { mainframe: { enabled: true } }), ['seniority']);
  assert.match(rejectRuleProblems({ seniority: { levels: ['toString'] } }).join(), /levels must be/);
  assert.match(rejectRuleProblems({ seniority: { hasOwnProperty: 1 } }).join(), /not a setting/);
  assert.match(rejectRuleProblems(null).join(), /must be an object/);
});

test('settings: defaults, per-rule merge and named problems', () => {
  assert.deepEqual(rejectRuleProblems(undefined), []);
  assert.deepEqual(resolveRejectRules(undefined), resolveRejectRules({}));
  assert.equal(resolveRejectRules({ yearsAbove: { max: 3 } }).yearsAbove.enabled, true);
  assert.equal(resolveRejectRules({ yearsAbove: { max: 3 } }).yearsAbove.max, 3);
  const cases = [
    [[], /rejectRules must be an object/],
    [{ senority: { enabled: false } }, /senority is not a known rule/],
    [{ mainframe: { enabled: 'no' } }, /mainframe\.enabled must be true or false/],
    [{ mainframe: { on: true } }, /mainframe\.on is not a setting/],
    [{ yearsAbove: { max: '5' } }, /yearsAbove\.max must be a whole number/],
    [{ yearsAbove: { max: -1 } }, /yearsAbove\.max must be a whole number/],
    [{ seniority: { levels: [] } }, /seniority\.levels must be a non-empty list/],
    [{ seniority: { levels: ['junior'] } }, /seniority\.levels must be a non-empty list/],
  ];
  for (const [raw, re] of cases) assert.match(rejectRuleProblems(raw).join(), re, JSON.stringify(raw));
});

test('loadSettings resolves rejectRules from settings.json and refuses bad ones', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-rules-'));
  assert.deepEqual(loadSettings({ dir, env: {} }).rejectRules, resolveRejectRules({}));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ rejectRules: { mainframe: { enabled: false }, yearsAbove: { max: 7 } } }));
  const r = loadSettings({ dir, env: {} }).rejectRules;
  assert.equal(r.mainframe.enabled, false);
  assert.equal(r.yearsAbove.max, 7);
  assert.equal(r.seniority.enabled, true);
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ rejectRules: { yearsAbove: { max: 'lots' } } }));
  assert.throws(() => loadSettings({ dir, env: {} }), /yearsAbove\.max/);
  fs.rmSync(dir, { recursive: true, force: true });
});
