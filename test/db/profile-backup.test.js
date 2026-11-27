import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backupProfile, prune } from '../../server/db/backup.js';

test('profile backup: nothing before the profile is owned; then the profile and every version, rotated apart from store backups', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-pbk-'));
  try {
    const data = path.join(root, 'data');
    const dir = path.join(data, 'backups');
    fs.mkdirSync(data);
    assert.equal(backupProfile(data, { dir }), null, 'not owned yet: the profile lives outside Clearlist');
    fs.writeFileSync(path.join(data, 'profile.json'), JSON.stringify({ skills: { sql: { level: 'basic' } } }));
    fs.mkdirSync(path.join(data, 'profile-versions'));
    for (const n of [1, 2]) fs.writeFileSync(path.join(data, 'profile-versions', `000${n}.json`), JSON.stringify({ version: n, profile: { n } }));
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'sourcing-20261101-060000.db'), 'x');
    const at = (d) => new Date(`2026-11-${d}T12:00:00Z`);
    for (const d of ['20', '21', '22']) backupProfile(data, { dir, keep: 2, now: at(d) });
    const names = fs.readdirSync(dir).sort();
    assert.deepEqual(names, ['profile-20261121-120000.json', 'profile-20261122-120000.json', 'sourcing-20261101-060000.db'], 'profile backups rotate on their own; the store backup is untouched');
    const b = JSON.parse(fs.readFileSync(path.join(dir, names[1]), 'utf8'));
    assert.equal(b.kind, 'clearlist-profile-backup');
    assert.deepEqual(b.profile.skills.sql, { level: 'basic' });
    assert.deepEqual(b.versions.map((v) => v.version), [1, 2]);
    assert.deepEqual(prune(dir, 1), [], 'store rotation never touches profile backups');
    const copy = path.join(root, 'second');
    const r = backupProfile(data, { dir, keep: 2, copyTo: copy, now: at('23') });
    assert.equal(r.copiedTo, path.join(copy, 'profile-20261123-120000.json'));
    assert.equal(fs.existsSync(r.copiedTo), true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('profile backup carries What you want, even before the profile is owned', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-pbk-'));
  try {
    const data = path.join(root, 'data'), dir = path.join(data, 'backups');
    fs.mkdirSync(data);
    fs.writeFileSync(path.join(data, 'wants.json'), JSON.stringify({ version: 1, payFloor: 60000 }));
    const r = backupProfile(data, { dir, now: new Date('2026-11-27T12:00:00Z') });
    assert.ok(r, 'backed up');
    const b = JSON.parse(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8'));
    assert.equal(b.profile, null);
    assert.equal(b.wants.payFloor, 60000);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
