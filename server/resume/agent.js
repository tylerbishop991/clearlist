// The résumé agent's one writing step: it drafts a person's tracks (their few really good résumés)
// from that person's own confirmed facts and target roles. Nothing it drafts reaches a page until
// the person approves it line by line and then the page as a whole (lines.js, tracks.js). It never
// writes per job: matching a job to a track is code (tracks.matchJob).
//
// `llm.call(step, { skill, bank, user, schema, effort, maxTokens })` returns { value, usage }; see claude.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { citable, PROJECTS } from './compose.js';
import { confirmedRoles, shapeProblems, conflicts, squash } from './facts.js';
import { addLine } from './lines.js';
import { trackPage } from './tracks.js';
import { pageText } from './compose.js';

/** A full one-page résumé is about this many words (header, summary, bullets and skills together). */
export const PAGE_WORDS = { min: 450, target: 475, max: 650 };
/** How many words a track's page comes to. */
export function pageWords(bank, trackId, now = new Date()) {
  try { return pageText(trackPage(bank, trackId, { preview: true, now }).model).split(/\s+/).filter(Boolean).length; } catch { return 0; }
}

const SKILL_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'skills');
export const skill = (name) => fs.readFileSync(path.join(SKILL_DIR, `${name}.md`), 'utf8');

const str = { type: 'string' };
const ids = { type: 'array', items: str };
const nul = (t) => ({ anyOf: [t, { type: 'null' }] });
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

export const DRAFT_SCHEMA = obj({
  tracks: { type: 'array', items: obj({
    name: str, why: str, targets: ids,
    headline: str,
    summary: { type: 'array', items: obj({ text: str, factIds: ids }) },
    bullets: { type: 'array', items: obj({ roleId: str, sectionId: nul(str), factIds: ids, text: str }) },
    skills: { type: 'array', items: str },
  }) },
  notes: { type: 'array', items: str },
});

export const MAX_NEW_LINES = 60;
/** How many tracks a person keeps is theirs (goals.maxTracks); this is only the default. */
export const DEFAULT_MAX_TRACKS = 6;
const maxTracks = (bank) => { const n = Number(bank.goals?.maxTracks); return Number.isInteger(n) && n > 0 && n <= 12 ? n : DEFAULT_MAX_TRACKS; };

/** What the drafter sees: the person's goals, confirmed jobs and sections, citable facts with quotes, and the lines they already decided on. */
export function draftContext(bank, now = new Date()) {
  const facts = [...citable(bank, now).values()].filter((f) => f.kind !== 'exclusion')
    .map(({ id, kind, roleId, claim, verbCeiling, numbers, tools, forbid, variants, source }) => ({ id, kind, roleId, claim, verbCeiling, numbers, tools, forbid, variants, quote: source?.quote || '' }));
  const roles = confirmedRoles(bank).map(({ id, employer, title, start, end, kind, sections }) => ({ id, employer, title, start, end, kind, sections: sections || [] }));
  const exclusions = [...citable(bank, now).values()].filter((f) => f.kind === 'exclusion').map((f) => f.claim);
  const decided = (bank.lines || []).filter((l) => l.status !== 'proposed').map(({ id, kind, status, text }) => ({ id, kind, status, text }));
  return `THE PERSON'S BANK (the only things that may be claimed)\n${JSON.stringify({
    goals: bank.goals || { targetRoles: [], notes: '' }, roles, projectsRoleId: PROJECTS, facts, exclusions, swaps: bank.swaps || [],
    linesAlreadyDecided: decided, tracksAlready: (bank.tracks || []).map((t) => ({ id: t.id, name: t.name, targets: t.targets })),
  })}`;
}

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'track';

/**
 * Drafts new tracks into a copy of the bank. Existing tracks and every line you already decided on
 * are left exactly as they are; a draft repeating a line you rejected is dropped, with a note.
 * `only` ({ name, targets }) drafts exactly one version you named, aimed at those titles (the Résumés
 * tab's "New version"); it may leave out whole jobs or projects that don't serve them.
 * @returns {{ bank, tracks: string[], added: number, notes: string[], usage }}
 */
