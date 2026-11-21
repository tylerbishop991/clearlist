import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GENERIC_RULES, personalRules, scanText } from '../../scripts/scan-secrets.mjs';

const hit = (line) => scanText(line, GENERIC_RULES, 'f').map((f) => f.rule);

test('stored passwords are caught in JS, JSON and escaped HTML attributes', () => {
  assert.ok(hit('    accountPassword: "Hunter2Hunter!",').includes('stored-password')); // scan-secrets: fake value
  assert.ok(hit("  const PASS = 'correcthorse';").includes('stored-password')); // scan-secrets: fake value
  assert.ok(hit('{"password": "s3cretvalue"}').includes('stored-password')); // scan-secrets: fake value
  assert.ok(hit('href="javascript:const p={accountPassword:&quot;Abc123456!&quot;}"').includes('stored-password')); // scan-secrets: fake value
});

test('lines marked as fake values are skipped', () => {
  assert.deepEqual(hit("const PASS = 'notreal123'; // scan-secrets: fake value"), []);
});

test('reading a password from elsewhere is not a finding', () => {
  assert.deepEqual(hit("  const PASS = window.prompt('Password for this account') || '';"), []);
  assert.deepEqual(hit('if (passwordInputs.length > 0 && profile.accountPassword) {'), []);
});

test('API keys and private keys are caught', () => {
  assert.ok(hit('ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnop').includes('anthropic-key')); // scan-secrets: fake value
  assert.ok(hit('-----BEGIN RSA PRIVATE KEY-----').includes('private-key')); // scan-secrets: fake value
});

test('personal rules come from the local profile and match its exact values', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-'));
  const file = path.join(dir, 'profile.json');
  fs.writeFileSync(file, JSON.stringify({ email: 'jane.doe@example.com', phone: '(555) 010-9999', linkedin: 'https://www.linkedin.com/in/jane-doe-x', city: 'Plano' }));
  const rules = personalRules(file);
  assert.deepEqual(rules.map((r) => r[0]).sort(), ['personal-email', 'personal-linkedin', 'personal-phone']);
  assert.equal(scanText('contact: Jane.Doe@example.com', rules, 'x').length, 1);
  assert.equal(scanText('see linkedin.com/in/jane-doe-x', rules, 'x').length, 1);
  assert.equal(scanText('jobs in Plano', rules, 'x').length, 0, 'city alone is not personal');
  assert.deepEqual(personalRules(path.join(dir, 'missing.json')), []);
});
