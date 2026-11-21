// Minimal robots.txt support following RFC 9309:
//  - pick the most specific user-agent group that matches our product token, else "*"
//  - longest matching rule wins; Allow wins a tie
//  - supports "*" wildcards and "$" end anchors
//  - Crawl-delay is read (non-standard but widely used) so the rate limiter can honour it

export function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  let current = null;
  let lastWasAgent = false;

  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], crawlDelay: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    // Sitemap lines are global, not part of any group.
    if (field === 'sitemap') {
      if (value) sitemaps.push(value);
      continue;
    }
    if (!current) continue;
    if (field === 'allow' || field === 'disallow') {
      // An empty Disallow means "allow everything" and adds no rule.
      if (value === '') continue;
      current.rules.push({ allow: field === 'allow', pattern: value });
    } else if (field === 'crawl-delay') {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) current.crawlDelay = n;
    }
  }
  return { groups, sitemaps };
}

function selectGroup(parsed, userAgent) {
  const token = String(userAgent || '').split('/')[0].trim().toLowerCase();
  let best = null;
  let bestLen = -1;
  for (const g of parsed.groups) {
    for (const a of g.agents) {
      if (a !== '*' && token && token.includes(a) && a.length > bestLen) {
        best = g;
        bestLen = a.length;
      }
    }
  }
  if (best) return best;
  // Merge every "*" group (some files repeat it).
  const star = parsed.groups.filter((g) => g.agents.includes('*'));
  if (!star.length) return null;
  return {
    agents: ['*'],
    rules: star.flatMap((g) => g.rules),
    crawlDelay: star.find((g) => g.crawlDelay != null)?.crawlDelay ?? null,
  };
}

function patternToRegex(pattern) {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const escaped = body.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp('^' + escaped + (anchored ? '$' : ''));
}

/** @returns {{ allowed: boolean, crawlDelay: number|null, rule: string|null }} */
export function checkRobots(parsed, userAgent, pathWithQuery) {
  const group = selectGroup(parsed, userAgent);
  if (!group) return { allowed: true, crawlDelay: null, rule: null };
  let match = null;
  for (const r of group.rules) {
    if (!patternToRegex(r.pattern).test(pathWithQuery)) continue;
    const len = r.pattern.length;
    if (!match || len > match.len || (len === match.len && r.allow && !match.allow)) {
      match = { ...r, len };
    }
  }
  return {
    allowed: match ? match.allow : true,
    crawlDelay: group.crawlDelay,
    rule: match ? `${match.allow ? 'Allow' : 'Disallow'}: ${match.pattern}` : null,
  };
}
