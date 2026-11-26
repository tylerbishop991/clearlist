// The résumé reviewer: a separate agent (not the writer) that grades one finished page's language and
// content against a merged career-center rubric (reviewer/REVIEWER.md, with its sources). Every
// evidence quote must appear on the page word for word, or it is dropped. Grades are kept in
// resume/reviews.json beside the bank, tied to the page they graded (pageHash), so an edited page shows
// its grade as out of date.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trackPage, pageHash } from './tracks.js';
import { toMarkdown } from './compose.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'reviewer');
export const reviewerPrompt = () => fs.readFileSync(path.join(DIR, 'REVIEWER.md'), 'utf8');

export const CRITERIA = [
  ['verbs', 'Action verbs and bullet style'], ['detail', 'Detail and clarity of the work'], ['results', 'Achievements and results'],
  ['relevance', 'Relevance to the target titles'], ['skills', 'Skills section'], ['facts', 'Completeness of key facts'],
  ['order', 'Organization and consistency'], ['mechanics', 'Language mechanics'], ['summary', 'Summary statement'],
].map(([id, name]) => ({ id, name }));
export const MAX_SCORE = CRITERIA.length * 4;

export const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    criteria: { type: 'array', items: { type: 'object', properties: {
      id: { type: 'string', enum: CRITERIA.map((c) => c.id) },
      score: { type: 'integer', minimum: 1, maximum: 4 },
      evidence: { type: 'array', items: { type: 'string' } },
      reason: { type: 'string' },
      fix: { type: 'string' },
    }, required: ['id', 'score', 'evidence', 'reason', 'fix'], additionalProperties: false } },
    overall: { type: 'string' },
  },
  required: ['criteria', 'overall'],
  additionalProperties: false,
};

const flat = (s) => String(s).toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
/** The page as plain text, as a reader sees it (no draft markers). */
export function pageTextFor(bank, trackId, now = new Date()) {
  const p = trackPage(bank, trackId, { preview: true, now });
  return toMarkdown(p.model).replace(/\[DRAFT L\d+\]\s*/g, '').replace(/^> .*\n?/gm, '').trim();
}

/** Keeps the model's answer honest: one entry per criterion, scores 1 to 4, quotes that are really on the page. */
export function cleanReview(value, text) {
  const page = flat(text.replace(/[*#_`>-]+/g, ' '));
  let dropped = 0;
  const byId = new Map((value?.criteria || []).map((c) => [c.id, c]));
  const criteria = CRITERIA.map(({ id, name }) => {
    const c = byId.get(id);
    if (!c) return { id, name, score: null, evidence: [], reason: 'Not graded.', fix: '' };
    const evidence = (c.evidence || []).map((q) => String(q).trim()).filter((q) => {
      const ok = q.length >= 3 && page.includes(flat(q.replace(/[*#_`>]+/g, ' ')));
      if (!ok) dropped++;
      return ok;
    }).slice(0, 3);
    const score = Number.isInteger(c.score) && c.score >= 1 && c.score <= 4 ? c.score : null;
    return { id, name, score, evidence, reason: String(c.reason || '').slice(0, 400), fix: String(c.fix || '').slice(0, 400) };
  });
  const graded = criteria.filter((c) => c.score != null);
  return { criteria, total: graded.reduce((n, c) => n + c.score, 0), max: graded.length * 4, overall: String(value?.overall || '').slice(0, 600), dropped };
}

/** Grade one version. `llm` is the same client the writer uses (call(step, {...}) -> { value, usage }). */
export async function reviewTrack({ bank, trackId, llm, now = new Date() }) {
  const t = (bank.tracks || []).find((x) => x.id === trackId);
  if (!t) throw Object.assign(new Error('no such version'), { status: 404 });
  const text = pageTextFor(bank, trackId, now);
  const user = `Grade this résumé for these target job titles: ${(t.targets || []).join(', ') || t.name}.\n\nThe résumé:\n\n${text}`;
  const { value, usage } = await llm.call('review', { skill: reviewerPrompt(), bank: 'You are grading a résumé another agent wrote. The page is in the message below.', user, schema: REVIEW_SCHEMA, effort: 'high', maxTokens: 8000 });
  return { ...cleanReview(value, text), at: now.toISOString(), pageHash: pageHash(bank, t, now), usage };
}

const file = (dir) => path.join(dir, 'resume', 'reviews.json');
export function loadReviews(dir) { try { return JSON.parse(fs.readFileSync(file(dir), 'utf8')); } catch { return {}; } }
export function saveReview(dir, trackId, review) {
  const all = loadReviews(dir);
  const { usage, ...keep } = review;
  all[trackId] = keep;
  const tmp = `${file(dir)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2));
  fs.renameSync(tmp, file(dir));
}
