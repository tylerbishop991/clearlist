import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { CONSENT_V1, consentHash, consentStore, withinScope, AUTOPILOT_MIN_FIT } from '../../server/autoapply/consent.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cl-consent-'));
const NOW = new Date('2026-12-03T22:00:00Z');
const submit = (over = {}) => ({ kind: 'submit', ats: 'greenhouse', fit: 72, attestations: ['privacy_ack'], ...over });

test('version 1 is frozen, covers Greenhouse, Lever and Ashby, and sets the fit threshold at 60', () => {
  assert.ok(Object.isFrozen(CONSENT_V1) && Object.isFrozen(CONSENT_V1.scope));
  assert.deepEqual([...CONSENT_V1.scope.ats], ['greenhouse', 'lever', 'ashby']);
  assert.equal(CONSENT_V1.scope.minFit, 60);
  assert.equal(AUTOPILOT_MIN_FIT, 60);
  assert.match(consentHash(CONSENT_V1), /^[0-9a-f]{64}$/);
  assert.notEqual(consentHash({ ...CONSENT_V1, text: `${CONSENT_V1.text} ` }), consentHash(CONSENT_V1));
});

test('nothing is covered before a grant; a wrong phrase writes nothing', () => {
  const s = consentStore({ dir: tmp() });
  assert.equal(s.covers(submit()).ok, false);
  assert.throws(() => s.grant({ phrase: 'i consent', now: NOW }), /does not match/);
  assert.deepEqual(s.history(), []);
  assert.equal(fs.existsSync(s.folder), false);
});

test('a grant stores the text version, hash, phrase and time, and then covers a matching submit', () => {
  const s = consentStore({ dir: tmp() });
  const rec = s.grant({ phrase: `  ${CONSENT_V1.phrase} `, now: NOW });
  assert.deepEqual({ ...rec }, { seq: 1, event: 'grant', version: 1, hash: consentHash(CONSENT_V1), text: CONSENT_V1.text, phrase: CONSENT_V1.phrase, at: NOW.toISOString(), prevHash: null });
  assert.ok(fs.existsSync(path.join(s.folder, '0001.json')));
  const c = s.covers(submit());
  assert.equal(c.ok, true);
  assert.equal(c.version, 1);
  assert.equal(c.hash, consentHash(CONSENT_V1));
});

test('covers() checks ATS, fit and attestation class, and never covers Workday accounts', () => {
  const s = consentStore({ dir: tmp() });
  s.grant({ phrase: CONSENT_V1.phrase, now: NOW });
  assert.equal(s.covers(submit({ ats: 'workday' })).ok, false);
  assert.equal(s.covers(submit({ fit: 59 })).ok, false);
  assert.equal(s.covers(submit({ fit: 60 })).ok, true);
  assert.equal(s.covers(submit({ fit: NaN })).ok, false);
  assert.equal(s.covers(submit({ attestations: ['arbitration'] })).ok, false);
  assert.equal(s.covers({ kind: 'workday_account', ats: 'workday', fit: 99 }).ok, false);
  assert.equal(s.covers(undefined).ok, false);
});

test('widening scope without a new consent is impossible', () => {
  const s = consentStore({ dir: tmp() });
  s.grant({ phrase: CONSENT_V1.phrase, now: NOW });
  s.narrow({ scope: { ats: ['greenhouse'], minFit: 70 }, now: NOW });
  assert.equal(s.covers(submit({ ats: 'lever' })).ok, false);
  assert.equal(s.covers(submit({ fit: 65 })).ok, false);
  // Every way to widen through narrow() is refused and writes nothing.
  for (const scope of [{ ats: ['greenhouse', 'lever'] }, { ats: ['greenhouse', 'workday'] }, { minFit: 60 }, { minFit: 69 }, { attestations: ['privacy_ack', 'arbitration'] }, { minFit: 101 }]) {
    assert.throws(() => s.narrow({ scope, now: NOW }), /widening needs a new consent/, JSON.stringify(scope));
  }
  assert.equal(s.history().length, 2);
  // A hand-written "narrow" that widens breaks the record, so nothing is covered.
  const forged = { seq: 3, event: 'narrow', scope: { ats: ['ashby', 'greenhouse', 'lever', 'workday'], attestations: ['privacy_ack'], minFit: 0 }, at: NOW.toISOString(), prevHash: null };
  const recs = s.history();
  forged.prevHash = createHash('sha256').update(JSON.stringify(recs[1]), 'utf8').digest('hex');
  fs.writeFileSync(path.join(s.folder, '0003.json'), JSON.stringify(forged));
  assert.equal(s.current().state, 'broken');
  assert.equal(s.covers(submit({ ats: 'workday' })).ok, false);
  assert.equal(s.covers(submit()).ok, false, 'a broken record covers nothing');
  assert.throws(() => s.revoke({ now: NOW }), /no consent in force/);
});

