// Open-ended questions: checked before you see them, answered in your own words, read into proposed facts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sampleBank, SOURCES } from './sample-bank.js';
import { interviewInput, questionProblem, askQuestions, MAX_QUESTIONS } from '../../server/resume/interview.js';
import { vocabFor } from '../../server/resume/vocab.js';
import { loadBank } from '../../server/resume/facts.js';
import { workshop } from '../../server/resume/workshop.js';
import { renderGaps } from '../../server/daily/gaps-page.js';
import { bankWithFinalTrack } from '../tune/sample-tracks.js';

const NOW = new Date('2026-11-21T14:00:00Z');
const GAPS = [{ term: 'Selenium', postings: 9, versions: [{ id: 'qa', name: 'Backend QA' }] }, { term: 'Docker', postings: 5, versions: [{ id: 'qa', name: 'Backend QA' }] }];
const good = { roleId: 'qa', factId: 'F2', term: 'Selenium', why: 'Nine postings ask for UI test automation.', ask: 'When you chained the Jenkins batch jobs with Python, what did those jobs test, and how did you check that each run passed?' };

test('a question must build on a confirmed fact of that job, be open-ended, and never take a tool for granted', () => {
  const bank = sampleBank();
  const input = interviewInput(bank, GAPS, NOW);
  const ctx = () => ({ input, vocab: vocabFor(bank), seen: new Set() });
  assert.ok(input.facts.length && input.facts.every((f) => f.roleId === 'qa'), 'job facts only (no education)');
  assert.equal(questionProblem(good, ctx()), null);
  assert.match(questionProblem({ ...good, ask: 'When you chained the Jenkins batch jobs, how did you use Docker to run them, and what changed?' }, ctx()), /names Docker/, 'a tool the facts for that job do not show');
  assert.match(questionProblem({ ...good, ask: 'When you chained the Jenkins batch jobs with Python, which Selenium tests did they run, and how?' }, ctx()), /names Selenium/, 'the gap itself is never in the question');
  assert.match(questionProblem({ ...good, ask: 'Did you write any automated browser tests for the Jenkins batch jobs you chained with Python?' }, ctx()), /yes\/no/);
  assert.match(questionProblem({ ...good, factId: 'F99' }, ctx()), /confirmed fact/);
  assert.match(questionProblem({ ...good, factId: 'F8' }, ctx()), /confirmed fact/, 'a proposed fact is not built on');
  assert.match(questionProblem({ ...good, roleId: 'edu' }, ctx()), /confirmed jobs/);
  assert.match(questionProblem({ ...good, term: 'Kotlin' }, ctx()), /gaps/);
  assert.match(questionProblem({ ...good, ask: 'Tell me more about Jenkins.' }, ctx()), /too short|not a question/);
  const c = ctx();
  assert.equal(questionProblem(good, c), null);
  assert.equal(questionProblem(good, c), 'already asked');
});

