# Action Man — native PS5 app (PPSA99422)

The storefront as a **native title on the PS5** that works entirely on the
console. It is distributed as a single folder (`PPSA99422`) that you copy into
`/data/homebrew/`; nothing is fetched from a PC. The bundled console-side
service payload (`switchd.elf`) talks to romslab.com over HTTPS, resolves the
FileKeeper download link on the console, downloads the archive directly to the
console and unpacks it into EglantinePS5's folders.

```
 PS5: Action Man (PPSA99422, SDL UI)        PS5: switchd.elf (service payload)
 ─────────────────────────────────────       ───────────────────────────────────
 categories, cover grid, detail  ──loopback──►  catalogue crawl (romslab WP API)
 download progress / library       (34279)      cover cache, post link parser
      │                                              │  HTTPS download (libcurl)
      ▼                                              ▼  unpack (libarchive)
 /data/eglantineps5/roms | updates  ◄─────────  /data/switchstore/{catalog.tsv,covers,...}
```

## v2.9.18 changes

- **Extract skip-log cap (`extract.c`).** `run_extract()` logs only the first 5 skipped
  (non-package) paths, then one summary:
  `extract: skipped N more non-package file(s) (M total[, looks like an emulator ROM dump])`.
  An archive that yields no `.nsp/.xci/.nsz/.nup` but contains `romfs/` or `exefs/`
  entries now returns
  `archive is an emulator ROM dump (romfs/exefs), not an installable .nsp/.xci/.nsz/.nup`.
- **`service.log` rotation (`slog()`).** Before appending, if `service.log` is
  >= 2 MiB it is renamed to `service.log.1` (one previous generation) and a new
  file starts. Diagnostic reports include a 40 KB tail of `service.log.1` after
  the live tail.
- **Detail-fetch retry storm hardening.** Failure log lines are emitted once per
  cooldown window; on-demand `/api/game` requests are throttled 3 s per game
  after a failure (`od_throttled` / `od_note_fail`); the verifier wait-for-crawl
  flag is set before the crawl thread starts; per-source backoff caps at 64 s.
- **Dead games leave the catalogue.** A definitively dead link (404/410) or an
  archive that turns out to be an emulator dump / empty excludes the game
  (`check = 2`, saved in `catalog.tsv`); installed games stay visible.
- Version 2.9.18 (`contentVersion` `02.009.018`).

## v2.9.16 changes

- **share.zip link resolution (`sharezip.c` + `resolve_sharezip()`).**
  `https://share.zip/file/<publicId>#Name.7z` links from nswitchroms.net /
  romsns.net are no longer classified as "direct" (the `#...7z` fragment used
  to satisfy the archive-extension check). `host_classify()` returns
  `sharezip`, `host_console_ok()` accepts it, and the job resolves the share on
  the console: metadata from `api.share.zip/api/v1/public/files/<id>`, a Cap
  challenge (`/cap/challenge` -> `/cap/redeem`: base64 + raw-deflate decode of
  the instrumentation script, a small evaluator for its arithmetic block, the
  50 x SHA-256 proof-of-work nonces, then the redeem request JSON), and the
  signed `downloadUrl` from `POST .../download` with `{capToken}`. The cap token
  is short-lived (~5 min), so a failed share.zip download re-resolves the link
  (up to 4 times) and resumes the `.part` file. Cached detail JSON from older
  builds (host=`direct`) is handled by detecting `share.zip` in the option URL.
- **Option filename from the URL fragment.** `url_basename()` uses
  `#Red%20Dead%20Redemption.7z` as the filename when present, and the extension
  sniff in `host_classify()` stops at `#` as well as `?`.
- **Detail fetch budget.** On-demand romslab post fetch 10 s -> 18 s, verifier
  18 s -> 25 s (slow consoles timed out mid-transfer at 10 s with ~154 KB of a
  150 KB+ page already received).
- **Update announcement survives a service restart.** `update_check_run()`
  writes the announced release (`available`) to `update/pending.json`
  (`update_pending_save()`), `switchd_main()` calls
  `update_restore_pending()` at startup, and the pending file is cleared when
  the release is staged or found up to date. Confirming the prompt after a
  service restart used to fail with "no update ready to install".
- **DoH fallback for the updater.** `update_http_get()` and `update_download()`
  retry the request pinned to `doh_pin_list()` addresses on
  `CURLE_COULDNT_RESOLVE_HOST`.
- **Non-archive body snippet.** `download_to_file()` logs
  `body="..."` (first ~150 printable chars of the wrong body) when the magic
  check rejects a response, so reports reveal what a block/gateway page says.

## v2.9.15 changes

- **Stable install id in diagnostic reports.** `switchd` writes a random UUID v4
  once to `/data/switchstore/install-id` at first start (from `/dev/urandom`,
  with a time/pid fallback) and reuses it. The report file header now carries
  `install-id=<uuid>` (`version=... install-id=... reason=... time=...`) and the
  ntfy message starts with `id=<uuid> |`, so reports from the same console
  across boots, periodic uploads and updates count as one install.
- **ETA for downloads and unpacking.** The app shows how long until a game is
  done ("4m 10s left", "45s left", "1h 20m left") on the Downloads rows, the
  detail job panel, the catalogue tile and the top-bar status line. The speed
  estimate is now tracked while `extracting` too, and resets when a job changes
  phase (`job_speed_code` / `speed_state`), so a download rate does not leak
  into the unpack estimate.

## v2.9.14 changes

- **Archive folder routing (Base Game / Update folders).** `extract.c` classifies
  each entry from its folder chain and filename (`rom_path_classify()`):
  update/DLC folders and update-named files extract straight to
  `/data/eglantineps5/updates`, base-game folders and base files to
  `/data/eglantineps5/roms`; entries with no signal follow the job kind. This
  handles archives with two subfolders like the phone-extracted Pokemon Let's
  Go Eevee RAR (Base Game + Update 1.0.2) in both directions, and direct ROM
  downloads are routed the same way. The job now snapshots and maps new files
  in both folders for Library bookkeeping.
- **Retrospective layout migration on startup.** `migrate_eglantine_layout()`
  scans `roms/` and `updates/` before serving: misplaced update files in `roms/`
  move to `updates/`, nested files from old folder-preserving unzips are
  flattened, exact duplicates are dropped (different same-name files get a
  ` (2)` suffix), empty folders are removed and `library-files.tsv` entries
  are rewritten. Folders containing `exefs/`/`romfs/` (extracted loose dumps)
  are skipped untouched.

## v2.9.13 changes