export async function draftTracks({ bank: previous, llm, now = new Date(), onStep = () => {}, only = null }) {
  const problems = [...shapeProblems(previous), ...conflicts(previous).map((c) => c.problem)];
  if (problems.length) throw Object.assign(new Error(`settle the fact bank first: ${problems[0]}`), { status: 400 });
  const bank = structuredClone(previous);
  if (citable(bank, now).size <= 1) throw Object.assign(new Error('no confirmed facts yet: confirm your facts first'), { status: 400 });
  const redo = only?.replace ? (bank.tracks || []).find((t) => t.id === only.replace) : null;
  if (only?.replace && !redo) throw Object.assign(new Error('no such version to rewrite'), { status: 400 });
  if (only && !redo && (bank.tracks || []).some((t) => squash(t.name) === squash(only.name))) throw Object.assign(new Error(`you already have a version named ${only.name}`), { status: 400 });
  const room = redo ? 1 : only ? Math.min(1, Math.max(0, maxTracks(bank) - (bank.tracks || []).length)) : Math.max(0, maxTracks(bank) - (bank.tracks || []).length);
  // Nothing to pay for when there's no room for another track.
  if (!room) throw Object.assign(new Error(`you already have ${(bank.tracks || []).length} tracks, your limit; raise it with "goals --max-tracks" or remove one first`), { status: 400 });
  onStep('draft');
  const ask = only
    ? `Draft exactly one track, named "${only.name}", aimed at these job titles: ${only.targets.join(', ')}. Make it a complete, full one-page résumé for those titles (follow "Filling one page"). Leave out whole jobs, projects or bullets that don't serve them.${redo ? ' This replaces their current draft of it, which came out short: reuse its approved lines where they fit, and add more of their facts.' : ''}`
    : `Draft this person's tracks. They already have ${(bank.tracks || []).length} track(s); propose only tracks they don't have, at most ${room} more.`;
  const seen = only ? { ...bank, goals: { ...(bank.goals || {}), targetRoles: only.targets } } : bank;
  const { value, usage } = await llm.call('draft', { skill: skill('drafter'), bank: draftContext(seen, now), user: ask, schema: DRAFT_SCHEMA, effort: 'high', maxTokens: 16000 });
  if (only) for (const d of value.tracks || []) { d.name = only.name; d.targets = only.targets; }
  const notes = [...(value.notes || [])];
  const made = [];
  let added = 0;
  bank.tracks ||= [];
  for (const d of (value.tracks || []).slice(0, room)) {
    if (!redo && bank.tracks.some((t) => squash(t.name) === squash(d.name))) { notes.push(`skipped "${d.name}": you already have a track with that name`); continue; }
    const use = (spec) => {
      if (typeof spec.text !== 'string' || !spec.text.trim()) { notes.push('dropped an empty line from the draft'); return null; }
      if (added >= MAX_NEW_LINES && !(bank.lines || []).some((l) => squash(l.text) === squash(spec.text))) { notes.push(`left out (line budget reached): ${spec.text}`); return null; }
      const { line, added: isNew } = addLine(bank, spec, now);
      if (line.status === 'rejected') { notes.push(`dropped a wording you rejected before (${line.id})`); return null; }
      if (isNew) added++;
      return line.id;
    };
    const headlineId = d.headline ? use({ kind: 'headline', text: d.headline }) : null;
    const summaryIds = (d.summary || []).map((s) => use({ kind: 'summary', text: s.text, factIds: s.factIds })).filter(Boolean);
    const bulletIds = (d.bullets || []).map((b) => use({ kind: 'bullet', text: b.text, factIds: b.factIds, roleId: b.roleId, sectionId: b.sectionId })).filter(Boolean);
    const skillsIds = (d.skills || []).map((s) => use({ kind: 'skills', text: s })).filter(Boolean);
    if (!headlineId && !summaryIds.length && !bulletIds.length && !skillsIds.length) { notes.push(`skipped "${d.name}": no usable lines`); continue; }
    if (redo) {
      // The same version, new lines: it keeps its id (and so its place everywhere) and needs approving again.
      const previous = { headlineId: redo.headlineId || null, summaryIds: redo.summaryIds || [], bulletIds: redo.bulletIds || [], skillsIds: redo.skillsIds || [], at: new Date(now || Date.now()).toISOString() };
      Object.assign(redo, { why: d.why || redo.why || '', status: 'proposed', headlineId, summaryIds, bulletIds, skillsIds, page: null, previous });
      made.push(redo.id);
    } else {
      let id = slug(d.name);
      for (let i = 2; bank.tracks.some((t) => t.id === id); i++) id = `${slug(d.name)}-${i}`;
      bank.tracks.push({ id, name: d.name, why: d.why || '', status: 'proposed', targets: d.targets || [], headlineId, summaryIds, bulletIds, skillsIds, page: null });
      made.push(id);
    }
    const words = pageWords(bank, made[made.length - 1], now);
    if (words < PAGE_WORDS.min) notes.push(`"${d.name}" came to about ${words} words, short of a full page (${PAGE_WORDS.min} to ${PAGE_WORDS.max}): confirm more facts, then rewrite it`);
  }
  if ((value.tracks || []).length > room) notes.push(`${(value.tracks || []).length - room} more track(s) proposed than you have room for (at most ${maxTracks(bank)})`);
  return { bank, tracks: made, added, notes, usage };
}
