// The résumé agent's one writing step: it drafts a person's tracks (their few really good résumés)
// from that person's own confirmed facts and target roles. Nothing it drafts reaches a page until
// the person approves it line by line and then the page as a whole (lines.js, tracks.js). It never
// writes per job: matching a job to a track is code (tracks.matchJob).
//
// `llm.call(step, { skill, bank, user, schema, effort, maxTokens })` returns { value, usage }; see claude.js.
import { AGENTS } from '../agents/index.js';
import { citable, PROJECTS } from './compose.js';
import { confirmedRoles, shapeProblems, conflicts, squash } from './facts.js';
import { addLine, checkLine } from './lines.js';
import { trackPage } from './tracks.js';
import { estimateLines, PAGE_LINES } from '../tune/build.js';
import { pageText } from './compose.js';

/** A full one-page résumé is about this many words (header, summary, bullets and skills together). */
// Calibrated against rendered pages (2026-11-25): with this layout about 410 counted words fill one page;
// the line estimate (server/tune/build.js estimateLines) is the real fit check.
export const PAGE_WORDS = { min: 320, target: 380, max: 430 };
/** How many words a track's page comes to. */
export function pageWords(bank, trackId, now = new Date()) {
  try { return pageText(trackPage(bank, trackId, { preview: true, now }).model).split(/\s+/).filter(Boolean).length; } catch { return 0; }
}

// The writer's prompt lives with the other agents (server/agents).
/** The writer's instructions and skills, for the API route; on your plan the task runs as the clearlist-writer agent. */
export const writerPrompt = () => AGENTS.writer.prompt();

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

/** What a rewrite is told about the version it replaces: its lines, what the checks said, its length and the facts it left unused. */
export function rewriteBrief(bank, track, now = new Date()) {
  const ids = [track.headlineId, ...(track.summaryIds || []), ...(track.bulletIds || []), ...(track.skillsIds || [])].filter(Boolean);
  const lines = ids.map((id) => (bank.lines || []).find((l) => l.id === id)).filter(Boolean);
  const cited = new Set(lines.flatMap((l) => l.factIds || []));
  // Exactly the facts the writer is sent (exclusions are rules, not facts to use).
  const left = [...citable(bank, now).values()].filter((f) => f.kind !== 'exclusion').map((f) => f.id).filter((id) => !cited.has(id));
  const words = pageWords(bank, track.id, now);
  const show = (l) => {
    const c = checkLine(bank, l, now);
    const errs = c.errors || [], flags = c.flags || [];
    const failed = errs.length ? (l.status === 'approved' ? `\n  checks failed, but the person accepted it anyway: ${errs.join('; ')}` : `\n  checks failed: ${errs.join('; ')}`) : '';
    return `- ${l.id} (${l.kind}, ${l.status}${(l.factIds || []).length ? `, cites ${l.factIds.join(' ')}` : ''}): ${l.text}${failed}${flags.length ? `\n  worth a look: ${flags.join('; ')}` : ''}`;
  };
  let printed = null;
  try { printed = estimateLines(trackPage(bank, track.id, { preview: true, now }).model); } catch { printed = null; }
  const over = printed != null && printed > PAGE_LINES;
  const fit = over ? `It came to about ${words} words and about ${printed} printed lines: OVER one page (a page holds about ${PAGE_LINES}). Cut it to fit before anything else.` : (printed != null ? printed < PAGE_LINES * 0.75 : words < PAGE_WORDS.min) ? `It came to about ${words} words, with room left on the page.` : `It came to about ${words} words${printed != null ? ` and about ${printed} of ${PAGE_LINES} printed lines` : ''}.`;
  const bullets = lines.filter((l) => l.kind === 'bullet');
  const avg = bullets.length ? Math.round(bullets.reduce((n, l) => n + l.text.split(/\s+/).length, 0) / bullets.length) : 0;
  return [`This replaces their current draft of this version. ${fit} It has ${bullets.length} bullets averaging ${avg} words. Make it better, not longer: reuse its approved lines word for word where they still fit; fix lines whose checks failed with the smallest change; work left-out facts into existing bullets where they add real detail, or into new bullets only within the template's cap.`,
    'The current draft:', ...lines.map(show),
    left.length ? `Confirmed facts it does not cite: ${left.join(', ')}.` : 'It already cites every confirmed fact.'].join('\n');
}

