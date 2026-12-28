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

/** Every well-formed session id in a Cookie header. Cookies are not separated by port, so
 * another local page could plant one with a more specific Path: all are tried, never just the first. */
export function sessionsFrom(cookieHeader) {
  const out = [];
  for (const part of String(cookieHeader || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0 || part.slice(0, i).trim() !== COOKIE) continue;
    const v = part.slice(i + 1).trim();
    if (ID.test(v)) out.push(v);
  }
  return out;
}

/** The first session id in a Cookie header, or null. */
export const sessionFrom = (cookieHeader) => sessionsFrom(cookieHeader)[0] || null;

export function createCsrf({ secret = crypto.randomBytes(32) } = {}) {
  const token = (id) => crypto.createHmac('sha256', secret).update(`csrf:${id}`).digest('base64url');
  return {
    token,
    /**
     * The session for a page view: the existing one, or a new id plus the Set-Cookie to send.
     * issue=false (a page opened from another site, which never sends a SameSite=Strict cookie):
     * no cookie is set, so the session open tabs use survives; that page's token is a throwaway
     * and a reload fixes it.
     */
    session(req, { issue = true } = {}) {
      const id = sessionFrom(req.headers.cookie);
      if (id) return { id, setCookie: null };
      const fresh = crypto.randomBytes(32).toString('base64url');
      return { id: fresh, setCookie: issue ? `${COOKIE}=${fresh}; Path=/; HttpOnly; SameSite=Strict` : null };
    },
    /** Whether a state-changing request carries a session and its token. */
    verify(req) {
      const got = req.headers[HEADER];
      if (typeof got !== 'string') return false;
      const a = Buffer.from(got);
      return sessionsFrom(req.headers.cookie).some((id) => {
        const b = Buffer.from(token(id));
        return a.length === b.length && crypto.timingSafeEqual(a, b);
      });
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

// Things that look like credentials, replaced before any text from outside the app (agent output,
// CLI errors) is served: cloud provider keys/tokens and the values of known secret variables.
const SECRET_VARS = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN',
  'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY',
  'OPENROUTER_API_KEY', 'GROQ_API_KEY', 'DEEPSEEK_API_KEY', 'XAI_API_KEY',
  'CLEARLIST_AI_API_KEY',
];
export function redactSecrets(text, env = process.env) {
  if (typeof text !== 'string') return text;
  let out = text
    .replace(/sk-ant-[A-Za-z0-9_-]{8,}/g, '[redacted]')
    .replace(/sk-proj-[A-Za-z0-9_-]{16,}/g, '[redacted]')
    .replace(/sk-or-v1-[A-Za-z0-9_-]{16,}/g, '[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{24,}\b/g, '[redacted]')
    .replace(/\bgsk_[A-Za-z0-9_-]{20,}\b/g, '[redacted]')
    .replace(/\bAIza[A-Za-z0-9_-]{24,}\b/g, '[redacted]')
    .replace(/\bxai-[A-Za-z0-9_-]{20,}\b/g, '[redacted]');
  for (const k of SECRET_VARS) { const v = env[k]; if (v && v.length >= 8) out = out.split(v).join('[redacted]'); }
  return out;
}
