// Clearlist's AI agents. Each one is a real Claude Code agent defined in
// home/.claude/agents/<name>.md (name, description, model, effort, tools it may not use, the skills it
// loads, and its instructions), with its own skills in home/.claude/skills/. The app runs each task as
// that agent (`claude -p --agent <name>` in the home folder). The code that calls an agent checks
// everything it returns before anything reaches your data or a page; README.md says where.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const AGENT_HOME = path.join(path.dirname(fileURLToPath(import.meta.url)), 'home');
const file = (...p) => path.join(AGENT_HOME, '.claude', ...p);

/** An agent or skill file: its frontmatter fields and its body. */
export function readDefinition(p) {
  const text = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const m = text.match(/^---\n([\s\S]*?)\n---\n+([\s\S]*)$/);
  if (!m) throw new Error(`${p} has no frontmatter`);
  const meta = {};
  let list = null;
  for (const line of m[1].split('\n')) {
    const item = line.match(/^\s+-\s+(.+)$/);
    if (item && list) { meta[list].push(item[1].trim()); continue; }
    const kv = line.match(/^([A-Za-z]+):\s*(.*)$/);
    if (!kv) continue;
    if (kv[2] === '') { list = kv[1]; meta[list] = []; } else { list = null; meta[kv[1]] = kv[2].trim(); }
  }
  return { meta, body: m[2].trim() };
}

const define = (name, title, job, timeoutMs, { tools = '' } = {}) => {
  const load = () => readDefinition(file('agents', `${name}.md`));
  return {
    name, title, job, timeoutMs,
    /** Built-in tools it may use in its session: the writer loads its skills; the others need none. */
    tools,
    get model() { return load().meta.model; },
    get effort() { return load().meta.effort; },
    get skills() { return load().meta.skills || []; },
    /** Its instructions, with its skills inlined, for the API route (which has no agent sessions). */
    prompt() {
      const { meta, body } = load();
      const skills = (meta.skills || []).map((s) => readDefinition(file('skills', s, 'SKILL.md')).body);
      return [body, ...skills].join('\n\n---\n\n');
    },
  };
};

export const AGENTS = {
  reader: define('clearlist-reader', 'reader', 'Reads your notes or résumé and proposes facts, each quoting your words exactly, for you to confirm.', 10 * 60 * 1000),
  writer: define('clearlist-writer', 'writer', 'Writes a version (or rewrites one) from your confirmed facts only, citing them line by line, for you to approve; or suggests which versions to write.', 12 * 60 * 1000, { tools: 'Skill' }),
  reviewer: define('clearlist-reviewer', 'reviewer', 'Grades a finished page on a published career-center rubric, quoting the lines behind each score. Changes nothing.', 4 * 60 * 1000, { tools: 'Skill' }),
  interviewer: define('clearlist-interviewer', 'interviewer', 'Asks a few open-ended questions about work the candidate has not written down, each built on one of their confirmed facts.', 2 * 60 * 1000),
  critic: define('clearlist-critic', 'critic', 'Reads a finished page like a recruiter and flags at most three lines a recruiter would pass on, quoting each. Scores nothing, changes nothing.', 3 * 60 * 1000),
  sharpener: define('clearlist-sharpener', 'sharpener', 'Rewrites chosen lines in accomplished-X, measured-by-Y, by-doing-Z form from confirmed facts only, and strips generic phrases.', 4 * 60 * 1000, { tools: 'Skill' }),
  tailor: define('clearlist-tailor', 'tailoring', 'Re-orders an approved page for one posting and may swap in other approved lines. Never writes text.', 90 * 1000),
};

/** The agent behind each AI step, by the step name the code passes to the model client. Any other step is refused. */
export const AGENT_FOR_STEP = { extract: 'reader', draft: 'writer', suggest: 'writer', review: 'reviewer', tailor: 'tailor', interview: 'interviewer', critique: 'critic', sharpen: 'sharpener' };

/** The agent that runs a step, or a thrown error: every model call belongs to exactly one agent. */
export function agentFor(step) {
  const a = AGENTS[AGENT_FOR_STEP[step]];
  if (!a) throw new Error(`no agent runs the step "${step}"`);
  return a;
}

/** The opening line now lives in each agent file, so the API route adds nothing before the instructions. */
export const agentGuard = () => '';
