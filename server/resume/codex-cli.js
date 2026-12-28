// Runs Clearlist's résumé steps non-interactively through the OpenAI Codex CLI (`codex exec`)
// on the user's signed-in ChatGPT plan, enforcing read-only ephemeral sandboxing and JSON Schema output.

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { agentFor, agentGuard } from '../agents/index.js';
import { SetupError } from './claude.js';
import { toOpenAiStrictSchema, stripJsonFences } from './openai-api.js';

const TIMEOUT_MS = 12 * 60 * 1000;

/** Finds a direct spawn-safe Codex launcher (resolves npm's codex.js on Windows to avoid .cmd shell issues). */
export function findCodexLauncher(env = process.env) {
  if (env.CLEARLIST_CODEX_EXE) {
    const p = env.CLEARLIST_CODEX_EXE;
    return /\.m?js$/i.test(p) ? { exe: process.execPath, prefixArgs: [p], label: p } : { exe: p, prefixArgs: [], label: p };
  }
  if (env.APPDATA) {
    const npmJs = path.join(env.APPDATA, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (fs.existsSync(npmJs)) return { exe: process.execPath, prefixArgs: [npmJs], label: 'codex' };
  }
  try {
    const hits = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['codex'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    for (const h of hits) {
      if (/\.cmd$/i.test(h)) {
        const dir = path.dirname(h);
        const js = path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
        if (fs.existsSync(js)) return { exe: process.execPath, prefixArgs: [js], label: 'codex' };
      } else if (!/\.ps1$/i.test(h)) {
        return { exe: h, prefixArgs: [], label: h };
      }
    }
  } catch { /* not installed */ }
  return null;
}

function runProcess(exe, args, { input = '', cwd, env, timeoutMs = TIMEOUT_MS }) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { cwd, env, windowsHide: true });
    let stdout = '', stderr = '', timedOut = false;
    p.stdout.setEncoding('utf8');
    p.stderr.setEncoding('utf8');
    const timer = setTimeout(() => {
      timedOut = true;
      p.kill();
      setTimeout(() => {
        if (p.exitCode === null && process.platform === 'win32') {
          spawn('taskkill', ['/T', '/F', '/PID', String(p.pid)], { windowsHide: true }).on('error', () => {});
        }
      }, 5000).unref();
    }, timeoutMs);
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error(`Codex CLI took longer than ${Math.round(timeoutMs / 60000)} minutes and was stopped`));
      else resolve({ code, stdout, stderr });
    });
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
}

export function createCodexCli({ launcher = undefined, model = undefined, run = runProcess, env = process.env } = {}) {
  const bin = launcher === undefined ? findCodexLauncher(env) : launcher;
  let checked = false;

  return {
    get billing() { return 'plan'; },
    get spent() { return 0; },
    async call(step, { skill, bank, user, schema, timeoutMs = undefined, model: pin = undefined }) {
      const agent = agentFor(step);
      if (!bin) {
        throw new SetupError('OpenAI Codex CLI was not found on this PC. Install `@openai/codex` and run `codex login`, or choose another AI provider in Settings. Nothing was used.');
      }

      // Strip API keys so Codex runs strictly on the signed-in ChatGPT subscription plan.
      const childEnv = { ...env };
      for (const k of Object.keys(childEnv)) {
        const K = k.toUpperCase();
        if (K === 'OPENAI_API_KEY' || K === 'OPENAI_BASE_URL') delete childEnv[k];
      }

      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-codex-'));
      const tag = crypto.randomBytes(6).toString('hex');
      const schemaFile = path.join(workDir, `schema-${tag}.json`);
      const outFile = path.join(workDir, `out-${tag}.json`);

      try {
        if (!checked) {
          checked = true;
          const status = await run(bin.exe, [...bin.prefixArgs, 'login', 'status'], { input: '', cwd: workDir, env: childEnv, timeoutMs: 20000 });
          const combined = `${status.stdout || ''}\n${status.stderr || ''}`;
          if (status.code !== 0 || /not logged in|logged out/i.test(combined) || !/logged in/i.test(combined)) {
            throw new SetupError('Codex CLI is not signed in on this PC. Open PowerShell, run `codex login`, and sign in with your ChatGPT account (or pick another AI provider in Settings). Nothing was used.');
          }
        }

        const strictSchema = toOpenAiStrictSchema(schema);
        fs.writeFileSync(schemaFile, JSON.stringify(strictSchema), 'utf8');

        const useModel = [pin, model, env.CLEARLIST_AI_MODEL].find((m) => m && !/^claude-/i.test(m));
        const args = [
          ...bin.prefixArgs,
          'exec',
          '-s', 'read-only',
          '--ephemeral',
          '--skip-git-repo-check',
          '--ignore-user-config',
          '--color', 'never',
          '--output-schema', schemaFile,
          '-o', outFile,
          ...(useModel ? ['-m', useModel] : []),
          '-',
        ];

        const prompt = [
          'You are running a pure text-to-JSON step for Clearlist. Do NOT run any shell commands or inspect files. Read the instructions, bank, and input below and emit ONLY the JSON matching the output schema.',
          '',
          agentGuard(agent) + skill,
          '',
          '---',
          '',
          'Here is the person\'s bank:',
          '',
          bank,
          '',
          '---',
          '',
          user,
        ].join('\n');

        const out = await run(bin.exe, args, {
          input: prompt,
          cwd: workDir,
          env: childEnv,
          timeoutMs: timeoutMs || agent.timeoutMs || TIMEOUT_MS,
        });

        const rawFile = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : '';
        const text = stripJsonFences(rawFile || out.stdout || '');
        if (!text) {
          const detail = `${out.stderr || ''} ${out.stdout || ''}`.trim().slice(0, 240);
          if (/not logged in|login|unauthorized|401/i.test(detail)) {
            throw new SetupError('Codex CLI session expired. Run `codex login` in PowerShell, then try again. Nothing was used.');
          }
          throw new Error(`Codex CLI returned no JSON output for "${step}" (exit ${out.code})${detail ? `: ${detail}` : ''}`);
        }

        let value;
        try { value = JSON.parse(text); } catch {
          throw new Error(`the "${step}" answer from Codex CLI was not valid JSON`);
        }
        return { value, usage: { costUsd: 0, billing: 'plan' } };
      } finally {
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* best effort */ }
      }
    },
  };
}