test('one call returns at most six checked questions with ids; failing ones are dropped with the reason', async () => {
  const bank = sampleBank();
  const many = Array.from({ length: 9 }, (_, i) => ({ ...good, term: i % 2 ? 'Docker' : 'Selenium', ask: `${good.ask.slice(0, -1)} (part ${i + 1})?` }));
  many.unshift({ ...good, ask: 'Did you use Docker?' });
  let seen = null;
  const llm = { call: async (step, req) => { seen = { step, ...req }; return { value: { questions: many }, usage: {} }; } };
  const out = await askQuestions({ bank, gaps: GAPS, llm, now: NOW });
  assert.equal(seen.step, 'interview');
  assert.match(seen.skill, /^You are Clearlist's interviewer agent\. Your only task:/);
  assert.ok(!seen.user.includes('"id":"F8"'), 'proposed facts are not sent');
  assert.equal(out.questions.length, MAX_QUESTIONS);
  assert.deepEqual(out.questions.map((q) => q.id), ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6']);
  assert.ok(out.questions.every((q) => q.status === 'open' && q.answerFile === null));
  assert.ok(out.dropped.some((d) => /yes\/no|too short/.test(d.problem)));
  await assert.rejects(askQuestions({ bank: { ...bank, facts: [] }, gaps: GAPS, llm, now: NOW }), /confirm some facts/);
});

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-interview-'));
  fs.mkdirSync(path.join(dir, 'resume'), { recursive: true });
  const bank = bankWithFinalTrack(NOW);
  bank.interview = { at: NOW.toISOString(), questions: [{ id: 'Q1', ...good, status: 'open', answerFile: null, askedAt: NOW.toISOString() }, { id: 'Q2', ...good, term: 'Docker', ask: `${good.ask.slice(0, -1)}, and where did those jobs run?`, status: 'open', answerFile: null, askedAt: NOW.toISOString() }] };
  fs.writeFileSync(path.join(dir, 'resume', 'bank.json'), JSON.stringify(bank));
  fs.writeFileSync(path.join(dir, 'notes.md'), SOURCES['notes.md']);
  fs.writeFileSync(path.join(dir, 'resume', 'sources.json'), JSON.stringify([path.join(dir, 'notes.md')]));
  return dir;
}
const settled = async (w) => { for (let i = 0; i < 100 && w.run?.state === 'running'; i++) await new Promise((r) => setTimeout(r, 10)); return w.run; };

test('an answer is saved word for word as its own notes file and only that file is read, with the question as context', async () => {
  const dir = setup();
  const calls = [];
  const propose = async (args) => { calls.push(args); const bank = structuredClone(args.previous); bank.facts.push({ ...bank.facts[0], id: 'F90', status: 'proposed', claim: 'Checked each Jenkins run', source: { file: Object.keys(args.sources)[0], quote: 'checked each run' } }); return { bank, added: 1, unknownTools: ['Robot Framework'] }; };
  const w = workshop({ dir, llm: () => ({ spent: 0.01 }), propose, draft: null, now: () => NOW });
  const notesIn = () => { try { return fs.readdirSync(path.join(dir, 'resume', 'notes')).length; } catch { return 0; } };
  const before = notesIn();
  assert.throws(() => w.answerQuestions([{ id: 'Q1', text: 'Not much really' }]), /a few words/);
  assert.equal(notesIn(), before, 'a refused answer leaves no file');
  assert.throws(() => w.answerQuestions([{ id: 'Q9', text: 'They ran the regression suite and I checked each run in the console.' }]), /already answered or skipped/);
  const answer = 'They ran the regression suite overnight and I checked each run in the console output.';
  w.answerQuestions([{ id: 'Q1', text: answer }]);
  const run = await settled(w);
  assert.equal(run.state, 'done', run.message);
  assert.match(run.message, /1 new fact\(s\) to review\. Tools Clearlist doesn't know yet, so not counted: Robot Framework\./);
  const [c] = calls;
  const files = Object.keys(c.sources);
  assert.equal(files.length, 1, 'only the answer is read');
  assert.match(files[0], /^interview-/);
  assert.equal(c.sources[files[0]], answer, 'the file holds only your words');
  assert.ok(!c.sources[files[0]].includes(good.ask), 'the question is never in the quotable text');
  assert.match(c.context, new RegExp(`${files[0]} answers this question about QA Analyst`));
  assert.equal(c.maxTokens, 8000);
  const bank = loadBank(dir);
  const q1 = bank.interview.questions.find((q) => q.id === 'Q1');
  assert.equal(q1.status, 'answered'); assert.equal(q1.answerFile, files[0]);
  assert.equal(bank.facts.find((f) => f.id === 'F90').status, 'proposed', 'a fact from an answer waits for you to confirm it');
  assert.throws(() => w.answerQuestions([{ id: 'Q1', text: answer }]), /already answered/);
});

test('skipping a question is "Not really": its skill is not asked again', () => {
  const dir = setup();
  const w = workshop({ dir, llm: () => ({ spent: 0 }), propose: null, draft: null, now: () => NOW });
  w.skipQuestion('Q2');
  const bank = loadBank(dir);
  assert.equal(bank.interview.questions.find((q) => q.id === 'Q2').status, 'skipped');
  assert.ok(bank.dismissedGaps.includes('docker'));
  assert.throws(() => w.skipQuestion('Q2'), /already answered or skipped/);
});

test('a targeted read only takes notes files the bank already lists', () => {
  const dir = setup();
  const w = workshop({ dir, llm: () => ({ spent: 0 }), propose: async () => ({}), draft: null, now: () => NOW });
  assert.throws(() => w.start('propose', { files: ['../../secret.txt'] }), /which notes/);
  assert.throws(() => w.start('draft', { files: ['notes.md'] }), /which notes/);
});

test('Fill the gaps: one card per skill; a question replaces the plain prompt; an answered one points to What we read', () => {
  const page = (asked, running = false) => renderGaps({ status: { problems: [] }, nav: {}, now: NOW.toISOString(), nonce: 'n', model: { questions: GAPS, roles: [{ id: 'qa', title: 'QA Analyst', employer: 'Acme' }], problem: null, dismissedAny: false, asked, running } });
  const none = page([]);
  assert.doesNotMatch(none, /\sstyle="/);
  assert.equal((none.match(/<li /g) || []).length, 2);
  assert.match(none, /data-ask>Ask me questions/);
  const one = page([{ id: 'Q1', ...good, status: 'open' }]);
  assert.match(one, /data-qid="Q1"[\s\S]*?<p class="ask">When you chained/);
  assert.equal((one.match(/What did you do with it\?/g) || []).length, 1, 'Docker keeps the plain prompt; Selenium shows the question instead');
  assert.equal((one.match(/<li /g) || []).length, 2, 'still one card per skill');
  const answered = page([{ id: 'Q1', ...good, status: 'answered' }, { id: 'Q2', ...good, term: 'Docker', status: 'open' }]);
  assert.match(answered, /You answered this\. Confirm the facts read from your answer in <a href="\/resumes\/original">/);
  assert.doesNotMatch(answered, /data-ask>Ask me/, 'every skill already has a question');
  assert.match(page([], true), /data-running/);
});
