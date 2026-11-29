// Open-ended questions: the interviewer agent reads your jobs, your confirmed facts and what your
// target postings ask for that your facts don't show yet, and asks a few questions that draw out work
// you never wrote down. It writes no facts and no résumé wording. Your answers are saved word for word
// as notes, the reader proposes facts that quote them, and nothing counts until you confirm it.
//
// Code checks every question before you see it: it must build on one of your confirmed facts, be
// open-ended, and never take for granted that you used a tool your facts don't show.
import { AGENTS } from '../agents/index.js';
import { citable, PROJECTS } from './compose.js';
import { confirmedRoles, squash } from './facts.js';
import { findTools } from './checks.js';
import { vocabFor } from './vocab.js';

export const MAX_QUESTIONS = 6;
const ASK_MIN = 40, ASK_MAX = 400;
// A yes/no opening asks you to claim the skill instead of describing the work.
// Also mid-sentence ("When it failed, did you write…?"), but not after a question word ("how did you…").
const YES_NO = /^\s*(did|do|does|have|has|had|are|is|were|was|can|could|would|will)\b|(?<!\b(?:how|what|which|where|when|why|who)\s+)\b(did|do|have|had|were|could|would)\s+you\b/i;

const str = { type: 'string' };
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
export const INTERVIEW_SCHEMA = obj({
  questions: { type: 'array', items: obj({ roleId: str, factId: str, term: str, why: str, ask: str }) },
});

/** What the interviewer sees: confirmed jobs, their confirmed facts (with tools), the gap terms and what was asked before. */
export function interviewInput(bank, gaps, now = new Date()) {
  const facts = [...citable(bank, now).values()].filter((f) => f.kind !== 'exclusion' && f.roleId && f.roleId !== PROJECTS);
  const roles = confirmedRoles(bank).filter((r) => r.kind !== 'education').map(({ id, employer, title, start, end }) => ({ id, employer, title, start, end }));
  const asked = (bank.interview?.questions || []).map((q) => q.ask);
  return {
    roles,
    facts: facts.filter((f) => roles.some((r) => r.id === f.roleId)).map(({ id, roleId, claim, tools }) => ({ id, roleId, claim, tools: tools || [] })),
    gaps: (gaps || []).map((g) => ({ term: g.term, postings: g.postings, versions: (g.versions || []).map((v) => v.name) })),
    asked,
  };
}

/** The user message for the interviewer. */
export function interviewAsk(input) {
  return [
    'Their jobs:', JSON.stringify(input.roles),
    '', 'Their confirmed facts (build each question on one of these, by id):', JSON.stringify(input.facts),
    '', 'What their target postings require that their facts do not show yet (term, how many postings, which versions):', JSON.stringify(input.gaps),
    '', input.asked.length ? `Questions already asked (do not repeat them or ask the same thing again):\n${input.asked.map((a) => `- ${a}`).join('\n')}` : 'No questions asked yet.',
  ].join('\n');
}

/**
 * Why a question can't be shown, or null. Context: { bank, input, vocab, seen:Set }.
 * Presupposition: every tool the question names must already be on a confirmed fact of that job, so
 * it never reads as "you used X"; the gap term it is about goes in `why`, not in the question.
 */
export function questionProblem(q, { input, vocab, seen }) {
  const ask = String(q?.ask || '').replace(/\s+/g, ' ').trim();
  const role = input.roles.find((r) => r.id === q?.roleId);
  if (!role) return 'not one of your confirmed jobs';
  const fact = input.facts.find((f) => f.id === q?.factId);
  if (!fact || fact.roleId !== role.id) return 'does not build on a confirmed fact from that job';
  if (!input.gaps.some((g) => g.term.toLowerCase() === String(q?.term || '').toLowerCase())) return 'not about one of your gaps';
  if (ask.length < ASK_MIN || ask.length > ASK_MAX) return 'too short or too long';
  if (!ask.endsWith('?')) return 'not a question';
  if (YES_NO.test(ask)) return 'a yes/no question';
  // A job's tools include their broader names: a fact naming AWS EKS backs "the Kubernetes cluster".
  const roleTools = new Set(input.facts.filter((f) => f.roleId === role.id).flatMap((f) => f.tools).flatMap((t) => [t, ...(vocab.broader?.[t] || [])]).map((t) => t.toLowerCase()));
  const named = findTools(ask, vocab).map((m) => m.canon);
  const unbacked = named.find((t) => !roleTools.has(t.toLowerCase()));
  if (unbacked) return `names ${unbacked}, which your facts for that job don't show`;
  // No skill from the gap list, by any of its "A or B" halves: those are tools postings want and your facts don't show.
  const said = (w) => new RegExp(`(?<![\\w#+])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w#+])`, 'i').test(ask);
  const gapWord = input.gaps.flatMap((g) => g.term.split(/\s*(?:,|\bor\b)\s*/i)).map((w) => w.trim()).filter(Boolean).find((w) => !roleTools.has(w.toLowerCase()) && said(w));
  if (gapWord) return `names ${gapWord}, a skill your facts don't show yet`;
  const key = squash(ask);
  if (seen.has(key)) return 'already asked';
  seen.add(key);
  return null;
}

/** One interviewer call: up to six checked questions, each with an id; a failing question is dropped, never rewritten. */
export async function askQuestions({ bank, gaps, llm, now = new Date() }) {
  const input = interviewInput(bank, gaps, now);
  if (!input.facts.length) throw Object.assign(new Error('confirm some facts in What we read first: questions build on them'), { status: 400 });
  if (!input.gaps.length) return { questions: [], dropped: [], usage: null };
  const { value, usage } = await llm.call('interview', { skill: AGENTS.interviewer.prompt(), bank: 'You are asking a candidate about work they have not written down. Their jobs, facts and gaps are in the message below.', user: interviewAsk(input), schema: INTERVIEW_SCHEMA, effort: AGENTS.interviewer.effort, maxTokens: 3000, timeoutMs: AGENTS.interviewer.timeoutMs });
  const vocab = vocabFor(bank);
  const seen = new Set(input.asked.map(squash));
  const questions = [], dropped = [];
  const n0 = (bank.interview?.questions || []).length;
  for (const q of Array.isArray(value?.questions) ? value.questions : []) {
    const problem = questionProblem(q, { input, vocab, seen });
    if (problem) { dropped.push({ ask: String(q?.ask || '').slice(0, 200), problem }); continue; }
    if (questions.length >= MAX_QUESTIONS) break;
    questions.push({ id: `Q${n0 + questions.length + 1}`, roleId: q.roleId, factId: q.factId, term: q.term, why: String(q.why || '').replace(/\s+/g, ' ').trim().slice(0, 300), ask: q.ask.replace(/\s+/g, ' ').trim(), status: 'open', answerFile: null, askedAt: now.toISOString() });
  }
  return { questions, dropped, usage };
}
