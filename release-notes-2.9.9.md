# Switch Store v2.9.9

**Catalogue backfill and slow-source tolerance** — built from the diagnostic reports of user consoles running 2.9.8 on 2026-12-17.

## Fixed: a source that failed on the first crawl stayed missing forever
- Consoles whose first crawl missed a whole source — typically `dlarchive.my.id` timing out — stayed permanently short ~2,100 games. A refresh only fetches the newest 2 pages of each source, so the missing older pages could never come back: reports showed consoles stuck at `visible=1821 total=10081` all day with `dlarchive HTTP 0 page 1`.
- On a refresh, `switchd` now compares how many games the catalogue holds for each source against the source's probed total. If a source has less than 90% of its games, **all** pages of that source are queued (not just 2), so the missing games are backfilled in one pass. Healthy catalogues are unaffected — a normal refresh stays at 7 pages / a few seconds.
- **Listing page timeout raised from 25 s to 45 s** (`romslab`, `dlarchive`, `nswitchroms`, `romsns`, `romsswitch`): dlarchive listing pages were hitting the 25 s timeout on slower connections.

## Fixed: stale cached detail pages offered links the console cannot download
- A detail page cached before the console host filter could still list a DataNodes update/DLC link; tapping it failed with "this link cannot be downloaded automatically on the console" (seen in a 2.9.8 report for Super Smash Bros. Ultimate). `/api/game/<id>` now drops options whose host is not console-supported from every response, fresh or cached.

## Verified on the host build of switchd
- Synthetic catalogue with dlarchive removed (10,081 games) + 10-minute-old marker: the refresh logs `dlarchive catalogue has only 0 of ~2103 games - refetching all pages`, crawls all 22 dlarchive pages and finishes with 12,189 games and 0 failed pages.
- Synthetic catalogue with half of romslab removed (7,382 games): refresh logs `romslab catalogue has only 4803 of ~10122 games - refetching all pages`, crawls all 101 romslab pages and returns to 12,189 games.
- Healthy 12,184-game catalogue: refresh still 7 pages in 4-7 s, no backfill triggered.
- Cached detail with a DataNodes option: the response only lists the supported FileKeeper option.
- Version 2.9.9 (`contentVersion` `02.009.009`).
