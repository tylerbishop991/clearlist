// Question normalising (auto-apply plan F2 step 1): lowercase, no punctuation, and the employer's
// name replaced by a token, so one confirmed map covers the same question at every employer.
// "Have you ever worked for Acme?" and "Have you ever worked for Globex?" both become
// "have you ever worked for {employer}".

export const EMPLOYER_TOKEN = '{employer}';
const MARK = '\u0001';
const SUFFIX = /[\s,]+(inc|llc|ltd|limited|corp|corporation|co|company|plc|gmbh|group|holdings|technologies|labs)\.?$/i;
const COMMON = new Set(['the', 'a', 'an', 'fortune', 'global', 'first', 'general', 'united', 'national', 'american', 'international', 'digital', 'data', 'cloud', 'one', 'open', 'smart', 'scale', 'square', 'block', 'apple', 'target', 'current', 'public', 'social', 'health', 'tech', 'labs', 'group', 'company', 'business', 'service', 'services', 'support', 'solutions', 'systems', 'network', 'security']);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The names an employer goes by in a question: as given, and without a legal suffix. */
export function employerAliases(company) {
  const name = String(company || '').replace(/\s+/g, ' ').trim();
  if (name.length < 2) return [];
  const out = new Set([name]);
  let short = name;
  while (SUFFIX.test(short)) short = short.replace(SUFFIX, '').trim();
  // A one-word remainder that is an ordinary word ("The Co" -> "The", "Fortune Labs" -> "Fortune")
  // would turn plain text into the employer token, so it is not used.
  if (short.length >= 2 && short !== name && !(short.split(' ').length === 1 && COMMON.has(short.toLowerCase()))) out.add(short);
  return [...out].sort((a, b) => b.length - a.length);
}

/**
 * Normalise a question label. `employerNames` are matched case-sensitively as whole words
 * (possessive allowed), longest first, before lowercasing, so a company called "Scale" does not
 * swallow "at scale". Returns { text, hasEmployer }.
 */
export function normalizeQuestion(label, employerNames = []) {
  // A saved question may already hold the token; keep it as the token.
  let s = String(label ?? '').normalize('NFKC').split(EMPLOYER_TOKEN).join(MARK);
  let hasEmployer = s.includes(MARK);
  const names = [...new Set(employerNames.flatMap(employerAliases))].sort((a, b) => b.length - a.length);
  for (const name of names) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(name)}(?:['’]s)?(?![\\p{L}\\p{N}])`, 'gu');
    if (re.test(s)) { hasEmployer = true; s = s.replace(re, MARK); }
  }
  const text = s.toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/'s\b/g, 's')
    .replace(/[^\p{L}\p{N}\u0001]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(MARK).join(EMPLOYER_TOKEN);
  return { text, hasEmployer };
}
