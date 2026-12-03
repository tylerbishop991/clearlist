// Answering one matched field from the answer bank (auto-apply plan F1, F2, F4; section E
// conditions 3, 4, 6, 7, 8). Pure. Every answer is the truthful bank value: a knockout is
// recorded and the job skipped, never avoided by changing an answer. Options are picked
// deterministically; when no option clearly fits, the field needs an answer.
//
// Statuses: answered | blank (optional, left empty) | needs_answer | needs_approval |
//           skipped_knockout | human_finish_sensitive
import { answerFor, howDidYouHear, onList, salaryNumber, yearsFor } from './answer-bank.js';
import { BANK_KEYS, formsFor } from './bank-keys.js';
import { bankKeyOf } from './matcher.js';
import { normalizeQuestion } from './normalize.js';

const CHOICE = new Set(['select', 'multiselect', 'radio', 'typeahead']);
const DECLINE = /\b(decline|don ?t wish|do not wish|prefer not|not to (answer|disclose|say|self identify)|choose not|wish not)\b/;
const ACK = /^(yes|i acknowledge|acknowledged|i agree|agree|i confirm|confirmed|i have read|i understand)\b/;

const n = (s) => normalizeQuestion(s).text;

/**
 * The one option that fits, or null. Tries each form in order: an option equal to it, then the
 * single option that starts with it ("Yes, I am authorized..."). Two candidates give null.
 */
export function pickOption(options = [], forms = []) {
  const opts = options.map((o) => ({ o, t: n(o) }));
  for (const f of forms) {
    const ft = n(f);
    if (!ft) continue;
    const exact = opts.filter((x) => x.t === ft);
    if (exact.length === 1) return exact[0].o;
    if (exact.length > 1) return null;
    const starts = opts.filter((x) => x.t.startsWith(`${ft} `));
    if (starts.length === 1) return starts[0].o;
    if (starts.length > 1) return null;
  }
  return null;
}

/** The range option ("$70,000 - $85,000", "3-5 years", "5+", "Less than 3") holding `num`, or null. */
export function pickRange(options = [], num) {
  const hits = [];
  for (const o of options) {
    const parts = [...String(o).replace(/(\d),(\d{3})/g, '$1$2').matchAll(/(\d+(?:\.\d+)?)\s*(k|m|mm|million)?\b/gi)]
      .map((m) => ({ v: Number(m[1]), mult: !m[2] ? 1 : /^k$/i.test(m[2]) ? 1000 : 1e6 }));
    if (!parts.length) continue;
    // "$80-100K": the K on the high end applies to the bare low end too.
    if (parts.length >= 2 && parts[0].mult === 1 && parts[1].mult > 1 && parts[0].v < parts[1].v) parts[0].mult = parts[1].mult;
    const nums = parts.map((p) => p.v * p.mult);
    const t = n(o);
    const low = String(o).toLowerCase();
    let lo; let hi;
    if (/\b(less than|under|below|up to)\b/.test(t)) { lo = -Infinity; hi = nums[0] - (/\bup to\b/.test(t) ? 0 : 1e-9); }
    else if (/\+|\b(or more|and above|plus)\b/.test(low)) { lo = nums[0]; hi = Infinity; }
    else if (/\b(over|more than|above|greater than)\b/.test(t)) { lo = nums[0] + 1e-9; hi = Infinity; }
    else if (nums.length >= 2) { [lo, hi] = [nums[0], nums[1]]; }
    else { lo = nums[0]; hi = nums[0]; }
    if (num >= lo && num <= hi) hits.push(o);
  }
  return hits.length === 1 ? hits[0] : null;
}

/** Whether a knockout's condition holds for a job: true, false, or null (unknown). */
export function whenHolds(when, job = {}) {
  if (when === undefined) return true;
  if (when === 'onsite_outside_dfw') {
    if (['dfw', 'remote_us', 'remote_other'].includes(job.locationClass)) return false;
    if (['texas', 'us_other', 'non_us'].includes(job.locationClass)) return true;
    return null;
  }
  return null;
}

/**
 * The confirmed knockout a bank answer hits for this job: { entry, holds } or null. Every matching
 * entry is checked: one that holds wins, then one that may hold (unknown), then none.
 */
export function knockoutFor(bank, key, value, job) {
  let best = null;
  const rank = { true: 2, null: 1, false: 0 };
  for (const k of bank.knockouts) {
    if (k.status !== 'confirmed' || k.key !== key || k.value !== value) continue;
    const holds = whenHolds(k.when, job);
    if (!best || rank[holds] > rank[best.holds]) best = { entry: k, holds };
  }
  return best;
}

