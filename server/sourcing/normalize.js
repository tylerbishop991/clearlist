// One normalized job shape for every ATS, plus the keys used to de-duplicate.
import crypto from 'node:crypto';
import { classifyRole, classifyLocation, seniorityOf, rejectionFor } from './classify.js';

const ENTITIES = {
  '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&nbsp;': ' ', '&apos;': "'", '&rsquo;': '’', '&lsquo;': '‘',
  '&ldquo;': '“', '&rdquo;': '”', '&mdash;': '—', '&ndash;': '–', '&hellip;': '…', '&bull;': '•', '&middot;': '·',
};

/**
 * UTF-8 text that was read as Latin-1 somewhere upstream ("youâ€™ll"). Re-decode it, but only
 * when the result is clean, so genuine accented text is left alone.
 */
export function fixMojibake(s) {
  // Repair each garbled run on its own: one real "—" elsewhere must not block the rest.
  return s.replace(/[Â-ô][\u0080-¿]+/g, (run) => {
    const fixed = Buffer.from(run, 'latin1').toString('utf8');
    return fixed.includes('�') ? run : fixed;
  });
}

/** Named entities above plus any numeric one (&#43; is how some ATSs write "+" in "3+ years"). */
export function decodeEntities(s) {
  return fixMojibake(String(s || ''))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&(lt|gt|amp|quot|nbsp|apos|rsquo|lsquo|ldquo|rdquo|mdash|ndash|hellip|bull|middot);/g, (m) => ENTITIES[m]);
}

export function stripHtml(s) {
  let out = String(s || '');
  // Some APIs (Greenhouse) double-encode HTML, so decode entities before stripping tags.
  out = decodeEntities(out);
  return out
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|li|h\d|div|br)\s*>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[#a-z0-9]+;/gi, (m) => decodeEntities(m))
    .replace(/[ \t\f\v ]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normText(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Company + title + city-level location: catches the same req cross-posted on two boards. */
export function dedupeKey({ company, title, location }) {
  const loc = normText(location).split(' ').slice(0, 2).join(' ');
  const basis = `${normText(company)}|${normText(title).replace(/\b(remote|hybrid)\b/g, '').trim()}|${loc}`;
  return crypto.createHash('sha1').update(basis).digest('hex').slice(0, 16);
}

export function toIsoDate(v) {
  if (v == null || v === '') return null;
  const d = typeof v === 'number' ? new Date(v) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Build a normalized job. Adapters call this with whatever they parsed.
 * @returns {object} normalized job with role/location classification attached
 */
export function makeJob({ ats, boardKey, externalId, company, title, location, isRemote = false, url, postedAt, description, department, employmentType }) {
  if (!ats || !boardKey || externalId == null || !title || !url) {
    throw new Error(`makeJob: missing required field (ats=${ats}, board=${boardKey}, id=${externalId}, title=${title}, url=${url})`);
  }
  const cleanTitle = String(title).replace(/\s+/g, ' ').trim();
  const loc = String(location || '').replace(/\s+/g, ' ').trim();
  const role = classifyRole(cleanTitle);
  return {
    ats,
    boardKey,
    externalId: String(externalId),
    company: String(company || '').trim(),
    title: cleanTitle,
    location: loc || (isRemote ? 'Remote' : ''),
    isRemote: Boolean(isRemote),
    locClass: classifyLocation(loc, { isRemote, title: cleanTitle }),
    roleFamily: role.family,
    roleExcludedReason: role.reason,
    seniority: seniorityOf(cleanTitle),
    url,
    postedAt: toIsoDate(postedAt),
    description: stripHtml(description).slice(0, 20000),
    department: department || null,
    employmentType: employmentType || null,
    dedupeKey: dedupeKey({ company, title: cleanTitle, location: loc }),
  };
}

/**
 * Map raw postings to jobs, skipping (and counting) any single record that cannot be
 * normalized, so one malformed posting never fails a whole board.
 */
export function mapJobs(items, fn) {
  const jobs = [];
  let skipped = 0;
  for (const item of items || []) {
    try {
      jobs.push(fn(item));
    } catch {
      skipped++;
    }
  }
  if (skipped) jobs.skipped = skipped;
  return jobs;
}

/** A rejected posting as stored for "hidden because": identity, what it was, and why. */
export function toRejection({ externalId, title, location, url }) {
  const { reason, nearMiss } = rejectionFor(title);
  return { externalId: String(externalId), title: String(title || '').trim(), location: location || '', url: url || null, reason, nearMiss };
}
