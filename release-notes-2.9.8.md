# Switch Store v2.9.8

**Reliability fixes for every console** — built from the diagnostic reports of user consoles still seeing partial catalogues, stuck pages or failed updates on 2.9.7. Nothing changes on the screen; the store just stops failing.

## Fixed: partial catalogue / "0 games" / stuck loading on slower consoles
- **Crawl no longer throws its progress away.** A crawl that finished with a single failed page or a failed source probe used to delete the crawl marker, so every app launch re-crawled all 100+ pages. On slow connections that crawl timed out again, the catalogue stayed stuck at 454 or 1514 games instead of ~3900, and the app looked stuck on "Building the catalogue". Now:
  - Only the **failed pages** are retried (up to 2 repair rounds).
  - Pages that still fail are remembered in `crawl.pending` and retried as single pages on the next start — the crawl marker is never deleted once the catalogue has games.
  - A complete crawl within the last 2 minutes is skipped instead of re-run on every app launch.
- **A failed source probe no longer drops a whole source.** When the start-up probe times out, the crawl walks that source page by page (each full 100-item page queues the next) instead of skipping it. Probes are 10 s and the romslab pages start fetching immediately while category maps load.
- **Category maps are cached on disk** (`slugcats.tsv`, `catmap_*.tsv`, 24 h freshness, stale cache on network failure): a refresh after boot went from ~26 s to ~4 s in testing.

## Fixed: detail-fetch timeouts hammering sources
- A game whose post page timed out was re-requested on every background verification cycle; the same ~17 romslab posts timed out forever and stalled the verifier. They now **cool down** (10 min → 30 min → 2 h → 6 h) before the background verifier tries them again. Opening a game yourself is never blocked.
- At most **two** verifier workers fetch romslab post pages at once (other workers keep working on the batch-verified sources), so four parallel fetches can no longer overload the console's TLS stack.
- Pressing Cross on "Retry" on a game detail now actually refetches (`?refresh=1`) instead of showing a cached empty answer forever.

## Fixed: auto-update
- **Update check no longer shows a stale feed as latest.** If the Atom/API/releases page still reports an older release than the one running, the next source is tried and the result is *up to date* for the running version (no more `latest is v2.9.6, running 2.9.7`).
- **The install request flood is gone.** The old app sent `POST /api/update/install` on every frame until the state changed (visible as dozens of `update: install requested` lines per second in logs). It is now sent once and throttled.
- **Downloads retry themselves:** up to 3 attempts, 4 s apart, and crawl/verifier traffic pauses while the update downloads and unpacks.
- **The updater only runs after the old app is really closed.** `updater.elf` now finds the running title with `sceLncUtilGetAppId`, waits for it to close and for the service port to go down, copies the new files, kills any respawned instance, then relaunches with up to 10 attempts (this fixes the consoles where the relaunch failed with `0x8094000c` and the old app kept running the old service).
- The app uses the `updater.elf` bundled in the **downloaded release** rather than the old one still installed, and a lingering old service no longer deletes the staged update.
- During the final install step the app stops auto-restarting the old service; if the app stays open after 15 s it tells you to close and reopen Switch Store.

## Fixed: diagnostics
- The upload cooldown is now **persisted on disk** (`diag-last.txt`): one report per console per 20 minutes (3 minutes for error reports) instead of a fresh report on every app launch.
- The app log no longer repeats the same `crawl error` line every few seconds.

## Verified on the host build and on a PS5 (firmware 13.60)
- Fresh crawl: 131/131 pages, 12,184 games, 0 failed pages, marker + no pending file.
- Restart with fresh marker: `crawl skipped: refreshed 67s ago`, catalogue intact.
- Restart with old marker + injected failed page: only 8 pages crawled (refresh + that one page), pending file cleared, marker rewritten.
- Update check with all feeds at v2.9.7 while running 2.9.8: `up to date (running 2.9.8; feeds still reported older v2.9.7)`.
- Diagnostics: upload accepted once, skipped after a service restart inside the cooldown window.
- Console deploy + live checks of this build: see the README "What is verified" section.
