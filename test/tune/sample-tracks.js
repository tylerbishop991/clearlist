// SAMPLE résumé bank with one final page (every line approved, the page approved as a whole), for the
// tuner's tests and the visual fixture. Made-up candidate (test/resume/sample-bank.js); no real facts.
import fs from 'node:fs';
import path from 'node:path';
import { sampleBank, SOURCES } from '../resume/sample-bank.js';
import { addLine, setLineStatus } from '../../server/resume/lines.js';
import { approvePage } from '../../server/resume/tracks.js';

/** A bank whose 'qa' track is final at `now`. Bullets name Jenkins, AWS EKS and Jira; the skills line names tools. */
export function bankWithFinalTrack(now = new Date('2026-11-21T14:00:00Z'), { second = false } = {}) {
  const b = sampleBank();
  const add = (spec) => { const { line } = addLine(b, spec, now); setLineStatus(b, line.id, 'approved', { now }); return line.id; };
  const h = add({ kind: 'headline', text: 'QA Analyst | Backend integration and regression testing' });
  const s = add({ kind: 'summary', text: 'QA analyst who validated about 1,000 network features migrated from C# to Java.', factIds: ['F1'] });
  const b1 = add({ kind: 'bullet', roleId: 'qa', factIds: ['F1'], text: b.facts[0].variants[0] });
  const b2 = add({ kind: 'bullet', roleId: 'qa', factIds: ['F5'], text: b.facts[4].variants[0] });
  const b3 = add({ kind: 'bullet', roleId: 'qa', sectionId: 'sre', factIds: ['F3'], text: b.facts[2].variants[0] });
  const k = add({ kind: 'skills', text: 'Tools: Jenkins, Python, Splunk, Kibana, Jira' });
  b.tracks.push({ id: 'qa', name: 'Backend QA', status: 'approved', targets: ['QA Analyst'], headlineId: h, summaryIds: [s], bulletIds: [b1, b2, b3], skillsIds: [k], page: null });
  approvePage(b, 'qa', now);
  if (second) {
    // A second final page aimed at support titles, so a job can be matched to one of two.
    const h2 = add({ kind: 'headline', text: 'Application Support Analyst | Production support and triage' });
    b.tracks.push({ id: 'support', name: 'App Support', status: 'approved', targets: ['Support Analyst', 'Application Support'], headlineId: h2, summaryIds: [s], bulletIds: [b2, b1], skillsIds: [k], page: null });
    approvePage(b, 'support', now);
  }
  return b;
}

/** Write that bank where the tuner looks for it: <dir>/resume/bank.json. */
export function writeSampleBank(dir, now, opts) {
  fs.mkdirSync(path.join(dir, 'resume'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'resume', 'bank.json'), JSON.stringify(bankWithFinalTrack(now, opts)));
}

/**
 * Marks the SAMPLE notes (made-up candidate; the facts quote them) as the original résumé every version
 * is compared with, as an upload would.
 */
export function writeSampleOriginal(dir) {
  fs.mkdirSync(path.join(dir, 'resume'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'notes.md'), ['Experience', ...SOURCES['notes.md'].split('\n').filter((l) => !l.startsWith('#'))].join('\n'));
  fs.writeFileSync(path.join(dir, 'resume', 'sources.json'), JSON.stringify([path.join(dir, 'notes.md')]));
  const file = path.join(dir, 'resume', 'bank.json');
  const bank = JSON.parse(fs.readFileSync(file, 'utf8'));
  bank.original = { file: 'notes.md', at: '2026-11-20T12:00:00.000Z' };
  fs.writeFileSync(file, JSON.stringify(bank));
}
