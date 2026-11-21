import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');

export function fixture(rel) {
  return fs.readFileSync(path.join(FIXTURES, rel), 'utf8');
}

export function jsonFixture(rel) {
  return JSON.parse(fixture(rel));
}

/**
 * Fake of the polite HTTP client interface (request/getJson/postJson/stats).
 * routes: { 'METHOD url' | 'url': string | object | Error | (body) => any }
 */
export function fakeHttp(routes) {
  const calls = [];
  const stats = { requests: 0, retries: 0, robotsBlocked: 0, errors: 0 };
  function resolve(method, url, body) {
    calls.push({ method, url, body });
    stats.requests++;
    const r = routes[`${method} ${url}`] ?? routes[url];
    if (r === undefined) {
      const err = new Error(`HTTP 404 for ${url}`);
      err.status = 404;
      throw err;
    }
    const v = typeof r === 'function' ? r(body) : r;
    if (v instanceof Error) throw v;
    return v;
  }
  return {
    calls,
    stats,
    async request(url, { method = 'GET', body } = {}) {
      const v = resolve(method, url, body);
      return { status: 200, url: v?.finalUrl ?? url, text: typeof v === 'string' ? v : v.text ?? JSON.stringify(v) };
    },
    async robotsSitemaps(origin) {
      return routes[`sitemaps ${origin}`] || [];
    },
    async getJson(url) {
      const v = resolve('GET', url);
      return typeof v === 'string' ? JSON.parse(v) : v;
    },
    async postJson(url, payload) {
      const v = resolve('POST', url, payload);
      return typeof v === 'string' ? JSON.parse(v) : v;
    },
  };
}
