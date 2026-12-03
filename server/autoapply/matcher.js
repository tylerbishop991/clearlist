// Question matcher, rules only (auto-apply plan F2). A form field becomes a target: what answers
// it. In order:
//  1. sensitive (F4): never filled, whatever any map says;
//  2. profile: a standard ATS field id (first_name, email, resume...), the only label-free match;
//  3. exact: a confirmed map from the normalised text (employer replaced by a token);
//  4. rule: the patterns below, shown as "matched by rule" until confirmed;
//  5. none.
// Only profile and exact matches count for autopilot (condition 3). Rules are deliberately
// narrow: a negated, compound or other-country question returns none rather than risk a wrong
// yes/no, because a bank answer's Yes always means true.
import { findSkills } from '../matching/skills.js';
import { normalizeQuestion, EMPLOYER_TOKEN } from './normalize.js';
import { BANK_KEYS } from './bank-keys.js';

export const SENSITIVE = Object.freeze([
  ['ssn', /\b(social security|ssn|s s n|social insurance|sin|national (id|identification|insurance)|government (issued )?id|tax (id|identification)|tin|itin|aadhaa?r|pan (number|card))\b|\blast 4 (digits )?of (your )?social\b|\bsocial$/],
  ['dob', /\b(date of birth|birth ?date|birthday|dob|d o b|year of birth|month and day of birth)\b/],
  ['drivers_license', /\bdrivers? licen[cs]e (number|no|id|state and number)\b|\blicen[cs]e number\b/],
  ['passport', /\bpassport (number|no|id)\b|^passport$/],
  ['bank', /\b(bank account|routing|account number|iban|direct deposit)\b/],
  ['maiden_name', /\bmaiden name\b/],
]);

/** Standard ATS field ids that map straight to profile values (condition 3, "profile field"). */
const PROFILE_IDS = Object.freeze({
  first_name: 'profile:first_name',
  last_name: 'profile:last_name',
  email: 'profile:email',
  phone: 'profile:phone',
  resume: 'profile:resume',
  cover_letter: 'profile:cover_letter',
});

const E = EMPLOYER_TOKEN.replace(/[{}]/g, '\\$&');
const US = '(the )?(united states|us|u s|usa|u s a)';
// Another country, or "the country where this role is based": a US bank answer cannot answer it.
const OTHER_COUNTRY = /\b(canada|uk|united kingdom|turkey|india|europe|eu|germany|australia|mexico|brazil|ireland|israel|noida|bangalore|country of residence|country (where|to which|in which|of|you)|where (this|the) (role|job|position))\b/;
// Negated or adverse wording flips what Yes means; rules never answer it.
const NEGATED = /\b(not|never|no longer|cannot|can t|don t|doesn t|won t|isn t|aren t|failed|refused|violated|revoked|denied|terminated)\b/;
// Employer questions about someone else, a time window, another company or a relationship.
const NOT_SELF_PAST = /\b(currently employed|anyone|household|know|in the (last|past) \d+|competitors?|clients?|customers?|partners?|vendors?|suppliers?|applied|left within|acquired|subsequently)\b/;
const otherCompanyAfter = (t) => {
  const rest = t.split(EMPLOYER_TOKEN).slice(1).join(' ');
  return /\bor\b/.test(rest) && !/\bor (any|one) of (its|it s|their)\b/.test(rest) && !/\bor any \{?employer\}? (subsidiaries|affiliates)\b/.test(rest);
};

// A follow-up ("If yes, please list them") or a two-part question is never a yes/no bank answer.
const FOLLOWUP = /^if |\bif so\b|\bif yes\b|\bplease (list|specify|explain|share|enter|describe|provide)\b|\bor (willing|open|able)\b|\bbased in\b/;
const yesNoGuarded = (target) => /^(bank:|list:|how_did_you_hear$)/.test(target) && target !== 'bank:location';
const YES_NO = (target) => /^(bank:(work_authorized_us|needs_sponsorship_now_or_future|willing_to_relocate|over_18|background_check_ok|drug_test_ok|non_compete)|list:)/.test(target);

