// Tracks: a person's few really good résumés (how many, and what each is for, is theirs to decide).
// A track is a playlist of approved lines, never new text. A page is final only when every line on
// it is approved and still passing, and you have approved the page as a whole (lines true alone can
// mislead together). For a job, code picks the best track and lists gaps; nothing is written per job.
//
// bank.tracks = [{ id, name, why, status, targets: [title phrases], headlineId, summaryIds, bulletIds, skillsIds,
//                  page: null | { hash, at } }]
import crypto from 'node:crypto';
import { approvalProblem } from './lines.js';
import { compose, toMarkdown, citable, PROJECTS } from './compose.js';
import { usable, confirmedRoles, squash, yearsOfExperience } from './facts.js';
import { findTools } from './checks.js';
import { vocabFor } from './vocab.js';

const err = (msg) => Object.assign(new Error(msg), { status: 400 });
const lineById = (bank) => new Map((bank.lines || []).map((l) => [l.id, l]));
const slots = (t) => [['headline', t.headlineId ? [t.headlineId] : []], ['summary', t.summaryIds || []], ['bullet', t.bulletIds || []], ['skills', t.skillsIds || []]];
export const trackLineIds = (t) => slots(t).flatMap(([, ids]) => ids);

/**
 * The page for one track. `problems` = what stops it being final, apart from page approval;
 * `pageApproved` = you approved this exact page; `ok` = both, so the page is final. A preview shows
 * lines not yet approved marked [DRAFT L12]; a final page leaves out anything unapproved.
 */
