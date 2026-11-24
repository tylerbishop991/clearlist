import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prTitleProblems, dependencyProblems, syntaxProblems } from '../../scripts/ci/checks.mjs';

test('PR titles must be Conventional Commits', () => {
  for (const ok of ['feat: add reject rules', 'fix(store): close stale jobs', 'ci: run tests on Windows', 'feat!: change profile format']) {
    assert.deepEqual(prTitleProblems(ok), [], ok);
  }
  for (const bad of ['Add reject rules', 'feat add rules', 'feature: x', 'fix: ', '']) {
    assert.equal(prTitleProblems(bad).length, 1, bad);
  }
});

test('runtime dependencies fail unless allowed; dev dependencies are fine', () => {
  assert.deepEqual(dependencyProblems({ devDependencies: { playwright: '1' } }), []);
  assert.equal(dependencyProblems({ dependencies: { express: '5' } }).length, 1);
  assert.deepEqual(dependencyProblems({ dependencies: { express: '5' } }, { allow: true }), []);
  // The listed SDK passes on its own (a push to main carries no PR label); anything beside it still fails.
  assert.deepEqual(dependencyProblems({ dependencies: { '@anthropic-ai/sdk': '1.7.0' } }), []);
  assert.match(dependencyProblems({ dependencies: { '@anthropic-ai/sdk': '1.7.0', express: '5' } }).join(), /: express$/);
});

test('syntax check reports a broken file and passes a good one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-syntax-'));
  const good = path.join(dir, 'good.mjs');
  const bad = path.join(dir, 'bad.js');
  fs.writeFileSync(good, 'export const x = 1;\n');
  fs.writeFileSync(bad, 'const = ;\n');
  try {
    assert.deepEqual(syntaxProblems([good]), []);
    const problems = syntaxProblems([bad]);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /SyntaxError/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
