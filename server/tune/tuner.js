// Per-job wording tuner (ported from ats-lab lab/tailor.py, same rules). From a base résumé and a
// job description it makes a COPY where skills you already show are written the way the job writes
// them, e.g. "Jenkins" -> "CI/CD (Jenkins)". Enforced here:
//   * rename or expand only: a skill the résumé doesn't support is never added, it is listed as a gap,
//     unless you said you have it ("I have this"): then it is added once, at the end of a Skills line;
//   * visible body text only, one run at a time, so the run keeps its formatting;
//     order of preference: Skills lines, then Summary, then Experience bullets;
//   * plain lowercase job words ("ticketing") only in Skills/Summary lines; tool names may go in bullets;
//   * never the name and contact block (before the first section) or Education;
//   * a pairing (job wording <-> your wording) is used only once you approved it; new ones wait;
//   * the base is never changed: the copy is new bytes, checked against the base before it is offered.
import { analyze, wordPattern } from './jd.js';
import { unzip, zip, partsOf, paragraphs, replaceRunText, skeleton } from './docx.js';
import { findTools } from '../resume/checks.js';
import { BROADER } from '../resume/vocab.js';

// Category words a posting uses for what your tool is: "CI/CD (Jenkins)" is honest, "GitLab (GitHub)" is not.
const CATEGORIES = new Set(['ci/cd', 'itsm', 'iac', 'rest api', 'rest apis', 'api', 'apis', 'sql', 'etl', 'sdlc', 'stlc', 'qa', 'devops', 'sre', 'aws', 'cloud']);
/**
 * Whether writing the posting's wording beside yours is honest: a plain word or a category for your
 * tool ("monitoring (Splunk)", "CI/CD (Jenkins)"), the same name spelled out, or a broader name your
 * tool belongs to ("Kubernetes (AWS EKS)"). A different product ("GitLab (GitHub)", "JMeter (load
 * testing)") is not: that would add a tool you don't show.
 */
export function honestPair(jobSays, youSay) {
  const j = String(jobSays || '').trim(), m = String(youSay || '').trim();
  if (!j || !m) return false;
  const jl = j.toLowerCase(), ml = m.toLowerCase();
  if (ml.includes(jl) || jl.includes(ml) || CATEGORIES.has(jl)) return true;
  const cj = findTools(j)[0]?.canon, cm = findTools(m)[0]?.canon;
  // A name the vocabulary doesn't know but that is shaped like a product (PagerDuty, JMeter, RHEL, k8s 1.2): not yours.
  if (!cj) return !(/[a-z][A-Z]|^[A-Z]{2}[a-z]|^[A-Z0-9]{2,}$|\d/.test(j.replace(/\s+/g, '')));
  // Otherwise a plain word for what you show ("Observability", "tickets") passed above.
  // A product: only the same one by another name ("Amazon Web Services" for AWS), or a broader name it belongs to.
  return Boolean(cm && (cm === cj || (BROADER[cm] || []).includes(cj)));
}

const SECTION_RE = /^\s*(summary|profile|skills|technical skills|experience|work experience|professional experience|education|certifications|projects)\s*:?\s*$/i;
const PRIORITY = { skills: 0, 'technical skills': 0, summary: 1, profile: 1, experience: 2, 'work experience': 2, 'professional experience': 2, projects: 3 };
const rank = (sec) => PRIORITY[sec] ?? 9;

/** The key for one pairing: job wording | your wording, case-insensitive. */
export const pairKey = (job, mine) => `${String(job).trim().toLowerCase()}|${String(mine).trim().toLowerCase()}`;

/** 'approved', 'declined' (Never use) or 'pending' for one pairing. */
export function pairStatus(job, mine, approvals) {
  const k = pairKey(job, mine);
  if ((approvals.approved || []).some((p) => pairKey(p.job, p.resume) === k)) return 'approved';
  if ((approvals.declined || []).some((p) => pairKey(p.job, p.resume) === k)) return 'declined';
  return 'pending';
}

