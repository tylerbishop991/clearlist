// Build the public repository from an ALLOWLIST of files (never an exclusion list), so nothing
// personal or out of scope can slip in by default.
//   node scripts/export-public.mjs <targetDir> [--name <package-name>]
// Copies the allowlisted files, writes a minimal package.json and README, and leaves git to the caller.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Directories copied whole, and single files. Everything else stays private. */
export const ALLOWLIST = {
  dirs: ['server/sourcing', 'test', 'data/seeds'],
  files: [
    'docs/SOURCING.md',
    'scripts/build-dfw-seeds.mjs',
    'scripts/coverage-report.mjs',
    'scripts/scan-secrets.mjs',
    'scripts/export-public.mjs',
  ],
};

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (/\.bak(-|$)/.test(e.name)) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

export function exportPublic(target, { name = 'clearlist' } = {}) {
  fs.mkdirSync(target, { recursive: true });
  for (const d of ALLOWLIST.dirs) copyDir(path.join(root, d), path.join(target, d));
  for (const f of ALLOWLIST.files) {
    fs.mkdirSync(path.dirname(path.join(target, f)), { recursive: true });
    fs.copyFileSync(path.join(root, f), path.join(target, f));
  }
  const pkg = {
    name,
    version: '0.1.0',
    private: true,
    type: 'module',
    description: 'Finds IT jobs straight from Dallas-Fort Worth employers\' own job systems, politely (robots.txt, rate limits), with tests and run metrics.',
    engines: { node: '>=24' },
    scripts: {
      test: 'node --test "test/**/*.test.js"',
      'seeds:build': 'node scripts/build-dfw-seeds.mjs',
      'source:dfw': 'node server/sourcing/cli.js',
      'source:report': 'node scripts/coverage-report.mjs',
      'scan:secrets': 'node scripts/scan-secrets.mjs --tree .',
    },
  };
  fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  fs.writeFileSync(
    path.join(target, '.gitignore'),
    ['node_modules/', '.env', '.env.*', 'data/*', '!data/seeds/', '*.db', '*.db-*', '*.log', 'data/logs/', 'data/cache/', ''].join('\n')
  );
  fs.writeFileSync(
    path.join(target, 'README.md'),
    `# ${name}\n\nFinds IT jobs straight from Dallas–Fort Worth employers' own job systems instead of job boards: ` +
      'Greenhouse, Lever, Ashby, Workday, Oracle Recruiting, Eightfold, Jobvite and ADP readers, plus a sitemap and ' +
      'schema.org JobPosting reader for JavaScript-heavy careers sites. Every request respects robots.txt and per-host rate limits.\n\n' +
      '## Run it\n\n```\nnpm test                # unit and fixture tests\nnpm run source:dfw      # collect jobs into data/sourcing.db\nnpm run source:report   # coverage report\n```\n\n' +
      'Requires Node 24 or later (built-in SQLite). Design notes: [docs/SOURCING.md](docs/SOURCING.md).\n\n' +
      'Status: pre-release. A fuller README, status page and incident write-up come with Release 0.\n'
  );
  return target;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { name: { type: 'string' } } });
  if (!positionals[0]) {
    console.error('usage: node scripts/export-public.mjs <targetDir> [--name <package-name>]');
    process.exit(2);
  }
  const target = path.resolve(positionals[0]);
  if (path.relative(root, target).split(path.sep)[0] !== '..') {
    console.error('target must be outside this repository');
    process.exit(2);
  }
  exportPublic(target, { name: values.name });
  console.log(`exported allowlist to ${target}`);
}
