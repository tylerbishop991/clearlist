// Numbered schema migrations, tracked in SQLite's PRAGMA user_version.
// Rule: migrations are ADDITIVE ONLY (new tables, new columns, new indexes). Nothing is dropped
// or renamed, so the previous release still runs on a migrated store and a rollback never needs
// a restore. test/db/migrations.test.js enforces the rule.

/**
 * Apply every migration newer than the store's version, each in its own transaction.
 * A store newer than this code (a rolled-back release) is left alone: additive migrations mean
 * the older code can still read it.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ version: number, name: string, sql: string }[]} migrations ascending by version
 * @returns {{ from: number, to: number, applied: string[], ahead: boolean }}
 */
export function migrate(db, migrations) {
  const from = db.prepare('PRAGMA user_version').get().user_version;
  const latest = migrations.at(-1)?.version ?? 0;
  const applied = [];
  for (const m of migrations) {
    if (m.version <= from) continue;
    db.exec('BEGIN');
    try {
      db.exec(m.sql);
      // PRAGMA takes no bound parameters; the version is a number from our own list.
      db.exec(`PRAGMA user_version = ${Number(m.version)}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw new Error(`migration ${m.version} (${m.name}) failed: ${err.message}`);
    }
    applied.push(`${m.version} ${m.name}`);
  }
  return { from, to: Math.max(from, latest), applied, ahead: from > latest };
}

/** Statements that would break the additive-only rule. */
export const NON_ADDITIVE = /\b(DROP\s+(TABLE|COLUMN|INDEX|VIEW|TRIGGER)|RENAME\s+(TO|COLUMN)|DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b/i;
