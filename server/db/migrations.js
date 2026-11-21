// Numbered schema migrations, tracked in SQLite's PRAGMA user_version.
// Rule: migrations are ADDITIVE ONLY (new tables, new columns, new non-unique indexes). Nothing is
// dropped, renamed or made stricter, so the previous release still runs on a migrated store and a
// rollback never needs a restore. test/db/migrations.test.js checks this on the real schema with
// schemaChanges(): it applies each migration to a scratch database and compares the shapes.

// Migrations run inside our transaction; one that commits or rolls back itself would break that.
// (Checked at statement starts, so a trigger body's BEGIN ... END is not caught.)
const TX_CONTROL = /^\s*(BEGIN(\s+(DEFERRED|IMMEDIATE|EXCLUSIVE))?(\s+TRANSACTION)?\s*;|COMMIT|ROLLBACK|END\s+TRANSACTION|SAVEPOINT|RELEASE)\b/im;

/**
 * Apply every migration newer than the store's version, all in one IMMEDIATE transaction: a
 * second process opening the store at the same time waits (busy_timeout), then sees the new
 * version and applies nothing. A failure rolls everything back and names the migration.
 * A store newer than this code (a rolled-back release) is left alone; callers should warn.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ version: number, name: string, sql: string }[]} migrations ascending by version
 * @returns {{ from: number, to: number, applied: string[], ahead: boolean }}
 */
export function migrate(db, migrations) {
  for (const m of migrations) {
    if (TX_CONTROL.test(m.sql)) throw new Error(`migration ${m.version} (${m.name}) must not begin, commit or roll back a transaction`);
  }
  const latest = migrations.at(-1)?.version ?? 0;
  const applied = [];
  let current = null;
  db.exec('BEGIN IMMEDIATE');
  try {
    const from = db.prepare('PRAGMA user_version').get().user_version;
    for (const m of migrations) {
      if (m.version <= from) continue;
      current = m;
      db.exec(m.sql);
      // PRAGMA takes no bound parameters; the version is a number from our own list.
      db.exec(`PRAGMA user_version = ${Number(m.version)}`);
      applied.push(`${m.version} ${m.name}`);
    }
    db.exec('COMMIT');
    return { from, to: Math.max(from, latest), applied, ahead: from > latest };
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* SQLite may already have rolled back */ }
    throw new Error(current ? `migration ${current.version} (${current.name}) failed: ${err.message}` : err.message);
  }
}

/** Tables, their columns, and indexes (with uniqueness) of a database. */
export function schemaShape(db) {
  const tables = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    // NOTNULL is an SQL keyword, so the column is quoted and aliased.
    tables[name] = db.prepare('SELECT name, "notnull" AS required FROM pragma_table_info(?)').all(name)
      .map((c) => ({ name: c.name, notNull: Boolean(c.required) }));
  }
  const indexes = {};
  for (const table of Object.keys(tables)) {
    for (const ix of db.prepare('SELECT name, "unique" AS isUnique FROM pragma_index_list(?)').all(table)) {
      indexes[ix.name] = { table, unique: Boolean(ix.isUnique) };
    }
  }
  return { tables, indexes };
}

/**
 * Ways `after` is not a pure extension of `before`: a table, column or index gone, or a new
 * constraint that older code's inserts could violate (a NOT NULL column without a default is
 * rejected by SQLite's ADD COLUMN anyway; a new UNIQUE index on an existing table is not).
 */
export function schemaChanges(before, after) {
  const problems = [];
  for (const [table, cols] of Object.entries(before.tables)) {
    if (!after.tables[table]) { problems.push(`table ${table} removed or renamed`); continue; }
    const now = new Map(after.tables[table].map((c) => [c.name, c]));
    for (const c of cols) {
      if (!now.has(c.name)) problems.push(`column ${table}.${c.name} removed or renamed`);
      else if (!c.notNull && now.get(c.name).notNull) problems.push(`column ${table}.${c.name} became NOT NULL`);
    }
  }
  for (const [name, ix] of Object.entries(before.indexes)) {
    if (!after.indexes[name]) problems.push(`index ${name} removed`);
  }
  for (const [name, ix] of Object.entries(after.indexes)) {
    if (!before.indexes[name] && ix.unique && before.tables[ix.table]) problems.push(`new unique index ${name} on existing table ${ix.table}`);
  }
  return problems;
}
