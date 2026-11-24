// Tracks: a person's few really good résumés (how many, and what each is for, is theirs to decide).
// A track is a playlist of approved lines, never new text. A page is shown as final only when every
// line on it is approved and you have approved the page as a whole (lines true alone can mislead
// together). For a job, code picks the best track and lists gaps; nothing is written per job.
//
// bank.tracks = [{ id, name, status, targets: [title phrases], headlineId, summaryIds, bulletIds, skillsIds,
//                  page: null | { hash, at } }]
import crypto from 'node:crypto';
import { approvalProblem } from './lines.js';
import { compose, toMarkdown, citable, PROJECTS } from './compose.js';
import { usable, confirmedRoles, squash } from './facts.js';
import { findTools } from './checks.js';
import { vocabFor } from './vocab.js';

const err = (msg) => Object.assign(new Error(msg), { status: 400 });
const lineById = (bank) => new Map((bank.lines || []).map((l) => [l.id, l]));
const slots = (t) => [['headline', t.headlineId ? [t.headlineId] : []], ['summary', t.summaryIds || []], ['bullet', t.bulletIds || []], ['skills', t.skillsIds || []]];

/**
 * The page for one track, with every reason it can't be final. In a preview, lines not yet approved
 * are shown marked [DRAFT L12]; a final page leaves nothing unapproved on it and refuses if anything is.
 */
export function trackPage(bank, trackId, { preview = false, now = new Date() } = {}) {
  const t = (bank.tracks || []).find((x) => x.id === trackId);
  if (!t) throw err(`no track ${trackId}`);
  const byId = lineById(bank);
  const problems = [];
  const show = (l) => (preview && approvalProblem(bank, l, now) ? `[DRAFT ${l.id}] ${l.text}` : l.text);
  const page = { headline: '', summary: [], bullets: [], skills: [] };
  const onPage = new Set();
  for (const [kind, ids] of slots(t)) {
    for (const id of ids) {
      const l = byId.get(id);
      if (!l) { problems.push(`line ${id} doesn't exist`); continue; }
      if (l.kind !== kind) { problems.push(`${id} is a ${l.kind} line in the ${kind} slot`); continue; }
      const p = approvalProblem(bank, l, now);
      if (p) problems.push(p);
      if (p && !preview) continue;
      onPage.add(id);
      if (kind === 'headline') page.headline = show(l);
      else if (kind === 'summary') page.summary.push(show(l));
      else if (kind === 'skills') page.skills.push(show(l));
      else page.bullets.push({ roleId: l.roleId, sectionId: l.sectionId || null, text: show(l) });
    }
  }
  // A line that is only true next to another line (you set `requires` when you approve it).
  for (const id of onPage) for (const need of byId.get(id).requires || []) if (!onPage.has(need)) problems.push(`${id} must appear with ${need}`);
  const roles = new Set([...confirmedRoles(bank).map((r) => r.id), PROJECTS]);
  for (const b of page.bullets) if (!roles.has(b.roleId)) problems.push(`a bullet is under ${b.roleId}, which is not a confirmed role`);
  if (!t.headlineId) problems.push('no header line chosen');
  const hash = pageHash(bank, t, now);
  if (!preview && !problems.length && t.page?.hash !== hash) problems.push(t.page ? 'the page changed since you approved it' : 'you have not approved this page as a whole yet');
  const model = compose(bank, page, now);
  return { track: t, ok: problems.length === 0, problems, model, markdown: toMarkdown(model), hash };
}

/** Bound to every line's approval, the jobs as shown (employer, title, dates, sections) and your name. */
export function pageHash(bank, t, now = new Date()) {
  const byId = lineById(bank);
  const lines = slots(t).flatMap(([kind, ids]) => ids.map((id) => [kind, id, byId.get(id)?.approval?.hash || null]));
  const roles = confirmedRoles(bank).map((r) => [r.id, r.employer, r.title, r.start, r.end, r.location, r.sections || []]);
  const certs = [...citable(bank, now).values()].filter((f) => f.kind === 'certification').map((f) => f.claim);
  return crypto.createHash('sha256').update(JSON.stringify([bank.identity, lines, roles, certs])).digest('hex').slice(0, 16);
}

