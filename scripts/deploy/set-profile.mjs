// Cutover helper: set or clear "profilePath" in <data>/settings.json through saveSettings, so the
// file is validated and written atomically (PowerShell 5.1 JSON would reformat it).
//   node scripts/deploy/set-profile.mjs <dataDir> set <profile.json>   prints "set" or "kept"
//   node scripts/deploy/set-profile.mjs <dataDir> clear                prints "cleared"
import fs from 'node:fs';
import { loadSettings, saveSettings } from '../../server/config.js';

const [dir, cmd, file] = process.argv.slice(2);
const env = {}; // the file itself, not environment overrides
if (cmd === 'set') {
  if (!file || !fs.existsSync(file)) { console.error(`profile not found: ${file}`); process.exit(1); }
  if (loadSettings({ dir, env }).profilePath) { console.log('kept'); process.exit(0); }
  saveSettings({ profilePath: file }, { dir, env });
  console.log('set');
} else if (cmd === 'clear') {
  saveSettings({ profilePath: null }, { dir, env });
  console.log('cleared');
} else {
  console.error('usage: set-profile.mjs <dataDir> set <profile.json> | clear');
  process.exit(2);
}
