import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPacket, packetHash, canonicalJson, hashView, LONG_LIST } from '../../server/autoapply/packet.js';
import { matchQuestion } from '../../server/autoapply/matcher.js';
import { defaultBank, validateBank } from '../../server/autoapply/answer-bank.js';
import { familiesOf, pickResume } from '../../server/autoapply/resume-rule.js';
import { resumeStore } from '../../server/autoapply/resume-store.js';

const AT = '2026-12-03T22:00:00.000Z';
const SHA = 'a'.repeat(64);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cl-packet-'));
const clone = (v) => JSON.parse(JSON.stringify(v));

const BANK = validateBank({
  ...defaultBank(),
  answers: { work_authorized_us: { value: true, confirmedAt: AT }, needs_sponsorship_now_or_future: { value: false, confirmedAt: AT } },
  lists: { employers_worked_for: [], relatives_at: [], knockout_employers: ['Initech'] },
});
const JOB = { url: 'https://job-boards.greenhouse.io/acme/jobs/1', postingId: 1, ats: 'greenhouse', tenant: 'acme', employer: 'Acme', title: 'Application Support Analyst', family: 'app_support', locationClass: 'remote_us' };
const FIELDS = [
  { id: 'first_name', label: 'First Name', type: 'text', required: true },
  { id: 'resume', label: 'Resume/CV', type: 'file', required: true },
  { id: 'question_1', label: 'Are you legally authorized to work in the United States?', type: 'select', required: true, options: ['Yes', 'No'] },
  { id: 'question_2', label: 'Will you now or in the future require visa sponsorship?', type: 'select', required: true, options: ['Yes', 'No'] },
  { id: 'question_3', label: 'Which city?', type: 'typeahead', required: false, options: ['Dallas', 'Denton', 'Austin'] },
  { id: 'question_4', label: 'I acknowledge the Acme Candidate Privacy Notice.', type: 'checkbox', required: true },
];
const exactMaps = Object.fromEntries(FIELDS.map((f) => {
  const m = matchQuestion(f, { employer: 'Acme' });
  return [m.text, { target: m.target }];
}).filter(([, v]) => v.target && !v.target.startsWith('profile:')));
const RESUME = { ok: true, sha: SHA, rule: 'family:app_support', reason: 'app_support → AS résumé' };
const VERDICTS = { robots: { verdict: 'allowed', date: '2026-12-03' }, terms: { verdict: 'clear', date: '2026-12-01' } };
const ctx = { bank: BANK, identity: { firstName: 'Pat' }, confirmedSkills: [], confirmedAttestations: new Set() };
const build = (over = {}) => buildPacket({ job: JOB, fields: FIELDS, ctx, exactMaps, resume: RESUME, verdicts: VERDICTS, ...over });

test('a packet with confirmed maps and a chosen résumé is ready, and records the privacy acknowledgment', () => {
  const p = build();
  assert.equal(p.status, 'ready', p.reasons.join('; '));
  assert.equal(p.fields.find((f) => f.id === 'question_1').answer.value, 'Yes');
  assert.deepEqual(p.attestations, [{ id: 'question_4', text: 'I acknowledge the Acme Candidate Privacy Notice.', class: 'privacy_ack' }]);
  assert.equal(p.accountCreation, false);
});

test('status precedence: knockout, then sensitive, then needs_answer, then needs_approval', () => {
  const ssn = { id: 'question_9', label: 'Social Security Number', type: 'text', required: false };
  const essay = { id: 'question_8', label: 'Why Acme?', type: 'textarea', required: true };
  assert.equal(build({ fields: [...FIELDS, essay] }).status, 'needs_answer');
  assert.equal(build({ fields: [...FIELDS, essay, ssn] }).status, 'human_finish_sensitive');
  assert.equal(build({ fields: [...FIELDS, ssn], job: { ...JOB, employer: 'Initech' } }).status, 'skipped_knockout');
  assert.equal(build({ exactMaps: {} }).status, 'needs_approval', 'rule matches need approval');
});

