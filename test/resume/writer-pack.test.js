import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { writerPrompt, WRITER_FILES } from '../../server/resume/agent.js';

const DIR = path.join(import.meta.dirname, '..', '..', 'server', 'resume', 'writer');

test('the writer pack: every file each step names exists, in order, with the rubric last', () => {
  for (const [step, files] of Object.entries(WRITER_FILES)) {
    for (const f of files) assert.ok(fs.existsSync(path.join(DIR, f + '.md')), step + ': ' + f + '.md is missing');
    assert.equal(files[0], 'AGENT');
    assert.equal(files.at(-1), 'rubric');
  }
  assert.ok(WRITER_FILES.all.includes('steps/draft-tracks') && !WRITER_FILES.one.includes('steps/draft-tracks'));
  assert.throws(() => writerPrompt('nope'), /no writer step/);
});

test('the writer pack fits one prompt and keeps to the house style (no em dashes, no real person)', () => {
  for (const step of Object.keys(WRITER_FILES)) {
    const p = writerPrompt(step);
    assert.ok(p.length < 60000, step + ' prompt is ' + p.length + ' characters');
    assert.doesNotMatch(p, /\u2014/, 'no em dashes');
    assert.doesNotMatch(p, /Tyler|HCLTech|Verizon|MTAS/i, 'examples use invented people only');
  }
});
