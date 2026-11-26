// The .docx a person sends, read back the way a parser reads it: plain text from the file, in order.
// Made-up candidate (sample bank); never a real résumé.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bankWithFinalTrack } from '../tune/sample-tracks.js';
import { trackPage } from '../../server/resume/tracks.js';
import { buildDocx } from '../../server/tune/build.js';
import { unzip, docText } from '../../server/tune/docx.js';
import { estimateLines, PAGE_LINES } from '../../server/tune/build.js';

const NOW = new Date('2026-11-21T14:00:00Z');

function built(change = (b) => b) {
  const bank = change(bankWithFinalTrack(NOW));
  const page = trackPage(bank, 'qa', { preview: true, now: NOW });
  return { bank, model: page.model, text: docText(unzip(buildDocx(page.model))) };
}

test('a parser reading the .docx gets the name, contact, standard headings in order, and month dates', () => {
  const { text, model } = built();
  const at = (s) => text.indexOf(s);
  assert.ok(at(model.header.name) === 0 || at(model.header.name) > -1, 'name survives');
  for (const c of model.header.contact) assert.ok(at(c) > -1, `contact "${c}" survives`);
  const heads = ['Summary', 'Experience', 'Education', 'Skills'].map((h) => [h, text.search(new RegExp(`^${h}$`, 'mi'))]);
  for (const [h, i] of heads) assert.ok(i > -1, `heading ${h} is its own line`);
  assert.deepEqual(heads.map(([h]) => h), [...heads].sort((a, b) => a[1] - b[1]).map(([h]) => h), 'headings in the standard order');
  assert.match(text, /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} – (?:(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}|Present)\b/, 'job dates are month and year');
  for (const r of model.roles) for (const b of r.bullets) assert.ok(text.includes(b), 'every bullet survives as text');
});

test('a dated section under a job and the optional work-authorization line reach the file', () => {
  const { text } = built((b) => {
    b.roles.find((r) => r.id === 'qa').sections = [{ id: 'sre', label: 'SRE coverage alongside QA', start: '2025-04', end: '2026-04' }];
    const l = b.lines.find((x) => x.roleId === 'qa' && x.kind === 'bullet' && x.status === 'approved');
    l.sectionId = 'sre';
    b.identity.availability = 'US citizen · Open to relocation';
    return b;
  });
  assert.match(text, /SRE coverage alongside QA, Apr 2025 – Apr 2026/);
  assert.match(text, /US citizen · Open to relocation/);
});

test('a label that already carries its dates is not dated twice; no availability line unless set', () => {
  const { text } = built((b) => {
    b.roles.find((r) => r.id === 'qa').sections = [{ id: 'sre', label: 'SRE coverage, Apr 2025 – Apr 2026', start: '2025-04', end: '2026-04' }];
    b.lines.find((x) => x.roleId === 'qa' && x.kind === 'bullet' && x.status === 'approved').sectionId = 'sre';
    return b;
  });
  assert.equal((text.match(/Apr 2025/g) || []).length, 1);
  assert.doesNotMatch(text, /relocation/);
});

test('the one-page check: a short page fits; the same page with two dozen long bullets more does not', () => {
  const { model } = built();
  assert.ok(estimateLines(model) < PAGE_LINES, `fixture page is ${estimateLines(model)} lines`);
  const long = 'Validated about 1,000 network features migrated from C# to Java with a four-stage differential test run in Jenkins, comparing outputs.';
  const big = { ...model, roles: model.roles.map((r, i) => (i ? r : { ...r, bullets: [...r.bullets, ...Array(12).fill(long), ...Array(12).fill(long)] })) };
  assert.ok(estimateLines(big) > PAGE_LINES, `padded page is ${estimateLines(big)} lines`);
});

test('the line estimate is pinned to measured pages: 7.6 in fits, 9.3 in fits, 10.7 in does not', () => {
  // Shapes of three pages rendered on 2026-11-25 (made-up words, same lengths): bullets per page and their lengths.
  const page = (n, len) => ({ header: { name: 'Sam Sample', headline: 'QA Analyst | Backend testing', contact: ['Dallas, TX', 'sam@example.com'] },
    summary: ['x'.repeat(330)], roles: [{ title: 'QA Analyst', employer: 'Acme', location: 'Frisco, TX', dates: 'Mar 2022 – Apr 2026', bullets: Array(n).fill('y'.repeat(len)), sections: [] }],
    projects: [], education: [{ credential: 'B.S.', school: 'Example University', dates: 'Dec 2026' }], certifications: [], skills: ['Tools: ' + 'z'.repeat(80), 'Data: ' + 'z'.repeat(60)] });
  assert.ok(estimateLines(page(6, 150)) <= PAGE_LINES, 'a short page');
  assert.ok(estimateLines(page(10, 170)) <= PAGE_LINES, 'the 9.3 in page');
  assert.ok(estimateLines(page(13, 185)) > PAGE_LINES, 'the 10.7 in page');
});
