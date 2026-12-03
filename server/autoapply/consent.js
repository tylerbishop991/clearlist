// Standing consent (auto-apply plan E): a written text Tyler accepts by typing a phrase. Each
// version is fixed in code, hashed, and names what it covers. The record is append-only:
// <data>/consent/0001.json, 0002.json, ... each written once with flag 'wx' and chained to the
// previous one by hash. There is no update and no delete.
//
//  - grant: a known version's own scope, only with that version's exact phrase. This is the one
//    way scope can grow, so widening always means a typed consent to a written text.
//  - narrow: any subset of the current scope (fewer ATSs or attestation classes, a higher fit
//    threshold). Never wider.
//  - revoke: ends consent; nothing is covered until a new grant.
//
// The chain is tamper-evident, not tamper-proof: anyone who can write the data folder can rewrite
// every file. covers() fails closed when a file is missing, out of order, unreadable, off-chain, or
// names a text that no longer hashes to the stored value.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const freeze = (o) => Object.freeze(o);

export const ATS_CLASSES = freeze(['greenhouse', 'lever', 'ashby']);
export const ATTESTATION_CLASSES = freeze(['privacy_ack', 'truthfulness_reuse']);
/** Fit threshold for autopilot (decision 2, set from the M0 score spread). */
export const AUTOPILOT_MIN_FIT = 60;

export const CONSENT_V1 = freeze({
  version: 1,
  text: [
    'I give Clearlist standing consent to submit job applications in my name on',
    'Greenhouse, Lever and Ashby, without asking me each time, for every job that meets all the',
    'autopilot conditions in section E of the auto-apply plan, including a fit score of at least 60.',
    'Within those applications Clearlist may acknowledge an employer\'s privacy notice and may reuse',
    'a truthfulness certification whose wording I have confirmed. It may not create accounts, accept',
    'terms of use or arbitration, sign my name, or type an emailed bot-check code. Any wider use',
    'needs a new consent that I type myself. I can narrow or revoke this consent at any time.',
  ].join(' '),
  phrase: 'I consent to Clearlist submitting applications for me',
  scope: freeze({ ats: ATS_CLASSES, attestations: ATTESTATION_CLASSES, minFit: AUTOPILOT_MIN_FIT }),
});

export const CONSENT_VERSIONS = freeze({ 1: CONSENT_V1 });
const versionOf = (n) => (Object.hasOwn(CONSENT_VERSIONS, String(n)) ? CONSENT_VERSIONS[n] : null);

const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const canonScope = (s) => ({ ats: [...s.ats].sort(), attestations: [...s.attestations].sort(), minFit: s.minFit });

/** SHA-256 of a version's text and scope: what a grant record binds to. */
export function consentHash(v) {
  return sha(JSON.stringify({ version: v.version, text: v.text, scope: canonScope(v.scope) }));
}

const recordHash = (r) => sha(JSON.stringify(r));

/** Whether scope `a` is inside scope `b` (never covers more than b). */
export function withinScope(a, b) {
  if (!a || !b || !Array.isArray(a.ats) || !Array.isArray(a.attestations)) return false;
  return a.ats.every((x) => b.ats.includes(x))
    && a.attestations.every((x) => b.attestations.includes(x))
    && Number.isInteger(a.minFit) && a.minFit >= b.minFit && a.minFit <= 100;
}

export class ConsentError extends Error {
  constructor(msg) { super(msg); this.name = 'ConsentError'; }
}