export function trackPage(bank, trackId, { preview = false, now = new Date() } = {}) {
  const t = (bank.tracks || []).find((x) => x.id === trackId);
  if (!t) throw err(`no track ${trackId}`);
  const byId = lineById(bank);
  const problems = [];
  const show = (l) => (preview && approvalProblem(bank, l, now) ? `[DRAFT ${l.id}] ${l.text}` : l.text);
  const page = { headline: '', summary: [], bullets: [], skills: [] };
  const onPage = new Set();
  const seen = new Set();
  for (const [kind, ids] of slots(t)) {
    for (const id of ids) {
      if (seen.has(id)) { problems.push(`${id} is used twice on this page`); continue; }
      seen.add(id);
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
  const pageApproved = Boolean(t.page) && t.page.hash === hash;
  const model = compose(bank, page, now);
  let markdown = toMarkdown(model);
  const ok = problems.length === 0 && pageApproved;
  if (preview && !ok) markdown = `> PREVIEW, NOT FINAL: ${[...problems, ...(pageApproved ? [] : [t.page ? 'the page changed since you approved it' : 'page not approved as a whole yet'])].join('; ')}\n\n${markdown}`;
  return { track: t, ok, pageApproved, problems, model, markdown, hash };
}

/** What a page approval is bound to: every line's approval, the jobs as shown, education, certifications and you. */
export function pageHash(bank, t, now = new Date()) {
  const byId = lineById(bank);
  const lines = slots(t).flatMap(([kind, ids]) => ids.map((id) => [kind, id, byId.get(id)?.approval?.hash || null]));
  const roles = confirmedRoles(bank).map((r) => [r.id, r.kind, r.status, r.employer, r.title, r.start, r.end, r.location, r.sections || []]);
  const certs = [...citable(bank, now).values()].filter((f) => f.kind === 'certification').map((f) => f.claim);
  return crypto.createHash('sha256').update(JSON.stringify([bank.identity, lines, roles, certs])).digest('hex').slice(0, 16);
}

/** You approve a whole page once every line on it is approved and nothing else is wrong with it. */
export function approvePage(bank, trackId, now = new Date()) {
  const draft = trackPage(bank, trackId, { preview: true, now });
  if (draft.problems.length) throw err(`track ${trackId} isn't ready: ${draft.problems.join('; ')}`);
  draft.track.page = { hash: draft.hash, at: now.toISOString() };
  draft.track.status = 'approved';
  return draft.track;
}

// ---- Matching a posting to a track (code only) -------------------------------------------------

// A heading is a short line that ends in a colon, is bold or is a Markdown heading.
const HEADING = /^\s*(?:#{1,6}\s*(.{2,80}?)\s*:?\s*|\*\*(.{2,80}?)\*\*\s*:?\s*|([A-Z][^.!?:]{1,70}):\s*)$/;
const NICE_H = /\b(preferred|nice[- ]to[- ]haves?|bonus|pluses|a plus|set you apart|good to have|ideally|desirable)\b/i;
const SKIP_H = /\b(about (us|the company|the team)|who we are|our company|benefits|perks|compensation|salary|pay range|equal opportunity|eeo|why join|life at|location|how to apply|our values|culture)\b/i;
const NEGATED = /\b(no|not|isn't|is not|don't|do not|without)\b[^.;\n]{0,80}\b(needed|required|necessary)\b|\bno (prior |previous )?[^.;\n]{0,40}experience (is )?(needed|required|necessary)\b/i;
const GENERIC_TITLE = new Set(['analyst', 'engineer', 'specialist', 'associate', 'senior', 'junior', 'lead', 'manager', 'technician', 'consultant', 'developer',
  'coordinator', 'administrator', 'representative', 'assistant', 'officer', 'i', 'ii', 'iii', 'iv', 'sr', 'jr', 'level', 'entry', 'remote', 'hybrid', 'contract', 'the', 'and', 'of', '-', '&']);
const SENIOR_TITLE = /\b(senior|sr\.?|lead|principal|staff|director|head of|manager|vp|vice president|chief)\b/i;

/**
 * Splits a posting into must-have, nice-to-have and ignored text (company blurb, benefits, location),
 * by its headings. With no headings, everything counts as a must-have.
 */
export function postingSections(text) {
  const out = { must: [], nice: [], ignored: [] };
  let mode = 'must';
  for (const line of String(text || '').split(/\r?\n/)) {
    const h = line.match(HEADING);
    const title = h && (h[1] || h[2] || h[3]);
    if (title) { mode = NICE_H.test(title) ? 'nice' : SKIP_H.test(title) ? 'ignored' : 'must'; continue; }
    // An inline label: "Preferred: Splunk" or "Nice to have - Terraform" applies to its own line only.
    const inline = line.match(/^\s*([A-Za-z][A-Za-z ]{2,40}?)\s*[:–-]\s+(.+)$/);
    if (inline && NICE_H.test(inline[1])) { out.nice.push(inline[2]); continue; }
    if (inline && SKIP_H.test(inline[1])) { out.ignored.push(inline[2]); continue; }
    out[mode].push(line);
  }
  return { must: out.must.join('\n'), nice: out.nice.join('\n'), ignored: out.ignored.join('\n') };
}

/**
 * Requirements as groups of tools: "Jenkins, GitLab or GitHub Actions" is one group met by any of
 * them; a sentence that says a tool is not needed asks for nothing; the employer's own name is not a tool.
 */
export function requirementGroups(text, vocab, company = '') {
  const groups = [];
  const own = squash(company);
  for (const sentence of String(text).split(/(?<=[.;!?])\s+|\n+/)) {
    if (NEGATED.test(sentence)) continue;
    const tools = [...new Set(findTools(sentence, vocab).map((t) => t.canon))].filter((c) => !own || (squash(c) !== own && !own.includes(squash(c))));
    if (!tools.length) continue;
    if (tools.length > 1 && /\b(or|either|such as|e\.g\.|like|one of|any of)\b/i.test(sentence)) groups.push(tools);
    else for (const t of tools) groups.push([t]);
  }
  const seen = new Set();
  return groups.filter((g) => { const k = [...g].sort().join('|'); if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * Matches a posting ({ title, company, text }) against your final tracks. Code only, no model.
 * Returns the best track (and the runner-up when close), a verdict with its reasons, and gaps in two
 * private lists: what the posting asks for that none of your facts has, and what you have that this
 * page doesn't show.
 */
export function matchJob(bank, job, { now = new Date(), includeDrafts = false } = {}) {
  const vocab = vocabFor(bank);
  const sec = postingSections(job.text);
  const must = requirementGroups(sec.must, vocab, job.company);
  const mustTools = new Set(must.flat());
  const nice = requirementGroups(sec.nice, vocab, job.company).filter((g) => !g.some((t) => mustTools.has(t)));
  const facts = usable(bank);
  const widen = (tools) => { const s = new Set(tools); for (const t of tools) for (const b of vocab.broader[t] || []) s.add(b); return s; };
  const have = widen([...facts.values()].filter((f) => f.kind !== 'exclusion').flatMap((f) => f.tools || []));
  const titleWords = new Set(squash(job.title).split(/[^a-z0-9#+]+/).filter((w) => w && !GENERIC_TITLE.has(w)));
  const byId = lineById(bank);
  const candidates = (bank.tracks || []).filter((t) => includeDrafts || trackPage(bank, t.id, { now }).ok);
  const ranking = [];
  for (const t of candidates) {
    // What this page shows: tools its lines' facts name and tools named in its own text (a skills line cites no facts).
    const lines = trackLineIds(t).map((id) => byId.get(id)).filter(Boolean);
    const shown = widen([...lines.flatMap((l) => (l.factIds || []).flatMap((f) => facts.get(f)?.tools || [])), ...lines.flatMap((l) => findTools(l.text, vocab).map((x) => x.canon))]);
    const targets = (t.targets || []).map((p) => squash(p)).filter(Boolean);
    const exact = targets.some((p) => squash(job.title).includes(p));
    const partial = targets.some((p) => p.split(/[^a-z0-9#+]+/).some((w) => w && !GENERIC_TITLE.has(w) && titleWords.has(w)));
    const titleHit = exact ? 1 : partial ? 0.5 : 0;
    const met = (g, set) => g.some((x) => set.has(x));
    const mustOnPage = must.filter((g) => met(g, shown)).length;
    const score = titleHit * 10 + (must.length ? (mustOnPage / must.length) * 10 : 0) + nice.filter((g) => met(g, shown)).length;
    ranking.push({ trackId: t.id, name: t.name, score: Math.round(score * 10) / 10, titleHit,
      dontHave: must.filter((g) => !met(g, have)).map((g) => g.join(' or ')),
      notOnPage: must.filter((g) => met(g, have) && !met(g, shown)).map((g) => g.join(' or ')),
      niceMissing: nice.filter((g) => !met(g, shown)).map((g) => g.join(' or ')) });
  }
  ranking.sort((a, b) => b.score - a.score);
  const best = ranking[0] || null;
  const runnerUp = best && ranking[1] && ranking[1].score >= best.score * 0.9 ? ranking[1] : null;
  const reasons = [];
  let verdict;
  if (!candidates.length) { verdict = 'no track'; reasons.push((bank.tracks || []).length ? 'none of your tracks is final yet (approve its lines, then the page)' : 'you have no tracks yet'); }
  else if (!best.titleHit && (!must.length || best.dontHave.length >= must.length / 2)) {
    verdict = 'no track';
    reasons.push(!must.length ? 'the title matches none of your tracks and the posting names no tools to compare' : 'the title matches none of your tracks and you lack most of what it asks for');
  } else {
    const missRatio = must.length ? best.dontHave.length / must.length : 0;
    if (missRatio > 0.5 || (best.dontHave.length >= 4 && missRatio > 0.34)) { verdict = 'skip'; reasons.push(`you lack ${best.dontHave.length} of the ${must.length} things it requires`); }
    else if (best.dontHave.length || best.notOnPage.length) verdict = 'apply with gaps';
    else verdict = 'apply';
    if (!must.length) reasons.push('the posting names no tools to compare: judged on the title alone');
    if (!best.titleHit) reasons.push('the title matches none of this track\'s target titles: check the role is one you want');
  }
  // Seniority and years: a stretch the tools can't show.
  const yours = yearsOfExperience(bank, now);
  const asked = Math.max(0, ...[...String(job.text || '').matchAll(/\b(\d{1,2})\s*\+?\s*(?:or more\s+)?years?\b/gi)].map((m) => Number(m[1])).filter((n) => n <= 30));
  if (verdict !== 'no track' && asked > yours + 2) { verdict = 'skip'; reasons.push(`asks for ${asked}+ years; you have about ${yours}`); }
  if (verdict === 'apply' && SENIOR_TITLE.test(job.title || '') && !confirmedRoles(bank).some((r) => SENIOR_TITLE.test(r.title))) { verdict = 'apply with gaps'; reasons.push('a senior title, and you haven\'t held one'); }
  return { verdict, reasons, best, runnerUp, ranking, mustHaves: must.map((g) => g.join(' or ')), niceToHaves: nice.map((g) => g.join(' or ')) };
}

/**
 * Gaps you have but your tracks keep not showing, across logged matches (each posting counted once).
 * A line is worth adding to a track only when the same gap keeps coming back (default: five postings).
 */
export function recurringGaps(log, min = 5) {
  const count = new Map();
  const seen = new Set();
  for (const m of log || []) {
    const key = m.key || `${squash(m.job?.title)}|${squash(m.job?.company)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const g of new Set(m.best?.notOnPage || [])) count.set(g, (count.get(g) || 0) + 1);
  }
  return [...count].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1]).map(([term, n]) => ({ term, postings: n }));
}
