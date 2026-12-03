import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan } from '../../scripts/ci/local.mjs';
import { releaseProblems } from '../../scripts/ci/release.mjs';

test('local CI: quick runs every gate GitHub ran except the visual ones; --full adds them', () => {
  const quick = plan({ platform: 'win32' }).map((s) => s.name);
  assert.deepEqual(quick, ['Syntax', 'No runtime dependencies', 'No forbidden automation techniques', 'Secrets scan (files)', 'Secrets scan (history)', 'Tests with coverage floor', 'Deploy: updater (sandboxed)', 'Deploy: cutover (sandboxed)']);
  const full = plan({ full: true, platform: 'win32' }).map((s) => s.name);
  assert.deepEqual(full.slice(-2), ['Visual gate', 'Visual gate catches planted defects']);
  assert.ok(plan({ full: true, platform: 'win32' }).slice(-2).every((s) => s.env?.VISUAL_PIXELS === '1'), 'screenshots are compared on this PC too');
  const ap = plan({ approve: true, full: true });
  assert.equal(ap.length, 1);
  assert.ok(ap[0].args.includes('--update-snapshots') && ap[0].env.VISUAL_PIXELS === '1');
  assert.equal(plan({ title: 'feat: x', platform: 'linux' })[0].name, 'PR title is a Conventional Commit');
  assert.ok(!plan({ platform: 'linux' }).some((s) => s.name.startsWith('Deploy')), 'the PowerShell deploy tests run on Windows only');
  const cov = plan({ platform: 'win32' }).find((s) => s.name === 'Tests with coverage floor').args;
  assert.ok(cov.includes('--test-coverage-lines=90') && cov.includes('--test-coverage-branches=70'), 'the same coverage floor as CI');
});

test('local release: refuses anything but a clean, pushed main that passed full local CI', () => {
  const ok = { branch: 'main', clean: true, sha: 'a'.repeat(40), remoteSha: 'a'.repeat(40), passed: true, version: '1.2.3', tagExists: false };
  assert.deepEqual(releaseProblems(ok), []);
  assert.match(releaseProblems({ ...ok, branch: 'feat/x' }).join(), /release from main/);
  assert.match(releaseProblems({ ...ok, clean: false }).join(), /uncommitted/);
  assert.match(releaseProblems({ ...ok, remoteSha: 'b'.repeat(40) }).join(), /not the same as origin\/main/);
  assert.match(releaseProblems({ ...ok, remoteSha: '' }).join(), /could not read origin\/main/);
  assert.match(releaseProblems({ ...ok, passed: false }).join(), /no full local CI pass/);
  assert.match(releaseProblems({ ...ok, tagExists: true }).join(), /already exists: bump/);
  assert.match(releaseProblems({ ...ok, version: '1.2' }).join(), /not X.Y.Z/);
});