test('a job in no role family, or in two, goes to the queue', () => {
  assert.deepEqual(familiesOf('Barista'), []);
  assert.deepEqual(familiesOf('Application Support Analyst'), ['app_support']);
  const two = familiesOf('QA Engineer, Production Support');
  assert.equal(two.length, 2, String(two));
  const index = [{ sha: SHA, families: ['app_support'], label: 'AS' }, { sha: 'b'.repeat(64), families: ['qa_test'], label: 'QA' }];
  assert.equal(pickResume(index, 'Barista').ok, false);
  assert.match(pickResume(index, 'QA Engineer, Production Support').reason, /two role families/);
  assert.deepEqual(pickResume(index, 'Application Support Analyst'), { ok: true, sha: SHA, family: 'app_support', rule: 'family:app_support', reason: 'app_support → AS' });
  assert.match(pickResume([...index, { sha: 'c'.repeat(64), families: ['app_support'], label: 'AS2' }], 'Application Support Analyst').reason, /2 approved résumés/);
  assert.match(pickResume(index, 'IT Operations Engineer').reason, /no approved résumé for it_ops/);
  const p = build({ resume: pickResume(index, 'Barista') });
  assert.equal(p.status, 'needs_approval');
  assert.equal(p.resume.sha, null);
  assert.match(p.reasons[0], /no role family/);
});

test('the hash is stable: same packet, rebuilt, or with keys and fields reordered', () => {
  const h = packetHash(build());
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(packetHash(build()), h);
  assert.equal(packetHash(build({ fields: [...FIELDS].reverse() })), h);
  const p = build();
  const shuffled = Object.fromEntries(Object.entries(p).reverse());
  assert.equal(packetHash(shuffled), h);
  assert.equal(canonicalJson({ b: 1, a: [{ d: 2, c: undefined }] }), '{"a":[{"c":null,"d":2}],"b":1}');
  // Status, reasons and match sources are not hashed.
  assert.equal(packetHash({ ...p, status: 'x', reasons: ['y'] }), h);
});

test('the hash changes with each hashed element', () => {
  const base = build();
  const h = packetHash(base);
  const mutations = {
    'job url': (p) => { p.job.url += '?x'; },
    'posting id': (p) => { p.job.postingId = '2'; },
    ats: (p) => { p.job.ats = 'lever'; },
    tenant: (p) => { p.job.tenant = 'acme2'; },
    'résumé sha': (p) => { p.resume.sha = 'b'.repeat(64); },
    'résumé rule': (p) => { p.resume.rule = 'family:qa_test'; },
    'field id': (p) => { p.fields[2].id = 'question_x'; },
    'field label': (p) => { p.fields[2].label += ' '; },
    'field type': (p) => { p.fields[2].type = 'radio'; },
    answer: (p) => { p.fields[2].answer.value = 'No'; },
    'an option': (p) => { p.fields[2].options = ['Yes', 'No', 'Maybe']; },
    'attestation text': (p) => { p.attestations[0].text += '.'; },
    'attestation class': (p) => { p.attestations[0].class = 'other'; },
    'profile answer': (p) => { p.fields[0].answer.value = 'Patrick'; },
    'free-text answer': (p) => { p.fields.push({ id: 'q_essay', label: 'Why?', type: 'textarea', options: [], answer: { value: 'Because.' } }); const h0 = packetHash(p); p.fields.at(-1).answer.value = 'Because!'; assert.notEqual(packetHash(p), h0); },
    'account creation': (p) => { p.accountCreation = true; },
    'robots verdict': (p) => { p.verdicts.robots.verdict = 'disallowed'; },
    'robots date': (p) => { p.verdicts.robots.date = '2026-12-04'; },
    'terms verdict': (p) => { p.verdicts.terms.verdict = 'forbids_automated_access'; },
    'terms date': (p) => { p.verdicts.terms.date = '2026-12-02'; },
    'a field added': (p) => { p.fields.push({ id: 'z', label: 'Z', type: 'text', options: [], answer: { value: null } }); },
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    const p = clone(base);
    mutate(p);
    assert.notEqual(packetHash(p), h, name);
  }
});

