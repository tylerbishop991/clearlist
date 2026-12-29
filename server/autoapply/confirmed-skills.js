// The skills the résumé bank confirms: the only skills the answer bank may hold years for
// (auto-apply plan F1). Taken from the bank's confirmed facts alone, never from profile.json or a
// carried value, so a skill nobody confirmed can never get a years answer.
import { bankDir } from '../active-profile.js';
import { loadBank } from '../resume/facts.js';
import { profileFromBank } from '../matching/profile-from-bank.js';

/** @returns {{ ids: Set<string>, problem: string|null }} no bank (or a damaged one) means none. */
export function confirmedSkills({ dir, settings = {}, env = process.env, now = new Date() }) {
  const where = bankDir({ dir, settings, env });
  if (!where) return { ids: new Set(), problem: 'no résumé bank found, so no skill is confirmed yet' };
  try {
    const { profile } = profileFromBank(loadBank(where), { current: null, now });
    return { ids: new Set(Object.keys(profile.skills || {})), problem: null };
  } catch (err) {
    return { ids: new Set(), problem: `the résumé bank could not be read: ${String(err?.message || err).slice(0, 200)}` };
  }
}
