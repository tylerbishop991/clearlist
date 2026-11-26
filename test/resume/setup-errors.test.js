import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClaude, explainSetup, SetupError } from '../../server/resume/claude.js';

test('a call with no API key anywhere says how to add one, as a SetupError', async () => {
  const client = { messages: { stream: () => ({ finalMessage: async () => { throw new Error('Could not resolve authentication method. Expected either apiKey or authToken to be set.'); } }) } };
  const c = createClaude({ client });
  await assert.rejects(c.call('tailor', { skill: 's', bank: 'b', user: 'u', schema: {} }), (e) => e instanceof SetupError && /ANTHROPIC_API_KEY/.test(e.message) && /Nothing was charged/.test(e.message));
  assert.equal(c.spent, 0);
});

test('a refused key (401) is explained; other API errors pass through unchanged', () => {
  const refused = Object.assign(new Error('invalid x-api-key'), { status: 401 });
  assert.ok(explainSetup(refused) instanceof SetupError);
  const overloaded = Object.assign(new Error('Overloaded'), { status: 529 });
  assert.equal(explainSetup(overloaded), overloaded);
  const keyWordInServerError = Object.assign(new Error('bad api_key header format'), { status: 400 });
  assert.equal(explainSetup(keyWordInServerError), keyWordInServerError);
});
