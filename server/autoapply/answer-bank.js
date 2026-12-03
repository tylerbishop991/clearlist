// The answer bank (auto-apply plan F1): Tyler's standing answers to application questions. Pure:
// no file access here (bank-store.js does that). validateBank() is the only way a bank gets in,
// whether it comes from the store, an import or the CLI, so its rules hold everywhere:
//  - the key set is closed (bank-keys.js); an unknown key is an error, not silently kept;
//  - years of experience exist only for skills the résumé bank confirms, as a whole number >= 1
//    (unknown stays absent, so the form question goes to needs_answer, never "0");
//  - EEO and voluntary self-identification are always 'decline' (decision 4);
//  - free text that looks like an SSN or a date of birth is refused (F4 never stores those);
//  - a free-text answer is approved only for the exact text approved: editing it drops approval.
import { createHash } from 'node:crypto';
import { BANK_KEYS, KNOCKOUT_STARTER, KNOCKOUT_WHEN, SALARY_MODES } from './bank-keys.js';
import { FAMILIES } from '../profile-store.js';

export const SCHEMA_VERSION = 1;
export const EEO_ANSWER = 'decline';
export const LIST_KEYS = Object.freeze(['employers_worked_for', 'relatives_at', 'knockout_employers']);

const MAX_FREE_TEXT = 1500;
const MAX_LIST = 200;
// Same separator throughout, and not part of a longer number, so a ZIP+4 (75001-1234) is not an SSN.
const SSN_RE = /(?<![\d-])\d{3}([-\s]?)\d{2}\1\d{4}(?![\d-])/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
/** Whether a name can be used as a key of a bank object (not a prototype property). */
export const usableKey = (k) => typeof k === 'string' && !RESERVED.has(k);
const DOB_RE = /\b(?:\d{1,2}[/-]\d{1,2}[/-](?:19|20)\d{2}|(?:19|20)\d{2}-\d{2}-\d{2})\b/;

export class BankError extends Error {
  constructor(problems) {
    super(`answer bank is not valid: ${problems.join('; ')}`);
    this.name = 'BankError';
    this.problems = problems;
  }
}

/** A fresh bank: nothing answered except the fixed defaults. */
export function defaultBank() {
  return {
    schemaVersion: SCHEMA_VERSION,
    answers: {},
    eeo: EEO_ANSWER,
    salary: { mode: 'skip', families: {} },
    years: {},
    lists: Object.fromEntries(LIST_KEYS.map((k) => [k, []])),
    knockouts: KNOCKOUT_STARTER.map((k) => ({ ...k })),
    freeText: {},
  };
}

export function textHash(s) {
  return createHash('sha256').update(String(s), 'utf8').digest('hex');
}

/** What a free-text approval binds to: the question and the answer together. */
export const approvalHash = (question, answer) => textHash(JSON.stringify([String(question).trim(), String(answer).trim()]));

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isTime = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const looksSensitive = (s) => SSN_RE.test(s) || DOB_RE.test(s);

function cleanText(v, max, where, problems) {
  if (typeof v !== 'string') { problems.push(`${where} must be text`); return null; }
  const s = v.trim();
  if (!s) { problems.push(`${where} is empty`); return null; }
  if (s.length > max) { problems.push(`${where} is longer than ${max} characters`); return null; }
  if (looksSensitive(s)) { problems.push(`${where} looks like an SSN or a date of birth, which is never stored`); return null; }
  return s;
}

