// Auto-apply M0.5 reality spike: the pure parts (tested in test/spike). THROWAWAY: this whole
// folder is deleted once the one-page result is written. See scripts/spike/README.md.
// Nothing here clicks Submit. Nothing here hides automation.

/** Hosts the plan never automates (LinkedIn Easy Apply, Indeed Apply: their terms ban it). */
export const NEVER = Object.freeze([/(^|\.)linkedin\.com$/i, /(^|\.)indeed\.com$/i]);

export const isLoopback = (host) => /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(String(host || '').replace(/:\d+$/, ''));

/**
 * Whether a posting URL may be opened. Real sites need `watching` (the user at the PC); LinkedIn and
 * Indeed never; only http(s).
 */
export function urlProblem(raw, { watching = false } = {}) {
  let u;
  try { u = new URL(raw); } catch { return `not a URL: ${raw}`; }
  if (!/^https?:$/.test(u.protocol)) return `only http(s) URLs: ${raw}`;
  if (NEVER.some((re) => re.test(u.hostname))) return `never automated (site terms ban it): ${u.hostname}`;
  if (!isLoopback(u.host) && !watching) return `${u.hostname} is a real site: run with --watching, with the user at the PC`;
  if (!isLoopback(u.host) && u.protocol !== 'https:') return `real sites over https only: ${raw}`;
  return null;
}

/** Which ATS a URL is on, and whether it is the vendor-hosted board or embedded on the employer's site. */
export function atsOf(raw) {
  let host = '';
  try { host = new URL(raw).hostname.toLowerCase(); } catch { return { ats: 'unknown', hosted: false }; }
  if (/(^|\.)greenhouse\.io$/.test(host)) return { ats: 'greenhouse', hosted: true };
  if (host === 'jobs.lever.co') return { ats: 'lever', hosted: true };
  if (host === 'jobs.ashbyhq.com') return { ats: 'ashby', hosted: true };
  try {
    const u = new URL(raw);
    if (u.searchParams.has('gh_jid')) return { ats: 'greenhouse', hosted: false };
    if (u.searchParams.has('ashby_jid')) return { ats: 'ashby', hosted: false };
    if (u.searchParams.has('lever-source') || u.searchParams.has('lever-origin')) return { ats: 'lever', hosted: false };
  } catch { /* checked above */ }
  return { ats: isLoopback(host) ? 'fixture' : 'unknown', hosted: false };
}

// Challenge widgets, by the URLs of the frames and scripts a page loads.
export const CHALLENGES = Object.freeze([
  { kind: 'recaptcha', re: /google\.com\/recaptcha|gstatic\.com\/recaptcha|recaptcha\.net/i },
  { kind: 'hcaptcha', re: /hcaptcha\.com/i },
  { kind: 'turnstile', re: /challenges\.cloudflare\.com/i },
  { kind: 'datadome', re: /datadome\.co|captcha-delivery\.com/i },
  { kind: 'arkose', re: /arkoselabs\.com|funcaptcha\.com/i },
  { kind: 'perimeterx', re: /px-cdn\.net|perimeterx\.net|px-captcha/i },
]);

/** Challenge kinds present among the given frame and script URLs, sorted and unique. */
export function challengesIn(urls) {
  const found = new Set();
  for (const u of urls || []) for (const c of CHALLENGES) if (c.re.test(String(u))) found.add(c.kind);
  return [...found].sort();
}

