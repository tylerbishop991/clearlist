# Auto-apply: owner decisions (M0)

Tyler said "go" on 2026-12-02 (15:52 UTC), accepting every recommendation in `docs/AUTO-APPLY-PLAN.md` (plan v3), section L.

1. **Reading job email:** run the 15-minute Google "Personal" read-only test at M3. If it passes, read the main Gmail read-only. If not, use a new dedicated Gmail fed by a forwarding filter, read over read-only IMAP. The plain Gmail address goes on applications either way.
2. **Standing consent at setup:** submits on Greenhouse, Lever and Ashby that meet every section E condition; privacy-notice acknowledgments; truthfulness certifications once Tyler confirms their wording; a trial of 5 email-confirmed submissions per ATS; a fixed fit threshold chosen from the M0 score spread. Emailed bot-check codes are typed by Tyler, never by Clearlist. Workday account creation is added at M20, after Tyler watches one.
3. **Build order:** the thin path to Greenhouse autopilot first (M0 to M11), then the full inbox (M12 to M15), then the rest.
4. **Standard answers and terms:** EEO and voluntary self-ID declined; salary as a truthful range per role family, midpoint for number-only fields; optional free text left blank; "employers I have worked for", "relatives at employers" and knockout lists entered once at onboarding. An explicit ban on automated access to the site being automated means packet only, with no override. Unclear wording waits for one click. No mention proceeds.
5. **Go or no-go after M0.5:**
   - **Go:** at least 50% of test fills reach Submit unchallenged, and every hand-submitted test gets a confirmation email.
   - **Partial:** 20 to 50% unchallenged, or emailed codes on most Greenhouse submits. Continue.
   - **No-go:** under 20%, or a missing confirmation. Stop the apply track and keep the inbox and packet-only mode.

**Defaults** (changeable in settings):
- 10 submissions a day, 4 minutes apart.
- 1 per employer per day, 3 per employer per 30 days.
- No custom user-agent token.
- New dependencies limited to Playwright and one credential-vault binding (plus an IMAP client and a MIME parser only if the dedicated mailbox is used), all version-pinned.
- Driver order after Greenhouse follows the M0 count of matches per ATS.

**Hard limits** (unchangeable):
- No bot-detection or CAPTCHA evasion, and no headless mode or stealth.
- Respect robots.txt and site terms.
- Never invent experience.
- Approved résumés only, byte-identical.
- Localhost only.
- AI steps run as dedicated Claude Code agents, one task each.
