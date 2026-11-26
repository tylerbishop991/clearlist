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
