// The résumé agent run through Claude Code on this PC, so a step uses the person's Claude plan
// instead of a paid API key. Same shape as createClaude: call(step, {...}) -> { value, usage }.
//
// Each call starts one headless `claude -p` with a single dedicated agent ("clearlist-resume")
// whose prompt is the step's skill. It gets no tools, no MCP servers, no settings files and no
// saved session, runs in an empty folder, and must answer in the step's JSON schema.

import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, mkdirSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BudgetError, SetupError, MODEL } from './claude.js';
import { agentFor, agentGuard } from '../agents/index.js';

export const AGENT = 'clearlist-resume';
const TIMEOUT_MS = 15 * 60 * 1000;

/** Claude Code's own features an agent never needs: each is switched off for every run. */
export const LOCKDOWN_ENV = {
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_ORG_MEMORY: '1',
  CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1', CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1', CLAUDE_CODE_DISABLE_POLICY_SKILLS: '1',
  CLAUDE_CODE_DISABLE_CLAUDE_API_SKILL: '1', CLAUDE_CODE_DISABLE_CLAUDE_CODE_SKILL: '1', CLAUDE_CODE_DISABLE_WEB_FETCH: '1',
  CLAUDE_CODE_DISABLE_ATTACHMENTS: '1', CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
  CLAUDE_CODE_DISABLE_WORKFLOWS: '1', CLAUDE_CODE_DISABLE_CRON: '1', CLAUDE_CODE_DISABLE_PROACTIVITY: '1',
  CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1', CLAUDE_CODE_DISABLE_EXPLORE_PLAN_AGENTS: '1', CLAUDE_CODE_DISABLE_ARTIFACT: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY: '1', CLAUDE_CODE_DISABLE_FAST_MODE: '1',
};

const LOGIN = (exe) => `Claude Code is not signed in on this PC, so the résumé agent can't use your Claude plan yet. Open PowerShell, run  & "${exe}" auth login  and sign in with your Claude account, then try again. Nothing was used.`;

const semver = (s) => (String(s).match(/^(\d+)\.(\d+)\.(\d+)$/) || []).slice(1).map(Number);
const newer = (a, b) => { const x = semver(a), y = semver(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };

/** Where Claude Code is: CLEARLIST_CLAUDE_EXE, else `claude` on PATH, else the newest copy the Claude desktop app installed. */
export function findClaudeExe(env = process.env) {
  if (env.CLEARLIST_CLAUDE_EXE) return env.CLEARLIST_CLAUDE_EXE;
  try {
    const hit = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['claude'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/).find((l) => (process.platform === 'win32' ? /claude\.exe$/i : /claude$/).test(l.trim()));
    if (hit) return hit.trim();
  } catch { /* not on PATH */ }
  const root = env.APPDATA ? join(env.APPDATA, 'Claude', 'claude-code') : null;
  if (root && existsSync(root)) {
    const versions = readdirSync(root).filter((v) => semver(v).length === 3).sort(newer).reverse();
    for (const v of versions) {
      for (const sub of readdirSync(join(root, v))) {
        const exe = join(root, v, sub, process.platform === 'win32' ? 'claude.exe' : 'claude');
        if (existsSync(exe)) return exe;
      }
    }
  }
  return null;
}

/** Runs the CLI once: resolves { code, stdout, stderr }. Injectable in tests. */
function runCli(exe, args, { input, cwd, env, timeoutMs = TIMEOUT_MS }) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { cwd, env, windowsHide: true });
    let stdout = '', stderr = '', timedOut = false;
    // Whole characters only: an accented letter split across two chunks must not turn into junk.
    p.stdout.setEncoding('utf8');
    p.stderr.setEncoding('utf8');
    const timer = setTimeout(() => {
      timedOut = true;
      p.kill();
      // Stop the whole tree on Windows if it doesn't exit on its own.
      setTimeout(() => { if (p.exitCode === null && process.platform === 'win32') spawn('taskkill', ['/T', '/F', '/PID', String(p.pid)], { windowsHide: true }).on('error', () => {}); }, 5000).unref();
    }, timeoutMs);
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error(`the résumé agent took longer than ${Math.round(timeoutMs / 60000)} minutes and was stopped`));
      else resolve({ code, stdout, stderr });
    });
    // If it exits before reading everything, the write fails; its exit code says why.
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
}

/** Which account Claude Code is signed in with, or null when it can't say. */
async function signIn(run, bin, env, cwd) {
  try {
    const out = await run(bin, ['auth', 'status'], { input: '', cwd, env, timeoutMs: 30000 });
    return JSON.parse(String(out.stdout).slice(String(out.stdout).indexOf('{')));
  } catch { return null; }
}

/**
 * @param {{ exe?: string|null, model?: string, capUsd?: number, run?: Function, env?: object, workRoot?: string }} opts
 * `capUsd` caps what a run may use, counted the way Claude Code reports it (your plan's usage, not a bill).
 */
