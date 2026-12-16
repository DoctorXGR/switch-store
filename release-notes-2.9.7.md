# Switch Store v2.9.7

**Still seeing v2.4.0 / 0 games?** That is the old `PPSA99420` folder from v2.4.0–v2.9.2. Copy `PPSA99422/` into `/data/homebrew/` and launch the new **Switch Store** tile. v2.9.7 also retires an old Switch Store `PPSA99420` package automatically on first launch (only when `sce_sys/param.json` contentId contains `SWITCHSTORE`; PS5MC/Kodi is never touched).

## Fixed — stuck loading pages / empty-looking store
- **App request lanes:** status, cover, downloads list, library and active-job pollers each have their own slot instead of sharing the one foreground slot catalogue/detail/download actions need. A slow cover or poll can no longer hold a page on "Loading…".
- **No grid thrash during crawl/verify:** category count refreshes update the sidebar without wiping and reloading the grid every few seconds; the grid only reloads when empty or the category changed.
- **Console service load sorted:** 4 crawl workers + 4 verifiers (was 10 + 16), and verifiers wait for the crawl to finish. The old load caused mass TLS timeouts across every source on fresh installs.
- **Crawl hardening:** parallel source probes with a 15 s budget; a failed probe queues 4 bootstrap pages instead of 101 dead ones. Partial crawls retry twice; empty catalogues retry 8 s → 30 s; pending verification results are flushed when the last game finishes (the final <100 checks used to be lost on restart and re-verified forever).
- **Heal bad exclusions:** catalogue format SS6 re-opens previously excluded games once for verification (except old DataNodes-only romslab posts before 2026-04-18). Pending games are visible immediately.
- **Detail timeout:** on-demand `/api/game/<id>` fetches time out at 10 s (app client is 25 s), so a slow source shows an error/Retry instead of hanging on Loading.

## Smaller API pages (gzip)
JSON responses are gzip-compressed when the app sends `Accept-Encoding: gzip`; the app inflates them with zlib. A 36-game `/api/catalog` page dropped from **4,684 bytes to ~1,150 bytes** on the wire with no games removed.

## Automatic diagnostic upload
`switchd` uploads a combined report (app log, service log, updater log + catalogue/update summary) to the owner's ntfy topic at boot, after crawl, on errors and every 6 h (rate-limited). The app also triggers an upload on start-up/errors via `POST /api/diag/upload`. Vera's local poller archives every report under `Vera/logs/switch-store-reports/`.

## Auto-update hardened & verified
- Stalled update downloads abort after 60 s without progress (10 min total max); downloaded zip size is checked; errors shown in the prompt carry the real reason.
- Verified end-to-end on a PS5 (13.60) with a local release feed: check → app prompt logged → download → stage → `updater.elf` copied 6 files, 0 failures → relaunched → applied release discarded cleanly → up to date.

## Verification (PS5, firmware 13.60)
- App 2.9.7 + service 2.9.7 boot; full 131-page crawl with 4 workers, **0 failed pages**; catalogue **3,924 playable** of 12,184 (after SS6 migration healed and re-checked 169 previously excluded entries); 0 pending.
- Gzip catalogue page decoded by the app (4,684 → 1,150 bytes).
- Diagnostics report uploaded from console and archived locally.
- Auto-update flow tested end-to-end with a test release feed and then restored to GitHub check (`uptodate`).
