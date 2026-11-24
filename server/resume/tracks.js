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
// A first pass to save you reading: it reads tools, headings, years and the title, and says why.
// It can't read every posting's mind, so it explains its verdict instead of hiding it.

// Heading words: a short line made only of these (any case, with or without a colon, bullet, # or **) is a heading.
const HEAD_WORDS = /^(?:(?:minimum|basic|required|preferred|desired|additional|key|core|technical|job|position|role|the|your|our|what|who|you|we|will|you'll|we're|are|is|do|need|bring|have|nice|to|good|bonus|points|plus|pluses|ideal|ideally|candidate|set|apart|about|us|team|company|benefits|perks|compensation|salary|pay|range|and|or|&|\/|equal|opportunity|employer|eeo|why|join|life|at|location|work|schedule|hours|how|apply|values|culture|overview|summary|description|responsibilities|duties|requirements|requirement|qualifications|qualification|skills|skill|experience|education|knowledge|abilities|competencies|must|haves|have|day|in|the|life|of|looking|for|stack|tools|technologies|tech|environment|certifications|travel|physical|demands|essential|functions|other|information|details|highlights|offer|offers|get|provide|this|a|an|it|like|would|be|great|if|extra|credit|hire|requirements:)\s*)+$/i;
const MUST_H = /\b(requir|minimum|basic|must|essential|what you('ll| will) need|what you bring|who you are|qualifications?$|skills|experience|responsibilit|duties|what you('ll| will) do|stack|technolog|tools)/i;
const NICE_H = /\b(preferred|nice[- ]to[- ]haves?|bonus|pluses|a plus|set you apart|good to have|ideally|desirable|desired qualifications|extra credit)\b/i;
const SKIP_H = /\b(about (us|the company|the team|our)|who we are|our company|benefits|perks|compensation|salary|pay|equal opportunity|eeo|why join|life at|location|how to apply|our values|culture|schedule|travel|physical demands|what we offer|we offer)\b/i;
const NICE_SENTENCE = /\b(is a plus|are a plus|a plus\b|is a bonus|bonus points|nice to have|is preferred|are preferred|preferred but not required|ideally|desirable)\b/i;
const NEGATED_CLAUSE = /\b(no|without)\b[^]*\b(needed|required|necessary)\b|\b(not required|not needed|isn't required|isn't needed|is optional|are optional|optional|not a must|don't need|do not need|not necessary|no need for)\b/i;
const GENERIC_TITLE = new Set(['analyst', 'engineer', 'specialist', 'associate', 'senior', 'junior', 'lead', 'manager', 'technician', 'consultant', 'developer',
  'coordinator', 'administrator', 'representative', 'assistant', 'officer', 'i', 'ii', 'iii', 'iv', 'sr', 'jr', 'level', 'entry', 'remote', 'hybrid', 'contract',
  'the', 'and', 'of', 'for', 'in', 'to', 'a', '-', '&', 'staff', 'principal', 'director', 'head', 'intern', 'internship', 'part', 'time', 'full']);
const SENIOR_TITLE = /\b(senior|sr\.?|lead|principal|staff|director|head of|manager|vp|vice president|chief)\b/i;
const STATES = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';
const PLACE_AFTER = new RegExp(`^,?\\s*(?:${STATES})\\b`);

/** A heading line's text, or null: short, no sentence punctuation, made of heading words (or marked as a heading). */
function headingOf(line) {
  const raw = line.trim();
  if (!raw || raw.length > 80) return null;
  const marked = /^#{1,6}\s/.test(raw) || /^\*\*[^*]+\*\*:?$/.test(raw) || (/:$/.test(raw) && raw.split(/\s+/).length <= 8) || (raw === raw.toUpperCase() && /[A-Z]{3}/.test(raw) && raw.split(/\s+/).length <= 6);
  const text = raw.replace(/^#{1,6}\s*|^[-*•·]\s*|\*\*/g, '').replace(/:\s*$/, '').trim();
  if (!text || /[.!?]$/.test(text)) return null;
  if (marked || (text.split(/\s+/).length <= 7 && HEAD_WORDS.test(text))) return text;
  return null;
}
const modeOf = (h) => (/\brequir/i.test(h) && !/\bpreferred\b/i.test(h.replace(/required\/preferred/i, ''))) ? 'must' : NICE_H.test(h) ? 'nice' : SKIP_H.test(h) ? 'ignored' : 'must';

/**
 * Splits a posting into must-have, nice-to-have and ignored text (company blurb, benefits, location)
 * by its headings, plain ones included ("Preferred Qualifications" on a line of its own). With no
 * headings everything counts as a must-have; a sentence that calls something "a plus" is a nice-to-have.
 */
export function postingSections(text) {
  const out = { must: [], nice: [], ignored: [] };
  let mode = 'must';
  for (const line0 of String(text || '').split(/\r?\n/)) {
    const h = headingOf(line0);
    if (h) { mode = modeOf(h); continue; }
    const line = line0.replace(/^\s*[-*•·]\s*/, '');
    // An inline label: "Preferred: Splunk", "Location: Cypress, TX" applies to its own line only.
    const inline = line.match(/^\s*([A-Za-z][A-Za-z /&]{2,40}?)\s*[:–]\s+(.+)$/);
    if (inline && NICE_H.test(inline[1]) && !/\brequir/i.test(inline[1])) { out.nice.push(inline[2]); continue; }
    if (inline && SKIP_H.test(inline[1])) { out.ignored.push(inline[2]); continue; }
    if (mode === 'must' && NICE_SENTENCE.test(line)) { out.nice.push(line); continue; }
    out[mode].push(line);
  }
  return { must: out.must.join('\n'), nice: out.nice.join('\n'), ignored: out.ignored.join('\n') };
}

/**
 * Requirements as groups of tools. A list of tools joined by "or" or "/" ("Jenkins, GitLab or
 * GitHub Actions", "e.g. Jenkins, GitLab") is one group met by any of them; tools joined by "and"
 * are each required. A clause that says a tool isn't needed asks for nothing. The employer's own
 * name and a place name ("Cypress, TX") are not tools.
 */
export function requirementGroups(text, vocab, company = '') {
  const groups = [];
  const own = squash(company);
  // Sentences end at . ; ! ? but not inside "e.g." or "i.e.".
  for (const sentence of String(text).split(/(?<!\be\.g\.)(?<!\bi\.e\.)(?<!\betc\.)(?<=[.;!?])\s+(?=[A-Z(])|\n+/)) {
    for (const clause0 of sentence.split(/;|,\s*(?:but|however)\b|\b(?:but|however)\b/i)) {
      const clause = clause0;
      if (NEGATED_CLAUSE.test(clause.replace(/\([^)]*\)/g, ' '))) continue;
      // The employer's name used as the employer ("Oracle is hiring", "join ServiceNow") is not a tool; "implement ServiceNow" is.
      const asEmployer = (t) => own && squash(t.surface) === own && (/^\s*(?:is|are|was|has|have|offers|provides|helps|builds|'s|’s|,?\s*(?:inc|llc|corp|ltd)\b)/i.test(clause.slice(t.at + t.surface.length)) || /\b(?:at|join|about|with us at)\s*$/i.test(clause.slice(0, t.at)));
      const found = findTools(clause, vocab).filter((t) => !asEmployer(t) && !PLACE_AFTER.test(clause.slice(t.at + t.surface.length)));
      // Runs of tools separated only by commas, slashes, "or", "and/or": one group if any separator is "or" or "/", or the run follows "e.g." / "such as".
      let run = [];
      const flush = () => {
        if (!run.length) return;
        const seps = run.slice(1).map((t, i) => clause.slice(run[i].at + run[i].surface.length, t.at));
        const before = clause.slice(Math.max(0, run[0].at - 24), run[0].at);
        const alt = run.length > 1 && (seps.some((x) => /\bor\b|\//i.test(x)) || /(e\.g\.?|such as|like|one of|any of|either|including)\s*[(:]?\s*$/i.test(before));
        if (alt) groups.push([...new Set(run.map((t) => t.canon))]);
        else for (const t of run) groups.push([t.canon]);
        run = [];
      };
      for (const t of found) {
        if (run.length) {
          const last = run.at(-1);
          const sep = clause.slice(last.at + last.surface.length, t.at);
          if (!/^\s*(?:,|\/|\bor\b|\band\/or\b|,\s*or\b|,\s*and\b|\band\b|\s)*\s*$/i.test(sep)) flush();
        }
        run.push(t);
      }
      flush();
    }
  }
  const seen = new Set();
  return groups.filter((g) => { const k = [...g].sort().join('|'); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** The years of experience a posting's requirements ask for (the lower bound of a range), or 0. */
export function yearsAsked(mustText) {
  let n = 0;
  // "5+ years of experience", "3-5 years working in", "10 years leading": not "18 years of age" or "for 7 years".
  for (const m of String(mustText).matchAll(/\b(\d{1,2})\s*(?:\+|-\s*\d{1,2}|to\s*\d{1,2}|or more)?\s*\+?\s*years?['’]?(?!\s+(?:of\s+)?(?:age|old)\b)\s+(?:(?:of\s+)?(?:[\w/&-]+\s+){0,5}?experience\b|[a-z]+ing\b|in\b|with\b|as\b|of\s+(?:professional|relevant|hands-on|industry|related|progressive)\b)/gi)) {
    n = Math.max(n, Number(m[1]));
  }
  return n <= 30 ? n : 0;
}

const titleMatch = (title, phrase) => {
  const p = squash(phrase);
  if (!p) return false;
  return new RegExp(`(?<![a-z0-9])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`).test(squash(title));
};

/**
 * Matches a posting ({ title, company, text }) against your final tracks. Code only, no model.
 * Returns the best track (and the runner-up when close), a verdict with its reasons, and gaps in two
 * private lists: what the posting asks for that none of your facts has, and what you have that this
 * page doesn't show. `ready` (a set of final track ids) lets a caller matching many postings check pages once.
 */
export function matchJob(bank, job, { now = new Date(), includeDrafts = false, ready = null } = {}) {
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
  const isReady = (t) => (ready ? ready.has(t.id) : trackPage(bank, t.id, { now }).ok);
  const candidates = (bank.tracks || []).filter((t) => includeDrafts || isReady(t));
  const met = (g, set) => g.some((x) => set.has(x));
  const ranking = [];
  for (const t of candidates) {
    // What this page shows: tools its lines' facts name and tools named in its own text (a skills line cites no facts).
    const lines = trackLineIds(t).map((id) => byId.get(id)).filter(Boolean);
    const shown = widen([...lines.flatMap((l) => (l.factIds || []).flatMap((f) => facts.get(f)?.tools || [])), ...lines.flatMap((l) => findTools(l.text, vocab).map((x) => x.canon))]);
    const targets = (t.targets || []).filter((p) => squash(p));
    // A target made only of generic words ("Analyst") must match the whole title; otherwise its own words, as words.
    const exact = targets.some((p) => {
      const own = squash(p).split(/[^a-z0-9#+]+/).filter((w) => w && !GENERIC_TITLE.has(w));
      return own.length ? titleMatch(job.title, p) : squash(job.title) === squash(p);
    });
    const partial = !exact && targets.some((p) => squash(p).split(/[^a-z0-9#+]+/).some((w) => w && w.length > 1 && !GENERIC_TITLE.has(w) && titleWords.has(w)));
    const titleHit = exact ? 1 : partial ? 0.5 : 0;
    const mustOnPage = must.filter((g) => met(g, shown)).length;
    const score = titleHit * 10 + (must.length ? (mustOnPage / must.length) * 10 : 0) + nice.filter((g) => met(g, shown)).length;
    ranking.push({ trackId: t.id, name: t.name, score: Math.round(score * 10) / 10, titleHit,
      held: must.filter((g) => met(g, have)).length,
      dontHave: must.filter((g) => !met(g, have)).map((g) => g.join(' or ')),
      notOnPage: must.filter((g) => met(g, have) && !met(g, shown)).map((g) => g.join(' or ')),
      niceMissing: nice.filter((g) => !met(g, shown)).map((g) => g.join(' or ')) });
  }
  ranking.sort((a, b) => b.score - a.score);
  const best = ranking[0] || null;
  const runnerUp = best && ranking[1] && ranking[1].score >= best.score * 0.9 ? ranking[1] : null;
  const reasons = [];
  let verdict;
  const heldShare = best && must.length ? best.held / must.length : 0;
  if (!candidates.length) {
    verdict = 'no track';
    reasons.push((bank.tracks || []).length ? 'none of your tracks is final yet (approve its lines, then the page)' : 'you have no tracks yet');
  } else if (best.titleHit === 1) {
    const missRatio = must.length ? best.dontHave.length / must.length : 0;
    if (missRatio > 0.5 || (best.dontHave.length >= 4 && missRatio > 0.34)) { verdict = 'skip'; reasons.push(`you lack ${best.dontHave.length} of the ${must.length} things it requires`); }
    else verdict = best.dontHave.length || best.notOnPage.length ? 'apply with gaps' : 'apply';
    if (!must.length) reasons.push('the posting names no tools to compare: judged on the title alone');
  } else if (best.titleHit === 0.5 && must.length >= 2 && heldShare >= 0.5) {
    verdict = 'apply with gaps';
    reasons.push('the title only partly matches your track\'s targets: check the role is one you want');
  } else if (best.titleHit === 0 && must.length >= 3 && heldShare >= 0.8) {
    verdict = 'apply with gaps';
    reasons.push('the title matches none of your track\'s targets, but you have most of what it asks for: check the role');
  } else {
    verdict = 'no track';
    reasons.push(best.titleHit ? 'the title only partly matches, and the posting doesn\'t show enough of your tools to confirm it' : 'the title matches none of your tracks\' targets');
  }
  // Seniority and years: a stretch the tools can't show (read from the requirements only).
  const yours = yearsOfExperience(bank, now);
  const asked = yearsAsked(sec.must);
  if (verdict !== 'no track' && asked > yours + 2) { verdict = 'skip'; reasons.push(`asks for ${asked}+ years of experience; you have about ${yours}`); }
  if (verdict === 'apply' && SENIOR_TITLE.test(job.title || '') && !confirmedRoles(bank).some((r) => SENIOR_TITLE.test(r.title))) { verdict = 'apply with gaps'; reasons.push('a senior title, and you haven\'t held one'); }
  return { verdict, reasons, best, runnerUp, ranking, mustHaves: must.map((g) => g.join(' or ')), niceToHaves: nice.map((g) => g.join(' or ')) };
}

/**
 * Tools you have but your tracks keep not showing, across logged matches you could apply to (each
 * posting counted once, each tool counted on its own). A line is worth adding only when the same gap
 * keeps coming back (default: five postings), never for one posting.
 */
export function recurringGaps(log, min = 5) {
  const count = new Map();
  const seen = new Set();
  for (const m of log || []) {
    if (m.verdict && !/^apply/.test(m.verdict)) continue;
    const key = m.key || `${squash(m.job?.title)}|${squash(m.job?.company)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const g of new Set((m.best?.notOnPage || []).flatMap((x) => String(x).split(' or ')))) count.set(g, (count.get(g) || 0) + 1);
  }
  return [...count].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1]).map(([term, n]) => ({ term, postings: n }));
}