function cleanList(v, max, where, problems, allowed) {
  if (!Array.isArray(v)) { problems.push(`${where} must be a list`); return null; }
  if (v.length > MAX_LIST) { problems.push(`${where} has more than ${MAX_LIST} entries`); return null; }
  const out = [];
  for (const item of v) {
    let s = cleanText(item, max, where, problems);
    if (s === null) return null;
    if (allowed) {
      if (!allowed.includes(s.toLowerCase())) { problems.push(`${where}: "${s}" is not one of ${allowed.join(', ')}`); return null; }
      s = s.toLowerCase();
    }
    if (!out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
}

function cleanValue(key, value, problems) {
  const spec = BANK_KEYS[key];
  const where = `answers.${key}`;
  switch (spec.type) {
    case 'boolean':
      if (typeof value !== 'boolean') { problems.push(`${where} must be true or false`); return undefined; }
      return value;
    case 'int':
      if (!Number.isInteger(value) || value < spec.min || value > spec.max) {
        problems.push(`${where} must be a whole number from ${spec.min} to ${spec.max}`); return undefined;
      }
      return value;
    case 'text': {
      const s = cleanText(value, spec.max, where, problems);
      return s === null ? undefined : s;
    }
    case 'list': {
      const l = cleanList(value, spec.max, where, problems);
      return l === null ? undefined : l;
    }
    case 'enum-list': {
      const l = cleanList(value, 20, where, problems, spec.of);
      return l === null ? undefined : l;
    }
    default:
      problems.push(`${where} has an unknown type`); return undefined;
  }
}

function validateAnswers(raw, problems) {
  const out = {};
  if (raw === undefined) return out;
  if (!isObj(raw)) { problems.push('answers must be an object'); return out; }
  for (const [key, entry] of Object.entries(raw)) {
    if (!Object.hasOwn(BANK_KEYS, key)) { problems.push(`answers.${key} is not a known key`); continue; }
    if (!isObj(entry) || !isTime(entry.confirmedAt)) { problems.push(`answers.${key} needs a value and a confirmedAt time`); continue; }
    const value = cleanValue(key, entry.value, problems);
    if (value !== undefined) out[key] = { value, confirmedAt: entry.confirmedAt };
  }
  return out;
}

function validateYears(raw, confirmed, problems, dropped) {
  const out = {};
  if (raw === undefined) return out;
  if (!isObj(raw)) { problems.push('years must be an object'); return out; }
  for (const [skill, entry] of Object.entries(raw)) {
    if (!confirmed.has(skill)) {
      // On load, a skill that lost confirmation is dropped and reported; on save it is refused.
      if (dropped && usableKey(skill)) dropped.push(skill);
      else problems.push(`years.${skill}: the résumé bank does not confirm this skill`);
      continue;
    }
    if (!isObj(entry) || !isTime(entry.confirmedAt)) { problems.push(`years.${skill} needs years and a confirmedAt time`); continue; }
    if (!Number.isInteger(entry.years) || entry.years < 1 || entry.years > 50) {
      problems.push(`years.${skill} must be a whole number from 1 to 50 (leave it out when unknown)`); continue;
    }
    out[skill] = { years: entry.years, confirmedAt: entry.confirmedAt };
  }
  return out;
}

function validateSalary(raw, problems) {
  const out = { mode: 'skip', families: {} };
  if (raw === undefined) return out;
  if (!isObj(raw)) { problems.push('salary must be an object'); return out; }
  if (!SALARY_MODES.includes(raw.mode)) problems.push(`salary.mode must be one of ${SALARY_MODES.join(', ')}`);
  else out.mode = raw.mode;
  const fams = raw.families ?? {};
  if (!isObj(fams)) { problems.push('salary.families must be an object'); return out; }
  for (const [fam, r] of Object.entries(fams)) {
    if (!FAMILIES.includes(fam)) { problems.push(`salary.families.${fam} is not a role family`); continue; }
    const ok = isObj(r) && Number.isInteger(r.min) && Number.isInteger(r.max)
      && r.min >= 10000 && r.max <= 1000000 && r.min <= r.max && isTime(r.confirmedAt);
    if (!ok) { problems.push(`salary.families.${fam} needs whole-dollar min <= max (10,000 to 1,000,000) and a confirmedAt time`); continue; }
    out.families[fam] = { min: r.min, max: r.max, confirmedAt: r.confirmedAt };
  }
  return out;
}

function validateLists(raw, problems) {
  const out = Object.fromEntries(LIST_KEYS.map((k) => [k, []]));
  if (raw === undefined) return out;
  if (!isObj(raw)) { problems.push('lists must be an object'); return out; }
  for (const [k, v] of Object.entries(raw)) {
    if (!LIST_KEYS.includes(k)) { problems.push(`lists.${k} is not a known list`); continue; }
    const l = cleanList(v, 120, `lists.${k}`, problems);
    if (l) out[k] = l;
  }
  return out;
}

function validateKnockouts(raw, problems) {
  if (raw === undefined) return KNOCKOUT_STARTER.map((k) => ({ ...k }));
  if (!Array.isArray(raw)) { problems.push('knockouts must be a list'); return []; }
  const out = [];
  for (const [i, k] of raw.entries()) {
    const where = `knockouts[${i}]`;
    if (!isObj(k) || !Object.hasOwn(BANK_KEYS, k.key) || BANK_KEYS[k.key].type !== 'boolean' || typeof k.value !== 'boolean') {
      problems.push(`${where} needs a yes/no bank key and a value`); continue;
    }
    if (k.when !== undefined && !KNOCKOUT_WHEN.includes(k.when)) { problems.push(`${where}.when is not a known condition`); continue; }
    if (k.status !== 'proposed' && k.status !== 'confirmed') { problems.push(`${where}.status must be proposed or confirmed`); continue; }
    if (k.status === 'confirmed' && !isTime(k.confirmedAt)) { problems.push(`${where} is confirmed but has no confirmedAt time`); continue; }
    const entry = { key: k.key, value: k.value, status: k.status };
    if (k.when) entry.when = k.when;
    if (k.status === 'confirmed') entry.confirmedAt = k.confirmedAt;
    out.push(entry);
  }
  return out;
}

function validateFreeText(raw, problems) {
  const out = {};
  if (raw === undefined) return out;
  if (!isObj(raw)) { problems.push('freeText must be an object'); return out; }
  for (const [id, e] of Object.entries(raw)) {
    const where = `freeText.${id}`;
    if (!/^[a-z0-9_]{1,60}$/.test(id) || !usableKey(id) || !isObj(e)) { problems.push(`${where} needs a lowercase id and an entry`); continue; }
    const question = cleanText(e.question, 300, `${where}.question`, problems);
    const answer = cleanText(e.answer, MAX_FREE_TEXT, `${where}.answer`, problems);
    if (question === null || answer === null) continue;
    const entry = { question, answer };
    // Approval holds only for the exact question and answer approved; any edit unapproves it.
    if (isTime(e.approvedAt) && e.approvedHash === approvalHash(question, answer)) {
      entry.approvedAt = e.approvedAt;
      entry.approvedHash = e.approvedHash;
    }
    out[id] = entry;
  }
  return out;
}

/**
 * Check a bank and return a clean copy. Throws BankError listing every problem.
 * `confirmedSkills` is the set (or array) of skill ids the résumé bank confirms. With
 * `droppedYears` (an array), years for skills no longer confirmed are left out and named there
 * instead of failing: that is for loading, so a lost confirmation never locks the whole bank.
 */
export function validateBank(raw, { confirmedSkills = [], droppedYears = null } = {}) {
  const problems = [];
  if (!isObj(raw)) throw new BankError(['the bank must be an object']);
  if (raw.schemaVersion !== SCHEMA_VERSION) problems.push(`schemaVersion must be ${SCHEMA_VERSION}`);
  if (raw.eeo !== undefined && raw.eeo !== EEO_ANSWER) problems.push(`eeo is always "${EEO_ANSWER}"`);
  const known = new Set(['schemaVersion', 'answers', 'eeo', 'salary', 'years', 'lists', 'knockouts', 'freeText']);
  for (const k of Object.keys(raw)) if (!known.has(k)) problems.push(`${k} is not a bank section`);
  const confirmed = confirmedSkills instanceof Set ? confirmedSkills : new Set(confirmedSkills);
  const bank = {
    schemaVersion: SCHEMA_VERSION,
    answers: validateAnswers(raw.answers, problems),
    eeo: EEO_ANSWER,
    salary: validateSalary(raw.salary, problems),
    years: validateYears(raw.years, confirmed, problems, droppedYears),
    lists: validateLists(raw.lists, problems),
    knockouts: validateKnockouts(raw.knockouts, problems),
    freeText: validateFreeText(raw.freeText, problems),
  };
  if (problems.length) throw new BankError(problems);
  return bank;
}

/** Set a free-text answer. Approval is dropped unless the text is unchanged. Returns a new bank. */
export function setFreeText(bank, id, { question, answer }, { approve = false, now = new Date() } = {}) {
  if (!usableKey(id)) throw new Error(`${id} cannot be a free-text id`);
  const prev = Object.hasOwn(bank.freeText, id) ? bank.freeText[id] : null;
  const entry = { question, answer };
  if (approve) {
    entry.approvedAt = now.toISOString();
    entry.approvedHash = approvalHash(question, answer);
  } else if (prev?.approvedHash && prev.answer === answer && prev.question === question) {
    entry.approvedAt = prev.approvedAt;
    entry.approvedHash = prev.approvedHash;
  }
  return { ...bank, freeText: { ...bank.freeText, [id]: entry } };
}

/** The answer for a bank key, or undefined when it has not been answered. */
export function answerFor(bank, key) {
  return bank.answers[key]?.value;
}

/** The salary to type for a role family, or null (skip the field / leave it to Tyler). */
export function salaryNumber(bank, family) {
  const r = bank.salary.families[family];
  if (!r || bank.salary.mode === 'skip') return null;
  if (bank.salary.mode === 'low') return r.min;
  return Math.round((r.min + r.max) / 2 / 1000) * 1000;
}

/** Whole years for a skill, or null (needs_answer) when absent or no longer confirmed. */
export function yearsFor(bank, skill, confirmedSkills) {
  const confirmed = confirmedSkills instanceof Set ? confirmedSkills : new Set(confirmedSkills);
  if (!confirmed.has(skill)) return null;
  return bank.years[skill]?.years ?? null;
}

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  .replace(/\b(inc|llc|ltd|corp|corporation|co|company|the)\b/g, '').replace(/\s+/g, ' ').trim();

/** Whether `employer` is on one of the lists (worked for, relatives at, never apply). */
export function onList(bank, listKey, employer) {
  if (!LIST_KEYS.includes(listKey)) throw new Error(`unknown list ${listKey}`);
  const e = norm(employer);
  return !!e && bank.lists[listKey].some((x) => norm(x) === e);
}

/**
 * "How did you hear about us?" from the sourcing record (decision: never LinkedIn, Indeed or a
 * referral). A job sourced from an ATS board is the company's own site; a jsearch row came from
 * an online job search; any other source fails closed to needs_answer. `options` are the form's option texts, tried in order of preference.
 */
const COMPANY_SITE_SOURCES = new Set(['greenhouse', 'lever', 'ashby', 'workday', 'oracle_hcm', 'adp', 'eightfold', 'rippling', 'sitemap', 'workable', 'breezy', 'smartrecruiters']);

export function howDidYouHear(job) {
  if (!job || typeof job.ats !== 'string' || !job.ats) return { status: 'needs_answer' };
  if (job.ats !== 'jsearch' && !COMPANY_SITE_SOURCES.has(job.ats)) return { status: 'needs_answer' };
  if (job.ats === 'jsearch') {
    return { status: 'answered', source: 'online_job_search', options: ['Job search engine', 'Internet search', 'Google', 'Online job board', 'Other'] };
  }
  return { status: 'answered', source: 'company_website', options: ['Company website', 'Careers page', 'Company careers page', 'Other'] };
}
