import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffWords, cleanNote } from '../../server/resume/workshop.js';
import { plainChecks } from '../../server/daily/versions-page.js';

test('diffWords marks only what changed, ignoring case and punctuation', () => {
  const d = diffWords('Logged defects in Jira.', 'Logged and tracked defects in jira');
  assert.deepEqual(d.map((x) => x.op), ['same', 'add', 'add', 'same', 'same', 'same']);
  assert.deepEqual(diffWords('', 'New line').map((x) => x.op), ['add', 'add']);
  assert.deepEqual(diffWords('Old line', '').map((x) => x.op), ['del', 'del']);
});

test('cleanNote drops markdown bold, bullets, numbering and headings', () => {
  assert.equal(cleanNote('- **Experience:** Approximately 4 years'), 'Experience: Approximately 4 years');
  assert.equal(cleanNote('4. Modify XML requests'), 'Modify XML requests');
  assert.equal(cleanNote('## Skills'), 'Skills');
  assert.equal(cleanNote('Plain line'), 'Plain line');
});

test('checks read as plain advice; "not a tool" notes are grouped and a many-fact line reads as a hint', () => {
  const c = plainChecks(
    ['"migrated" claims more ownership than F3 supports (at most "used"-level verbs)', 'Excel is not in the cited facts', 'Splunk is not in any confirmed fact', 'something else entirely'],
    ['rests on four or more facts', '"functional" is not a tool: check a fact backs it', '"positive" is not a tool: check a fact backs it', 'starts with "Parsed", which the verb list doesn\'t rate: check it claims no more than the fact'],
  );
  assert.deepEqual(c.fix, [
    '"migrated" may sound like more than you did. Your notes back verbs like "used".',
    '"Excel" isn\'t in the notes this line is based on. Keep it only if it\'s true.',
    '"Splunk" isn\'t in any note you confirmed.',
    'Something else entirely.',
  ]);
  const tool = plainChecks(['"Grafana" is not a tool any confirmed fact names (add it with tool)'], []);
  assert.deepEqual(tool.fix, ['"Grafana" isn\'t a tool any of your confirmed notes name.'], 'a blocking error stays under Check before accepting');
  assert.deepEqual(tool.look, []);
  assert.deepEqual(c.look, ['Combines four or more notes: it may be two tasks in one line.', 'Starts with "Parsed": make sure it doesn\'t claim more than you did.', 'Not tool names: functional, positive. Fine on a skills line if true; Edit to drop them.']);
});
