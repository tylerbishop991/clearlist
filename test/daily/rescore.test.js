import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRescorer } from '../../server/daily/rescore.js';

test('a burst of changes gives one rescore; an unchanged profile none; a failure is recorded, not thrown', async () => {
  let profile = { skills: { sql: { level: 'basic' } } }, source = 'resume', runs = 0, fail = false;
  const r = createRescorer({ compute: () => ({ profile, source, want: source }), rematch: () => { if (fail) throw new Error('store locked'); runs += 1; return { shown: 7, saved: true }; }, delayMs: 50 });
  r.request('résumé'); r.request('résumé'); r.request('what you want');
  assert.equal(r.state().waiting, true);
  await r.flush();
  assert.equal(runs, 1);
  assert.equal(r.state().shown, 7);
  assert.equal(r.state().why, 'what you want');
  r.request('résumé'); await r.flush();
  assert.equal(runs, 1, 'same profile: no second rescore');
  profile = { skills: { sql: { level: 'advanced' } } };
  fail = true;
  r.request('résumé'); await r.flush();
  assert.match(r.state().problem, /store locked/);
  source = 'file';
  fail = false;
  r.request('résumé'); await r.flush();
  assert.equal(runs, 1, 'the file in use: never rescored from here');
  assert.match(r.state().skipped, /profile file is in use/);
});