/** A base résumé's visible text, for reading pairings without making a copy. */
export function baseText(base) {
  const parts = partsOf(unzip(base));
  if (!parts['word/document.xml']) throw new Error('not a Word document (no word/document.xml)');
  return paragraphs(parts['word/document.xml'], parts['word/styles.xml']).map((p) => p.text).join('\n');
}

/**
 * The pairings one posting would use with this résumé text (its wording beside yours), each with
 * its status. Nothing is changed: this only reads, so pairings can be decided ahead of time.
 */
export function pairingsFor(text, jdText, approvals) {
  const an = analyze(jdText, text);
  return an.items.filter((it) => it.status !== 'matched' && it.status !== 'missing' && it.resumeForms?.length)
    .map((it) => { const jobSays = longest(it.jdForms), youSay = it.resumeForms[0]; return { term: it.term, jobSays, youSay, kind: it.status, status: pairStatus(jobSays, youSay, approvals) }; })
    .filter((p) => honestPair(p.jobSays, p.youSay));
}

/** What a pairing would write on this base, or null when tune() could not place it (it would need a hand edit). */
export function previewPair(base, jobSays, youSay) {
  const parts = partsOf(unzip(base));
  const res = applyOne(parts['word/document.xml'], parts['word/styles.xml'], jobSays, [youSay], new Set());
  return res ? res.after : null;
}

