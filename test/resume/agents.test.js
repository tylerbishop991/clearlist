import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AGENTS, AGENT_FOR_STEP, AGENT_HOME, readDefinition } from '../../server/agents/index.js';

const CLAUDE = path.join(AGENT_HOME, '.claude');

test('each agent is a real Claude Code agent file: name, description, model, effort, and its own task first', () => {
  for (const a of Object.values(AGENTS)) {
    const f = path.join(CLAUDE, 'agents', `${a.name}.md`);
    assert.ok(fs.existsSync(f), `${a.name}.md`);
    const { meta, body } = readDefinition(f);
    assert.equal(meta.name, a.name);
    assert.ok(meta.description && meta.description.length > 20, `${a.name} describes when it is used`);
    assert.match(meta.model, /^claude-(opus|haiku|sonnet)-/);
    assert.match(meta.effort, /^(low|medium|high)$/);
    assert.equal(meta.permissionMode, 'dontAsk');
    assert.equal(meta.omitClaudeMd, 'true');
    assert.ok(body.startsWith(`You are Clearlist's ${a.title} agent. Your only task: `), `${a.name} opens with its one task`);
    assert.ok(body.includes('Do nothing else.'));
  }
  assert.equal(AGENTS.tailor.model, 'claude-haiku-5-5');
  for (const agent of Object.values(AGENT_FOR_STEP)) assert.ok(AGENTS[agent], agent);
});

test('the writer has its own skills, each a real skill file it is told to load; the others have none', () => {
  const skills = AGENTS.writer.skills;
  assert.ok(skills.length >= 10, `${skills.length} writer skills`);
  for (const s of skills) {
    const { meta, body } = readDefinition(path.join(CLAUDE, 'skills', s, 'SKILL.md'));
    assert.equal(meta.name, s);
    assert.ok(meta.description, `${s} has a description`);
    assert.ok(body.length > 200, `${s} has content`);
  }
  assert.ok(skills.includes('writer-rubric') && skills.includes('writer-templates') && skills.includes('writer-choosing-tracks'));
  assert.ok(readDefinition(path.join(CLAUDE, 'agents', 'clearlist-writer.md')).body.includes('load each of them with the Skill tool'));
  assert.equal(AGENTS.writer.tools, 'Skill');
  for (const id of ['reader', 'tailor']) { assert.equal(AGENTS[id].tools, '', `${id} has no tools`); assert.deepEqual(AGENTS[id].skills, []); }
  assert.deepEqual(AGENTS.reviewer.skills, ['reviewer-rubric'], 'the reviewer loads its rubric as a skill');
  assert.equal(AGENTS.reviewer.tools, 'Skill');
});

test('every agent file and skill keeps to the house style (no em dashes, invented people only) and fits a prompt', () => {
  for (const a of Object.values(AGENTS)) {
    const p = a.prompt();
    assert.ok(p.length < 70000, `${a.name}: ${p.length} characters`);
    assert.doesNotMatch(p, /—/, `${a.name}: no em dashes`);
    assert.doesNotMatch(p, /Tyler|HCLTech|Verizon|MTAS/i, `${a.name}: examples use invented people only`);
  }
});

test('the README names every agent', () => {
  const readme = fs.readFileSync(path.join(AGENT_HOME, '..', 'README.md'), 'utf8');
  for (const a of Object.values(AGENTS)) assert.ok(readme.includes(a.name), `${a.name} in the README`);
});