/** [target, test(text, field)] in order; the first that holds wins. */
const RULES = [
  ['eeo', (t) => /\b(gender|race|ethnicity|hispanic|latino|veteran|disability|disabled|pronouns|sexual orientation|transgender|equal (employment )?opportunity|voluntary self identification)\b/.test(t)],
  ['how_did_you_hear', (t) => !/\b(familiar|referr)/.test(t) && /\bhow did you (first )?(hear|find|learn) (about|of)\b|\bwhere did you (hear|find|see)\b/.test(t)],
  ['list:employers_worked_for', (t) => /^(have you|are you) (ever |previously )?(been )?(worked|employed) (for|by|with) (us|our company)( before)?$/.test(t)],
  ['list:employers_worked_for', (t, f, x) => x.hasEmployer && !/\b(relatives?|family|related|referr\w*|licen[cs]es?|if employed)\b/.test(t)
    && !NOT_SELF_PAST.test(t) && !otherCompanyAfter(t) && /^(have you|has you|did you|were you|are you|do you currently or have you)\b/.test(t)
    && (new RegExp(`\\b(worked|been employed|employed) (for|by|at) (or [a-z ]+ )?${E}`).test(t)
      || new RegExp(`\\b(current|former|previous|past) (or (current|former|previous|past) )?${E} (employee|contractor|intern)`).test(t))],
  ['list:relatives_at', (t, f, x) => x.hasEmployer && !/\b(close personal relationship|friend|business|financial|customers?|clients?|partners?|vendors?)\b/.test(t) && !otherCompanyAfter(t)
    && new RegExp(`\\b(relatives?|family members?|related to)\\b.*${E}`).test(t)],
  ['attest:privacy_ack', (t) => /^(\S+ )?(candidate |applicant )?privacy (policy|notice|acknowledgement|acknowledgment)$/.test(t)],
  ['attest:privacy_ack', (t) =>/\bprivacy (policy|notice|statement)\b/.test(t) && /\b(acknowledge|read|understand|confirm|receipt|reviewed)\b/.test(t) && !/\barbitration|terms of (use|service)|consent to\b/.test(t)],
  ['attest:truthfulness', (t) => /\b(true|accurate|truthful|complete and correct)\b/.test(t) && /\b(information|application|statements|answers)\b/.test(t)
    && /\b(certify|understand|acknowledge|attest|affirm|confirm)\b/.test(t) && !/\barbitration|privacy\b/.test(t)],
  ['attest:other', (t) => !/^which of the following\b/.test(t) && /\b(arbitration|i agree|i acknowledge|i consent|consent to|by checking|by providing|signature|electronically sign|terms of (use|service)|ai (tools|usage))\b/.test(t)],
  ['bank:over_18', (t) => /\b(at least|over|older than) 18\b|\b18 or older\b|\b18 (years|yrs) (of age|old) or older\b/.test(t)],
  ['bank:needs_sponsorship_now_or_future', (t) => /\bsponsor/.test(t) && /\b(require|need|will you|do you)\b/.test(t)
    && !OTHER_COUNTRY.test(t) && !/\b(without|unrestricted|not eligible|unable to provide|opt|f 1|stem)\b/.test(t)
    && !/\bauthori[sz]ed to work\b/.test(t)],
  ['bank:work_authorized_us', (t) => new RegExp(`\\b(legally )?(authori[sz]ed|eligible|legal right|lawful authori[sz]ation|authori[sz]ation) to (lawfully )?work (lawfully )?in ${US}\\b`).test(t)
    && !/\bsponsor|without\b/.test(t) && !OTHER_COUNTRY.test(t)],
  ['salary', (t) => !/\b(eur|euros?|gbp|pounds?|inr|rupees?|lakhs?|cad|aud|sgd|chf|pln)\b|[€£₹]/.test(t) && /\b(salary|compensation|pay) (expectations?|requirements?|range)\b|\bdesired (base )?(salary|pay|compensation)\b|\bminimum (annual )?(gross )?(base )?salary\b|\bexpected (salary|compensation)\b/.test(t)
    && !/\b(monthly|hourly|per hour|ctc|current)\b/.test(t)],
  ['bank:earliest_start', (t) => /\b(when can you start|earliest (possible )?start|available start date|when are you available to start)\b/.test(t)],
  ['bank:willing_to_relocate', (t) => /\b(willing|open) to relocat/.test(t) && !/\brelocat\w* to (?!the (location|area|city) (this|of|where))/.test(t)],
  ['bank:non_compete', (t) => /\bnon ?compete\b|\brestrictive covenants?\b/.test(t)],
  ['bank:background_check_ok', (t) => /\bbackground (check|screening|investigation)\b/.test(t) && /\b(willing|consent|agree|able|comfortable|submit|undergo)\b/.test(t) && !/\bclearance\b/.test(t)],
  ['bank:drug_test_ok', (t) => /\bdrug (test|screen)/.test(t)],
  ['bank:security_clearance', (t) => /\b(active|current) (security )?clearance\b|\bsecurity clearance\b/.test(t) && !/\b(obtain|eligible|able to get)\b/.test(t)],
  ['bank:travel_percent_ok', (t) => /\btravel\b/.test(t) && /\b(percent|percentage|how much)\b/.test(t)],
  ['bank:education_highest', (t) => /\bhighest (level of )?(completed )?(education|degree)\b/.test(t)],
  ['bank:certifications', (t) => /\bwhat (professional )?certifications\b|\bcertifications (do you )?(currently )?hold\b/.test(t)],
  ['bank:location', (t, f) => (f.type === 'text' || f.type === 'typeahead')
    && /^(location|current location|city|where are you (currently )?located|what is your (current )?location|what city and state do you (currently )?(live|reside) in( the us)?|where do you (currently )?(live|reside))$/.test(t)],
  ['profile:linkedin', (t, f) => f.type === 'text' && /\blinkedin\b/.test(t) && !/^do you\b/.test(t)],
  ['profile:website', (t, f) => f.type === 'text' && /^(website|portfolio|personal website|github( profile)?( url)?|portfolio url)$/.test(t)],
  ['profile:preferred_first_name', (t, f) => f.type === 'text' && /^(preferred (first )?name|what is your preferred name)$/.test(t)],
];

