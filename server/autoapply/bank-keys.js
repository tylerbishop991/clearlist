// The answer bank's keys (auto-apply plan F1): a closed set. Each key has a type, a plain
// description (what the M17 mapper agent sees; never the answer) and, for yes/no keys, the option
// texts an ATS form may use for each value, so M5 can pick an option deterministically.
// Sensitive facts (F4: SSN, date of birth, licence, passport, bank details) have no key and are
// never stored. EEO and voluntary self-identification are always declined (decision 4).

export const SALARY_MODES = Object.freeze(['midpoint', 'low', 'skip']);
export const WORK_MODES = Object.freeze(['remote', 'hybrid', 'onsite']);
export const SHIFTS = Object.freeze(['day', 'evening', 'night', 'weekend']);

// No one-letter forms: "N" would pick "N/A".
const YES = Object.freeze(['Yes', 'True']);
const NO = Object.freeze(['No', 'False']);

/** key -> { type, description, forms? }. Types: boolean, text, list, int, enum-list. */
export const BANK_KEYS = Object.freeze({
  work_authorized_us: { type: 'boolean', description: 'Legally authorized to work in the United States', forms: { true: YES, false: NO } },
  needs_sponsorship_now_or_future: { type: 'boolean', description: 'Needs employer visa sponsorship now or in the future', forms: { true: YES, false: NO } },
  earliest_start: { type: 'text', max: 60, description: 'Earliest start date or notice period' },
  willing_to_relocate: { type: 'boolean', description: 'Willing to relocate', forms: { true: YES, false: NO } },
  location: { type: 'text', max: 80, description: 'Where the candidate lives (city, state)' },
  work_modes: { type: 'enum-list', of: WORK_MODES, description: 'Work arrangements accepted: remote, hybrid, onsite' },
  commute_ok_cities: { type: 'list', max: 40, description: 'Cities the candidate can commute to' },
  education_highest: { type: 'text', max: 120, description: 'Highest education, with an expected date if not finished' },
  certifications: { type: 'list', max: 30, description: 'Certifications held' },
  over_18: { type: 'boolean', description: 'At least 18 years old', forms: { true: YES, false: NO } },
  background_check_ok: { type: 'boolean', description: 'Willing to undergo a background check', forms: { true: YES, false: NO } },
  drug_test_ok: { type: 'boolean', description: 'Willing to take a drug test', forms: { true: YES, false: NO } },
  non_compete: { type: 'boolean', description: 'Currently bound by a non-compete agreement', forms: { true: YES, false: NO } },
  security_clearance: { type: 'text', max: 60, description: 'Active security clearance held, or none' },
  shift_availability: { type: 'enum-list', of: SHIFTS, description: 'Shifts the candidate can work: day, evening, night, weekend' },
  travel_percent_ok: { type: 'int', min: 0, max: 100, description: 'Most travel accepted, as a percentage of time' },
});

/**
 * The starter knockout list (F1), each `proposed` until Tyler confirms it. A knockout is a bank
 * key whose value disqualifies; M5 checks the confirmed ones only. `when` narrows one to a job
 * condition. Answers are never flipped to avoid a knockout.
 */
export const KNOCKOUT_STARTER = Object.freeze([
  { key: 'work_authorized_us', value: false },
  { key: 'needs_sponsorship_now_or_future', value: true },
  { key: 'over_18', value: false },
  { key: 'willing_to_relocate', value: false, when: 'onsite_outside_dfw' },
].map((k) => Object.freeze({ ...k, status: 'proposed' })));

export const KNOCKOUT_WHEN = Object.freeze(['onsite_outside_dfw']);

/** The option texts a form may show for a yes/no value, or [] when the key has none. */
export function formsFor(key, value) {
  const k = BANK_KEYS[key];
  return k?.forms ? [...(k.forms[String(value)] || [])] : [];
}
