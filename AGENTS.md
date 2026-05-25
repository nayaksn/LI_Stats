# Repository Agent Guide

## Conventions

- Keep the original Python `linkedin_api` package stable unless a change is needed by the requested behavior.
- New company engagement analyzer code lives in `src/` and is TypeScript with `strict` checking.
- Prefer small modules with clear responsibilities: company identity, feed fetching, parsing, engagement extraction, export, session support, logging, and CLI orchestration.
- Write output artifacts to `output/` and debugging artifacts to `debug/`.

## Scraping Philosophy

- Use LinkedIn Voyager authenticated requests as the primary data source.
- Do not make CSS selectors, DOM shape, Selenium flows, or rendered HTML the core extraction path.
- Treat Playwright as a session helper only: persistent Chrome profile, non-headless, no automated credential entry, and reusable cookies.
- Keep request volume low, pace requests, and prefer pagination over broad probing.

## Voyager-First Architecture

- Reuse the same Voyager concepts already present in this repository: `https://www.linkedin.com/voyager/api`, browser-like headers, CSRF token from `JSESSIONID`, and company feed endpoints.
- Company post fetching should use `/feed/updates` with `q=companyFeedByUniversalName` and `companyUniversalName`.
- Company identity lookup should use `/organization/companies` with `q=universalName`.
- Add new endpoints only when they improve API-first extraction and are observable through Voyager behavior.

## Anti-Fragile Parsing Patterns

- LinkedIn changes response schemas often. Prefer tolerant field discovery, optional chaining, and safe fallbacks.
- Never assume one exact nested path when multiple known Voyager layouts can contain the same metric.
- Log missing fields and parsing failures with enough context to debug, but keep partial exports flowing.
- Save raw Voyager payloads and normalized payloads for inspection.
- Deduplicate by URN or activity/share identity before normalizing.
