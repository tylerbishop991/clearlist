// Reproducible matching inputs. Private proof is represented by a digest, never copied into metadata.
import { createHash } from 'node:crypto';
import { effectiveProfile } from '../config.js';
import { ENGINE_VERSION } from './engine.js';

export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item) ?? 'null').join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
export const fingerprint = (value) => createHash('sha256').update(stableJson(value)).digest('hex');

export function matchingContext(settings, profile) {
  const effective = effectiveProfile(settings, profile);
  const controls = {
    eligibleLocations: effective.eligibleLocations ?? [], targetFamilies: effective.targetFamilies ?? [],
    dealBreakers: effective.dealBreakers ?? [], maxAgeDays: effective.maxAgeDays ?? 45,
    rejectRules: settings.rejectRules, showAt: settings.matching?.showAt ?? 60,
  };
  const proof = Object.fromEntries(['skills', 'gaps', 'totalYears', 'hasDegree', 'hasClearance'].map((key) => [key, effective[key] ?? null]));
  const context = { version: 1, engineVersion: ENGINE_VERSION, settings: controls, profileHash: fingerprint(proof) };
  return { ...context, revision: fingerprint(context) };
}

/** A preview token expires when relevant settings, evidence or its source snapshot changes. */
export function candidateBaseline(jobs, context) {
  return fingerprint({ revision: context.revision, sources: jobs.map((job) => ({
    id: job.id, revision: job.content_revision ?? fingerprint(job), ready: job.source_fit_ready ?? 1, seen: job.last_seen_at ?? null,
  })).sort((a, b) => a.id - b.id) });
}

export function parseContext(value) {
  try {
    const context = typeof value === 'string' ? JSON.parse(value) : value;
    return context?.version === 1 && typeof context.profileHash === 'string' && typeof context.revision === 'string' && context.settings ? context : null;
  } catch { return null; }
}
