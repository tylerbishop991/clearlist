// Auto-apply M0.5 reality spike: the pure parts (tested in test/spike). THROWAWAY: this whole
// folder is deleted once the one-page result is written. See scripts/spike/README.md.
// Nothing here clicks Submit. Nothing here hides automation.

/** Hosts the plan never automates (LinkedIn Easy Apply, Indeed Apply: their terms ban it). */
export const NEVER = Object.freeze([/(^|\.)linkedin\.com$/i, /(^|\.)indeed\.com$/i]);

export const isLoopback = (host) => /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(String(host || '').replace(/:\d+$/, ''));

/**
 * Whether a posting URL may be opened. Real sites need `watching` (Tyler at the PC); LinkedIn and
 * Indeed never; only http(s).
 */
export function urlProblem(raw, { watching = false } = {}) {
  let u;
  try { u = new URL(raw); } catch { return `not a URL: ${raw}`; }
  if (!/^https?:$/.test(u.protocol)) return `only http(s) URLs: ${raw}`;
  if (NEVER.some((re) => re.test(u.hostname))) return `never automated (site terms ban it): ${u.hostname}`;
  if (!isLoopback(u.host) && !watching) return `${u.hostname} is a real site: run with --watching, with Tyler at the PC`;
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
const EMAIL_CODE = /\b(verification code|security code|one[- ]time (pass)?code|enter the (\d+[- ]digit )?code|we('ve| have)? (sent|emailed) (you )?a code|code (was )?sent to your email|check your email for a code)\b/i;
const CONFIRMED = /\b(thank you for (applying|your application|your interest)|application (has been |was )?(received|submitted)|we('ve| have) received your application|successfully (applied|submitted))\b/i;
const BLOCKED = /\b(access denied|request blocked|you have been blocked|unusual traffic|too many requests)\b/i;

/**
 * What a page shows, in the plan's post-click terms (C4 step 7), from its text, URL, how many
 * fields are marked invalid and whether a visible challenge frame is up. One answer.
 */
export function classifyPage({ text = '', url = '', invalid = 0, challengeVisible = false, status = 200 } = {}) {
  const t = String(text);
  if (status === 403 || status === 429 || BLOCKED.test(t)) return 'blocked';
  if (challengeVisible || VISIBLE_CHALLENGE.test(t)) return 'human_step_captcha';
  if (EMAIL_CODE.test(t)) return 'human_step_email_code';
  if (CONFIRMED.test(t) || /\/(confirmation|thank[-_]?you|thanks|submitted)\b/i.test(url)) return 'submitted_page';
  if (invalid > 0) return 'rejected_validation';
  return 'form';
}

// Profile keys the spike fills, by label. Everything else is left for Tyler to fill by hand.
export const FIELD_RULES = Object.freeze([
  { key: 'firstName', re: /^(legal )?first name|^given name|^preferred first name/i },
  { key: 'lastName', re: /^(legal )?last name|^surname|^family name/i },
  { key: 'fullName', re: /^(full )?name\b(?!.*(company|employer|school|reference))/i },
  { key: 'email', re: /^e-?mail( address)?\b/i },
  { key: 'phone', re: /^(phone|mobile|cell)( number)?\b/i },
  { key: 'linkedin', re: /linkedin/i },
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

const CLEARLIST = /^(127\.0\.0\.1|localhost):4318$/i;

/**
 * What the request guard does with one request. Clearlist's own page is never reachable from the
 * spike browser (plan C2). Once the fill is over in "fill" mode the guard is armed: every request
 * that could send something (anything but GET/HEAD/OPTIONS) is aborted, so nothing can be
 * submitted even by a stray click or an autosave.
 */
export function guardDecision({ armed = false, method = 'GET', url = '' } = {}) {
  let host = '';
  try { host = new URL(url).host; } catch { return 'abort'; }
  if (CLEARLIST.test(host)) return 'abort';
  if (armed && !['GET', 'HEAD', 'OPTIONS'].includes(String(method).toUpperCase())) return 'abort';
  return 'continue';
}

/** Whether a background request looks like the résumé going up. */
export const looksLikeUpload = (p, { sawFileChosen = false } = {}) => Boolean(p) && (sawFileChosen && /upload|attach|resume|file|s3|blob|storage/i.test(`${p.host}${p.path}`));

/**
 * Decision 5's go/no-go from the spike results. Fills count when they reached the point before
 * Submit; "unchallenged" means no visible challenge or emailed-code prompt during the fill.
 */
export function goNoGo(results) {
  const fills = results.filter((r) => r.mode === 'fill' && r.reachedSubmit !== undefined);
  const unchallenged = fills.filter((r) => r.reachedSubmit && !r.challengeDuringFill).length;
  const share = fills.length ? unchallenged / fills.length : 0;
  const hand = results.filter((r) => r.mode === 'hand-submit');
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
  return { fills: fills.length, unchallenged, share, handSubmitted: hand.length, missingEmail, unknownEmail, greenhouseCodes: ghCodes, greenhouseHand: gh.length, verdict };
}

const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** The one-page result as Markdown. */
export function renderResults(results, { date = '' } = {}) {
  const g = goNoGo(results);
  const L = [`# Auto-apply M0.5 spike results${date ? `, ${date}` : ''}`, ''];
  L.push(`**Verdict (decision 5): ${g.verdict}.** ${g.unchallenged} of ${g.fills} fills reached Submit with no visible challenge (${Math.round(g.share * 100)}%). Hand-submitted: ${g.handSubmitted}; confirmation email missing for ${g.missingEmail}, not yet recorded for ${g.unknownEmail}. Greenhouse emailed-code prompts: ${g.greenhouseCodes} of ${g.greenhouseHand} hand submits.`, '');
  L.push('| # | ATS | Board | Mode | Widgets on load | Challenge in fill | Résumé uploaded on choose | Other background posts | Outcome | Email code | Confirmation email |');
  L.push('|---:|---|---|---|---|---|---|---:|---|---|---|');
  results.forEach((r, i) => {
    L.push(`| ${i + 1} | ${cell(r.ats)} | ${r.hosted ? 'vendor-hosted' : 'embedded'} | ${cell(r.mode)} | ${cell((r.widgetsOnLoad || []).join(', ') || 'none')} | ${r.challengeDuringFill ? 'yes' : 'no'} | ${r.uploadOnChoose == null ? '?' : r.uploadOnChoose ? 'yes' : 'no'} | ${(r.backgroundPosts || []).length} | ${cell(r.outcome)} | ${r.emailCodePrompt ? 'yes' : 'no'} | ${r.confirmationEmail == null ? '–' : r.confirmationEmail ? 'yes' : 'no'} |`);
  });
  L.push('', 'Per posting, the folder beside this file holds the screenshots and `result.json` (requests are recorded by host and path only).', '');
  return L.join('\n');
}