// A challenge the person must act on, as opposed to a widget merely loaded (invisible scoring).
const VISIBLE_CHALLENGE = /\b(i'?m not a robot|verify (that )?you are (a )?human|select all (the )?images|press and hold|complete the (security )?check)\b/i;
const EMAIL_CODE = /\b(verification code|one[- ]time (pass)?code|enter the (\d+[- ]digit )?code|we('ve| have)? (sent|emailed) (you )?a code|code (was )?sent to your email|check your email for a code)\b/i;
const CONFIRMED = /\b(thank you for (applying|your application|your interest)|application (has been |was )?(received|submitted)|we('ve| have) received your application|successfully (applied|submitted))\b/i;
const BLOCKED = /\b(access denied|request blocked|you have been blocked|unusual traffic|too many requests)\b/i;

/** Lines of the page that were not there before (the job description and form labels drop out). */
export function newText(text, baseline = '') {
  if (!baseline) return String(text || '');
  const seen = new Set(String(baseline).split(/\r?\n/).map((l) => l.trim()));
  return String(text || '').split(/\r?\n/).filter((l) => l.trim() && !seen.has(l.trim())).join('\n');
}

/**
 * What a page shows, in the plan's post-click terms (C4 step 7). One answer.
 * Text is only trusted where it can't be the posting itself: lines that appeared since
 * `baseline` (the text at load), or, with no baseline, a page with no form on it. A Greenhouse
 * page shows the job description beside the form, and a QA posting may well say "429 Too Many
 * Requests" or "Thank you for your interest".
 */
export function classifyPage({ text = '', baseline = '', url = '', startUrl = '', invalid = 0, challengeVisible = false, status = 200, formPresent = false } = {}) {
  const t = baseline ? newText(text, baseline) : (formPresent ? '' : String(text));
  const moved = Boolean(startUrl) && url !== startUrl;
  if (status === 403 || status === 429 || (!formPresent && BLOCKED.test(t))) return 'blocked';
  if (challengeVisible || VISIBLE_CHALLENGE.test(t)) return 'human_step_captcha';
  if (EMAIL_CODE.test(t)) return 'human_step_email_code';
  if ((CONFIRMED.test(t) && (moved || !formPresent)) || (moved && /\/(confirmation|thank[-_]?you|thanks|submitted)\b/i.test(url))) return 'submitted_page';
  if (invalid > 0) return 'rejected_validation';
  return 'form';
}

// Profile keys the spike fills, by label. Everything else is left for the user to fill by hand.
export const FIELD_RULES = Object.freeze([
  { key: 'firstName', re: /^(legal )?first name|^given name|^preferred first name/i },
  { key: 'lastName', re: /^(legal )?last name|^surname|^family name/i },
  { key: 'fullName', re: /^(full )?name\b(?!.*(company|employer|school|reference|contact|emergency|manager|supervisor))/i },
  { key: 'email', re: /^e-?mail( address)?$/i },
  { key: 'phone', re: /^(phone|mobile|cell)( (phone|number))?$/i },
  { key: 'linkedin', re: /^linkedin( profile| url| profile url)?$/i },
  { key: 'location', re: /^(current )?(location|city)\b/i },
]);

/** The profile key a field label fills, or null. Sensitive labels never fill (plan F4). */
export function keyForLabel(label) {
  const l = String(label || '').replace(/\s+/g, ' ').replace(/[*:]+/g, '').trim();
  if (!l || SENSITIVE.test(l)) return null;
  return FIELD_RULES.find((r) => r.re.test(l))?.key || null;
}

export const SENSITIVE = /\b(ssn|social security|date of birth|birth ?date|driver'?s licen[cs]e|passport|bank|routing|account number|mother'?s maiden|password)\b/i;

/**
 * Requests of interest seen during the fill: anything that is not a GET of the page's own
 * resources. Uploads on selection show up here (plan C4 note). Query strings are dropped so no
 * personal data lands in the record.
 */
export function backgroundPost({ method, url, resourceType }) {
  if (!method || method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  return { method, host: u.host, path: u.pathname, type: resourceType || '' };
}

/**
 * What the request guard does with one request. Phases:
 *   filling  the script is filling: any form POST navigation (a document request that is not a
 *            GET) is aborted, so a page that submits itself on a change or a file choice cannot;
 *            fetch/XHR posts still go through, or the résumé upload could not be observed.
 *   armed    fill mode, fill done: every request that could send something is aborted.
 *   human    hand-submit mode, after the prompt: the user presses Submit, so nothing is blocked.
 * Clearlist's own port (4318) is never reachable, on any host name (x.localhost, [::1], 0.0.0.0).
 */
export function guardDecision({ phase = 'filling', method = 'GET', url = '', resourceType = '' } = {}) {
  let u;
  try { u = new URL(url); } catch { return 'abort'; }
  if (u.port === '4318') return 'abort';
  const sending = !['GET', 'HEAD', 'OPTIONS'].includes(String(method).toUpperCase());
  if (!sending || phase === 'human') return 'continue';
  if (phase === 'armed') return 'abort';
  return resourceType === 'document' ? 'abort' : 'continue';
}

/** A URL fit to keep in a record: no query or fragment, except the ATS job id parameters. */
export function recordUrl(raw) {
  try {
    const u = new URL(raw);
    const keep = new URLSearchParams();
    for (const k of ['gh_jid', 'ashby_jid']) if (u.searchParams.has(k)) keep.set(k, u.searchParams.get(k));
    u.search = keep.toString();
    u.hash = '';
    return u.toString();
  } catch { return '?'; }
}

/** An error message with any URL query strings removed. */
export const scrubError = (msg) => String(msg || '').split('\n')[0].replace(/\?[^\s'"]*/g, '?…').slice(0, 300);

/** Whether a background request looks like the résumé going up. */
export const looksLikeUpload = (p, { sawFileChosen = false } = {}) => Boolean(p) && (sawFileChosen && /upload|attach|resume|file|s3|blob|storage/i.test(`${p.host}${p.path}`));

/**
 * Decision 5's go/no-go from the spike results. Fills count when they reached the point before
 * Submit; "unchallenged" means no visible challenge or emailed-code prompt during the fill.
 */
export function goNoGo(results) {
  // A posting the script itself failed on says nothing about the site: shown apart, not counted.
  const errors = results.filter((r) => r.outcome === 'error').length;
  const fills = results.filter((r) => r.mode === 'fill' && r.outcome !== 'error');
  const withWidgets = fills.filter((r) => (r.widgetsOnLoad || []).length).length;
  const unchallenged = fills.filter((r) => r.reachedSubmit && !r.challengeDuringFill).length;
  const share = fills.length ? unchallenged / fills.length : 0;
  const hand = results.filter((r) => r.mode === 'hand-submit' && r.submitted);
  const missingEmail = hand.filter((r) => r.confirmationEmail === false).length;
  const unknownEmail = hand.filter((r) => r.confirmationEmail == null).length;
  const gh = hand.filter((r) => r.ats === 'greenhouse');
  const ghCodes = gh.filter((r) => r.outcome === 'human_step_email_code' || r.emailCodePrompt).length;
  let verdict;
  if (!fills.length) verdict = 'no data';
  else if (share < 0.2 || missingEmail > 0) verdict = 'no-go';
  else if (share < 0.5 || (gh.length && ghCodes > gh.length / 2)) verdict = 'partial';
  else if (unknownEmail > 0 || !hand.length) verdict = 'go, pending confirmation emails';
  else verdict = 'go';
  return { errors, withWidgets, fills: fills.length, unchallenged, share, handSubmitted: hand.length, missingEmail, unknownEmail, greenhouseCodes: ghCodes, greenhouseHand: gh.length, verdict };
}

const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** The one-page result as Markdown. */
export function renderResults(results, { date = '' } = {}) {
  const g = goNoGo(results);
  const L = [`# Auto-apply M0.5 spike results${date ? `, ${date}` : ''}`, ''];
  L.push(`**Verdict (decision 5): ${g.verdict}.** ${g.unchallenged} of ${g.fills} fills reached Submit with no visible challenge (${Math.round(g.share * 100)}%). Hand-submitted: ${g.handSubmitted}; confirmation email missing for ${g.missingEmail}, not yet recorded for ${g.unknownEmail}. Greenhouse emailed-code prompts: ${g.greenhouseCodes} of ${g.greenhouseHand} hand submits. Script errors, not counted: ${g.errors}.`, '');
  L.push(`Caution: fill mode never presses Submit, and most of these forms score or challenge at Submit (invisible reCAPTCHA, Turnstile). So "unchallenged" here leaves out submit-time challenges; the hand-submitted postings show those. ${g.withWidgets} of ${g.fills} fills loaded a challenge widget.`, '');
  L.push('| # | ATS | Board | Mode | Widgets on load | Challenge in fill | Résumé uploaded on choose | Other background posts | Outcome | Email code | Confirmation email |');
  L.push('|---:|---|---|---|---|---|---|---:|---|---|---|');
  results.forEach((r, i) => {
    L.push(`| ${i + 1} | ${cell(r.ats)} | ${r.hosted ? 'vendor-hosted' : 'embedded'} | ${cell(r.mode)} | ${cell((r.widgetsOnLoad || []).join(', ') || 'none')} | ${r.challengeDuringFill ? 'yes' : 'no'} | ${r.uploadOnChoose == null ? '?' : r.uploadOnChoose ? 'yes' : 'no'} | ${(r.backgroundPosts || []).length} | ${cell(r.outcome)} | ${r.emailCodePrompt ? 'yes' : 'no'} | ${r.confirmationEmail == null ? '–' : r.confirmationEmail ? 'yes' : 'no'} |`);
  });
  L.push('', 'Per posting, the folder beside this file holds the screenshots and `result.json` (requests are recorded by host and path only).', '');
  return L.join('\n');
}
