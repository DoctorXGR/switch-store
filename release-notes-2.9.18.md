# Action Man v2.9.18

**Log hygiene and detail-fetch hardening, built from the 2.9.16/2.9.17 console reports.**

## Fixed: "extract: skipping <path>" flooded service.log

- A dump archive (romfs/exefs trees, emulator dumps) used to log one
  `extract: skipping ...` line per file — ~1,000 lines / tens of MB per unpack.
  `extract.c` now logs only the **first 5** skipped paths and then a single
  summary: `extract: skipped N more non-package file(s) (M total[, looks like
  an emulator ROM dump])`.
- An archive that extracts no `.nsp/.xci/.nsz/.nup` but carries `romfs/` or
  `exefs/` entries now fails with a clear message — `archive is an emulator ROM
  dump (romfs/exefs), not an installable .nsp/.xci/.nsz/.nup` — instead of the
  generic "did not contain" error.

## Fixed: service.log grown without bound

- `slog()` rotates `service.log` at 2 MiB: the full file is renamed to
  `service.log.1` (one previous generation kept) and a fresh log starts. The
  file can no longer reach 54 MB (2.9.16) or 163 MB (older capture).
- The diagnostic report now also ships the last 40 KB of `service.log.1`
  ("Service log (previous)") after the live 120 KB tail, so a rotation does
  not lose the context right before it.

## Fixed: detail-fetch retry storm (2.9.16 report: 2,200 failed fetches for 6 games)

- `detail: post fetch failed` / `api fetch failed` is written once per failure
  cooldown window instead of on every retry (same for the API sources).
- On-demand `/api/game` requests (`vc == NULL`) are throttled for 3 s per game
  after a failed fetch: a client retrying in a loop is answered from memory
  with the same failure instead of hitting romslab again. A manual Retry after
  3 s still reaches the source.
- Verifier threads can no longer slip past the "wait for the crawl" gate before
  the crawl thread has set its flag.
- Per-source verifier backoff now caps at 64 s (was 32 s) and still backs off
  on 502/503/timeout answers.

## Dead games are removed from the store

- On the console, when a download fails because the link is definitively gone
  (`HTTP 404` / `410`, FileKeeper/share.zip/dlarchive refused, no direct link)
  or because the archive turns out to be an emulator ROM dump / contains no
  `.nsp/.xci/.nsz/.nup`, that game is now excluded from the catalogue
  (`check = 2`, persisted in `catalog.tsv`) so it disappears from the store
  instead of failing again and again. Installed games are never hidden.
- The PC storefront catalogue (`data/catalog.json`) was verified against the
  live sources (`scripts/verify-catalog.mjs`, also `npm run verify-catalog`):
  every game's post page is checked, only games with at least one live,
  console-downloadable link (FileKeeper / Pixeldrain / dlarchive / share.zip /
  direct) are kept, and fresh romslab posts are added.
  - **9,597 → 988 games:** 7,751 DataNodes-only posts (dead on console), 863
    posts whose only supported links are dead (FileKeeper / Pixeldrain 404),
    4 emulator-dump posts and 7 misc unsupported posts removed; **16 fresh
    romslab games** (Dec 15–18) added. Every kept game stores its verified live
    links, so the storefront detail page opens without re-fetching the post.
- The PC download queue can now resolve the hosts the kept games actually use:
  FileKeeper (redirect + `file_code` cookie + countdown + signed URL),
  Pixeldrain (`/api/file/<id>?download`) and dlarchive (`files_api.php`), in
  `lib/hosts.mjs` `resolveDirect()`.

- Version 2.9.18 (`contentVersion` `02.009.018`).
