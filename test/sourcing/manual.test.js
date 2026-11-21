import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../../server/sourcing/store.js';
import { manualCheckList, bestCareersLink } from '../../server/sourcing/manual.js';

test('check-by-hand list: unreadable employers only, largest first, with a careers link and reason', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'manual-')), 'sourcing.db');
  const store = openStore(file);
  const ok = store.upsertEmployer({ slug: 'ok', name: 'Readable', domain: 'ok.test', provenance: [{ employees: 900 }] });
  const b = store.upsertBoard(ok, { ats: 'greenhouse', boardKey: 'ok', supported: true, discoveredVia: 'discovery' });
  store.markBoard(b.id, { status: 'ok', jobCount: 3 });
  const small = store.upsertEmployer({ slug: 'small', name: 'Small Co', domain: 'small.test', provenance: [{ employees: 60 }] });
  store.recordDiscovery(small, 'r', { status: 'blocked', boards: [], visited: [{ url: 'https://small.test/', status: 403 }] });
  const big = store.upsertEmployer({ slug: 'big', name: 'Big Co', domain: 'big.test', provenance: [{ employees: 5000 }] });
  store.upsertBoard(big, { ats: 'icims', boardKey: 'careers-big', supported: false, discoveredVia: 'discovery' });
  store.recordDiscovery(big, 'r', { status: 'unsupported', boards: [], visited: [{ url: 'https://big.test/', finalUrl: 'https://big.test/' }, { url: 'https://big.test/careers', finalUrl: 'https://big.test/careers' }] });
  store.close();

  const list = manualCheckList(file);
  assert.deepEqual(list.map((x) => x.name), ['Big Co', 'Small Co']);
  assert.equal(list[0].url, 'https://big.test/careers');
  assert.match(list[0].reason, /^icims: .*robots/);
  assert.equal(list[1].reason, 'careers site blocks automated visitors');
  assert.equal(bestCareersLink([], 'x.test'), 'https://x.test/');
});