/** Body paragraphs tagged with the section they sit in (null before the first heading). */
function withSections(documentXml, stylesXml) {
  let sec = null;
  const out = [];
  paragraphs(documentXml, stylesXml).forEach((p, index) => {
    const m = p.text.match(SECTION_RE);
    if (m) { sec = m[1].toLowerCase(); return; }
    out.push({ sec, index, p });
  });
  return out;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const longest = (forms) => forms.reduce((a, b) => (b.length > a.length ? b : a));

/** Edit the first suitable run. Returns { xml, section, before, after } or null. */
function applyOne(xml, stylesXml, jobForm, mineForms, used) {
  const ordered = withSections(xml, stylesXml).sort((a, b) => rank(a.sec) - rank(b.sec) || a.index - b.index);
  for (const { sec, index, p } of ordered) {
    if (sec == null || sec === 'education') continue; // never the name/contact block or education
    if (rank(sec) >= 2 && jobForm === jobForm.toLowerCase()) continue; // plain words read badly inside a sentence; only tool names go in bullets
    for (const [ri, run] of p.runs.entries()) {
      if (run.hidden.length) continue; // visible text only
      for (const form of mineForms) {
        const m = wordPattern(form).exec(run.text);
        if (!m || used.has(`${index}|${ri}|${m[0].toLowerCase()}`)) continue;
        // Don't wrap something an earlier edit already wrapped.
        if (new RegExp(`\\(\\s*${escapeRe(m[0])}\\s*\\)`).test(run.text)) continue;
        const atStart = m.index === 0 || /[:.]$/.test(run.text.slice(0, m.index).trimEnd());
        const jf = atStart ? jobForm[0].toUpperCase() + jobForm.slice(1) : jobForm;
        const text = `${run.text.slice(0, m.index)}${jf} (${m[0]})${run.text.slice(m.index + m[0].length)}`;
        used.add(`${index}|${ri}|${m[0].toLowerCase()}`);
        const next = replaceRunText(xml, run, text);
        const after = paragraphs(next, stylesXml)[index].text;
        return { xml: next, section: sec, before: p.text, after };
      }
    }
  }
  return null;
}

/**
 * Whether one thing you said you have covers the job's own wording: the same words, or that wording
 * as a whole word inside it ("Experience with Terraform" covers "Terraform"). Only the job's wording
 * counts, never a taxonomy alias of it, so a claim can't add words you never wrote; short wordings
 * ("Go", "R") must match case too, so "go above and beyond" is not Go.
 */
export function claimCovers(claim, jobSays) {
  const c = String(claim).trim(), j = String(jobSays).trim();
  if (!c || !j) return false;
  if (c.toLowerCase() === j.toLowerCase()) return true;
  return wordPattern(j, j.length <= 3 ? '' : 'i').test(c);
}

/** Add a skill you said you have to the end of the first Skills line. Returns { xml, section, before, after } or null. */
function addToSkills(xml, stylesXml, jobSays) {
  for (const { sec, index, p } of withSections(xml, stylesXml)) {
    if (sec !== 'skills' && sec !== 'technical skills') continue;
    const runs = [...p.runs.entries()].filter(([, r]) => !r.hidden.length && r.text.trim());
    if (!runs.length) continue;
    const [, run] = runs[runs.length - 1];
    const m = /^(.*?)([\s.;]*)$/s.exec(run.text); // keep closing punctuation and spacing after the new skill
    const next = replaceRunText(xml, run, `${m[1]}, ${jobSays}${m[2]}`);
    return { xml: next, section: sec, before: p.text, after: paragraphs(next, stylesXml)[index].text };
  }
  return null;
}

const TOKEN = /[A-Za-z0-9/+#.-]+/g;
// Trailing "." or "-" is punctuation, not part of the word: "Jenkins." and "(Jenkins)." are the same Jenkins.
const words = (s) => (s.match(TOKEN) || []).map((w) => w.replace(/[.-]+$/, '')).filter(Boolean);
const counts = (s) => { const c = new Map(); for (const w of words(s)) c.set(w, (c.get(w) || 0) + 1); return c; };
/** Words that appear more often in b than in a. */
export function addedWords(a, b) {
  const ca = counts(a);
  return [...counts(b)].filter(([w, n]) => n > (ca.get(w) || 0)).map(([w]) => w);
}

/**
 * Tune one base résumé for one job.
 * @param {{ base: Buffer, jdText: string, approvals?: { approved: object[], declined: object[], claimed?: object[] }, pairs?: { job: string, resume: string }[], added?: string[] }} o
 *   pairs: the exact pairings to use (rebuilding a sent copy); the approvals are then ignored, and
 *   added names the exact claimed skills that copy added.
 * @returns {{ bytes: Buffer, report: object }}
 */
export function tune({ base, jdText, approvals = { approved: [], declined: [] }, pairs = null, added = null }) {
  const entries = unzip(base);
  const parts = partsOf(entries);
  const docXml = parts['word/document.xml'];
  if (!docXml) throw new Error('not a Word document (no word/document.xml)');
  const stylesXml = parts['word/styles.xml'];
  const baseText = paragraphs(docXml, stylesXml).map((p) => p.text).join('\n');
  const an = analyze(jdText, baseText);

  let xml = docXml;
  const used = new Set();
  const report = { applied: [], pending: [], declined: [], needsHandEdit: [], gaps: [], already: [] };
  const fixed = pairs ? { approved: pairs, declined: [] } : null;
  const claims = (approvals.claimed || []).map((c) => String(c.text || '')).filter((c) => c.trim());
  // A claim that names several of this job's gaps ("AWS, Azure or GCP") says you have one of them,
  // not all: it adds none, and each can be claimed on its own.
  const covering = (jobSays) => claims.filter((c) => claimCovers(c, jobSays));
  const asked = an.items.map((it) => longest(it.jdForms));
  const tooBroad = new Set(claims.filter((c) => asked.filter((j) => claimCovers(c, j)).length > 1));
  const toAdd = [];
  for (const it of an.items) {
    if (it.status === 'matched') { report.already.push(it.term); continue; }
    const jobSays = longest(it.jdForms);
    if (it.status === 'missing') {
      const by = fixed ? ((added || []).some((a) => a.toLowerCase() === jobSays.toLowerCase()) ? jobSays : null)
        : covering(jobSays).find((c) => !tooBroad.has(c)) || null;
      const gap = { term: it.term, importance: it.importance, jobSays };
      if (!by) {
        const broad = !fixed && covering(jobSays).find((c) => tooBroad.has(c));
        // Still a gap, so it can be claimed on its own; the note says why the line didn't add it.
        report.gaps.push(broad ? { ...gap, broad, why: `"${broad}" names several things this job asks for; claim each one you have` } : gap);
        continue;
      }
      toAdd.push({ ...gap, youSay: null, kind: 'claimed', claim: by });
      continue;
    }
    const rec = { term: it.term, importance: it.importance, jobSays, youSay: it.resumeForms[0], kind: it.status };
    // A different product is not your wording for it: it stays a gap, never wrapped (rebuilds keep what was sent).
    if (!fixed && !honestPair(jobSays, rec.youSay)) { report.gaps.push({ term: it.term, importance: it.importance, jobSays }); continue; }
    const st = fixed ? (pairStatus(jobSays, rec.youSay, fixed) === 'approved' ? 'approved' : 'declined') : pairStatus(jobSays, rec.youSay, approvals);
    if (st === 'pending') { report.pending.push(rec); continue; }
    if (st === 'declined') { if (!fixed) report.declined.push(rec); continue; }
    // Only the wording you approved is wrapped (the lab tried every form, so an approved Splunk pairing
    // could wrap Grafana and the record would say Splunk).
    const res = applyOne(xml, stylesXml, jobSays, [rec.youSay], used);
    if (!res) { report.needsHandEdit.push({ ...rec, why: 'your wording only appears inside a sentence, in a heading or split across formatting; edit by hand if it reads well' }); continue; }
    xml = res.xml;
    report.applied.push({ ...rec, section: res.section, before: res.before, after: res.after });
  }
  // Claimed skills last, so no pairing can wrap words that were only just added.
  for (const rec of toAdd) {
    const res = addToSkills(xml, stylesXml, rec.jobSays);
    if (!res) { report.needsHandEdit.push({ ...rec, why: 'you said you have it, but this résumé has no Skills line to add it to' }); continue; }
    xml = res.xml;
    report.applied.push({ ...rec, section: res.section, before: res.before, after: res.after });
  }

  const bytes = report.applied.length ? zip(entries.map((e) => (e.name === 'word/document.xml' ? { name: e.name, data: Buffer.from(xml, 'utf8') } : e))) : Buffer.from(base);
  report.checks = checkCopy(base, bytes, report.applied);
  return { bytes, report };
}

/**
 * shortcut: no page-count check (the lab rendered with LibreOffice; there is no renderer here), so a
 * long Skills line can push the copy onto a second page; add one if a base ever sits near a page end.
 * The safety check on a tuned copy against its base: nothing changed but the words of visible runs
 * (so no new hidden, white or tiny text, metadata, comments or parts), and no word appeared that the
 * applied pairings don't account for.
 */
export function checkCopy(baseBytes, copyBytes, applied) {
  const a = unzip(baseBytes), b = unzip(copyBytes);
  const problems = [];
  const names = (es) => es.map((e) => e.name).join('\n');
  if (names(a) !== names(b)) problems.push('the copy has different parts from the base');
  for (const e of b) {
    const o = a.find((x) => x.name === e.name);
    if (o && e.name !== 'word/document.xml' && !o.data.equals(e.data)) problems.push(`${e.name} changed`);
  }
  const pa = partsOf(a), pb = partsOf(b);
  const da = pa['word/document.xml'] || '', db = pb['word/document.xml'] || '';
  if (skeleton(da) !== skeleton(db)) problems.push('formatting or structure changed, not just words');
  const before = paragraphs(da, pa['word/styles.xml']), after = paragraphs(db, pb['word/styles.xml']);
  after.forEach((p, i) => p.runs.forEach((r, j) => {
    if (r.hidden.length && r.text !== before[i]?.runs[j]?.text) problems.push(`text changed in a ${r.hidden.join(', ')} run`);
  }));
  const allowed = new Set(applied.flatMap((x) => words(x.jobSays).map((w) => w.toLowerCase())));
  const unexpected = addedWords(before.map((p) => p.text).join('\n'), after.map((p) => p.text).join('\n')).filter((w) => !allowed.has(w.toLowerCase())).sort();
  return { ok: !problems.length && !unexpected.length, problems, unexpectedWords: unexpected };
}