test('only a new grant widens again, with the phrase typed again', () => {
  const s = consentStore({ dir: tmp() });
  s.grant({ phrase: CONSENT_V1.phrase, now: NOW });
  s.narrow({ scope: { ats: ['greenhouse'] }, now: NOW });
  assert.throws(() => s.grant({ phrase: 'yes', now: NOW }), /does not match/);
  assert.equal(s.covers(submit({ ats: 'ashby' })).ok, false);
  s.grant({ phrase: CONSENT_V1.phrase, now: NOW });
  assert.equal(s.covers(submit({ ats: 'ashby' })).ok, true);
  assert.deepEqual(s.history().map((r) => r.event), ['grant', 'narrow', 'grant']);
});

test('revoke ends consent; narrow and revoke need a consent in force', () => {
  const s = consentStore({ dir: tmp() });
  assert.throws(() => s.narrow({ scope: { minFit: 80 }, now: NOW }), /no consent in force/);
  assert.throws(() => s.revoke({ now: NOW }), /no consent in force/);
  s.grant({ phrase: CONSENT_V1.phrase, now: NOW });
  s.revoke({ now: NOW });
  assert.equal(s.current().state, 'revoked');
  assert.equal(s.covers(submit()).ok, false);
});

test('the record is append-only and tamper-evident: an edit, a gap or a changed text fails closed', () => {
  const dir = tmp();
  const s = consentStore({ dir });
  s.grant({ phrase: CONSENT_V1.phrase, now: NOW });
  s.narrow({ scope: { minFit: 75 }, now: NOW });
  // Editing the first record (say, its time) breaks the chain to the second.
  const f1 = path.join(s.folder, '0001.json');
  const orig = fs.readFileSync(f1, 'utf8');
  fs.writeFileSync(f1, orig.replace(NOW.toISOString(), '2020-01-01T00:00:00.000Z'));
  assert.equal(s.current().state, 'broken');
  assert.equal(s.covers(submit({ fit: 90 })).ok, false);
  assert.throws(() => s.revoke({ now: NOW }), /no consent in force/);
  fs.writeFileSync(f1, orig);
  assert.equal(s.current().state, 'granted');
  // A grant whose stored hash names a different text is refused.
  fs.writeFileSync(f1, orig.replace(/"hash": "[0-9a-f]+"/, `"hash": "${'0'.repeat(64)}"`));
  assert.equal(s.current().state, 'broken');
  fs.writeFileSync(f1, orig);
  // A missing record is a gap.
  fs.renameSync(f1, path.join(dir, 'moved.json'));
  assert.match(s.current().problem, /0001 is missing/);
  assert.throws(() => s.grant({ phrase: CONSENT_V1.phrase, now: NOW }), /damaged/);
});

test('withinScope: subsets and higher thresholds only', () => {
  const b = { ats: ['greenhouse', 'lever'], attestations: ['privacy_ack'], minFit: 60 };
  assert.equal(withinScope({ ats: ['lever'], attestations: [], minFit: 60 }, b), true);
  assert.equal(withinScope({ ats: ['ashby'], attestations: [], minFit: 60 }, b), false);
  assert.equal(withinScope({ ats: [], attestations: [], minFit: 59 }, b), false);
  assert.equal(withinScope({ ats: [], attestations: [], minFit: 60.5 }, b), false);
});

test('covers() and current() never throw on a malformed record or action', () => {
  const s = consentStore({ dir: tmp() });
  s.grant({ phrase: CONSENT_V1.phrase, now: NOW });
  assert.deepEqual(s.covers(submit({ attestations: {} })), { ok: false, reason: 'attestations must be a list' });
  const prev = createHash('sha256').update(JSON.stringify(s.history()[0]), 'utf8').digest('hex');
  fs.writeFileSync(path.join(s.folder, '0002.json'), JSON.stringify({ seq: 2, event: 'narrow', scope: { ats: 'greenhouse', attestations: [], minFit: 60 }, at: NOW.toISOString(), prevHash: prev }));
  assert.equal(s.current().state, 'broken');
  assert.equal(s.covers(submit()).ok, false);
});

test('a grant whose stored text differs from the version text is broken; a no-op narrow writes nothing', () => {
  const s = consentStore({ dir: tmp() });
  s.grant({ phrase: CONSENT_V1.phrase, now: NOW });
  assert.throws(() => s.narrow({ scope: {}, now: NOW }), /changes nothing/);
  assert.equal(s.history().length, 1);
  const f1 = path.join(s.folder, '0001.json');
  fs.writeFileSync(f1, fs.readFileSync(f1, 'utf8').replace('standing consent', 'standing  consent'));
  assert.equal(s.current().state, 'broken');
  assert.throws(() => s.grant({ version: 'constructor', phrase: CONSENT_V1.phrase, now: NOW }), /no consent version/);
});
