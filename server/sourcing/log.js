// Structured logger: one JSON object per line, every line tagged with the run ID.
// Writes to stderr (so CLI stdout stays clean) and, optionally, to a JSONL file.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

export function newRunId() {
  return `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}-${crypto.randomBytes(3).toString('hex')}`;
}

/**
 * @param {object} opts
 * @param {string} [opts.runId]
 * @param {string} [opts.level]   minimum level (debug|info|warn|error)
 * @param {string} [opts.file]    optional JSONL file path to append to
 * @param {boolean} [opts.console] write to stderr (default true)
 * @param {(line: object) => void} [opts.sink] extra sink, used by tests
 */
export function createLogger({ runId = newRunId(), level = process.env.LOG_LEVEL || 'info', file, console: toConsole = true, sink } = {}) {
  const min = LEVELS[level] ?? LEVELS.info;
  if (file) fs.mkdirSync(path.dirname(file), { recursive: true });

  function emit(lvl, msg, fields = {}) {
    if (LEVELS[lvl] < min) return;
    const line = { ts: new Date().toISOString(), level: lvl, runId, msg, ...fields };
    if (fields.err instanceof Error) line.err = { message: fields.err.message, code: fields.err.code, status: fields.err.status };
    const text = JSON.stringify(line);
    if (toConsole) process.stderr.write(text + '\n');
    if (file) fs.appendFileSync(file, text + '\n');
    if (sink) sink(line);
  }

  return {
    runId,
    debug: (m, f) => emit('debug', m, f),
    info: (m, f) => emit('info', m, f),
    warn: (m, f) => emit('warn', m, f),
    error: (m, f) => emit('error', m, f),
    child(extra) {
      const parent = this;
      return {
        runId,
        debug: (m, f) => parent.debug(m, { ...extra, ...f }),
        info: (m, f) => parent.info(m, { ...extra, ...f }),
        warn: (m, f) => parent.warn(m, { ...extra, ...f }),
        error: (m, f) => parent.error(m, { ...extra, ...f }),
        child: (more) => parent.child({ ...extra, ...more }),
      };
    },
  };
}

export const silentLogger = createLogger({ console: false, level: 'error' });