// Keys whose answer is about the United States: not used for a job that is not in the US.
const US_KEYS = new Set(['work_authorized_us', 'needs_sponsorship_now_or_future']);
const NON_USD = /\b(eur|euros?|gbp|inr|cad|aud|sgd|chf|pln|lakhs?)\b|[€£₹]/i;

const missing = (field, why) => (field.required ? { status: 'needs_answer', reason: why } : { status: 'blank', reason: `optional; ${why}` });

function yesNo(field, value, forms) {
  if (field.type === 'checkbox') return { status: 'answered', value };
  if (CHOICE.has(field.type)) {
    const option = pickOption(field.options, forms);
    return option ? { status: 'answered', value: option, option } : { status: 'needs_answer', reason: 'no option fits the answer' };
  }
  return { status: 'answered', value: forms[0] };
}

function fromBank(field, key, ctx) {
  const value = answerFor(ctx.bank, key);
  if (value === undefined) return missing(field, `${key} is not in the answer bank yet`);
  if (US_KEYS.has(key) && !['dfw', 'texas', 'us_other', 'remote_us'].includes(ctx.job?.locationClass)) {
    return { status: 'needs_answer', reason: `${key} is about the US; this job is not known to be in the US` };
  }
  const spec = BANK_KEYS[key];
  let out;
  if (spec.type === 'boolean') out = yesNo(field, value, formsFor(key, value));
  else if (CHOICE.has(field.type)) {
    const want = Array.isArray(value) ? value : [String(value)];
    if (spec.type === 'int') {
      const option = pickRange(field.options, value);
      out = option ? { status: 'answered', value: option, option } : { status: 'needs_answer', reason: 'no option fits the answer' };
    } else if (field.type === 'multiselect') {
      const picked = want.map((w) => pickOption(field.options, [w]));
      out = picked.every(Boolean) ? { status: 'answered', value: picked } : { status: 'needs_answer', reason: 'no option fits the answer' };
    } else {
      const option = want.length === 1 ? pickOption(field.options, want) : null;
      out = option ? { status: 'answered', value: option, option } : { status: 'needs_answer', reason: 'no option fits the answer' };
    }
  } else if (field.type === 'checkbox') out = { status: 'needs_answer', reason: 'a checkbox needs a yes/no answer' };
  else out = { status: 'answered', value: Array.isArray(value) ? value.join(', ') : String(value) };
  if (spec.type === 'boolean' && out.status === 'answered') {
    const ko = knockoutFor(ctx.bank, key, value, ctx.job);
    if (ko) {
      const knockout = { key, value, question: field.label, when: ko.entry.when ?? null };
      if (ko.holds === true) return { ...out, status: 'skipped_knockout', knockout, reason: `knockout: ${key} is ${value}` };
      if (ko.holds === null) return { ...out, status: 'needs_approval', knockout, reason: 'a knockout may apply; the job location is unknown' };
    }
  }
  return out;
}

const PROFILE = {
  'profile:first_name': (id) => id.firstName,
  'profile:last_name': (id) => id.lastName,
  'profile:email': (id) => id.email,
  'profile:phone': (id) => id.phone,
  'profile:linkedin': (id) => id.linkedin,
  'profile:website': (id) => id.website,
};

/**
 * Answer one field.
 * @param field { id, label, type, required, options }
 * @param match from matchQuestion()
 * @param ctx { bank, identity, job: { employer, ats, family, locationClass }, confirmedSkills,
 *              confirmedAttestations: Set of normalised certification texts Tyler confirmed }
 */
export function answerField(field, match, ctx) {
  const base = answerTarget(field, match, ctx);
  // A rule match is a suggestion until confirmed once (F2 step 3); it never answers on its own.
  if (match.source === 'rule' && (base.status === 'answered' || base.status === 'skipped_knockout')) {
    return { ...base, status: 'needs_approval', ruleStatus: base.status, reason: base.reason || 'matched by rule; confirm the mapping once' };
  }
  return base;
}