/** What the drafter sees: the person's goals, confirmed jobs and sections, citable facts with quotes, and the lines they already decided on. */
export function draftContext(bank, now = new Date()) {
  const facts = [...citable(bank, now).values()].filter((f) => f.kind !== 'exclusion')
    .map(({ id, kind, roleId, claim, verbCeiling, numbers, tools, forbid, variants, source }) => ({ id, kind, roleId, claim, verbCeiling, numbers, tools, forbid, variants, quote: source?.quote || '' }));
  const roles = confirmedRoles(bank).map(({ id, employer, title, start, end, kind, sections }) => ({ id, employer, title, start, end, kind, sections: sections || [] }));
  const exclusions = [...citable(bank, now).values()].filter((f) => f.kind === 'exclusion').map((f) => f.claim);
  // With where each line sits and what it cites, and any check it failed that the person accepted anyway.
  const decided = (bank.lines || []).filter((l) => l.status !== 'proposed').map((l) => ({ id: l.id, kind: l.kind, status: l.status, text: l.text, factIds: l.factIds || [], roleId: l.roleId || null, sectionId: l.sectionId || null, ...(l.status === 'approved' ? (() => { const e = checkLine(bank, l, now).errors; return e.length ? { checksFailed: e } : {}; })() : {}) }));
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
    ? `Draft exactly one track, named "${only.name}", aimed at these job titles: ${only.targets.join(', ')}. Make it a complete, full one-page résumé for those titles: pick the template that fits this person, follow the skills, and check every line and the whole page against the rubric before you answer. Leave out whole jobs, projects or bullets that don't serve them.${only.postingTerms?.terms?.length ? `\n\nTerms these postings use (${only.postingTerms.postings} saved postings for these titles; number of postings naming each): ${only.postingTerms.terms.map((t) => `${t.term} (${t.postings})`).join(', ')}. Use a posting's spelling of a term only where a confirmed fact backs it. List strong terms no fact backs as gaps in notes. Never add a term to fill space.` : ''}${redo ? `\n\n${rewriteBrief(bank, redo, now)}` : ''}`
    : `Draft several tracks at once for this person (use writer-choosing-tracks). They already have ${(bank.tracks || []).length} track(s); propose only tracks they don't have, at most ${room} more.`;
  const seen = only ? { ...bank, goals: { ...(bank.goals || {}), targetRoles: only.targets } } : bank;
  const { value, usage } = await llm.call('draft', { skill: writerPrompt(), bank: draftContext(seen, now), user: ask, schema: DRAFT_SCHEMA, effort: 'high', maxTokens: 16000 });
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
      // A reused line is checked again: the checks may have improved since it was written.
      else line.checks = checkLine(bank, line, now);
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
    let lines = null;
    try { lines = estimateLines(trackPage(bank, made[made.length - 1], { preview: true, now }).model); } catch { lines = null; }
    if (lines != null && lines > PAGE_LINES) notes.push(`"${d.name}" runs to about ${lines} printed lines, over one page (about ${PAGE_LINES}): rewrite it to cut`);
    else if (lines != null ? lines < PAGE_LINES * 0.75 : words < PAGE_WORDS.min) notes.push(`"${d.name}" came to about ${words} words, with room left on the page: confirming more facts would fill it`);
  }
  if ((value.tracks || []).length > room) notes.push(`${(value.tracks || []).length - room} more track(s) proposed than you have room for (at most ${maxTracks(bank)})`);
  return { bank, tracks: made, added, notes, usage };
}

export const SUGGEST_SCHEMA = obj({
  suggestions: { type: 'array', items: obj({ name: str, targets: ids, why: str }) },
});
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * Which versions to make (onboarding spec, step 5): the writer looks at your confirmed facts and
 * suggests 2 to 4 versions, each a name, the job titles it aims at and one line on why. It writes
 * nothing: each version you tick is written on its own, later. Suggestions are checked here: names
 * and titles trimmed, versions you already have left out.
 * @returns {Promise<{ suggestions: { name: string, targets: string[], why: string }[], usage: object }>}
 */
export async function suggestTracks({ bank, llm, now = new Date() }) {
  if (citable(bank, now).size <= 1) throw Object.assign(new Error('no confirmed facts yet: confirm your facts first'), { status: 400 });
  // Nothing is paid for that could not be written afterwards: room for another version, and a settled bank.
  const room = Math.max(0, maxTracks(bank) - (bank.tracks || []).length);
  if (!room) throw Object.assign(new Error(`you already have ${(bank.tracks || []).length} versions, your limit; remove one first`), { status: 400 });
  const problems = [...shapeProblems(bank), ...conflicts(bank).map((c) => c.problem)];
  if (problems.length) throw Object.assign(new Error(`settle the fact bank first: ${problems[0]}`), { status: 400 });
  const have = new Set((bank.tracks || []).map((t) => squash(t.name)));
  const user = `Suggest which versions this person should have (use writer-choosing-tracks). Write no résumé lines: only, for each version, its name (short, like "App Support"), the job titles it aims at as postings write them, and in "why" one plain sentence on what it leads with. ${have.size ? `They already have: ${[...have].join(', ')}; suggest only others. ` : ''}Two to four suggestions, only for families the facts genuinely support.`;
  const { value, usage } = await llm.call('suggest', { skill: writerPrompt(), bank: draftContext(bank, now), user, schema: SUGGEST_SCHEMA, effort: 'medium', maxTokens: 2000 });
  const seen = new Set();
  const suggestions = [];
  for (const s of value?.suggestions || []) {
    const name = clip(s?.name, 60);
    if (!name || have.has(squash(name)) || seen.has(squash(name))) continue;
    const byKey = new Map();
    for (const t of (Array.isArray(s.targets) ? s.targets : []).map((x) => clip(x, 80)).filter(Boolean)) if (!byKey.has(squash(t))) byKey.set(squash(t), t);
    // A version keeps six titles (workshop.start): suggest no more than it will use.
    const targets = [...byKey.values()].slice(0, 6);
    if (!targets.length) continue;
    seen.add(squash(name));
    suggestions.push({ name, targets, why: clip(s.why, 600) });
    if (suggestions.length >= Math.min(4, room)) break;
  }
  return { suggestions, usage };
}