test('a typeahead or long list hashes only the chosen option', () => {
  const base = build();
  const p = clone(base);
  const ta = p.fields.find((f) => f.id === 'question_3');
  ta.answer = { status: 'answered', value: 'Dallas' };
  const h = packetHash(p);
  assert.deepEqual(hashView(p).fields.find((f) => f.id === 'question_3').options, ['Dallas']);
  ta.options = ['Dallas', 'Plano', 'Frisco', 'Irving'];
  assert.equal(packetHash(p), h, 'unchosen options do not matter');
  ta.answer.value = 'Denton';
  assert.notEqual(packetHash(p), h, 'the chosen one does');
  // A select becomes a long list above LONG_LIST options.
  const q = clone(base);
  const sel = q.fields.find((f) => f.id === 'question_1');
  sel.options = Array.from({ length: LONG_LIST }, (_, i) => `Opt ${i}`).concat('Yes');
  const h2 = packetHash(q);
  sel.options = sel.options.map((o) => (o === 'Opt 3' ? 'Opt three' : o));
  assert.equal(packetHash(q), h2, `${LONG_LIST + 1} options: only the chosen one counts`);
  const r = clone(base);
  const short = r.fields.find((f) => f.id === 'question_1');
  short.options = Array.from({ length: LONG_LIST - 1 }, (_, i) => `Opt ${i}`).concat('Yes');
  const h3 = packetHash(r);
  short.options = short.options.map((o) => (o === 'Opt 3' ? 'Opt three' : o));
  assert.notEqual(packetHash(r), h3, `${LONG_LIST} options: every option counts`);
});

test('résumé store: content-addressed, re-hashed before upload, a swapped file is detected', () => {
  const dir = tmp();
  const s = resumeStore({ dir });
  const src = path.join(tmp(), 'Pat - App Support.pdf');
  fs.writeFileSync(src, '%PDF-1.4 approved résumé');
  const src2 = () => { const f = path.join(tmp(), 'again.pdf'); fs.writeFileSync(f, '%PDF-1.4 approved résumé'); return f; };
  const row = s.approve(src, { families: ['app_support'], label: 'App Support', now: new Date(AT) });
  assert.match(row.sha, /^[0-9a-f]{64}$/);
  assert.deepEqual(s.list(), [row]);
  assert.equal(path.basename(s.pathFor(row.sha)), `${row.sha}.pdf`);
  const v = s.verifyBeforeUpload(row.sha);
  assert.deepEqual({ ...v, buffer: v.buffer.toString() }, { ok: true, buffer: '%PDF-1.4 approved résumé', name: 'App Support.pdf', mimeType: 'application/pdf' }, 'the hashed bytes, with a readable name');
  fs.writeFileSync(src, 'changed after approval');
  assert.equal(s.verifyBeforeUpload(row.sha).ok, true, 'the stored copy, not the original, is what is sent');
  fs.writeFileSync(s.pathFor(row.sha), '%PDF-1.4 swapped résumé');
  assert.deepEqual(s.verifyBeforeUpload(row.sha), { ok: false, status: 'resume_changed', reason: 'the file no longer matches the approved résumé' });
  s.approve(src2(), { families: ['app_support'], label: 'App Support', now: new Date(AT) });
  assert.equal(s.verifyBeforeUpload(row.sha).ok, true, 're-approving the original bytes repairs the stored copy');
  fs.rmSync(s.pathFor(row.sha));
  assert.equal(s.verifyBeforeUpload(row.sha).status, 'resume_changed');
  assert.equal(s.verifyBeforeUpload('../../etc/passwd').status, 'resume_changed');
  assert.equal(s.verifyBeforeUpload('f'.repeat(64)).status, 'resume_changed');
});

test('résumé store refuses bad input and keeps one row per file', () => {
  const dir = tmp();
  const s = resumeStore({ dir });
  const src = path.join(tmp(), 'r.pdf');
  fs.writeFileSync(src, '%PDF');
  assert.throws(() => s.approve(path.join(tmp(), 'r.txt'), { families: ['app_support'] }), /\.pdf or \.docx/);
  assert.throws(() => s.approve(src, { families: ['chef'] }), /families must be/);
  assert.throws(() => s.approve(src, { families: [] }), /families must be/);
  const empty = path.join(tmp(), 'e.pdf');
  fs.writeFileSync(empty, '');
  assert.throws(() => s.approve(empty, { families: ['qa_test'] }), /empty/);
  s.approve(src, { families: ['app_support'] });
  s.approve(src, { families: ['qa_test', 'qa_test'], label: 'QA' });
  assert.equal(s.list().length, 1);
  assert.deepEqual(s.list()[0].families, ['qa_test']);
  fs.writeFileSync(path.join(s.folder, 'index.json'), '{"not":"a list"}');
  assert.throws(() => s.list(), /not a résumé index/);
  fs.writeFileSync(path.join(s.folder, 'index.json'), '{oops');
  assert.throws(() => s.list(), /not valid JSON/);
  assert.throws(() => s.pathFor('nope'), /not a résumé hash/);
});

test('a form with no fields is not ready', () => {
  assert.equal(build({ fields: [] }).status, 'needs_answer');
});