export function consentStore({ dir }) {
  const folder = path.join(dir, 'consent');
  const NAME_RE = /^(\d{4})\.json$/;

  /** Every record in order, with a problem string if the chain is broken. */
  function history() {
    if (!fs.existsSync(folder)) return { records: [], problem: null };
    const names = fs.readdirSync(folder).filter((n) => NAME_RE.test(n)).sort();
    const records = [];
    let prev = null;
    for (const [i, n] of names.entries()) {
      const seq = Number(NAME_RE.exec(n)[1]);
      if (seq !== i + 1) return { records, problem: `consent record ${String(i + 1).padStart(4, '0')} is missing` };
      let r;
      try { r = JSON.parse(fs.readFileSync(path.join(folder, n), 'utf8')); } catch { return { records, problem: `${n} cannot be read` }; }
      if (!r || r.seq !== seq || r.prevHash !== prev) return { records, problem: `${n} is not chained to the record before it` };
      records.push(r);
      prev = recordHash(r);
    }
    return { records, problem: null };
  }

  /** The consent in force: { state: 'none'|'granted'|'revoked'|'broken', version, scope, ... }. Never throws. */
  function current() {
    try { return fold(); } catch (err) { return { state: 'broken', problem: String(err?.message || err).slice(0, 200) }; }
  }

  function fold() {
    const { records, problem } = history();
    if (problem) return { state: 'broken', problem };
    let cur = { state: 'none' };
    for (const r of records) {
      if (r.event === 'grant') {
        const v = versionOf(r.version);
        if (!v || r.hash !== consentHash(v) || r.phrase !== v.phrase || r.text !== v.text) return { state: 'broken', problem: `record ${r.seq} names a consent text that does not match version ${r.version}` };
        cur = { state: 'granted', version: r.version, hash: r.hash, scope: canonScope(v.scope), grantedAt: r.at, seq: r.seq };
      } else if (r.event === 'narrow') {
        if (cur.state !== 'granted' || !r.scope || !withinScope(r.scope, cur.scope)) return { state: 'broken', problem: `record ${r.seq} narrows a consent it does not fit inside` };
        cur = { ...cur, scope: canonScope(r.scope), seq: r.seq };
      } else if (r.event === 'revoke') {
        cur = { state: 'revoked', revokedAt: r.at, seq: r.seq };
      } else {
        return { state: 'broken', problem: `record ${r.seq} has an unknown event` };
      }
    }
    return cur;
  }

  function append(body, now) {
    const { records, problem } = history();
    if (problem) throw new ConsentError(`the consent record is damaged (${problem}); nothing was written`);
    const seq = records.length + 1;
    const rec = { seq, ...body, at: now.toISOString(), prevHash: records.length ? recordHash(records.at(-1)) : null };
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `${String(seq).padStart(4, '0')}.json`), `${JSON.stringify(rec, null, 2)}\n`, { flag: 'wx' });
    return rec;
  }

  /** Accept a version by typing its phrase exactly. A wrong phrase writes nothing. */
  function grant({ version = 1, phrase, now = new Date() }) {
    const v = versionOf(version);
    if (!v) throw new ConsentError(`there is no consent version ${version}`);
    if (typeof phrase !== 'string' || phrase.trim() !== v.phrase) throw new ConsentError('the phrase does not match; nothing was recorded');
    return append({ event: 'grant', version: v.version, hash: consentHash(v), text: v.text, phrase: v.phrase }, now);
  }

  /** Cover less than now. Anything not inside the current scope is refused. */
  function narrow({ scope, now = new Date() }) {
    const cur = current();
    if (cur.state !== 'granted') throw new ConsentError('there is no consent in force to narrow');
    const s = scope && { ats: scope.ats ?? cur.scope.ats, attestations: scope.attestations ?? cur.scope.attestations, minFit: scope.minFit ?? cur.scope.minFit };
    if (!s || !Array.isArray(s.ats) || !Array.isArray(s.attestations) || !withinScope(s, cur.scope)) {
      throw new ConsentError('narrowing can only remove ATSs or attestation classes, or raise the fit threshold; widening needs a new consent');
    }
    if (JSON.stringify(canonScope(s)) === JSON.stringify(cur.scope)) throw new ConsentError('that changes nothing; nothing was recorded');
    return append({ event: 'narrow', scope: canonScope(s) }, now);
  }

  /** End consent. Nothing is covered until a new grant. */
  function revoke({ now = new Date() } = {}) {
    if (current().state !== 'granted') throw new ConsentError('there is no consent in force to revoke');
    return append({ event: 'revoke' }, now);
  }

  /**
   * Whether the consent in force covers one action: { kind: 'submit', ats, fit, attestations? }.
   * Returns { ok, reason, version?, hash? }. Fails closed on anything unexpected.
   */
  function covers(action) {
    const cur = current();
    if (cur.state !== 'granted') return { ok: false, reason: cur.state === 'broken' ? `consent record damaged: ${cur.problem}` : `no consent in force (${cur.state})` };
    if (!action || action.kind !== 'submit') return { ok: false, reason: `"${action?.kind}" is not covered by consent version ${cur.version}` };
    if (!cur.scope.ats.includes(action.ats)) return { ok: false, reason: `${action.ats} is not in the consented ATS list` };
    if (!Number.isFinite(action.fit) || action.fit < cur.scope.minFit) return { ok: false, reason: `fit ${action.fit} is below ${cur.scope.minFit}` };
    const atts = action.attestations ?? [];
    if (!Array.isArray(atts)) return { ok: false, reason: 'attestations must be a list' };
    for (const a of atts) {
      if (!cur.scope.attestations.includes(a)) return { ok: false, reason: `attestation class ${a} is not consented` };
    }
    return { ok: true, reason: 'covered', version: cur.version, hash: cur.hash };
  }

  return { grant, narrow, revoke, current, covers, history: () => history().records, folder };
}