/**
 * Years in one plainly named skill: "How many years of SQL experience do you have?". A narrower
 * ask ("Azure Virtual Desktop administration", "Windows server setup") is not the broad skill's
 * years, so only a short skill phrase of up to three words counts.
 */
function yearsTarget(t) {
  const m = /^how many years of (?:professional )?(?:experience (?:do you have )?(?:with|in|using) )?(.+?)(?: experience)?(?: do you have)?$/.exec(t);
  if (!m || m[1].split(' ').length > 3 || /^experience\b/.test(m[1])) return null;
  const ids = findSkills(m[1]);
  return ids.length === 1 ? `years:${ids[0]}` : null;
}

/** The sensitive kind a label names, or null. Checked on the raw text, not a map. */
export function sensitiveKind(label) {
  // "#" means number ("Driver's License #"); dotted initials ("D.O.B.") normalise to "d o b".
  const t = normalizeQuestion(String(label ?? '').replace(/#/g, ' number ')).text;
  for (const [kind, re] of SENSITIVE) if (re.test(t)) return kind;
  return null;
}

/**
 * Match one form field.
 * @param {{ id?: string, label: string, type: string, required?: boolean, options?: string[] }} field
 * @param {{ employer?: string, exactMaps?: object, freeText?: object }} ctx
 *   exactMaps: { [normalisedText]: { target, employer? } } (confirmed; M6 stores them).
 *   freeText: the answer bank's free-text entries, matched by their normalised question.
 * @returns {{ source: 'sensitive'|'profile'|'exact'|'rule'|'none', target: string|null, text: string }}
 */
export function matchQuestion(field, { employer = '', exactMaps = {}, freeText = {} } = {}) {
  const norm = normalizeQuestion(field.label, employer ? [employer] : []);
  const { text } = norm;
  const kind = sensitiveKind(field.label);
  if (kind) return { source: 'sensitive', target: `sensitive:${kind}`, text };
  if (field.id && Object.hasOwn(PROFILE_IDS, field.id)) return { source: 'profile', target: PROFILE_IDS[field.id], text };
  if (Object.hasOwn(exactMaps, text)) {
    const m = exactMaps[text];
    if (m && typeof m.target === 'string' && (!m.employer || m.employer === employer)) return { source: 'exact', target: m.target, text };
  }
  for (const [id, e] of Object.entries(freeText)) {
    if (normalizeQuestion(e.question, employer ? [employer] : []).text === text) return { source: 'exact', target: `freetext:${id}`, text };
  }
  const followUp = FOLLOWUP.test(text);
  const negated = NEGATED.test(text);
  for (const [target, test] of RULES) {
    if ((followUp || negated) && yesNoGuarded(target)) continue;
    // A checkbox's meaning depends on its wording; a yes/no key reaches one only by a confirmed map.
    if (field.type === 'checkbox' && YES_NO(target)) continue;
    if (test(text, field, norm)) return { source: 'rule', target, text };
  }
  const years = negated || followUp ? null : yearsTarget(text);
  if (years) return { source: 'rule', target: years, text };
  return { source: 'none', target: null, text };
}

/** Whether a match may be used under standing consent without a confirmation (condition 3). */
export const autopilotEligible = (m) => m.source === 'profile' || m.source === 'exact';

/** The bank key a target names, or null. */
export function bankKeyOf(target) {
  if (typeof target !== 'string' || !target.startsWith('bank:')) return null;
  const key = target.slice(5);
  return Object.hasOwn(BANK_KEYS, key) ? key : null;
}