function answerTarget(field, match, ctx) {
  const t = match.target;
  if (match.source === 'sensitive') return { status: 'human_finish_sensitive', reason: `${t.slice(10)} is never filled` };
  if (!t) return missing(field, 'no answer for this question');
  if (bankKeyOf(t)) return fromBank(field, bankKeyOf(t), ctx);
  if (Object.hasOwn(PROFILE, t)) {
    const v = PROFILE[t](ctx.identity || {});
    return v ? { status: 'answered', value: v } : missing(field, `your ${t.slice(8).replace('_', ' ')} is not known`);
  }
  switch (t) {
    case 'profile:resume': return { status: 'answered', value: 'resume' };
    case 'profile:cover_letter':
    case 'profile:preferred_first_name':
      return missing(field, 'left for you');
    case 'eeo': {
      if (CHOICE.has(field.type)) {
        const opts = (field.options || []).filter((o) => DECLINE.test(n(o)));
        if (opts.length === 1) return { status: 'answered', value: field.type === 'multiselect' ? opts : opts[0], option: opts[0] };
      }
      return missing(field, 'no decline option');
    }
    case 'how_did_you_hear': {
      const h = howDidYouHear(ctx.job);
      if (h.status !== 'answered') return missing(field, 'no sourcing record');
      if (CHOICE.has(field.type)) {
        for (const form of h.options) {
          const option = pickOption(field.options, [form]);
          if (option) return { status: 'answered', value: option, option };
        }
        return missing(field, 'no option fits');
      }
      return { status: 'answered', value: h.options[0] };
    }
    case 'list:employers_worked_for':
    case 'list:relatives_at': {
      const on = onList(ctx.bank, t.slice(5), ctx.job?.employer || '');
      return yesNo(field, on, on ? ['Yes', 'True'] : ['No', 'False']);
    }
    case 'salary': {
      const num = salaryNumber(ctx.bank, ctx.job?.family);
      if (num === null) return missing(field, 'no salary to give for this role family');
      if (CHOICE.has(field.type)) {
        const option = pickRange((field.options || []).filter((o) => !NON_USD.test(o)), num);
        return option ? { status: 'answered', value: option, option } : missing(field, 'no range option holds the salary');
      }
      return { status: 'answered', value: String(num) };
    }
    case 'attest:privacy_ack': {
      if (field.type === 'checkbox') return { status: 'answered', value: true, attestation: 'privacy_ack' };
      const opts = (field.options || []).filter((o) => ACK.test(n(o)));
      if (CHOICE.has(field.type) && opts.length === 1) return { status: 'answered', value: opts[0], option: opts[0], attestation: 'privacy_ack' };
      return { status: 'needs_approval', reason: 'privacy acknowledgment with no clear option', attestation: 'privacy_ack' };
    }
    case 'attest:truthfulness': {
      const ok = ctx.confirmedAttestations instanceof Set && ctx.confirmedAttestations.has(match.text);
      if (!ok) return { status: 'needs_approval', reason: 'confirm this certification wording once', attestation: 'truthfulness' };
      if (field.type === 'checkbox') return { status: 'answered', value: true, attestation: 'truthfulness' };
      const option = pickOption(field.options, ['Yes', 'I certify', 'I agree', 'I acknowledge', 'I understand', 'Confirmed']);
      return option ? { status: 'answered', value: option, option, attestation: 'truthfulness' } : { status: 'needs_approval', reason: 'no clear option', attestation: 'truthfulness' };
    }
    case 'attest:other':
      return field.required ? { status: 'needs_approval', reason: 'a new attestation: approve this exact text once', attestation: 'other' } : { status: 'blank', reason: 'optional attestation left unticked', attestation: 'other' };
    default:
      break;
  }
  if (t.startsWith('years:')) {
    const y = yearsFor(ctx.bank, t.slice(6), ctx.confirmedSkills || []);
    if (y === null) return missing(field, `years of ${t.slice(6)} are not in the answer bank`);
    if (CHOICE.has(field.type)) {
      const option = pickRange(field.options, y);
      return option ? { status: 'answered', value: option, option } : { status: 'needs_answer', reason: 'no option fits the years' };
    }
    return { status: 'answered', value: String(y) };
  }
  if (t.startsWith('freetext:')) {
    const id = t.slice(9);
    const e = Object.hasOwn(ctx.bank.freeText, id) ? ctx.bank.freeText[id] : null;
    if (!e) return missing(field, 'no saved answer');
    if (!field.required) return { status: 'blank', reason: 'optional free text is left blank' };
    return e.approvedAt ? { status: 'answered', value: e.answer, freeText: id } : { status: 'needs_approval', value: e.answer, reason: 'approve this answer once', freeText: id };
  }
  return missing(field, `unknown target ${t}`);
}
