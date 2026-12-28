// Runs Clearlist's résumé steps non-interactively through the Google Gemini CLI (`gemini`)
// in read-only plan mode (`--approval-mode plan -o json`) on the user's signed-in Google account.

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentFor, agentGuard } from '../agents/index.js';
import { SetupError } from './claude.js';
import { toOpenAiStrictSchema, stripJsonFences } from './openai-api.js';

const TIMEOUT_MS = 12 * 60 * 1000;

export function findGeminiLauncher(env = process.env) {
  if (env.CLEARLIST_GEMINI_EXE) {
    const p = env.CLEARLIST_GEMINI_EXE;
    return /\.m?js$/i.test(p) ? { exe: process.execPath, prefixArgs: [p], label: p } : { exe: p, prefixArgs: [], label: p };
  }
  if (env.APPDATA) {
    const npmJs = path.join(env.APPDATA, 'npm', 'node_modules', '@google', 'gemini-cli', 'bundle', 'gemini.js');
    if (fs.existsSync(npmJs)) return { exe: process.execPath, prefixArgs: [npmJs], label: 'gemini' };
  }
  try {
    const hits = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['gemini'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    for (const h of hits) {
      if (/\.cmd$/i.test(h)) {
        const js = path.join(path.dirname(h), 'node_modules', '@google', 'gemini-cli', 'bundle', 'gemini.js');
        if (fs.existsSync(js)) return { exe: process.execPath, prefixArgs: [js], label: 'gemini' };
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
      if (timedOut) reject(new Error(`Gemini CLI took longer than ${Math.round(timeoutMs / 60000)} minutes and was stopped`));
      else resolve({ code, stdout, stderr });
    });
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
}

export function createGeminiCli({ launcher = undefined, model = undefined, run = runProcess, env = process.env } = {}) {
  const bin = launcher === undefined ? findGeminiLauncher(env) : launcher;

  return {
    get billing() { return 'plan'; },
    get spent() { return 0; },
    async call(step, { skill, bank, user, schema, timeoutMs = undefined, model: pin = undefined }) {
      const agent = agentFor(step);
      if (!bin) {
        throw new SetupError('Google Gemini CLI was not found on this PC. Install `@google/gemini-cli` and sign in, or choose another AI provider in Settings. Nothing was used.');
      }

      const childEnv = { ...env };
      for (const k of Object.keys(childEnv)) {
        const K = k.toUpperCase();
        if (K === 'GEMINI_API_KEY' || K === 'GOOGLE_API_KEY') delete childEnv[k];
      }

      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-gemini-'));
      try {
        const strictSchema = toOpenAiStrictSchema(schema);
        const useModel = [pin, model, env.CLEARLIST_AI_MODEL].find((m) => m && !/^claude-/i.test(m));
        const args = [
          ...bin.prefixArgs,
          '--approval-mode', 'plan',
          '-o', 'json',
          ...(useModel ? ['-m', useModel] : []),
          '-p', 'Read stdin and output ONLY a single raw JSON object strictly conforming to the required JSON Schema. Do not wrap in commentary or call tools.',
        ];

        const prompt = [
          agentGuard(agent) + skill,
          '',
          'REQUIRED OUTPUT JSON SCHEMA:',
          JSON.stringify(strictSchema),
          '',
          '---',
          'PERSON BANK:',
          bank,
          '',
          '---',
          user,
        ].join('\n');

        const out = await run(bin.exe, args, {
          input: prompt,
          cwd: workDir,
          env: childEnv,
          timeoutMs: timeoutMs || agent.timeoutMs || TIMEOUT_MS,
        });

        const combinedErr = `${out.stderr || ''}\n${out.stdout || ''}`;
        if (out.code !== 0 && /login|auth|sign in|credential|API key/i.test(combinedErr)) {
          throw new SetupError('Gemini CLI is not signed in on this PC. Run `gemini` once in PowerShell to sign in with Google, or choose another AI provider in Settings. Nothing was used.');
        }

        const rawOut = String(out.stdout || '').trim();
        const firstBrace = rawOut.indexOf('{');
        if (firstBrace < 0) {
          throw new Error(`Gemini CLI gave no JSON output for "${step}" (exit ${out.code})${out.stderr ? `: ${String(out.stderr).slice(0, 200)}` : ''}`);
        }
        const outer = JSON.parse(rawOut.slice(firstBrace));
        if (outer?.error) {
          const em = typeof outer.error === 'string' ? outer.error : JSON.stringify(outer.error);
          if (/auth|login|credential/i.test(em)) throw new SetupError(`Gemini CLI requires sign-in: ${em.slice(0, 200)}`);
          throw new Error(`Gemini CLI failed on "${step}": ${em.slice(0, 240)}`);
        }
        const innerText = typeof outer?.response === 'string' ? stripJsonFences(outer.response) : null;
        const value = innerText != null ? JSON.parse(innerText) : outer;
        return { value, usage: { costUsd: 0, billing: 'plan' } };
      } catch (e) {
        if (e instanceof SetupError) throw e;
        if (e instanceof SyntaxError) throw new Error(`the "${step}" answer from Gemini CLI was not valid JSON`);
        throw e;
      } finally {
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* best effort */ }
      }
    },
  };
}
