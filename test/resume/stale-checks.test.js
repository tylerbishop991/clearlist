// A checker fix reaches lines written before it: a line waiting for your decision is checked again
// when shown; an approved line keeps exactly what you accepted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { workshop } from '../../server/resume/workshop.js';
import { addLine } from '../../server/resume/lines.js';
import { bankWithFinalTrack } from '../tune/sample-tracks.js';

const NOW = new Date('2026-11-21T14:00:00Z');

test('a waiting line shows what the checks say now, not what they said when it was written', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-stale-'));
  fs.mkdirSync(path.join(dir, 'resume'), { recursive: true });
  const bank = bankWithFinalTrack(NOW);
  const { line } = addLine(bank, { kind: 'bullet', roleId: 'qa', factIds: ['F5'], text: 'Logged defects in Jira and tracked them until they were closed.' }, NOW);
  line.checks = { ok: false, errors: ['an old false alarm'], flags: [] }; // stored by an earlier checker
  const approved = bank.lines.find((l) => l.status === 'approved' && l.kind === 'bullet');
  approved.checks = { ok: false, errors: ['accepted by you'], flags: [] };
  fs.writeFileSync(path.join(dir, 'resume', 'bank.json'), JSON.stringify(bank));
  const st = workshop({ dir, now: () => NOW }).state();
  assert.deepEqual(st.lines.find((l) => l.id === line.id).errors, [], 'checked again');
  assert.deepEqual(st.lines.find((l) => l.id === approved.id).errors, ['accepted by you'], 'an approved line keeps what you accepted');
});
