import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { summarize, renderReport, readRows, main } from '../../scripts/ats-mix-report.mjs';

const row = (run_date, dedupe_key, ats, status, score, extra = {}) => ({ run_date, dedupe_key, ats, status, score, reason_group: status === 'shown' ? null : 'low-score', url: `https://${ats}.example/${dedupe_key}`, closed_at: null, ...extra });

test('counts each job once by ATS, by its highest score, with today, the window and what is still open', () => {
  const rows = [
    row('2026-12-01', 'a', 'greenhouse', 'shown', 82),
    row('2026-12-02', 'a', 'greenhouse', 'shown', 75), // same job again, aged: counted once, at 82
    row('2026-12-02', 'b', 'workday', 'shown', 65, { last_action: 'applied' }),
    row('2026-12-01', 'c', 'workday', 'shown', 61, { closed_at: '2026-12-02' }),
    row('2026-12-02', 'd', 'lever', 'hidden', 50), // passed the rules, under the show line
    row('2026-12-02', 'e', 'ashby', 'hidden', 90, { reason_group: 'location' }), // hidden by a rule: not eligible
  ];
  const s = summarize({ latest: '2026-12-02', since: '2026-11-03', rows });
  assert.equal(s.runDays, 2);
  assert.equal(s.since, '2026-12-01', 'the window starts at the first run it holds');
  assert.deepEqual(s.totals, { today: 2, shortlisted: 3, eligible: 4, openNow: 2 });
  assert.deepEqual(s.thinTotals, { today: 1, shortlisted: 1, eligible: 2 });
  const wd = s.ats.find((a) => a.ats === 'workday');
  assert.deepEqual([wd.today, wd.shortlisted, wd.openNow, wd.eligible], [1, 2, 1, 2]);
  assert.equal(s.ats[0].ats, 'workday', 'most shortlisted first');
  assert.ok(!s.ats.some((a) => a.ats === 'ashby'), 'a rule-hidden job is not a match');
  assert.deepEqual([s.spread.n, s.spread.min, s.spread.max, s.spread.p50], [4, 50, 82, 61]);
  const t80 = s.thresholds.find((t) => t.t === 80);
  assert.deepEqual([t80.jobs, t80.open, t80.thin, t80.perDay, t80.thinPerDay], [1, 1, 1, 0.5, 0.5]);
  const t60 = s.thresholds.find((t) => t.t === 60);
  assert.deepEqual([t60.jobs, t60.open], [3, 1], 'applied (b) and closed (c) are not still open');
});

test('the report names the thin-path share and the threshold table', () => {
  const s = summarize({ latest: '2026-12-02', since: '2026-12-02', rows: [row('2026-12-02', 'a', 'greenhouse', 'shown', 72), row('2026-12-02', 'b', 'workday', 'shown', 64)] });
  const md = renderReport(s, { db: 'x.db' });
  assert.match(md, /# ATS mix and fit-score spread, 2026-12-02/);
  assert.match(md, /\| Greenhouse ★ \| 1 \| 1 \| 50% \| 1 \| 1 \|/);
  assert.match(md, /1 of 2 shortlisted jobs \(50%\)/);
  assert.match(md, /\| 70 \| 1 \| 1 \| 1 \| 1\.0 \| 1\.0 \|/);
  assert.match(md, /short history/);
  assert.match(md, /greenhouse\.example \(1\)/);
  assert.match(renderReport(summarize({ latest: null, since: null, rows: [] })), /No match results/);
});

test('reads a store read-only and writes the report file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-atsmix-'));
  const dbPath = path.join(dir, 'sourcing.db');
  try {
    const db = new DatabaseSync(dbPath);
    db.exec(`CREATE TABLE sourced_jobs (id INTEGER PRIMARY KEY, ats TEXT, url TEXT, closed_at TEXT);
      CREATE TABLE match_results (run_date TEXT, dedupe_key TEXT, job_id INTEGER, status TEXT, score INTEGER, reason_group TEXT);
      CREATE TABLE user_actions (id INTEGER PRIMARY KEY, dedupe_key TEXT, action TEXT);
      INSERT INTO user_actions (dedupe_key, action) VALUES ('k1', 'applied'), ('k1', 'cleared'), ('k2', 'not_for_me');
      INSERT INTO sourced_jobs VALUES (1, 'ashby', 'https://jobs.ashbyhq.com/x/1', NULL), (2, 'workday', 'https://t.wd1.myworkdayjobs.com/j/2', NULL);
      INSERT INTO match_results VALUES ('2026-10-01', 'old', 1, 'shown', 99, NULL), ('2026-12-02', 'k1', 1, 'shown', 77, NULL), ('2026-12-02', 'k2', 2, 'hidden', 40, 'low-score');`);
    db.close();
    const ro = new DatabaseSync(dbPath, { readOnly: true });
    const r = readRows(ro, { days: 30 });
    ro.close();
    assert.equal(r.latest, '2026-12-02');
    assert.deepEqual(r.rows.map((x) => x.dedupe_key), ['k1', 'k2'], 'rows outside the window are left out');
    assert.deepEqual(r.rows.map((x) => x.last_action), ['cleared', 'not_for_me'], 'the latest decision wins');
    const out = path.join(dir, 'r.md');
    const { summary } = main(['--db', dbPath, '--out', out]);
    assert.equal(summary.totals.shortlisted, 1);
    assert.match(fs.readFileSync(out, 'utf8'), /jobs\.ashbyhq\.com \(1\)/);
    assert.throws(() => main(['--db', path.join(dir, 'none.db'), '--out', out]), /no store/);
    assert.throws(() => main(['--db', dbPath, '--days', '0', '--out', out]), /whole number/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