export function createClaudeCode({ exe = undefined, model = MODEL, capUsd = 2.5, run = runCli, env = process.env, workRoot } = {}) {
  if (!(Number.isFinite(capUsd) && capUsd > 0)) throw new Error(`the usage cap must be a positive number of dollars, not ${capUsd}`);
  const bin = exe === undefined ? findClaudeExe(env) : exe;
  let spent = 0;
  let billing = 'plan';
  let checked = false;
  return {
    get billing() { return billing; },
    get spent() { return spent; },
    async call(step, { skill, bank, user, schema, effort = 'high', timeoutMs = undefined }) {
      if (!bin) throw new SetupError('Claude Code was not found on this PC. Install the Claude desktop app (or Claude Code), sign in, then try again. Nothing was used.');
      // Every step belongs to exactly one agent: its own prompt rules, model and time limit; any other step is refused.
      const agent = agentFor(step);
      const name = agent.name;
      const useModel = agent.model || model;
      const limit = timeoutMs || agent.timeoutMs;
      const left = capUsd - spent;
      if (left <= 0.01) throw new BudgetError(`stopped before "${step}": this run has used $${spent.toFixed(2)} of its $${capUsd.toFixed(2)} cap`);
      // An empty folder of its own, so no project instructions or files are picked up.
      if (workRoot) mkdirSync(workRoot, { recursive: true });
      const cwd = mkdtempSync(workRoot ? join(workRoot, 'run-') : join(tmpdir(), 'clearlist-agent-'));
      try {
        const system = join(cwd, 'system.md');
        writeFileSync(system, agentGuard(agent) + skill);
        const args = ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(schema), '--system-prompt-file', system, '--name', name,
          '--model', useModel, '--effort', effort, '--tools', '', '--max-budget-usd', left.toFixed(2),
          '--no-session-persistence', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--permission-prompts', 'none',
          '--permission-mode', 'dontAsk', '--disallowed-tools', 'Bash,PowerShell,Edit,Write,NotebookEdit,WebFetch,WebSearch,Agent'];
        // Use the signed-in Claude plan: an API key in the environment would be billed instead.
        const childEnv = { ...env };
        const keep = new Set(['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_GIT_BASH_PATH']);
        for (const k of Object.keys(childEnv)) {
          const K = k.toUpperCase(); // Windows names ignore case
          if (keep.has(K)) continue;
          if (K === 'ANTHROPIC_API_KEY' || K === 'ANTHROPIC_AUTH_TOKEN' || K === 'ANTHROPIC_BASE_URL' || K === 'CLAUDECODE' || K.startsWith('CLAUDE_CODE_')) delete childEnv[k];
        }
        Object.assign(childEnv, LOCKDOWN_ENV);
        if (!checked) {
          // Say "no API charge" only for a Claude plan sign-in; a Console sign-in is billed.
          checked = true;
          const who = await signIn(run, bin, childEnv, cwd);
          if (who && who.loggedIn === false) throw new SetupError(LOGIN(bin));
          if (who && who.authMethod && who.authMethod !== 'claude.ai') billing = 'console';
        }
        const input = `Here is the person's bank:\n\n${bank}\n\n---\n\n${user}`;
        let out;
        try { out = await run(bin, args, { input, cwd, env: childEnv, ...(limit ? { timeoutMs: limit } : {}) }); } catch (e) {
          if (e?.code === 'ENOENT') throw new SetupError(`Claude Code was not found at ${bin}. Install or update the Claude desktop app, then try again. Nothing was used.`);
          throw e;
        }
        let res;
        try { res = JSON.parse(String(out.stdout).trim().split(/\r?\n/).filter((l) => l.startsWith('{')).pop() || ''); } catch {
          throw new Error(`the résumé agent gave no readable answer for "${step}" (exit ${out.code})${out.stderr ? `: ${String(out.stderr).slice(0, 200)}` : ''}`);
        }
        const used = Number(res.total_cost_usd) || 0;
        spent += used;
        const said = String(res.result || '');
        if (res.is_error) {
          if (/not logged in|\/login|authenticat/i.test(said)) throw new SetupError(LOGIN(bin));
          if (/usage limit|rate limit|limit reached/i.test(said)) throw new Error(`your Claude plan's usage limit is reached for now: ${said.slice(0, 200)}`);
          if (/budget/i.test(said) || res.subtype === 'error_max_budget_usd') throw new BudgetError(`stopped during "${step}": it reached this run's $${capUsd.toFixed(2)} usage cap`);
          throw new Error(`the résumé agent failed on "${step}": ${said.slice(0, 300) || res.subtype || 'unknown error'}`);
        }
        let value = res.structured_output;
        if (value === undefined) {
          try { value = JSON.parse(said.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new Error(`the "${step}" answer was not valid JSON`); }
        }
        return { value, usage: { ...(res.usage || {}), costUsd: used, billing } };
      } finally {
        try { rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* a leftover temp folder is harmless */ }
      }
    },
  };
}
