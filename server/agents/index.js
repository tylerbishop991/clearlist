// Clearlist's AI agents, in one place. Each agent has its own folder here with an AGENT.md (its whole
// job and rules, sent as its prompt), and an entry below: the model it runs on, how hard it thinks, and
// what it may and may not do. The code that calls an agent checks everything it returns before anything
// reaches your data or a page; README.md says where for each one.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...p) => fs.readFileSync(path.join(HERE, ...p), 'utf8');

// The writer's prompt is a pack: identity, step text, templates, craft skills, then the rubric last.
const TEMPLATES = ['templates/choosing', 'templates/experienced-ic', 'templates/early-career', 'templates/career-changer', 'templates/support-operations', 'templates/generic'];
const CRAFT = ['skills/tailoring', 'skills/bullets', 'skills/truthful-language', 'skills/summary', 'skills/headline', 'skills/skills-section', 'skills/one-page-fit', 'skills/style'];
export const WRITER_FILES = { all: ['AGENT', 'steps/draft-tracks', ...TEMPLATES, ...CRAFT, 'rubric'], one: ['AGENT', ...TEMPLATES, ...CRAFT, 'rubric'] };

export const AGENTS = {
  reader: {
    name: 'clearlist-reader',
    job: 'Reads your notes or résumé and proposes facts, each quoting your words exactly, for you to confirm.',
    model: 'claude-opus-5-5', effort: 'high',
    prompt: () => read('reader', 'AGENT.md'),
  },
  writer: {
    name: 'clearlist-writer',
    job: 'Writes a version (or rewrites one) from your confirmed facts only, citing them line by line, for you to approve.',
    model: 'claude-opus-5-5', effort: 'high',
    prompt: (step = 'one') => {
      const files = WRITER_FILES[step];
      if (!files) throw new Error(`no writer step "${step}"`);
      return files.map((f) => read('writer', `${f}.md`).trim()).join('\n\n---\n\n');
    },
  },
  reviewer: {
    name: 'clearlist-reviewer',
    job: 'Grades a finished page on a published career-center rubric, quoting the lines behind each score. Changes nothing.',
    model: 'claude-opus-5-5', effort: 'high',
    prompt: () => read('reviewer', 'AGENT.md'),
  },
  tailor: {
    name: 'clearlist-tailor',
    job: 'Re-orders an approved page for one posting and may swap in other approved lines. Never writes text.',
    model: 'claude-haiku-5-5', effort: 'low',
    prompt: () => read('tailor', 'AGENT.md'),
  },
};

/** The agent behind each AI step, by the step name the code passes to the model client. */
export const AGENT_FOR_STEP = { extract: 'reader', draft: 'writer', review: 'reviewer', tailor: 'tailor' };
