# Clearlist

Finds IT jobs straight from Dallas–Fort Worth employers' own job systems instead of job boards: Greenhouse, Lever, Ashby, Workday, Oracle Recruiting, Eightfold, Jobvite and ADP readers, plus a sitemap and schema.org JobPosting reader for JavaScript-heavy careers sites. Every request respects robots.txt and per-host rate limits.

## Run it

```
npm test                # unit and fixture tests
npm run source:dfw      # collect jobs into data/sourcing.db
npm run source:report   # coverage report
```

Requires Node 24 or later (built-in SQLite). Design notes: [docs/SOURCING.md](docs/SOURCING.md).

Status: pre-release. A fuller README, status page and incident write-up come with Release 0.
