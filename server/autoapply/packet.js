// The packet (auto-apply plan C4 step 2, section E "Packet hash"): everything an application
// would send, built from the form schema, the answer bank and the résumé rule, plus one status.
// The server's "go" and every approval bind to packetHash(), so any change to what would be sent
// voids them. Pure: no browser, no files.
import { createHash } from 'node:crypto';
import { matchQuestion } from './matcher.js';
import { answerField } from './answer.js';
import { onList } from './answer-bank.js';

export const PACKET_VERSION = 1;
/** Above this many options, a list hashes only the chosen option, like a typeahead. */
export const LONG_LIST = 25;

/** Worst first: the packet's status is the first one any part of it has. */
export const STATUS_ORDER = Object.freeze(['skipped_knockout', 'human_finish_sensitive', 'needs_answer', 'needs_approval', 'ready']);

/**
 * @param {object} a
 * @param {{ url, postingId, ats, tenant, employer, title, family, locationClass }} a.job
 * @param {object[]} a.fields the form schema: { id, label, type, required, options }
 * @param {object} a.ctx { bank, identity, confirmedSkills, confirmedAttestations }
 * @param {object} [a.exactMaps]
 * @param {{ ok, sha?, rule, reason }} a.resume from pickResume()
 * @param {{ robots: { verdict, date }, terms: { verdict, date } }} a.verdicts
 */
export function buildPacket({ job, fields, ctx, exactMaps = {}, resume, verdicts }) {
  const reasons = [];
  const statuses = [];
  const actx = { ...ctx, job };
  const out = [];
  const attestations = [];
  if (onList(ctx.bank, 'knockout_employers', job.employer || '')) {
    statuses.push('skipped_knockout');
    reasons.push(`${job.employer} is on your never-apply list`);
  }
  if (!resume?.ok) { statuses.push('needs_approval'); reasons.push(`résumé: ${resume?.reason || 'none chosen'}`); }
  for (const field of fields) {
    const match = matchQuestion(field, { employer: job.employer, exactMaps, freeText: ctx.bank.freeText });
    const answer = answerField(field, match, actx);
    out.push({ id: field.id, label: field.label, type: field.type, required: !!field.required, options: field.options || [], match, answer });
    if (answer.attestation && answer.status !== 'blank') attestations.push({ id: field.id, text: field.label, class: answer.attestation });
    if (answer.status !== 'answered' && answer.status !== 'blank') {
      statuses.push(answer.status);
      reasons.push(`${field.label}: ${answer.reason || answer.status}`);
    }
  }
  if (!fields.length) { statuses.push('needs_answer'); reasons.push('the form has no fields'); }
  // Fail closed: a status this list does not know counts as needing an answer.
  const known = statuses.map((s) => (STATUS_ORDER.includes(s) ? s : 'needs_answer'));
  const status = STATUS_ORDER.find((s) => s === 'ready' || known.includes(s));
  return {
    v: PACKET_VERSION,
    job: { url: job.url, postingId: String(job.postingId), ats: job.ats, tenant: job.tenant },
    resume: { sha: resume?.ok ? resume.sha : null, rule: resume?.rule ?? null, reason: resume?.reason ?? null },
    fields: out,
    attestations,
    accountCreation: false,
    verdicts: {
      robots: { verdict: verdicts?.robots?.verdict ?? null, date: verdicts?.robots?.date ?? null },
      terms: { verdict: verdicts?.terms?.verdict ?? null, date: verdicts?.terms?.date ?? null },
    },
    status,
    reasons,
  };
}

/** JSON with object keys sorted at every level, so the same packet always gives the same text. */
export function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v === undefined ? null : v);
}

const chosen = (f) => {
  const v = f.answer?.value;
  if (v === undefined || v === null) return [];
  return (Array.isArray(v) ? v : [v]).map(String).sort();
};

/** Exactly what the hash covers (section E): no statuses, reasons or match sources. */
export function hashView(p) {
  return {
    v: p.v,
    job: p.job,
    resume: { sha: p.resume.sha, rule: p.resume.rule },
    fields: [...p.fields]
      .map((f) => ({
        id: f.id,
        label: f.label,
        type: f.type,
        answer: f.answer?.value ?? null,
        options: f.type === 'typeahead' || f.options.length > LONG_LIST ? chosen(f) : [...f.options].map(String).sort(),
      }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    attestations: [...p.attestations].map((a) => ({ id: a.id, text: a.text, class: a.class }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    accountCreation: p.accountCreation,
    verdicts: p.verdicts,
  };
}

/** SHA-256 of the canonical hash view. */
export function packetHash(p) {
  return createHash('sha256').update(canonicalJson(hashView(p)), 'utf8').digest('hex');
}
