import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gradeVersions } from '../../server/resume/grade.js';
import { bankWithFinalTrack } from '../tune/sample-tracks.js';

const NOW = new Date('2026-11-21T14:00:00Z');
const post = (title, req, key) => ({ title, company: 'Acme', dedupe_key: key, description: `About the role\nWe test releases.\nRequirements\n- ${req}\n- Clear writing and teamwork across a regulated delivery team.` });

test('grading against real postings: coverage, real gaps, senior roles and duplicates left out', () => {
  const bank = bankWithFinalTrack(NOW);
  const rows = [
    post('QA Analyst', 'Experience with Jenkins and Terraform', 'a'),
    post('QA Analyst', 'Experience with Jenkins and Terraform', 'a'),
    post('QA Analyst II', 'Experience with Jira and Kibana', 'b'),
    post('Senior QA Analyst', 'Experience with Ansible', 'c'),
    post('Sênior QA Analyst', 'Experience with Ansible', 'd'),
  ];
  const g = gradeVersions(bank, rows, { now: NOW });
  assert.equal(g.skippedSenior, 2);
  const t = g.tracks.qa;
  assert.ok(t, JSON.stringify(g));
  assert.equal(t.postings, 2, 'the same posting from two boards counts once');
  assert.ok(t.coverage > 0 && t.coverage < 100, `coverage ${t.coverage}`);
  assert.deepEqual(t.gaps.map((x) => x.term), ['Terraform'], 'a required tool no confirmed fact has is a gap');
  assert.ok(!t.gaps.some((x) => x.term === 'Ansible'), 'senior postings set no bar');
});

test('no postings or no versions: an empty grade, never a throw', () => {
  assert.deepEqual(gradeVersions(bankWithFinalTrack(NOW), [], { now: NOW }), { graded: 0, skippedSenior: 0, tracks: {} });
  assert.deepEqual(gradeVersions({ ...bankWithFinalTrack(NOW), tracks: [] }, [post('QA Analyst', 'Jenkins', 'x')], { now: NOW }).tracks, {});
});

test('the grade never holds up a request: first call returns at once, the result arrives in the background', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const { workshop } = await import('../../server/resume/workshop.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-grade-')); fs.mkdirSync(path.join(dir, 'resume'));
  fs.writeFileSync(path.join(dir, 'resume', 'bank.json'), JSON.stringify(bankWithFinalTrack(NOW)));
  let reads = 0;
  const w = workshop({ dir, postings: () => { reads++; return [post('QA Analyst', 'Experience with Jenkins and Terraform', 'a')]; }, now: () => NOW });
  const many = Array.from({ length: 200 }, (_, i) => post('QA Analyst', 'Experience with Jenkins and Terraform', 'k' + i));
  reads = 0;
  const w2 = workshop({ dir, postings: () => { reads++; return many; }, now: () => NOW });
  assert.equal(w2.grade(), null, 'a long job list: nothing yet, and no wait');
  await w2.gradeSettled();
  assert.equal(w2.grade().tracks.qa.postings, 200);
  reads = 0;
  assert.ok(w.grade(), 'a short job list grades at once');
  await w.gradeSettled();
  assert.equal(w.grade().tracks.qa.postings, 1);
  assert.equal(reads, 1, 'cached until the bank changes');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('coverage counts what the version shows; "have" counts what your notes back', () => {
  const g = gradeVersions(bankWithFinalTrack(NOW), [post('QA Analyst', 'Experience with Jenkins and Terraform', 'a')], { now: NOW });
  const t = g.tracks.qa;
  assert.ok(t.coverage <= t.have, `${t.coverage} <= ${t.have}`);
  assert.equal(t.have, 50, 'Jenkins yes, Terraform no');
});