- **"archive error at 100%" on full-size downloads fixed (Pokemon Let's Go Eevee).**
  Error responses are no longer written into the download: `dl_write()` discards
  every body except HTTP 200/206. When FileKeeper's edge answers a retry with a
  503 + HTML body, the old code appended that page to `jobN.part`, then the next
  attempt resumed with `Range: bytes=<html size>-` and downloaded the rest. The
  final file had the exact full size (bar at 100%) but started with HTML, so
  libarchive could not open it. A partial `.part` is also discarded before
  resume if its prefix is not a real container, and a 206 response whose
  `Content-Range` start differs from the resume offset restarts from zero.
- **"Building the console catalogue" stuck on page 5/5 fixed.**
  When all five source probes failed, the five bootstrap pages used to skip the
  repair rounds and sit at 5/5 while sleeping 8–30 s, so the bar looked full and
  frozen. Failed bootstrap pages are now retried like partial-crawl pages; the
  progress counters reset while waiting; `/api/status` exposes `crawlRetrying`;
  the app shows an indeterminate bar plus the real last error and "retrying
  automatically". `curl_get_mem`, `vcurl_get`, `probe_wp_totals_url`,
  `resolve_filekeeper` and `download_to_file` now also fall back to a
  DNS-over-HTTPS-pinned connection when DNS fails, so a console whose DNS
  filters the catalogue/gateway hosts can still resolve them to the real edge.
- **Downloads screen: cancel is now Triangle, not Square.**
  Square remains the global Downloads shortcut from Catalogue/Detail/Library;
  on Downloads, Triangle cancels the selected job so a double-tap of Square can
  no longer cancel an active download. Hints and paused-row text updated.
- Version bumped to **2.9.13** (`contentVersion` `02.009.013`).

## v2.9.12 changes

- **"archive could not be opened" fixed on networks that block the FileKeeper gateway.**
  The reports showed 281 jobs failing that way, all with the same chain:
  FileKeeper resolved the share link, then `https://edge01.fetchio.cc/f/...`
  failed the TLS handshake with `SSL routines::wrong version number` (plain
  HTTP answered on :443 — poisoned/filtered DNS or an ISP block page); the
  v2.9.1 retry over `http://` got an HTTP 200 web page, saved it as the
  `.rar`, and libarchive could not open it. On those consoles every FileKeeper
  gateway job failed like that, while `direct` (berkasdrive) downloads in the
  same session succeeded; the same signed URL fetched from a normal network
  returns the real RAR5 file over both HTTPS and HTTP.
- **`download_to_file()` gateway attempts now:** normal HTTPS → **DNS-over-HTTPS
  pinned HTTPS** (`doh_lookup_a()` queries `cloudflare-dns.com`, `dns.google`
  and `1.1.1.1` for the URL host's A records, then retries the same signed URL
  with `CURLOPT_RESOLVE` set to those IPs; cert verification stays on) →
  plain-HTTP retry (the v2.9.1 path, kept for gateways that genuinely speak
  plain HTTP on :443) → clear error. The DoH retry fires once per download on
  `CURLE_SSL_CONNECT_ERROR` / "wrong version number" / a non-archive 200 page.
- **Block pages are rejected before unpacking.** `dl_file_magic_ok()` checks
  the finished `.part` for a real container signature (RAR/RAR5, ZIP, 7z,
  PFS0/NSP/NSZ/NUP, XCI `HEAD`) and rejects HTML/JSON/plain-text bodies; the
  response `Content-Type` is captured in `dl_header()` and the log line is
  `server sent a non-archive response (type=... size=...) - not unpacking it`.
  The job error becomes `download gateway sent a web page instead of the game
  (blocked on this network?)` instead of `archive could not be opened`. The
  resumed-complete shortcut applies the same magic check.
- Version bumped to **2.9.12** (`contentVersion` `02.009.012`).

## v2.9.11 changes

- **Library tab rebuilt: navigable list + delete.**
  - The two static panels (which cut off after a handful of rows with
    "… and N more") are replaced by a single list with **Games** and
    **Updates & DLC** segment tabs (counts on each, L1/R1 or D-pad left/right
    switches; the app remembers the selected row and scroll position per
    section). D-pad up/down moves the cursor (hold repeats), L2/R2 pages by 8
    rows; 8 rows are visible and the list scrolls to keep the selection in
    view, with a slim scroll rail on the right. Each row shows the filename and
    its size; the right side of the tab row shows the active section's file
    count + total size.
  - **Cross on a file opens a delete confirmation overlay** ("Delete this
    file?" with the name, path and a Cross "Delete file" button); Circle (or
    Options) keeps it. Confirming sends `J_LIB_DEL` → `POST
    /api/library/delete {"dir":"roms"|"updates","name":"..."}` on the
    foreground request slot, locks the overlay while in flight ("Deleting…"),
    then refreshes `/api/library` immediately. Result / failure is shown as a
    5-second note next to the tabs and logged (`library: deleted …` /
    `library delete failed …`). Square still opens Downloads and Options still
    goes to the Store; Circle/Options go back.
  - Section tabs use the active = white pill styling; empty sections show
    their own wording ("No games yet" / "No updates or DLC yet").
- **Service: `POST /api/library/delete`.**
  - Validates `dir` is `roms`/`updates` and `name` is a plain filename (no
    `/`, `\`, `.` or `..`; < 200 chars) → 400 `bad library entry`; missing /
    non-regular → 404 `file not found`; refuses while any job is in
    `JS_EXTRACTING` → 409 `an unpack is in progress - wait for it to finish`;
    otherwise `unlink()`s the file and answers
    `{"ok":true,"name","dir","freed"}`.
  - **File→game map (`LIB_FILES` = `/data/switchstore/library-files.tsv`).**
    `job_thread_main` snapshots the destination folder before unpacking and
    after success records every newly appeared filename for that job's
    `wp_id` (`lib_map_add` / `lib_record_new_files`; direct `.nsp` moves record
    `saved` too). On delete, `lib_after_delete()` prunes the deleted/stale map
    lines, rewrites `library.tsv` without entries whose mapped files are all
    gone, and calls `load_library()` so `/api/status` `installed`, the
    catalogue's `ready`/IN EGLANTINE badge and the Library tab badge update.
    Legacy `library.tsv` lines with no map are kept.
- **Catalogue grid polish + full-catalogue browsing.**
  - `PAGE_SIZE` 36 → 60, `MAX_ITEMS` 360 → 8192, `CAT_PAGE_MAX` 40 → 60, and
    prefetch (`PREFETCH_ITEMS` 18) fetches the next page while the cursor is
    within 18 items of the loaded end (was 8/6), so scrolling past a page seam
    doesn't stall; subheader shows "N games · X loaded so far".
  - Covers fade in over ~240 ms (`cover_entry_t.born`); the selected game's
    cover washes the catalogue backdrop (`draw_ambient_cover`); the focused
    tile lifts 4 px with a drop shadow; a right-edge scroll rail shows list
    position (bright thumb) and loaded share (faint bar); the active category
    pill gets a soft red halo + red tick; page headings on Library / Downloads
    and the GAME DETAILS column get the Switch-red accent bar; detail cover
    gets a shadow.
- Version bumped to **2.9.11** (`contentVersion` `02.009.011`).

## v2.9.10 changes

- **FileKeeper share-link 404 fixed (manual redirect + cookie replay).**
  FileKeeper now answers a share link with `302 Location: /download` and
  `Set-Cookie: file_code=...`; `/download` returns 404 when that cookie is
  missing and 200 (the usual countdown page) when it is sent. libcurl's
  automatic redirect handling lost the cookie on some consoles, so 179 jobs
  failed with `filekeeper page unexpected (HTTP 404)` on links that were alive.
  `resolve_filekeeper` now sets `FOLLOWLOCATION` off for the page fetch and
  walks up to 5 redirects itself: `fk_header_cb` captures `Location` and merges
  every `Set-Cookie` name=value pair (`fk_cookie_merge`), `fk_abs_url` resolves
  relative Locations, and the next request gets an explicit
  `Cookie: ...` header. If `/download` still answers 404 the share - redirect
  chain is retried once with a fresh cookie (`filekeeper page 404
  (cookie=yes|no) - retrying once`); a genuinely dead link still fails with
  the same `filekeeper page unexpected (HTTP 404)` error. The capture cookie is
  also sent on the download2 GET/POST step.
- Version bumped to **2.9.10** (`contentVersion` `02.009.010`).

## v2.9.9 changes

- **Missing-source backfill on refresh.** `crawl_thread` counts the catalogue's
  games per source (from the global id band) after `probe_all_totals()`. In a
  quick refresh, if a source has fewer than 90% of its probe total present
  (`known[k] * 10 < src_total[k] * 9`), that source is treated like a full
  crawl: all of its pages are queued instead of the newest 2/1. A healthy
  romslab catalogue holds ~95% of its probed post count (old DataNodes-only
  posts are skipped), the other sources are 1:1. This heals consoles whose
  first crawl dropped a whole source (e.g. `dlarchive HTTP 0` leaving 10,081
  games instead of 12,189) and sources whose dynamic page-by-page discovery
  stopped early. Logged as
  `crawl: <src> catalogue has only N of ~M games - refetching all pages`.
- **Listing page timeout 25 s -> 45 s** in `crawl_page`,
  `crawl_dlarchive_page` and `crawl_wp_games_page` (dlarchive pages hit the
  25 s timeout on slower connections).
- **Old cached detail pages are sanitised in `/api/game/<id>`.** Options whose
  `host` fails `host_console_ok()` (e.g. a DataNodes update/DLC left in a
  pre-filter cache) are removed before the response is sent.
- Version bumped to **2.9.9** (`contentVersion` `02.009.009`).

## v2.9.8 changes

- **Crawl marker / retry redesign (the "pages stuck / empty / partial store" loop).**
  - A crawl round that finished with a failed page or a failed source probe used
    to `unlink(CRAWL_MARKER)` and loop over the *whole* crawl; the next app
    launch (every launch restarts `switchd`) then did another full crawl, so on
    slow connections the catalogue never finished. The marker is now written
    with a timestamp and never deleted once the catalogue has games; only the
    failed pages are retried (2 rounds), then persisted in `crawl.pending` and
    merged into the next start as single-page repairs.
  - A complete crawl within the last 120 s is skipped (`crawl skipped:
    refreshed Ns ago`).
  - `g_crawl_err` is cleared on success/crawl start and the app logs each
    distinct crawl error once.
  - Probes are 10 s, run in parallel, and a failed probe no longer drops the
    source: it is marked dynamic and the worker walks pages 1,2,3... while
    pages come back full (100 items). Pages 1.. are queued as soon as probes
    answer and the workers start *before* the category maps load, so romslab
    fetching overlaps the 10-12 s `load_romsns_slugcats()`.
  - `slugcats.tsv` and `catmap_<site>.tsv` are cached in `DATA_ROOT` (24 h
    freshness, stale cache on network failure), dropping a warm refresh from
    ~26 s to ~4 s on the host test.
  - `CRAWL_JOBS_MAX` 600 -> 900; dynamic page growth capped at 160 (romslab) /
    120 pages per other kind.
- **Detail-fetch stampede control.**
  - Per-game failure cache (`DETAIL_FAIL_MAX` 512): a page fetch that times out
    cools down 10 min -> 30 min -> 2 h -> 6 h for the background verifier
    (on-demand user opens still go through). Successful fetches clear it.
  - The verifier allows at most 2 concurrent romslab post-page fetches
    (`rsdetail_try_acquire`), other workers keep verifying batch sources; 60 ms
    pacing after a successful detail fetch.
  - The verifier picks pending games only when their cooldown expired, so the
    same newest handful no longer starves verification of older games.
- **Update check stale-tag guard.** A feed (API / Atom / releases page) that
  returns a tag older than `SVC_VERSION` no longer ends the check: the next
  source is tried, and if every source is stale the result is
  `uptodate <SVC_VERSION>` instead of `latest is v<old>, running v<new>`.
- **Auto-update flow.**
  - The install download retries up to 3 times (4 s apart), sets state
    `downloading`/"Retrying update download"; `g_upd_downloading` pauses crawl
    workers and verifier threads while the release is downloaded/extracted.
  - `applied_tag == ready_tag` while the service is still older no longer
    cleans the stage or discards the release: the stage stays for the new
    app/service, which cleans it on its first start (`ready_tag <= SVC_VERSION`).
- **Diagnostics persistence.** `diag-last.txt` is now read back before deciding
  to upload: 20 min cooldown for boot/periodic/done reports, 3 min for
  `*-error` / `crawl-empty` / `crawl-incomplete`. The app log no longer
  repeats the same `crawl error` line on every status poll.
- **App (`main.c`).**
  - `POST /api/update/install` is sent once: the response snapshot is parsed,
    `J_UPD_INSTALL` switches the local state to `downloading` and a 2.5 s
    throttle guards retries when the state returns to `available` (was: one
    request per frame -> "update: install requested" flood in every report).
  - During `upd_apply_sent` the app no longer auto-starts the service (the old
    app restarted the old switchd while the updater was swapping files, which
    made the old service discard the release) and after 15 s the overlay tells
    the user to reopen the app if it didn't restart.
  - `J_APPLY_UPD` prefers the staged `updater.elf` from the downloaded release
    (`/data/switchstore/update/stage/PPSA99422/updater.elf`) over `/app0`.
  - Detail retry sends `?refresh=1`, so a cached 0-option answer no longer
    sticks on "No console-downloadable links" forever.
- **Updater (`updater.c`).** Uses `sceLncUtilInitialize` +
  `sceLncUtilGetAppId("PPSA99422")` to kill the *actual* running title instance
  (fallback: probe all `0xa + 0x2000*n` slots), waits for the app to disappear
  and for port 34279 to close before copying, kills anything that respawned
  after the copy, then relaunches with up to 10 attempts (kill + 2 s between
  tries on `0x8094000c`/`0x80940010`).
- Version bumped to **2.9.8** (`contentVersion` `02.009.008`).

## v2.9.7 changes

- **Stuck loading pages / empty store fixes.**
  - App background pollers (status, covers, downloads list, library, active
    job) each have their own request lane instead of sharing the single
    foreground slot with catalogue/detail/download actions. A slow cover or
    job poll can no longer make the next page sit on "Loading…" waiting for a
    slot.
  - Categories auto-refresh during a crawl/verify pass updates the sidebar
    counts without wiping and reloading the grid every few seconds; the grid
    reloads only when it has nothing to show yet or the category vanished.
  - Console service concurrency reduced from 10 crawl workers + 16 verifiers
    to **4 + 4** and verifiers wait until the crawl finishes. The old load
    caused TLS timeouts across every source on fresh installs, which made
    probes and live detail pages look stuck.
  - Crawl probes run in parallel with a 15 s budget; a failed probe queues a
    4-page bootstrap batch instead of 101 doomed romslab pages. Partial crawls
    retry twice, empty catalogues retry with 8 s → 30 s backoff, and the
    verifier flushes its final results when the last pending game finishes
    (previously the final <100 checks were lost on restart and re-verified
    forever).
  - Catalogue format SS6 migration re-opens previously excluded games once
    (except romslab posts before 2026-04-18, which are DataNodes-only), so a
    bad old verification pass heals itself. Pending games are visible
    immediately (v2.9.6 behaviour).
  - On-demand `/api/game/<id>` fetches now time out at 10 s (verifier keeps
    18 s), so a slow source shows an error/Retry inside the app's 25 s client
    timeout instead of sitting on Loading.
  - **Legacy `PPSA99420` cleanup.** If `/data/homebrew/PPSA99420` is an old
    Action Man package (param.json contentId contains `SWITCHSTORE`; PS5MC/
    Kodi is never touched), switchd moves it to
    `/data/switchstore/legacy-PPSA99420` so the stale 2.4.0 tile disappears.
    Users still launching v2.4.0 should delete that old folder and launch the
    new `PPSA99422` tile.
- **Smaller API pages (gzip).** JSON responses are gzip-compressed when the
  client sends `Accept-Encoding: gzip`; the app inflates them with zlib. A
  36-game `/api/catalog` page dropped from 4,684 to ~1,150 bytes on the wire.
- **Automatic diagnostic upload.** `switchd` pushes a combined report (app log,
  service log, updater log + catalogue/update summary) as an ntfy attachment
  at boot, after crawl, on errors and every 6 hours (rate-limited); the app
  also asks via `POST /api/diag/upload` on startup failures. The owner's Vera
  poller archives them under `Vera/logs/switch-store-reports/` so ntfy's 12 h
  retention is not a limit.
- **Auto-update hardening.** `update_download` now aborts a stalled transfer
  via its progress callback (60 s without progress or 10 min total), checks the
  downloaded zip against the release asset size, and reports the real curl
  error to the prompt. Verified end-to-end on console: check → prompt shown →
  download → stage → updater swap (6 files, 0 failures) → relaunch → applied
  cleanup → up to date.
- Version bumped to **2.9.7** (`contentVersion` `02.009.007`).

## v2.9.6 changes

- **The catalogue is no longer gated on link verification.** `/api/status`'s
  `catalog`, `/api/categories` and `/api/catalog` now include every crawled
  game unless it was proved undownloadable on the console (`check == 2`).
  Previously only verified (`check == 1`) games were listed, so a fresh console
  showed `0 games` and the *Checking game links on console* screen until the
  entire background pass finished — and if a source rate-limited or WAF'd the
  verifier, it stayed there forever. Games now appear as soon as the crawl
  stores them (10-30 s); the verifier keeps running in the background to
  populate detail caches and hide posts with no console-downloadable link.
  Opening a game whose detail was not verified yet fetches it live through
  `/api/game` as before.
- **Verifier backoff for single-page checks.** The per-game path (romslab post
  pages, and the fallback for any pending non-batch game) shared no health
  tracking with the batch path, so 16 workers retried a failing/rate-limited
  source every 400 ms forever. It now uses the same per-source cooldown
  (`g_src_next_try`, 2 s → 32 s backoff), resets on success and excludes
  404/410 posts once.
- Version bumped to **2.9.6** (`contentVersion` `02.009.006`).

## v2.9.5 changes

- **Self-update check no longer depends on one GitHub endpoint.** The release
  check (`update_check_run`) tries the API (`releases/latest` JSON) first and
  falls back to the Atom feed (`releases.atom`: tag + release notes) and then
  the GitHub releases page (`releases/latest` redirect → tag) when the API is
  rate-limited, blocked or unreachable. The asset URL comes from
  `releases/expanded_assets/<tag>` or the deterministic
  `SwitchStore-PPSA99422-<tag>.zip` path. Each source logs its failure reason.
- **A failed check never hides an announced release.** `update_fail_soft()`
  keeps `updateState=available/ready` when a background re-check fails, and the
  periodic loop retries failing checks at 15 s → 30/60/120/240 s instead of
  sleeping 15 minutes.
- **The app retries the check.** `POST /api/update/check` is no longer sent only
  once when the service comes online: while `updateState` is `error` (flaky
  boot DNS, rate limit, a check that was busy when the app asked) the app
  retries with 15 s → 240 s backoff; a stuck `checking` state is re-requested
  after 120 s. The check response is parsed as an update snapshot too.
- **Version guard.** The prompt only opens when the announced version is newer
  than the app's own `APP_VERSION`; a stale console service from the previous
  release can no longer announce the update the app is already running.
- `update.conf` accepts `api=off` / `atom=off` / `web=off` to exercise each
  source, plus `api=<url>` (HTTP or `file://`) for a test feed.
- Version bumped to **2.9.5** (`contentVersion` `02.009.005`).

## v2.9.4 changes

- **Cross / "press X to download and nothing happens" fixed.** A Cross press on
  the detail screen was dropped whenever a background request (status poll, jobs
  poll, cover fetch) owned the single request slot, and was silently swallowed
  if a status poll had flagged the service offline. Presses are now queued
  (`start_dl_queued`) and run at the top of the next frame before any poll can
  grab the slot; the hint shows *Starting…* meanwhile.
- **Start failures are drawn.** `fail_download_start()` sets the job panel to
  *Download failed* with the real error — previously a failed `POST
  /api/download` only filled `app.d.err`, which `draw_detail()` never rendered
  while the game had options. The POST body is built directly into the job's
  8 KB `s1` (escaped buffers sized for worst-case titles/filenames), so long
  signed URLs can no longer truncate the JSON into `bad json`. The start
  request remembers which game (`job_pending_wp`) it belongs to, so switching
  detail screens mid-POST cannot attribute the job to another game.
- **Lost jobs no longer wedge the screen.** `J_JOB` HTTP 404 (service restarted,
  job ids reset) or five consecutive poll failures call `job_lost()`, which
  clears the tracked job and shows a failed panel so Cross works again. Before,
  `app.job_state` stayed *downloading* forever and `job_active_now()` swallowed
  every press.
- **Ocarina of Time Switch 2 default option fixed.** `compose_detail_json()`
  now orders base GAME options before updates/DLC (stable) and the app selects
  the first GAME option when a detail page loads. romslab's OOT Switch 2 NUP
  post lists a Windows emulator `.rar` ("Update") first and the real `.rar` as
  "Mirror 2"; pressing Cross on the first row downloaded a `selevet.exe`
  package that failed unpacking.
- **Stale service after an app update is replaced.** `/api/status`'s `version`
  is parsed and compared with `APP_VERSION`; if an elfldr-spawned `switchd`
  from an older version is still serving (it outlives the title, so manual
  folder updates kept the old download code), the app stops it once idle
  (`POST /api/shutdown`) and streams the bundled payload again.
- **Catalogue end-of-list request storm fixed.** In `main.c` the auto-paging
  condition (`app.sel >= app.n - 6`) stayed true once the item array was full
  (`MAX_ITEMS`), so `request_catalog(app.n, 1)` was started on every frame:
  the server returned a page, `add = 0` stored nothing, and it repeated ~15
  times per second forever. That burned the service (12k-game filter + qsort
  per request) and kept `g_job` busy, dropping presses. Paging now checks
  `app.n < MAX_ITEMS`, `!app.cat_done` (set when an append stores 0 items),
  `request_catalog` refuses appends when full, `MAX_ITEMS` is 360, and the
  initial `/api/categories` load backs off 2 s on failure instead of looping
  every frame.
- **Service download fixes.**
  - Job slots are recycled only when `thread_running == 0`; worker threads are
    detached and a wrapper clears the flag after `job_thread_main()` returned.
    Removed `pthread_join` under `g_jobs_lock` — cancelling a resolving job and
    starting another used to block every API call for up to the resolver
    timeout.
  - `resolve_dlarchive()` is now cancellable (raw curl with the resolver
    cancel/watchdog callback), and `resolve_filekeeper()`'s countdown sleeps in
    100 ms slices and checks cancel each slice (and no longer oversleeps by 1 s).
  - `resolve_filekeeper()` accepts relative `Location` redirects and HTTP 308;
    `download_to_file()` stops immediately on signed-URL 401/403/404/410
    instead of retrying six times (the FileKeeper caller re-resolves once) and
    reports `ENOSPC`/`EDQUOT` as "not enough free space on the console" without
    retry.
  - `write_detail_cache()` writes a temp file and renames it; cached detail
    JSON is validated (`detail_json_ok`) before serving or using as stale
    fallback, and corrupt caches are unlinked and refetched instead of causing
    permanent HTTP 500 on that game.
  - `/api/game` error text is source-neutral ("the game page could not be
    loaded").
- Version bumped to **2.9.4** (`contentVersion` `02.009.004`).

## v2.9.3 changes

- **New unique title ID `PPSA99422`** (was `PPSA99420`, which is shared with
  PS5MC/Kodi and the OdobGames fork on the homebrew catalog). The package folder
  is `native/package/PPSA99422/`, `sce_sys/param.json` carries `titleId`
  `PPSA99422`, `contentId` `UP9000-PPSA99422_00-SWITCHSTORE00001`, `conceptId`
  `99422`, and all install/update paths use `/data/homebrew/PPSA99422/` and
  `SwitchStore-PPSA99422-*.zip`. Version bumped to 2.9.3
  (`contentVersion` `02.009.003`).
- **One-time manual migration from 2.9.2:** copy `PPSA99422/` to
  `/data/homebrew/` and remove `/data/homebrew/PPSA99420/` (the old ID now
  belongs to the other apps). The old PPSA99420 build will not auto-update
  into the new title ID — the updater cannot move a title between IDs.
- Everything from v2.9.2 below is included.

## v2.9.2 changes

- **FileKeeper "URL using bad/illegal format or missing URL" fixed.** romslab
  posts sometimes carry a trailing newline/space inside a download button's
  `href`; `clean_url()` now trims surrounding whitespace, strips control bytes
  and percent-encodes characters libcurl rejects (spaces, quotes, angles,
  backslash, non-ASCII) both when parsing post HTML and defensively in
  `create_job()` / the FileKeeper, Pixeldrain and dlarchive resolvers. The
  countdown tag's `data-referer` is HTML-unescaped and anchor parsing handles
  whitespace after `<a` and quoted attributes properly.
- **Stuck loading pages / empty catalogue (v2.9.1 fixes now shipped):** UA
  fallback retry on 403/429/502/503, crawl pages retry individually and never
  abort the queue, `crawl.done` full-pass marker, empty catalogue retries every
  8 s, verifier no longer pins on missing batch ids, per-source backoff and
  rotation, 404/410 posts excluded once. (v2.9.1 was built but never released.)
- **Detail cache compatibility.** `read_detail_cache()` accepts both cacheV 4
  and 5, so upgrading does not throw away verified pages; if a live fetch fails
  a previously cached page is still served. Detail timeouts reduced 30s -> 18s.
- **Root cause of stuck crawls / stuck loading pages: rwlock shim lost wakeup.**
  `rwlock_shim.c` used one `RL_WAITER` bit. When two threads blocked in
  `wrlock()` (common with 10 crawl workers / 16 verifier workers doing TLS at
  once), the winner's `unlock` stored `0`, erasing the second writer's waiter
  bit; the loser then looped forever comparing `v == RL_WAITER` and never
  returned from OpenSSL -> libcurl, so neither CURLOPT_TIMEOUT nor the
  progress callback ever fired. Replaced with a counted-waiting-writers word
  (20 reader bits, 1 writer bit, 11 waiter-count bits); writer unlock clears
  only the writer bit. Released as part of v2.9.2.
- **Bounded DNS.** `dns_bound.c` resolves hosts through
  `sceNetResolverStartNtoa(..., 3000000us, retry=1)` on a worker thread with a
  bounded caller wait, de-duplication and a 10 min success / 1 s failure cache.
  The payload build wraps `getaddrinfo` (`dns_wrap.c`, `--wrap=getaddrinfo`)
  and builds the `addrinfo` itself; the in-process `compat_svc.c` getaddrinfo
  calls `vb_resolve_ipv4`. (The SDK libc passes timeout/retry 0/0, which can
  block for minutes on a lost DNS reply; PS5's timeout argument is in
  microseconds - values under 1 s return EINVAL.)
- **Transfer watchdog.** `curl_get_mem`, `vcurl_get`, `probe_wp_totals_url` and
  the FileKeeper resolver attach an xferinfo deadline (timeout + 15 s) that
  aborts a stalled transfer, because CURLOPT_TIMEOUT was seen not to fire on
  some console stalls.
- **In-process service robustness.** `CURL_PARK_MAX` 24 -> 48 and, when the
  park is full, `curl_dispose()` leaks the handle instead of calling
  `curl_easy_cleanup()` (blocks for minutes inside the title runtime).
- Catalogue is persisted every 100 verification steps (was 20) to reduce I/O
  stalls on the console during the initial verify pass.

## v2.9.1 changes

- **Empty store fixed (romslab WAF + crawler abort).** romslab's WAF returns
  HTTP 502 for the old `Chrome/131` User-Agent; use Chrome/140 and retry once
  with a minimal UA on 403/429/502/503. Crawl pages retry individually and a
  failed page no longer sets a global error that skipped every remaining crawl
  job. A persistent `crawl.done` marker makes old partial catalogues run one
  full crawl; an empty catalogue retries every 8s instead of staying blank.
- **Verifier no longer stalls.** Missing ids in a valid WP batch response are
  excluded instead of being re-requested forever; batch sources rotate with
  per-source backoff while single verification (romslab) keeps working; 404/410
  posts are excluded once. `DETAIL_CACHE_V` bumped to 5 to drop stale caches.
- **Download TLS fallback.** On `SSL routines::wrong version number` against an
  `https://` FileKeeper gateway (fetchio.cc / dlproxy.uk gateways answer plain
  HTTP on some console networks) the same signed URL is retried over `http://`.
  FileKeeper resolution tries GET-with-query first, POST as fallback, and a
  failed FileKeeper download re-resolves once for a fresh signed link.

## v2.9.0 changes

- **Works on other consoles' setups.** Two assumptions only held on the dev
  PS5 and are fixed:
  - The bundled payloads are read from the title's own package first
    (`/app0/switchd.elf`, `/app0/updater.elf`). `/data/homebrew/PPSA99422/...`
    stays as a fallback. A normal title sandbox does not see `/data`; only
    loaders that overlay it (e.g. ShadowMountPlus fakelib) do.
  - App logs fall back to `/download0/switchstore/app.log` when
    `/data/eglantineps5/switchstore.log` cannot be opened, so failures are
    logged even in a sandboxed title. The UI shows the log actually in use.
- **The service can now run inside the app — no `elfldr` required.**
  `switchd` is compiled into `eboot.bin` (`-DSWITCHD_INPROC`) and started in a
  thread as a fallback when no ELF loader answers (or a payload was sent but
  never came up). It needs the title sandbox to see `/data` (ShadowMountPlus
  fakelib /data overlay or equivalent), which is probed first; otherwise the
  app keeps the payload path. `inproc=1` in `/data/switchstore.conf` forces the
  in-process path for testing.
  - `native/src/compat_svc.c` supplies the few libc pieces the service needs
    that the title runtime lacks (`strcasestr`, `fnmatch`, `mkstemp`,
    `getaddrinfo`/`gethostbyname`/`getnameinfo` via libSceNet's resolver,
    `gmtime_r`/`timegm`, `pipe2`, `_setjmp/_longjmp`, ...).
  - Title-runtime quirks handled for the in-process service: `statvfs` skipped
    (free space stays unknown), `fcntl(F_SETFD)` no-op via `--wrap=fcntl`,
    finished curl easy handles are parked/reset instead of torn down
    (`curl_easy_cleanup` blocks in the title runtime), and `/api/shutdown`
    does not `_exit` the app.
- **Clearer failures.** Loader errors ("no ELF loader on port 9021 (enable ELF
  Loader / elfldr in your HEN)") are kept on screen instead of being
  overwritten by raw `connect failed (61)`; port 9020 is tried as a fallback;
  failed curl transports are logged with the real error text to `service.log`.
- **Self-update prompt with release notes.** The update thread no longer
  downloads a newer release silently. `update_check_run()` reads `tag_name`
  and the release `body` from `releases/latest` and only announces it:
  `updateState=available`, `updateVersion`, plus `updateNotes`, `updateGot`
  and `updateTotal` in `/api/status` (`notes` in `/api/update/status`).
  `POST /api/update/install` starts the download + unpack into
  `/data/switchstore/update/stage` and writes `stage/notes.txt` beside the
  `ready` marker so the notes survive a service/app restart. The app shows a
  modal prompt when it sees `available`/`ready` (version, wrapped scrollable
  "What changed" notes, Download & install button). Cross confirms
  (`POST /api/update/install`, or streams `updater.elf` if already staged),
  the prompt shows download/unpack progress, and the app applies the staged
  package once idle. Circle dismisses the prompt for that version. The app
  requests a check once the service comes online so the prompt appears shortly
  after opening.
- **Bigger app heap** (384 MiB virtual reservation) so the embedded service
  shares the title's heap comfortably.
- Verified on console (firmware 13.60) for the base build: normal path
  (`service started from /app0/switchd.elf`, payload 2.9.0 serving),
  in-process path (boot, crawl, download + unpack of a test NSP into
  `/data/eglantineps5/roms`), logs clean. The self-update prompt was added
  afterwards: clean build verified, first console run pending.

## v2.8.0 changes

- **Library tab lists the real files.** The app no longer scans
  `/data/eglantineps5` from the title process. `open_library()` requests the
  service's `GET /api/library` (which reads `roms/` and `updates/` directly),
  parses the `files` array and refreshes every 1.5 s while the Library screen is
  open; the refresh is also forced when a download job finishes. The Library
  badge and the GAMES / UPDATES & DLC panels therefore agree, including files
  downloaded in an earlier session.
- **Automatic updates.** `switchd` gained an update thread:
  - `GET https://api.github.com/repos/DoctorXGR/switch-store/releases/latest`
    on boot (after 5 s) and every 15 minutes. A newer `tag_name` downloads the
    matching `SwitchStore-PPSA99422-*.zip` asset to
    `/data/switchstore/update/latest.zip`.
  - `extract_update_zip()` (in `service/extract.c`) unpacks only
    `PPSA99422/` paths into `/data/switchstore/update/stage`, rejecting
    absolute paths, `..` components, backslashes and drive prefixes, and checks
    for `eboot.bin` + `switchd.elf` before writing a `stage/ready` tag.
  - `/api/status` exposes `updateState`, `updateVersion`, `updateMessage` and
    `busyJobs`; `/api/update/status` and `POST /api/update/check` are also
    available. `update.conf` (`api=<url>`) can point the check at a test feed.
  - The app applies a staged release only when online, no job is active,
    `busyJobs == 0` and no download is running. It streams `updater.elf` from
    the package to `elfldr` (`J_APPLY_UPD`), which stops `switchd` through
    `/api/shutdown`, kills the running title, copies the staged
    `PPSA99422/` tree over `/data/homebrew/PPSA99422`, writes the applied tag
    and relaunches the app. Update activity appears in the top bar and the
    Library screen.
  - `updater.elf` is built by `build-service.sh` alongside `switchd.elf`.
- **Patch version:** app and service both report 2.8.0.

## v2.7.0 changes

- **Interactive Downloads screen.** D-pad / left stick selects any job, the
  list scrolls with the selection, Cross pauses/resumes the selected job and
  Square cancels it. The selected row is highlighted; the header counts
  active · paused · done · failed.
- **Pause / resume / cancel in `switchd`.** New `POST /api/pause/<id>` and
  `POST /api/resume/<id>` endpoints (plus the existing `/api/cancel/<id>`).
  `job_t` gained a `paused` flag and `JS_PAUSED` state. Pausing aborts the
  active curl transfer via its progress/write callbacks, keeps
  `downloads/job<id>.part` intact and waits; resuming reuses the part file with
  an HTTP `Range: bytes=<have>-` request. Cancel unlinks the part file and
  never touches Eglantine's folders. Pause is rejected while unpacking; cancel
  works during download, resolve, pause and unpack.
- **Circle-to-cancel fixed.** All pause/resume/cancel requests go through a
  small queued control dispatcher in `main.c` (`dispatch_job_ctl`), so they are
  never dropped when a background status/cover/poll call holds the single
  request slot. Circle on the detail screen now always cancels the active job
  and stays on the detail screen; when a job is paused, Cross resumes it there.
- **Multiple concurrent downloads.** `create_job` no longer cancels older
  active jobs; each job has its own thread and part file (up to 12 slots).
- **Exact library paths.** Library header lists games
  `/data/eglantineps5/roms` and updates/DLC `/data/eglantineps5/updates`; each
  panel shows its folder in green; the detail "In Eglantine" panel lists both
  full paths.
- **Console-only confirmed.** The SDL app only contacts `127.0.0.1:34279`; the
  service only contacts the public sources. Host tests cover pause/resume with
  Range continuation, cancel while downloading/paused, concurrent jobs and
  update-zip unpacking.

## v2.6.0 changes

- **SSL download fix (firmware 12.20 et al.).** OpenSSL 3.5.x allocates a
  `pthread_rwlock` per `SSL_CTX`. On the console libkernel's
  `pthread_rwlock_init` starts failing after a crawl/verify workload, after
  which every new HTTPS handshake fails as **`SSL connect error` (HTTP 0)**.
  `service/rwlock_shim.c` + `-Wl,--wrap=pthread_rwlock_*` replace those
  calls with an atomic in-process rwlock stored in the `pthread_rwlock_t`
  word itself; libkernel is never called. Download attempts got a curl error
  buffer (logged to `service.log`), four attempts with backoff, and reusable
  connection handles elsewhere.
- **Faster catalogue + link resolution.** Crawling is parallel (`CRAWL_WORKERS`
  = 10; romslab starts within seconds, other sources are queued while it
  runs). Verification uses 16 workers: the four WP-REST sources are checked
  in **batches of 100 posts per request** (`?include=...&_fields=id,content`),
  romslab pages are checked concurrently without the old per-game sleep.
  Host run: 12,178 indexed → 3,918 playable in ~84 s cold (was 10+ min).
  The UI refreshes the grid every ~3.5 s while verification runs and keeps
  the selected tile.
- **Search.** L3 on the Store screen opens an on-screen keyboard overlay
  (`KB_ROWS`, `handle_search_input`, `draw_search_overlay`). Applied queries
  hit `/api/catalog?q=`; Square deletes, Triangle adds a space, Circle
  closes; physical keyboards type directly. Clearing returns to the grid.
- **Chill soundtrack.** `src/audio.c` synthesises an original loop in the
  SDL audio callback (D-major ambient pads, sub bass, pentatonic pluck with
  feedback echo, air noise, light vinyl crackle). No samples, nothing
  copyrighted; fails silently if SDL audio cannot open.

## v2.5.0 changes

- **Four more sources, five in total.** Global game ids are
  `src * 100000000 + postId` (romslab ids are unchanged; catalogue format is now
  `SS5`). Added:
  - **dlarchive.my.id** — WordPress `roms` post type (~2,100). Each post's
    `Fast Drive` anchor (`drive.dlarchive.my.id/dl/?id=<id>`) is resolved on the
    console through `uptobox.dlarchive.my.id/files_api.php?action=file-url` to a
    direct `direct-stor.berkasdrive.com` URL (Range-capable, no challenge).
    Genres are joined from romsns.com by slug.
  - **nswitchroms.net**, **romsns.net**, **romsswitch.com** — WordPress posts
    whose content carries direct `berkasdrive` `.nsp` links (nswitchroms also
    has a few FileKeeper links). Genre names are mapped to the sidebar
    categories.
  - Detail options for these sources come from the WP REST API post content
    (`/wp-json/wp/v2/roms|<id>` or `posts/<id>`), not from a page scrape.
- **Fancier UI.** Slow drifting background orbs; ambient cover wash + meta
  chips (date · format · source) on the game detail screen; breathing selection
  halo; moving sheen on cover placeholders and live progress bars; a live
  download progress pill in the top bar and free-space text; storage meter on
  the Library screen; Downloads summary counts; a quick fade when switching
  screens. Unsupported cover formats are remembered and not re-requested.
- **Still true from v2.4.0:** 1Fichier / nswvault removed (per-IP cooldown);
  every download unpacks (games → `/data/eglantineps5/roms`, updates/DLC →
  `/data/eglantineps5/updates`), archives are deleted right after the unpack
  attempt, no firmware-specific kernel work (plain HTTP link resolving, no
  kstuff), no minimum firmware; clean-room `libc.prx` (6.02 / 12.70 / 13.60).
  If your jailbreak has no elfldr, add `/data/homebrew/PPSA99422/switchd.elf`
  to your loader's autoload list — the app will find the service on
  127.0.0.1:34279 either way.

## How it works

- **Self-contained.** `switchd.elf` is built with libcurl + OpenSSL + libarchive
  + SQLite and runs as a PS5 payload. The SDL app starts it automatically by
  streaming the bundled ELF (`/app0/switchd.elf`, then `/data/...`) to the
  console's ELF loader (`elfldr`, port **9021** on loopback; port 9020 is
  tried as a fallback) whenever the service isn't answering on
  **127.0.0.1:34279**. nexHEN / etaHEN run `elfldr` as part of the normal
  jailbreak stack, so no PC is used. If no ELF loader answers, the app starts
  the same service code embedded in the title (v2.9.0) — that fallback needs
  `/data` writable from the title sandbox (ShadowMountPlus fakelib /data
  overlay or equivalent).
- **Catalogue on console.** WordPress REST crawl of five sources (romslab
  posts, dlarchive `roms`, nswitchroms/romsns/romsswitch posts): 100/page with
  covers via `_embed=wp:featuredmedia`, genre categories from each site's
  categories (dlarchive's come from romsns.com by slug). Cached to
  `/data/switchstore/catalog.tsv` (SS5); later launches only refresh new posts.
  Observed on the live sources: 12,177 entries → 3,917 playable.
- **UI.** Orbit-style dark storefront:
  - top bar with online state, crawl/sync progress, live download pill and
    free-space note
  - sidebar categories (All Games, Recently Added, Action & Adventure, RPG,
    Puzzle & Strategy, Simulation, Fighting, Sports & Racing, Party, Education,
    Music & Fitness, First-Person Action, Switch 2, Switch Games) with counts
  - 6×2 cover grid, pulsing selection halo, format badge, IN EGLANTINE badge
  - detail view with ambient cover wash and date / format / source chips
  - covers fetched on demand through the service and cached on disk
    (`/data/switchstore/covers/<mediaId>.img`); unsupported formats (AVIF)
    fall back to the letter placeholder and are not re-requested
  - Library storage meter, Downloads summary counts, screen-change fade
  - every category sorted **A → Z** by default; Triangle cycles A→Z / Z→A / NEWEST
- **Sources (v2.5.0).**
  - **romslab.com** — WordPress catalogue; FileKeeper / Pixeldrain / direct
    options are kept, everything else is dropped.
  - **dlarchive.my.id** — `roms` post type; the Fast Drive anchors are parsed
    into `dlarchive` options and resolved on the console via the dlarchive API.
  - **nswitchroms.net / romsns.net / romsswitch.com** — posts parsed for
    console-resolvable links (direct `berkasdrive` `.nsp`, FileKeeper).
  - **Console link verification.** `switchd` checks every indexed game once on
    the console (post content via WP API → filtered options), persists the
    result (`catalog.tsv` `check` column) and only serves games whose check is
    "downloadable". The verifier uses 6 worker threads with persistent libcurl
    handles (DNS/TLS reuse) so the full pass takes a few minutes instead of tens
    of minutes.
- **Download flow.**
  1. Detail screen lists the console-resolvable download options (GAME /
     UPDATE / DLC, host label, filename). There are no DataNodes/1Fichier
     links in the UI.
  2. Pressing Cross starts a job. **Links resolve on the console itself with
     plain HTTP, no browser window, no captcha, no PC:**
     - **FileKeeper**: GET share link → countdown tag → wait → POST
       `op=download2&down_direct=1` → signed `fs*.filekeeper.net` URL.
     - **Pixeldrain**: public API `pixeldrain.com/api/file/<id>?download`.
     - **dlarchive**: `files_api.php?action=file-url&id=<id>` → direct
       `direct-stor.berkasdrive.com` URL.
     - **direct** (`berkasdrive` etc.): used as-is.
  3. `switchd` downloads the file directly on the console with resume/progress
     and unpacks it with libarchive (ZIP/RAR/RAR5/7z, known passwords tried),
     or moves a direct `.nsp`/`.xci`/`.nsz`/`.nup` file.
     - game → `/data/eglantineps5/roms`
     - update / DLC → `/data/eglantineps5/updates`
     - the archive (and any `.part`) is deleted immediately afterwards; on
       startup the service sweeps `/data/switchstore/downloads` and any
       `.rar/.zip/.7z/.part` left in Eglantine's folders.
  4. The **Downloads** tab (next to Store and Library, Square button) shows
     every job — Resolving link → Downloading (progress, %, speed) → Unpacking
     → In Eglantine, or the error if it failed.
  5. The game gets an IN EGLANTINE badge; reopen EglantinePS5's Library.

## Controls (DualSense)

| Input | Catalogue | Game detail | Downloads | Library | Active job |
| --- | --- | --- | --- | --- | --- |
| D-pad / left stick | move | move between download options | select / scroll jobs | select / scroll files | – |
| L2 / R2 | jump a row | – | – | page the list | – |
| Cross | open game | start download; resume when paused | pause / resume selected job | delete selected file (asks first) | resume when paused |
| Circle | – | back, or cancel the active job while it runs | back | back, or keep the file in the delete prompt | cancel |
| Square | Downloads window | Downloads window | cancel selected job | Downloads window | Downloads window |
| L1 / R1 (or left / right) | previous / next category | – | – | Games / Updates & DLC | – |
| Triangle | cycle sort (A→Z · Z→A · NEWEST) | – | – | – | – |
| Options | Library (Eglantine files) | Library | Library | Store (catalogue) | Library |
| L3 | Search overlay (on-screen keyboard) | – | – | – | – |

Library tab: L1/R1 or left/right switches Games (`/data/eglantineps5/roms`) and
Updates & DLC (`/data/eglantineps5/updates`); D-pad scrolls, L2/R2 pages;
Cross opens the delete confirmation (Cross deletes through
`POST /api/library/delete`, Circle keeps the file).

Search overlay: D-pad moves between keys, Cross selects, Square deletes,
Triangle adds a space, Circle closes; `SEARCH` applies the filter,
`CLEAR` empties the field. A physical keyboard types directly (Enter apply,
Backspace delete, Esc close).

## Build & deploy

Everything is built in WSL and deployed from Windows (no PC server needed).
Needs the `pacbrew` PS5 payload SDK at `/opt/ps5-payload-sdk` (with SDL2 /
SDL2_ttf / SDL2_image in `target/user/homebrew`), LLVM 21, `clang++`, `zlib` and
`python3`.

```bash
# from the switch-store repo root, inside WSL
bash native/build-service.sh    # service payload -> native/package/PPSA99422/switchd.elf
bash native/build.sh            # SDL title      -> native/package/PPSA99422/eboot.bin
```

`sce_sys/param.json` at the repo root is the committed copy of the package
metadata (`titleId` `PPSA99422`). Both build scripts run
`native/tools/sync_param.py`, which sets its `contentVersion` from
`package.json` (`2.9.2` -> `02.009.002`, PS5 `NN.NNN.NNN` format) and writes
the same file into `native/package/PPSA99422/sce_sys/param.json` for the
release ZIP. The homebrew catalog and consoles compare `contentVersion` to
detect updates, so bump the version in `package.json` (plus `APP_VERSION` in
`src/main.c` and `SVC_VERSION` in `service/switchd.c`) for every release,
commit `sce_sys/param.json` with the release, then tag it.

```powershell
# from Windows: upload package/PPSA99422 (eboot.bin, switchd.elf, sce_module/libc.prx, sce_sys/*)
# FTP 2121 — close Action Man first; eboot.bin cannot be overwritten while running
powershell -File native\tools\deploy.ps1 -Host_ <console-ip>
```

`build.sh` also compiles the WebBrowserDialog import stubs from
`tools/stubs/*.S` with the host clang/lld and passes them to
`ps5-native-tool link --stub`.

Files live in `/data/homebrew/PPSA99422/`; state lives in `/data/switchstore/`:

```
catalog.tsv      cached catalogue (SS5, all five sources)
covers/          cached cover images
posts/           parsed download-option caches (keyed by global game id)
downloads/       in-flight archives (deleted after unpack)
library.tsv      installed game ids (global game ids)
service.log      switchd log
```

Optional testing hook: if `/data/switchstore.conf` contains
`autotest=<url>|expected_file.zip`, the app launches a test capture job for
that URL on startup (used during development; normally the file is absent).

**No PC helper is needed.** The console resolves FileKeeper
(`resolve_filekeeper()`), Pixeldrain (`resolve_pixeldrain()`) and dlarchive
(`resolve_dlarchive()`) links itself in `service/switchd.c`. DataNodes,
1Fichier, ouo.io, Cloudflare-gated hosts and multi-part listings are never
exposed and games that only have those are marked excluded (`check=2`) and
hidden from the catalogue.

## Source layout

```
src/main.c          SDL UI: catalogue grid, detail, job orchestration
src/ui.c/.h         SDL2 software renderer, TTF cache, image cache helpers
src/browser_dialog.c  in-app PS5 WebBrowserDialog (legacy; never opened for
                    the supported FileKeeper/Pixeldrain options)
src/net.c/.h        plain HTTP/1.1 over BSD sockets for the loopback service
src/json.c/.h       tiny JSON parser
src/compat.c        libiconv pass-through + keyboard/IME no-ops
src/app_heap.c      384 MiB malloc space wrapper
src/audio.c/.h      procedural chill soundtrack (SDL audio callback)
src/fonts.h         embedded Segoe UI fonts
src/compat_svc.c    libc shims for the embedded in-process service: strcasestr,
                    fnmatch, mkstemp, getaddrinfo via libSceNet resolver,
                    timegm/gmtime_r/localtime_r, pipe2, fcntl CLOEXEC wrapper, ...

service/switchd.c   service: HTTP API, catalogue crawl, post parser, jobs,
                    libcurl download, extraction orchestration, library.
                    Also compiled into the title (-DSWITCHD_INPROC, entry
                    switchd_main()) as the no-elfldr fallback.
service/extract.c   libarchive unpacker (only ROM files are written out)
service/cookies.c   reads PS5 WebKit NKCookie.jar.db via sqlite3
service/rwlock_shim.c  atomic pthread_rwlock replacement for OpenSSL 3.5.x
service/vendor/     cJSON, SQLite amalgamation, Mozilla CA bundle
```

## Notes / gotchas

- `elfldr` on port 9021 is the normal way to start the service (nexHEN / etaHEN
  enable it by default: nexHEN Toolbox → Configuration → Services → `elfldr`).
  If it is missing, v2.9.0 falls back to the embedded in-process service when
  the sandbox can write `/data`; otherwise the app shows what is missing.
- Service port is loopback **34279** on the console; it binds all interfaces so
  the API can be inspected from the LAN (`/api/status`, `/api/catalog`,
  `/api/job/<id>`, `/api/library`, `/api/shutdown`).
- Logs: `/data/eglantineps5/switchstore.log` (app; falls back to
  `/download0/switchstore/app.log` when `/data` is not visible in the title
  sandbox) and `/data/switchstore/service.log` (service). The app shows the
  active app-log path on the Starting screen; curl transport failures are
  logged there with the real error text.
- `/data/switchstore.conf` `inproc=1` forces the in-process service (dev
  diagnostics); `autotest=<url>|file` stays as the old test hook.
- Multiple downloads can run at once (v2.7.0). Each job owns its thread and
  `downloads/job<id>.part`; pause keeps the part file and resume continues with
  an HTTP Range request. Pause is rejected during unpacking (cancel still works).
- EglantinePS5 itself still needs `prod.keys` and firmware dumped from your own
  console; encrypted `.nsp`/`.xci` will not boot without them.