/** You approve a whole page once every line on it is approved and nothing is wrong with it. */
export function approvePage(bank, trackId, now = new Date()) {
  const draft = trackPage(bank, trackId, { preview: true, now });
  if (draft.problems.length) throw err(`track ${trackId} isn't ready: ${draft.problems.join('; ')}`);
  draft.track.page = { hash: draft.hash, at: now.toISOString() };
  draft.track.status = 'approved';
  return draft.track;
}

// Where a posting's must-haves end and its nice-to-haves begin.
const NICE = /^\s*(?:#+\s*)?(?:preferred|nice[- ]to[- ]have|bonus|desired|pluses|a plus|preferred qualifications|additional qualifications|good to have)\b/im;

/**
 * Matches a posting ({ title, text }) against your approved tracks. Code only, no model.
 * Returns the best track (and the runner-up when close), a verdict, and gaps in two private lists:
 * tools the posting asks for that none of your facts has, and ones you have that this page doesn't show.
 */
export function matchJob(bank, job, { now = new Date(), includeDrafts = false } = {}) {
  const vocab = vocabFor(bank);
  const text = String(job.text || '');
  const cut = text.search(NICE);
  const must = new Set(findTools(cut >= 0 ? text.slice(0, cut) : text, vocab).map((t) => t.canon));
  const nice = new Set(findTools(cut >= 0 ? text.slice(cut) : '', vocab).map((t) => t.canon).filter((t) => !must.has(t)));
  const facts = usable(bank);
  const widen = (tools) => { const s = new Set(tools); for (const t of tools) for (const b of vocab.broader[t] || []) s.add(b); return s; };
  const have = widen([...facts.values()].filter((f) => f.kind !== 'exclusion').flatMap((f) => f.tools || []));
  const title = squash(job.title);
  const byId = lineById(bank);
  const ranking = [];
  for (const t of bank.tracks || []) {
    if (!includeDrafts && !trackPage(bank, t.id, { now }).ok) continue;
    const ids = slots(t).flatMap(([, x]) => x);
    const shown = widen(ids.flatMap((id) => (byId.get(id)?.factIds || []).flatMap((f) => facts.get(f)?.tools || [])));
    const titleHit = (t.targets || []).some((p) => title.includes(squash(p))) ? 1 : (t.targets || []).some((p) => squash(p).split(' ').some((w) => w.length > 3 && title.includes(w))) ? 0.5 : 0;
    const mustOnPage = [...must].filter((x) => shown.has(x)).length;
    const score = titleHit * 10 + (must.size ? (mustOnPage / must.size) * 10 : 5) + [...nice].filter((x) => shown.has(x)).length;
    ranking.push({ trackId: t.id, name: t.name, score: Math.round(score * 10) / 10, titleHit,
      dontHave: [...must].filter((x) => !have.has(x)), notOnPage: [...must].filter((x) => have.has(x) && !shown.has(x)),
      niceMissing: [...nice].filter((x) => !shown.has(x)) });
  }
  ranking.sort((a, b) => b.score - a.score);
  const best = ranking[0] || null;
  const runnerUp = best && ranking[1] && ranking[1].score >= best.score * 0.9 ? ranking[1] : null;
  let verdict;
  if (!best || (best.titleHit === 0 && must.size && best.dontHave.length >= must.size / 2)) verdict = 'no track';
  else if (best.dontHave.length >= 3 || (must.size && best.dontHave.length / must.size > 0.5)) verdict = 'skip';
  else if (best.dontHave.length || best.notOnPage.length) verdict = 'apply with gaps';
  else verdict = 'apply';
  return { verdict, best, runnerUp, ranking, mustHaves: [...must], niceToHaves: [...nice] };
}

/**
 * Gaps you have but your tracks keep not showing, across logged matches. A line is worth adding to a
 * track only when the same gap keeps coming back (default: five postings), never for one posting.
 */
export function recurringGaps(log, min = 5) {
  const count = new Map();
  for (const m of log || []) for (const g of new Set(m.best?.notOnPage || [])) count.set(g, (count.get(g) || 0) + 1);
  return [...count].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1]).map(([term, n]) => ({ term, postings: n }));
}
