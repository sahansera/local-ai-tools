# Registry refresh and deployment

The site stays static on GitHub Pages. Registry packages are never installed or executed by ingestion or compatibility checks.

## Data flow

`Refresh registries` runs daily or manually on main. It installs with the frozen lockfile, audits dependencies, restores the last validated snapshots, and stages both upstream sources before promoting any files. Network requests have a 15-second deadline including body consumption, at most three attempts, exponential backoff, and a 10-second cap on Retry-After. Non-transient HTTP errors and invalid JSON fail immediately. MCP pagination rejects repeated cursors and stops at 1,000 pages; subprocesses also have a 20-minute deadline.

The entire candidate dataset must pass structural validation, contain both nonempty sources, preserve discovery/enrichment provenance, and avoid duplicate identities. A drop below half the previous source count is rejected for review. Fetch dates must be within 30 days and cannot be more than five minutes in the future. A valid previous dataset is retained unchanged if refresh fails; without valid fallback the job fails. Detail enrichment remains optional: failed detail requests preserve unknown classifications rather than asserting capabilities.

Only after catalogue validation, a full build and route verification does the workflow save a new last-known-good cache and upload the run's snapshot artifact. Failed candidates never update that cache. Restoring a snapshot never changes its fetch date. Cache/artifact eviction can happen; neither is permanent storage.

`Deploy GitHub Pages` runs on main changes, manually, or after a successful main-branch refresh. A refresh-triggered deployment uses that exact run's artifact. Code deployments use the latest validated main-branch cache when available. On a cache miss, they run the same transactional registry refresh and save the resulting snapshots only after validation, a successful build and route verification. Both paths retain the reusable CI dependency audit and code checks. A failed cold-start refresh, invalid, empty or expired snapshot stops deployment, leaving the previously deployed site in place.

A first deployment or cache eviction no longer requires a separate manual refresh to seed the cache. **Refresh registries** can still be run manually to fetch fresh data and trigger deployment. No repository settings need to change.

The homepage and browse JSON expose per-source fetch dates. The page labels snapshots older than two days as delayed at build time; the ISO fetch date remains visible even on a long-lived deployment. This is upstream fetch freshness, not an upstream tool release date or runtime verification.

## Local checks

```sh
pnpm install --frozen-lockfile
pnpm refresh:registries
pnpm validate:registries
pnpm check
SITE_URL=https://sahansera.github.io SITE_BASE=/local-ai-tools pnpm build
SITE_BASE=/local-ai-tools pnpm verify:web
pnpm audit:dependencies
```

A normal `pnpm build` still supports authored-only development without network access. Production workflows require complete registry snapshots. `pnpm build:marketplace` refreshes transactionally before building; `pnpm enrich:lmstudio` and `pnpm discover:mcp` remain individual development commands, not production deployment steps.

## Limitations and review notes

- Astro advisories on main are addressed by existing PR #52, not duplicated here. Its GitHub CI requires workflow approval; local validation is not a substitute for CI on Ubuntu/Node 22.
- The Hub endpoint is undocumented and returned 1,000 artifacts in the live check. We cannot claim it enumerates every Hub artifact. The existing enrichment limit remains 100 family representatives.
- A 50% count floor catches obvious truncation, not every possible upstream omission. Changed schema or genuine large removals require investigation before updating snapshot policy.
- The 30-day fallback policy deliberately fails closed after prolonged outages. A previously deployed static site can remain online longer; its displayed fetch dates remain unchanged.
- Actions caches are branch-scoped. Only validated default-branch workflow results are used for production; PR caches cannot become the default-branch fallback.

## Live measurements (25 November 2026)

On macOS arm64 with Node 26.8.1 and pnpm 10.15.1, a complete live refresh returned 373 Hub plugins (266 families) and 73,337 MCP entries. The combined site contains 73,603 canonical listings and 73,578 legacy redirects; all routes passed verification.

The original full static build took 204.60 seconds, peaked at about 5.15 GB RSS, and produced 1,105,426,397 bytes of files. This exceeds [GitHub Pages' 1 GB published-site limit](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits). Moving Astro's repeated inline styles into shared CSS files reduced output to **846,568,275 bytes** (23.4% smaller), without removing listings or redirects. The second build took 229.61 seconds and peaked at about 5.63 GB RSS; concurrent machine load means this is not evidence of a speed or memory improvement. Pagefind alone took about 134–135 seconds in both builds.

`verify:web` now sums output file sizes and rejects builds at or above 1,000,000,000 bytes, before snapshots can be cached as known-good or uploaded for deployment. There is about 153 MB of logical-file-size headroom in this dataset, so catalogue growth still needs monitoring. Disk allocation is larger than logical size because the site has over 220,000 small files.

The full browse JSON is 51,128,571 bytes and about 9.6 MB with maximum gzip compression (9.8 MB with default gzip settings). This remains a substantial mobile first-load cost. Search/index measurements and further static payload changes belong to the search/performance work; no backend is introduced here. No live deployment or Ubuntu/Node 22 benchmark was performed.
