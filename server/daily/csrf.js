// Cross-site request forgery protection for the local page (auto-apply plan C8). Every
// state-changing request must carry:
//   - the session cookie: random, HttpOnly, SameSite=Strict, set on the first page view;
//   - the matching token in the x-clearlist-csrf header. The token is an HMAC of the session id
//     under a per-process secret, so only our own pages, which embed it in a <meta> tag, can know it.
// Origin, Host and Sec-Fetch-Site are checked in app.js before this.
import crypto from 'node:crypto';

export const COOKIE = 'clearlist_session';
export const HEADER = 'x-clearlist-csrf';
const ID = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url

/** The session id from a Cookie header, or null. */
export function sessionFrom(cookieHeader) {
  for (const part of String(cookieHeader || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0 || part.slice(0, i).trim() !== COOKIE) continue;
    const v = part.slice(i + 1).trim();
    if (ID.test(v)) return v;
  }
  return null;
}

export function createCsrf({ secret = crypto.randomBytes(32) } = {}) {
  const token = (id) => crypto.createHmac('sha256', secret).update(`csrf:${id}`).digest('base64url');
  return {
    token,
    /** The session for a page view: the existing one, or a new id plus the Set-Cookie to send. */
    session(req) {
      const id = sessionFrom(req.headers.cookie);
      if (id) return { id, setCookie: null };
      const fresh = crypto.randomBytes(32).toString('base64url');
      return { id: fresh, setCookie: `${COOKIE}=${fresh}; Path=/; HttpOnly; SameSite=Strict` };
    },
    /** Whether a state-changing request carries a session and its token. */
    verify(req) {
      const id = sessionFrom(req.headers.cookie);
      const got = req.headers[HEADER];
      if (!id || typeof got !== 'string') return false;
      const a = Buffer.from(got);
      const b = Buffer.from(token(id));
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    },
    /** Headers for a fresh, valid session: for tests and local tools that drive the API. */
    headers() {
      const id = crypto.randomBytes(32).toString('base64url');
      return { cookie: `${COOKIE}=${id}`, [HEADER]: token(id) };
    },
  };
}

/** The page with the token in a <meta> tag the client scripts read. */
export function withToken(html, tok) {
  const meta = `<meta name="clearlist-csrf" content="${tok}">`;
  return /<head>/i.test(html) ? html.replace(/<head>/i, `<head>${meta}`) : `${meta}${html}`;
}
