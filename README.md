<div align="center">
  <img src="docs/icon.png" width="140" alt="Action Man icon">

  # Action Man

  **A Switch game storefront for jailbroken PS5s.** Browse a catalogue with covers, pick a game, and let the console download it and drop it straight into EglantinePS5 — no PC in the loop.

  [![Version](https://img.shields.io/badge/version-2.9.18-e60012?style=flat-square)](../../releases/latest)
  [![PS5](https://img.shields.io/badge/PS5-PPSA99422-003791?style=flat-square)](#install-on-ps5)
  [![Node](https://img.shields.io/badge/node-%E2%89%A522-3c873a?style=flat-square)](https://nodejs.org)
  [![License](https://img.shields.io/badge/license-see%20LICENSE-lightgrey?style=flat-square)](LICENSE)
  [![Ko-fi](https://img.shields.io/badge/Ko--fi-support-FF5E5B?style=flat-square&logo=kofi&logoColor=white)](https://ko-fi.com/action_man)
</div>

> [!IMPORTANT]
> **Official builds only.** Action Man is published only from the
> [DoctorXGR/switch-store releases page](https://github.com/DoctorXGR/switch-store/releases/latest).
> Builds from forks or mirrors are stale and unsupported.

![Action Man web storefront](docs/screenshot-web.png)

---

## What is this?

Action Man started as a LAN storefront that fed a **RomM** feed to
**EglantinePS5** (the experimental Switch 2 emulator port for PS5). It has grown
into two things that share one catalogue:

| | What it is | Where it runs |
| --- | --- | --- |
| **Native PS5 app** | The main event. A real PS5 title (`PPSA99422`) with its own SDL UI and a bundled console-side service (`switchd.elf`). Fully self-contained: it crawls the catalogue, verifies every game, resolves download links and unpacks ROMs on the console itself. | The PS5 — nothing on a PC |
| **PC storefront + RomM server** | The original zero-dependency Node server: a browser storefront with search, covers, a download queue and a library, plus a RomM-compatible API so EglantinePS5 can pull mirrored games. | Your PC on the LAN |

```
 ┌────────────────────── PS5 (PPSA99422) ──────────────────────┐
 │  Action Man SDL UI          switchd.elf (service payload) │
 │  categories · cover grid  ──►  catalogue crawl (romslab)    │
 │  detail · downloads            link verification / resolve  │
 │  library · progress            HTTPS download · unpack      │
 └───────────────────────┬─────────────────────────────────────┘
                         ▼
        /data/eglantineps5/roms      games
        /data/eglantineps5/updates   updates & DLC
```

Nothing is bundled and nothing is uploaded anywhere. The store only fetches the
pages and files you ask it to, on your own network.

---

## Native PS5 app (`native/`)

> **v2.9.18 - log hygiene and detail-fetch hardening (service.log rotates, extract skip logs capped, retry storm capped).**
> - **`extract: skipping` flood fixed:** only the first 5 skipped paths are logged, then one summary line (`extract: skipped N more non-package file(s) (M total)`); emulator dumps (romfs/exefs) get a clear "archive is an emulator ROM dump" error instead of the generic "did not contain" one.
> - **`service.log` rotation:** `slog()` rotates the file to `service.log.1` at 2 MiB (one generation kept); diagnostic reports also ship the last 40 KB of the previous log.
> - **Detail-fetch retry storm fixed:** `detail: post fetch failed` is logged once per cooldown window, on-demand `/api/game` requests are throttled 3 s per game after a failure, and verifier threads can no longer slip past the crawl wait before the crawl thread starts. Per-source backoff caps at 64 s.
> - **Dead games are removed:** a game whose download link proves dead (404/410) or whose archive turns out to be an emulator dump / empty is excluded from the catalogue from then on; the PC storefront catalogue was similarly verified against live links and refilled with fresh romslab posts.
> - Version 2.9.18 (`contentVersion` `02.009.018`).
>
> **v2.9.17 - the storefront is now Action Man (new name, new icon, new accent colour).**
> - **New name:** "Switch Store" is now **Action Man** everywhere the app shows a name - the PS5 home-screen tile (`sce_sys/param.json` `titleName`), the native app top bar and window title, the web storefront title/header, the launch script (now `ActionMan.bat`) and the docs.
> - **New icon:** Action Man from the 1995 cartoon replaces the Switch-logo icon on the PS5 tile (`sce_sys/icon0.png`), the web header/favicon and `docs/icon.png`.
> - **Native top bar:** draws the Action Man mark instead of the two-panel Switch-style mark; the Switch red accent (`#e60012`) becomes a fire-orange accent (`#ff7a1a`) in the native UI and the web storefront.
> - **Web subtitle:** no longer says "Switch games" / "catalogue for EglantinePS5" - it reads "games - N on disk".
> - **Unchanged for compatibility:** title id (`PPSA99422`), contentId (`...SWITCHSTORE00001`), install paths and the release asset name (`SwitchStore-PPSA99422-*.zip`), so existing installs update in place and legacy PPSA99420 cleanup still works. Diagnostics header/notification and User-Agent strings now say Action Man.
> - Version 2.9.17 (`contentVersion` `02.009.017`).
>
> **v2.9.16 - share.zip downloads fixed (Red Dead Redemption "download gateway sent a web page"), plus report fixes.**
> - **share.zip links resolve on the console:** `https://share.zip/file/<id>#Name.7z` links (nswitchroms.net / romsns.net "Download ROM") were misread as direct archives because the URL ends in `.7z` after the `#`, so the download saved the share page HTML and stopped with "download gateway sent a web page instead of the game (blocked on this network?)". `switchd` now reads the file metadata from `api.share.zip`, solves the site's Cap challenge (50 SHA-256 proof-of-work hashes + the generated instrumentation arithmetic, in `sharezip.c`) and gets the signed download URL from `POST /public/files/<id>/download`. Because that URL expires after ~5 minutes, an interrupted/resumed share.zip transfer re-resolves the link and resumes the `.part` file. Password-protected or email-verification shares report that plainly. The `#Name.7z` fragment is used as the option filename.
> - **Game detail on slow links:** the on-demand romslab post fetch timed out at 10 s (`154183 bytes received` in the v2.9.15 `detail-error` report) and showed an error; the budget is 18 s now (verifier 25 s).
> - **Update prompt after a service restart:** an announced release (`available`) is saved to `/data/switchstore/update/pending.json` and restored at service start, so confirming the prompt no longer fails with "no update ready to install" (v2.9.13 `update-error` report).
> - **Update check/download DoH fallback:** `update_http_get()` and `update_download()` retry pinned to DoH-resolved addresses when the console DNS cannot resolve GitHub.
> - **Diagnostics:** a non-archive download body now logs its first 150 printable chars (`body="..."`), so reports show what a block/gateway page actually says.
> - Version 2.9.16 (`contentVersion` `02.009.016`).
>
> **v2.9.15 - stable install id in reports, and time remaining (ETA) for downloads and unpacking.**
> - **One count per console:** `switchd` writes a random UUID v4 once to `/data/switchstore/install-id` at first start (from `/dev/urandom`, with a time/pid fallback). The diagnostics report header now carries `install-id=<uuid>` and the report notification message starts with `id=<uuid> |`, so reports from the same console across boots, periodic uploads and updates count as one install.
> - **ETA:** the app now shows how long until a game is done - "4m 10s left", "45s left", "1h 20m left" - on the Downloads screen rows, the detail job panel, the catalogue tile and the top-bar status line. Speed is tracked for unpacking too, and reset when a job changes phase so a download rate never leaks into the unpack estimate.
> - Version 2.9.15 (`contentVersion` `02.009.015`).
>
> **v2.9.14 - archives with separate Base Game / Update folders are sorted automatically, including existing downloads.**
> - **Folder-aware unpacking:** RARs/ZIPs/7z dumps like the phone-extracted *Pokemon Let's Go Eevee* RAR keep `... (Base Game)/...nsp` and `... (Update 1.0.2)/...nsp` in two folders. Extraction now classifies each entry from its folder chain and filename: update/DLC folders (`Update`, `UPD`, `Patch`, `DLC`, `Add-on`) and update-named files (`[UPD]`, `[v131072]`, `[v1.0.1]`, title id `...800`) go to `/data/eglantineps5/updates`; base-game folders (`Base`, `Base Game`) and base files (`[Base]`, `[v0]`, `...000`, `.nup` combined packages) go to `/data/eglantineps5/roms`. Entries with no signal follow the job kind, so a game download containing an update (or an update download containing the base game) places both correctly. Direct `.nsp/.xci/.nsz/.nup` downloads are routed the same way, and the Library file map records new files from both folders.
> - **Retrospective migration:** every startup scans both Eglantine folders and fixes what older builds left behind - misplaced update files in `roms/` move to `updates/`, nested files from folder-preserving unzips are flattened, exact duplicates are removed (name collisions get a ` (2)` suffix instead of overwriting), empty folders are removed, and `library-files.tsv` entries follow the moved files. Extracted loose dumps (`exefs/`/`romfs/`) are untouched.
> - Version 2.9.14 (`contentVersion` `02.009.014`).
>
> **v2.9.13 - "archive error at 100%" fixed, catalogue retry is honest, and Square no longer cancels downloads.**
> - **Full-size archive with an HTML prefix fixed (Pokemon Let's Go Eevee).** On file hosts that answer a retry with HTTP 503/502/403 *with a body* (FileKeeper's edge does), the old code appended that error page to the `.part` file. The next attempt resumed with `Range: bytes=<html size>-`, downloaded the rest of the real archive and finished with the exact full size - so it showed 100% and then libarchive failed to open the HTML-prefixed file. `dl_write()` now only writes 200/206 bodies (every error/redirect body is discarded), an existing `.part` is discarded if its first bytes are not a real container, and a 206 whose `Content-Range` start does not match the resume offset restarts the download from zero. Retries now resume a clean partial or start over, never append junk.
> - **"Building the console catalogue" stuck at page 5/5 with a full bar fixed.** When all five source probes failed, `switchd` queued five bootstrap pages; if those failed too it skipped the repair rounds and slept 8-30 s with the counter frozen at 5/5, showing a 100%-full bar. Now failed bootstrap pages are retried like any partial crawl, the counters reset to `0/0` while waiting, and `/api/status` reports `crawlRetrying`. The app shows an indeterminate bar and the actual last error ("romslab HTTP 502 page 1" etc.) plus "retrying automatically", so it never looks frozen at 100%. Catalogue hosts that fail DNS now also get a DNS-over-HTTPS pinned retry (1.1.1.1 / Cloudflare / Google), matching the gateway fix from v2.9.12.
> - **Downloads cancel moved from Square to Triangle.** Square still opens Downloads from Catalogue / Detail / Library, but on the Downloads screen **Triangle** now cancels the selected job. Double-tapping Square to open Downloads can no longer cancel the download. Cross still pauses/resumes, Circle backs out.
> - Version 2.9.13 (`contentVersion` `02.009.013`).
>
> **v2.9.12 - "Download failed — archive could not be opened" fixed on blocked FileKeeper networks.**
> - **Root cause from the console reports:** 281 jobs failed with
>   `archive could not be opened` (the screenshot error for
>   *Mario_Kart_World_NS2_+_Emulator.rar*). In every one, FileKeeper resolved
>   the link fine, then `https://edge01.fetchio.cc/...` failed TLS with
>   `SSL routines::wrong version number` — the address answered **plain HTTP on
>   :443**, the signature of a poisoned/filtered DNS answer or block page. The
>   v2.9.1 fallback retried over `http://`, got an HTTP 200 **web/block page**,
>   saved it under the `.rar` name, and handed it to libarchive →
>   `archive could not be opened`. The affected consoles failed *every*
>   FileKeeper gateway job that way while direct downloads worked; from a
>   normal connection the same signed URL returns the real RAR5 file.
> - **DoH-pinned HTTPS retry.** On a TLS connect / plain-HTTP-on-443 failure
>   (or a web page where the archive should be), `switchd` resolves the URL
>   host's real A records over DNS-over-HTTPS (Cloudflare, Google, `1.1.1.1`),
>   pins libcurl to them with `CURLOPT_RESOLVE`, and retries the same HTTPS
>   URL. Cert verification stays on. This bypasses a hijacked/filtered DNS
>   answer for the gateway host and restores the real Cloudflare edge.
> - **No more block pages accepted as archives.** Downloads are sniffed for a
>   real container signature (RAR/RAR5, ZIP, 7z, PFS0/NSP/NSZ/NUP, XCI `HEAD`)
>   and rejected if they look like HTML/JSON/plain text; the HTTP fallback
>   still works when the archive really is served over HTTP, otherwise the job
>   stops with `download gateway sent a web page instead of the game (blocked
>   on this network?)` and logs `server sent a non-archive response (type=...,
>   size=...)` for diagnostics.
>
> **v2.9.11 - rebuilt Library tab (navigate + delete) and a fuller catalogue grid.**
> - **Library is now a proper navigable list with delete.** L1/R1 or left/right
>   switches between **Games** and **Updates & DLC**; D-pad moves the selection
>   (L2/R2 pages through the list), the list scrolls with a position rail, and
>   each row shows the file size next to a total for the section. **Cross** on
>   a file opens a confirmation prompt (**Circle** keeps it); confirming asks
>   the console service to delete it from `/data/eglantineps5/roms` or
>   `/data/eglantineps5/updates`. The service refuses to delete while an unpack
>   is writing those folders, rejects path-traversal names, and clears the
>   game's **IN EGLANTINE** marker (catalogue dot, badge, Library count) once
>   no file mapped to it is left on disk. A short "Deleted / Could not delete"
>   note shows next to the section tabs for 5 seconds.
> - **The whole catalogue is reachable in the grid.** Pages are 60 games (was
>   36) and the app keeps up to 8,192 loaded (was 360), fetching the next page
>   when the cursor is within 18 items of the end so scrolling past a page seam
>   no longer stalls; the subheader says how many are loaded so far.
> - **Catalogue polish:** covers fade in over ~240 ms, the selected game's cover
>   washes the catalogue backdrop and the focused tile lifts off the grid with a
>   soft shadow, a slim scroll rail shows position in the list and how much is
>   loaded, the active category gets a red tick, and Library / Downloads /
>   detail headers carry the Switch-red accent bar.
>
> **v2.9.10 - FileKeeper share-link 404 fixed.**
> Built from the diagnostic reports of user consoles running 2.9.9:
> - **FileKeeper links resolve again.** FileKeeper now 302s share links to
>   `/download` with a `file_code` cookie; `/download` answers 404 without that
>   cookie and 200 with it (same countdown page, same parser). The resolver
>   trusted libcurl's automatic redirect handling, which loses the cookie on
>   some consoles - 179 jobs failed with `filekeeper page unexpected (HTTP 404)`
>   (44 of 164 reports) even though the links were alive. `resolve_filekeeper`
>   now captures `Location` + `Set-Cookie` from the 302 itself, replays
>   `/download` with an explicit `Cookie` header, retries the chain once on
>   404, and sends the cookie on the download POST/GET too.
> - Truly dead links still report 404 after the retry.
>
> **v2.9.9 - missing-source backfill and slow-source tolerance.**
> Built from the diagnostic reports of user consoles running 2.9.8:
> - **A source that failed on the first crawl no longer stays missing forever.**
>   Consoles whose first crawl missed a whole source (dlarchive.my.id timing
>   out) were stuck short ~2,100 games all day: a refresh only pulls the
>   newest 2 pages per source, so the old pages never came back. On a refresh
>   `switchd` now compares each source's catalogue count with the probe total
>   and, when under 90% is present, queues ALL pages of that source to backfill
>   the missing games in one pass. Healthy catalogues are unaffected.
> - **Slow listing pages get 45 s instead of 25 s** - dlarchive listing pages
>   were timing out at 25 s on slower connections.
> - **Stale cached detail pages no longer list links the console can't
>   download**: unsupported-host options (e.g. DataNodes updates/DLC) are
>   filtered out of `/api/game/<id>` responses even when served from an old
>   cache.
>
> **v2.9.8 - crawl, verifier and auto-update reliability fixes for every console.**
> Built from the diagnostic reports of user consoles running 2.9.7:
> - **Crawl no longer self-destructs.** A crawl that finished with even one
>   failed page or a failed source probe used to delete its crawl marker, so
>   every app launch re-crawled all 100+ pages. On slower connections that
>   crawl failed again and the catalogue stayed partial (454 or 1514 games
>   instead of ~3900). Now only the failed pages are retried, then remembered
>   in `crawl.pending` for the next start; the marker is never deleted.
> - **Failed probes no longer drop sources.** When a source probe times out
>   the crawl walks that source page by page (a full 100-item page queues the
>   next), so no source disappears from a fresh catalogue. Probes are 10 s and
>   the romslab pages start fetching immediately while category maps load.
> - **Category maps cached on disk** (`slugcats.tsv`, `catmap_*.tsv`): a
>   refresh after boot finishes in a few seconds instead of 20-40 s.
> - **Detail-fetch stampede stopped.** Games whose post page timed out were
>   re-requested on every verifier cycle; they now cool down (10 min -> 6 h)
>   and at most two verifier workers fetch romslab post pages at once.
> - **Update check no longer reports an older feed as latest.** Stale Atom /
>   API / releases-page tags (< running version) are skipped for the next
>   source and the result is reported as up to date with the running version.
> - **Auto-update hardened.** The install request is sent once (the old build
>   spammed it every frame), update downloads retry up to 3 times and pause
>   crawl/verify traffic while running, the staged package is no longer
>   discarded by a lingering old service, the app prefers the `updater.elf`
>   from the downloaded release, and the updater now finds the running title
>   through `sceLncUtilGetAppId`, waits for it to close and retries relaunch.
> - **Diagnostics upload rate-limit persists across restarts** (one report per
>   20 min, 3 min for errors), so every app launch no longer uploads a report.
> - **Detail Retry actually retries** (`/api/game/<id>?refresh=1`), and the
>   app's repeated `crawl error` log line is deduplicated.
>
> **v2.9.7 — stuck loading pages fixed, smaller API pages, automatic
> diagnostics upload.** If you still see **v2.4.0 / 0 games**: that is the old
> `PPSA99420` Action Man folder. Copy `PPSA99422/` to `/data/homebrew/` and
> launch the new **Action Man** tile; v2.9.7 also retires an old
> `PPSA99420` Action Man package automatically on launch (PS5MC/Kodi is not
> touched). What changed:
> - **No more stuck pages from request-slot starvation.** The app's status,
>   cover, downloads, library and job pollers now have their own request lanes
>   instead of tying up the single slot the catalogue/detail/download actions
>   need. Category count refreshes during a crawl update the sidebar without
>   wiping and reloading the grid. On-demand detail pages time out at 10 s
>   instead of hanging for the app's full 25 s client timeout.
> - **Fresh consoles stop timing out every source.** Console service
>   concurrency is now 4 crawl workers + 4 verifiers (was 10 + 16); verifiers
>   wait until the crawl ends. Crawl probes run in parallel with a 15 s budget
>   and a failed probe queues 4 bootstrap pages instead of 101 dead ones;
>   partial crawls retry and empty catalogues back off 8 s → 30 s. The final
>   <100 verifier results are flushed to disk instead of being re-verified on
>   every restart, and an SS6 catalogue migration re-opens previously excluded
>   games once (except old DataNodes-only romslab posts) so bad exclusions
>   heal.
> - **Smaller pages without losing games.** JSON API pages are gzip-compressed
>   when the app asks (a 36-game catalogue page is ~1.1 KB instead of ~4.7 KB);
>   the app inflates them transparently with zlib.
> - **Logs from every console upload automatically.** `switchd` pushes a
>   combined report (app + service + updater logs, counts) to the owner's ntfy
>   topic at boot, after crawl, on errors and every 6 h; the service rate-limits
>   it and Vera's poller archives reports under `logs/switch-store-reports/`.
> - **Auto-update verified end-to-end on console:** GitHub/test feed check →
>   prompt with release notes → download → stage → `updater.elf` file swap and
>   relaunch → cleanup. Update downloads now abort after 60 s without progress
>   (or 10 min total) and check the downloaded zip size.
>
> **v2.9.6 — catalogue loads immediately on every console.** The store no
> longer waits for the background link check before showing games. Every
> crawled game is listed straight away (only posts proved undownloadable on
> the console are hidden), so a fresh install no longer sits on *Checking
> game links on console* with `0 games` while the verifier works — or forever
> if a source is rate-limiting it. The verifier also gained per-source
> backoff on its single-page path (it used to retry a failing source from all
> 16 workers every 400 ms). Checked on a host build of `switchd` with a
> synthetic catalogue (pending + verified games listed, excluded hidden, status
> `catalog` = 2 / `verifyPending` = 1) and booted v2.9.6 on console (stale
> 2.9.5 service replaced, catalogue refresh clean).
>
> **v2.9.5 — the update prompt actually shows up.** The GitHub release check is
> no longer one API call that can silently fail: API → Atom feed → releases
> page fallbacks, fast retries on failure (15 s → 240 s instead of 15 min), the
> app retries `POST /api/update/check` while the check is failing, an announced
> release survives a failed re-check, and a stale service can't announce the
> version the app is already on. Verified on console: prompt shown for a test
> release, plus live Atom and releases-page fallbacks.
>
> **v2.9.4 — "press Cross and nothing happens" fixed, download hangs and stale
> service fixed.**
> - **Cross is never dropped any more.** On the detail screen a press was
>   ignored whenever *any* background request (status/job poll, cover fetch)
>   currently owned the app's single request slot, and it was silently
>   swallowed if a status poll had briefly flagged the service offline. The
>   press is now queued and the download starts the moment the slot frees; the
>   hint shows *Starting…* until the service accepts it.
> - **Start failures are visible.** A rejected/timed-out `POST /api/download`
>   only wrote `app.d.err`, which the detail screen never drew when the game
>   had download options — so the screen stayed exactly the same. The job panel
>   now shows *Download failed* with the real reason (service error, connect
>   failure, out of memory). The request body buffer was also doubled (8 KB) so
>   long signed URLs can no longer truncate the JSON and come back as
>   `bad json`.
> - **Lost jobs no longer freeze the button.** If the console service restarts
>   (job ids reset), a `404`/repeated poll failure now clears the tracked job
>   instead of leaving the detail screen in a fake *downloading* state where
>   Cross did nothing until you left the page.
> - **Ocarina of Time Switch 2 pressed Cross downloaded the wrong file.** That
>   romslab post lists a **Windows emulator `.rar` as "Update" first** and the
>   actual game as *Mirror 2*. The detail screen defaulted to the first row, so
>   Cross fetched a `selevet.exe` package that failed unpacking. Detail
>   responses now list base GAME options before updates/DLC and the app selects
>   the first GAME option by default.
> - **Old service payloads are retired on app update.** An elfldr-spawned
>   `switchd` keeps running after the app exits, so a manually replaced app
>   (like the 2.9.2 → 2.9.3 move) kept talking to the previous service version
>   and its old download bugs. The app now compares the service `version` from
>   `/api/status` with its own and, once idle, stops it and starts the bundled
>   payload again.
> - **Catalogue end-of-list request storm fixed.** Scrolling to the bottom of
>   a category with more than `MAX_ITEMS` games (e.g. Action, 2,954 games)
>   requested the next page on every frame and never stored it (the array was
>   full) — ~15 `/api/catalog` requests per second forever, saturating the
>   service and leaving the request slot busy so button presses were dropped.
>   Paging now stops cleanly when the list is full or the server returns no
>   more items (`cat_done`), and the list holds up to 360 items. The first
>   categories load also backs off 2 s when `/api/categories` fails instead of
>   retrying every frame.
> - **Service download hardening.** Job slots are recycled only after their
>   worker has fully exited (threads are detached; no `pthread_join` under the
>   global jobs lock, which could freeze `/api/status`, `/api/jobs` and new
>   downloads for up to 30 s after cancelling a resolving job). dlarchive
>   resolution is cancellable and FileKeeper's countdown checks cancel every
>   100 ms. Detail caches are written atomically and corrupt caches are
>   discarded and refetched instead of answering HTTP 500 forever. FileKeeper
>   accepts relative/Location redirects (incl. 308); a signed URL that answers
>   401/403/404/410 stops retrying immediately (FileKeeper re-resolves once);
>   disk-full (`ENOSPC`) stops with "not enough free space on the console".
> - Ships everything from v2.9.3 below (unique title ID `PPSA99422`).

> **v2.9.3 — new unique title ID `PPSA99422` (one-time manual reinstall).**
> - `PPSA99420` is already used by **PS5MC (Kodi)** and a fork listing on the
>   PS5 homebrew catalog, so a console could only hold one of them. Action Man
>   is now its own title: **`PPSA99422`** (folder `PPSA99422/`, `titleId`,
>   `contentId`, `conceptId` and every updater/launch path updated).
> - **Installing v2.9.3:** copy the `PPSA99422/` folder from the release zip to
>   `/data/homebrew/` and delete the old `/data/homebrew/PPSA99420/` folder
>   (that title ID belongs to PS5MC/Kodi). Users coming from 2.9.2 need this
>   one manual install; from here on in-app updates continue on `PPSA99422`.
> - Ships everything from v2.9.2 below (FileKeeper URL fix, rwlock deadlock fix,
>   catalogue/verifier fixes, bounded DNS, transfer watchdog).

> **v2.9.2 — FileKeeper download error fixed, catalogue loading unblocked.**
> - **Fixed `filekeeper page: URL using bad/illegal format or missing URL`.**
>   Some romslab posts leave a trailing newline/space inside the download
>   button's `href` (e.g. the *Zelda: Ocarina of Time* Mirror 2 link). libcurl
>   rejects those with `CURLE_URL_MALFORMAT`. Scraped URLs are now trimmed and
>   percent-encoded, cached URLs from older builds are cleaned again at download
>   start, and HTML-escaped countdown attributes are decoded.
> - **Stuck crawls / loading pages fixed at the root.** The atomic
>   `pthread_rwlock` shim used for OpenSSL had a lost-wakeup bug: with two
>   threads blocked in `wrlock()` the second one's waiter bit was erased when
>   the first unlocked, so it spun forever inside a TLS handshake — no curl
>   timeout, no progress callback, worker dead. It bit hardest when 10 crawl
>   workers opened HTTPS at once. The lock now counts waiting writers and
>   clears only the writer bit on unlock (verified on console: full 131-page
>   crawl completed, `0 failed pages`).
> - **Also in this release (first public build with the v2.9.1 fixes):**
>   romslab WAF 502 handled with UA retry, failed crawl pages no longer abort
>   the queue, a full-pass marker heals partial catalogues, the verifier can no
>   longer pin itself on deleted post ids or starve other sources, and an empty
>   catalogue retries every 8 s.
> - **Bounded DNS + transfer watchdog.** Console name lookups now go through
>   `sceNetResolverStartNtoa` with an explicit timeout/retry (the SDK libc
>   default is 0/0, which can stall on a dropped reply) plus a short cache, and
>   every catalogue/verifier transfer has a progress-callback watchdog that
>   aborts stalled downloads past their timeout.
> - **Detail pages open from cache again.** Upgrades accept both detail-cache
>   versions (v4 and v5) instead of invalidating thousands of cached pages, a
>   stale cache is served if the live fetch fails, and detail fetches time out
>   in 18 s instead of 30 s. The app shows the loading state while a page is
>   queued, not a false "no links" message.
> - **In-process service hardening.** The parked curl-handle pool was raised and
>   can no longer fall into `curl_easy_cleanup` (which blocks for minutes in the
>   title runtime) when full.

> **v2.9.1 — empty store and "wrong version number" download failures fixed.**
> - **Empty store fixed.** romslab's WAF started answering the old
>   `Chrome/131` User-Agent with HTTP 502, and the crawler treated any single
>   failed page as a global stop — so one bad page skipped every remaining
>   source and left the catalogue empty. The UA is now Chrome/140, and HTTP
>   403/429/502/503 retries once with a fallback UA. Failed crawl pages are
>   retried individually and never abort the rest of the queue.
> - **Crawl heals old installs.** A full-pass marker is persisted once all
>   sources complete; including the WP count probes, and a catalogue that ends
>   up empty retries every 8 s instead of staying blank until the app restarts.
>   A missing marker (fresh install or any older catalog) triggers one full
>   crawl of all five sources so previously partial catalogues complete.
> - **Verifier can't stall.** A valid WP batch response that omits deleted
>   post ids now excludes them instead of re-requesting the same missing batch
>   forever. Batch sources rotate round-robin with per-source failure backoff,
>   and single-game verification (romslab) still runs while a batch source is
>   down. Posts answering 404/410 are excluded once instead of retried forever.
> - **Downloads fixed on consoles where FileKeeper's gateway answers plain
>   HTTP.** `SSL connect error ... wrong version number` means the direct
>   `edge01.fetchio.cc` / `dlproxy.uk` URL spoke plain HTTP on the HTTPS port;
>   the download now retries the same signed URL over `http://` automatically.
>   FileKeeper resolution also tries the bodyless GET form first (some 13.60
>   consoles get 401/403/429 on the form POST) with POST as fallback, and a
>   failed FileKeeper download re-resolves the share page once for a fresh
>   signed link.

> **v2.9.0 — runs on other people's consoles, with or without `elfldr`.**
> - **Fixed "connect failed (61)" + empty logs on non-dev consoles.** The app
>   used to read `switchd.elf` and write its log under `/data`, which a normal
>   PS5 title sandbox cannot see (the dev console only saw it because
>   ShadowMountPlus overlays `/data` into the sandbox). Payloads are now read
>   from the app's own package first (`/app0/switchd.elf`, `/app0/updater.elf`;
>   `/data/...` remains as fallback) and the app log falls back to
>   `/download0/switchstore/app.log`. The screen shows the log actually in use.
> - **No ELF loader needed when the sandbox sees `/data`.** `switchd` is now
>   also compiled into `eboot.bin` and started inside the app as a fallback
>   when nothing answers on the ELF loader ports (`9021`, then `9020`). It
>   probes `/data` first; on consoles where the sandbox has no `/data` the
>   normal payload path through `elfldr` is used (and works even without
>   `/data`, because the payload runs outside the sandbox).
> - **Clearer errors.** Loader failures are shown on screen ("no ELF loader on
>   port 9021 (enable ELF Loader / elfldr in your HEN)") instead of being
>   overwritten by the raw `connect failed (61)`, and curl transport errors are
>   logged with the real message.
> - **Self-update asks first — with the changelog.** `switchd` still checks the
>   GitHub releases feed on boot and every 15 minutes, but a newer release is
>   now only announced (`updateState=available`, `updateVersion`, `updateNotes`
>   from the release body). When the app opens and finds an update waiting it
>   pops a prompt over whatever screen is showing: the new version, a
>   scrollable "What changed" release-notes panel (D-pad Up/Down), and a
>   **Download & install** button. Cross confirms (`POST /api/update/install`),
>   the prompt then shows download/unpack progress while the package is staged,
>   and the app applies it through `updater.elf` and restarts. Circle (Later)
>   skips that version for the session. Nothing is downloaded or installed
>   without the user pressing Cross.
> - Verified on console (13.60) for the base build: normal `elfldr` path
>   (`service started from /app0/switchd.elf`), in-process fallback (boot,
>   crawl, download + unpack of a test NSP into `/data/eglantineps5/roms`).
>   The update prompt was added afterwards and is build-verified (clean
>   `prospero-clang`/`ld` build, artifacts repacked) — first console run of the
>   prompt is still to come.

> **v2.8.0 — the Library tab shows what is actually on disk, and the app updates itself.**
> - **Library listing fixed.** The tab used to show a count of 1 but no files
>   (the title process scanning `/data/eglantineps5` itself). The app now asks
>   the console service for an authoritative `GET /api/library` scan, so games
>   and updates appear in the GAMES / UPDATES & DLC panels as soon as they land
>   on disk. Downloading *ACA NeoGeo: Metal Slug 3* now shows the `.nsp` in the
>   Library as expected, and the badge and the list agree.
> - **Automatic updates, console-side.** `switchd` checks the public
>   `DoctorXGR/switch-store` GitHub releases feed on boot and every 15 minutes,
>   downloads a newer `SwitchStore-PPSA99422-vX.zip` directly on the console,
>   unpacks it to `/data/switchstore/update/stage` and marks it ready. Once no
>   download is active the app streams the bundled `updater.elf` to `elfldr`;
>   it stops the old service and title, swaps the package in
>   `/data/homebrew/PPSA99422` and relaunches the app. Update activity is shown
>   in the top bar and on the Library screen. The whole path stays on the
>   console — no PC is involved.

> **v2.7.0 — pause / resume / cancel downloads, Downloads navigation, exact library paths.**
> Fully console-only: the app talks only to `127.0.0.1:34279`; the bundled
> `switchd.elf` fetches the public sources and unpacks everything on the console.
> Nothing is fetched from a PC.
> - **Downloads screen is now interactive.** D-pad / left stick selects any job
>   in the list (the list scrolls with your selection); **Cross pauses** a
>   running job or **resumes** a paused one; **Square cancels** the selected job.
>   The summary shows active / paused / done / failed and the selected row is
>   highlighted.
> - **Real pause/resume/cancel in the console service.** New
>   `POST /api/pause/<id>` and `POST /api/resume/<id>` alongside
>   `POST /api/cancel/<id>`. Pausing aborts the transfer cleanly while keeping
>   the `.part` file; resuming continues from the saved byte offset with an
>   HTTP Range request. Cancel deletes the partial file and never writes
>   anything into Eglantine's folders. Several downloads can run side by side.
> - **Circle to cancel actually cancels.** On the game detail screen Circle used
>   to be dropped whenever a background status/poll request was in flight, so
>   it fell through to "Back" while the download kept running. Control calls are
>   now queued and always dispatched; Circle keeps you on the detail screen and
>   cancels the active job. While a job is paused, Cross resumes it from the
>   detail screen too.
> - **Exact paths visible in Library.** The Library header and each panel now
>   show the real folders: games in `/data/eglantineps5/roms`, updates and DLC
>   in `/data/eglantineps5/updates`. The detail "In Eglantine" panel spells out
>   both paths as well.
> - **Console-only check.** No PC/LAN host is baked into the title or service:
>   the SDL app only speaks loopback HTTP to `127.0.0.1:34279`, and `switchd`
>   only contacts the public catalogue/download hosts. Multiple downloads,
>   pause → resume (Range continuation), cancel while downloading, cancel while
>   paused, update-DLC zip unpack and terminal-state rejection are covered by
>   host tests against the bundled service.

> **v2.6.0 — search, faster catalogue, soundtrack and the SSL download fix.**
> Fully console-only: no PC helper, no PC server, no browser dialog and no
> firmware-specific kernel work.
> - **Downloads fixed on firmware 12.20 (and others).** OpenSSL 3.5.x takes
>   `pthread_rwlock_*` for every `SSL_CTX`; on the console libkernel's rwlock
>   init starts failing after a while and every new HTTPS handshake dies as
>   curl `SSL connect error (HTTP 0)`. `switchd` now links an in-process
>   atomic rwlock shim (`--wrap=pthread_rwlock_*`) so OpenSSL never touches
>   libkernel for locks. Download retries and error logging are also better.
> - **Catalogue + link verification much faster.** Source pages are crawled in
>   parallel (10 workers) and the WP-REST sources (dlarchive, nswitchroms,
>   romsns, romsswitch) are verified in batches of 100 posts per request
>   instead of one request per game; romslab verification runs 16 workers.
>   Live host run: full cold crawl + 12,178 checks → 3,918 playable in ~84 s
>   (it used to take 10+ minutes). The grid refreshes every ~3.5 s while
>   games are being verified and keeps your selection.
> - **Search.** Press **L3** (or `/` / `f` on a keyboard) on the Store screen
>   for the on-screen keyboard: type a name, pick SEARCH, and the catalogue
>   filters server-side (`/api/catalog?q=`). Square deletes, Triangle adds a
>   space, Circle closes. Category counts stay intact; clearing the search
>   (`L3` → CLEAR → SEARCH) returns to the normal grid.
> - **Chill soundtrack.** An original, procedurally synthesised ambient
>   soundtrack (pads, sub bass, plucked pentatonic melody with echo) plays
>   when the app is open — no audio files, nothing copyrighted.

> **v2.5.0 — five sources, ~3,900 playable games, fancier UI.**

- **Self-contained.** `switchd.elf` ships with libcurl + OpenSSL + libarchive +
  SQLite. The SDL app starts it automatically by streaming the ELF to the
  console's payload loader (`elfldr`, port `9021`) whenever the service isn't
  answering on `127.0.0.1:34279`.
- **Catalogue on console — five sources.** The service crawls every source's
  WordPress REST index on the console, caches everything to
  `/data/switchstore/catalog.tsv` (per-source ids), and only refreshes new posts
  on later launches:

  | Source | Size | Console-resolvable flow |
  | --- | --- | --- |
  | **romslab.com** | ~9,600 posts | **FileKeeper** countdown → signed `fs*.filekeeper.net` URL (Pixeldrain / direct links too) |
  | **dlarchive.my.id** | ~2,100 ROMs | Fast Drive id → `files_api.php?action=file-url` → direct `direct-stor.berkasdrive.com` URL |
  | **nswitchroms.net** | ~205 posts | direct `berkasdrive` `.nsp` links (+ a few FileKeeper) |
  | **romsns.net** | ~124 posts | direct `berkasdrive` `.nsp` links |
  | **romsswitch.com** | ~144 posts | direct `berkasdrive` `.nsp` links |

  romsns.com's genre map is joined onto dlarchive posts by slug so those games
  land in the right sidebar categories too.
- **Verified before it's shown.** The service checks every indexed game once on
  the console (post content via the WP API, options parsed, cached) and only
  lists games with a link it can resolve itself over plain HTTP. Games that
  only exist on DataNodes / 1Fichier / ouo.io / Cloudflare-gated hosts are
  excluded from the catalogue. Full pass observed on the live sources:
  **12,177 indexed → 3,917 playable** (romslab 1,435 · dlarchive 2,097 ·
  nswitchroms 117 · romsns 121 · romsswitch 141).
- **Unpacked on the console.** Archives (ZIP / RAR / RAR5 / 7z) are unpacked
  with libarchive; only the `.nsp` / `.xci` / `.nsz` / `.nup` files are kept and
  the archive is deleted straight away. A direct `.nsp` download is moved as-is.
  - games → `/data/eglantineps5/roms`
  - updates & DLC → `/data/eglantineps5/updates`
- **An actual storefront, not a list.** Orbit-style dark UI: sidebar categories
  with counts, 6×2 cover grid with a pulsing selection halo and format badge,
  detail view with an ambient cover wash and date / format / source chips,
  Downloads tab (progress %, speed, state, sheen on live bars), Library tab with
  a storage meter, slow drifting background orbs, a live download pill in the
  top bar and a quick fade between screens. Covers are fetched through the
  service and cached on disk. Every category sorts **A → Z** by default;
  Triangle cycles A→Z / Z→A / NEWEST.
- **No minimum firmware check.** Metadata requests no minimum system software;
  the clean-room `libc.prx` runtime is verified on firmware 6.02, 12.70 and 13.60.
  Works on any jailbroken PS5 where homebrew titles can launch from
  `/data/homebrew`.

### Install on PS5

1. Grab the latest release zip from the
   [Releases page](../../releases/latest) (or build it — see below).
2. Copy the `PPSA99422/` folder to `/data/homebrew/` on the console (FTP `2121`
   in the usual jailbreak stack, or USB).
3. A folder loader such as **ShadowMountPlus** registers it on the home screen
   within a few seconds.
4. Launch **Action Man**. If `elfldr` is running (part of nexHEN / etaHEN;
   Configuration → Services → ELF Loader), the app starts `switchd.elf`
   automatically from its own package (`/app0/switchd.elf`). If no ELF loader
   answers, v2.9.0 starts the same service inside the app — that needs the
   title sandbox to see `/data` (ShadowMountPlus's fakelib `/data` overlay, on
   by default). No `/data` and no `elfldr`? Enable ELF Loader in your HEN or
   add `/data/homebrew/PPSA99422/switchd.elf` to your autoload list — the app
   shows exactly what is missing on the starting screen.
5. First launch: wait for the crawl + verification pass to finish, pick a game,
   press **Cross**. When it says *In Eglantine*, open EglantinePS5's Library.

### Controls (DualSense)

| Input | Catalogue | Game detail | Downloads | Library | Active job |
| --- | --- | --- | --- | --- | --- |
| D-pad / left stick | move | move between download options | select / scroll jobs | select / scroll files | – |
| L2 / R2 | jump a row | – | – | page the list | – |
| Cross | open game | start download; resume when paused | pause / resume selected job | delete selected file (asks first) | resume when paused |
| Circle | – | back, or cancel the active job while it runs | back | back, or keep the file in the delete prompt | cancel job |
| Square | Downloads window | Downloads window | – | Downloads window | Downloads window |
| L1 / R1 (or left / right) | previous / next category | – | – | Games / Updates & DLC | – |
| Triangle | cycle sort (A→Z · Z→A · NEWEST) | – | cancel selected job | – | – |
| Options | Library (Eglantine files) | Library | Library | Store (catalogue) | Library |
| L3 (left stick click) | Search (on-screen keyboard) | – | – | – | – |

**Library tab:** L1/R1 or left/right switches between the **Games**
(`/data/eglantineps5/roms`) and **Updates & DLC**
(`/data/eglantineps5/updates`) sections, D-pad scrolls the selected row and
L2/R2 jumps a page. Cross on a file opens a confirmation prompt - Cross
deletes it through the console service, Circle keeps it. Deleting removes the
file from the Eglantine folder and clears the game's *In Eglantine* markers
when no mapped file for it remains.

Search overlay: D-pad moves over the on-screen keys, Cross selects, Square
deletes the last character, Triangle adds a space, Circle closes. A USB or
desktop keyboard can type directly; Enter applies, Backspace deletes, Esc
closes.

### Build from source

Built in WSL (Kali or any distro with the toolchain) using the
`pacbrew` PS5 payload SDK (`/opt/ps5-payload-sdk`, with the homebrew SDL2 /
SDL2_ttf / SDL2_image archives in its `target/user/homebrew`), LLVM 21,
`clang++`, `zlib` and `python3`:

```bash
# service payload (switchd.elf)
bash native/build-service.sh

# SDL title (eboot.bin -> native/package/PPSA99422/)
bash native/build.sh
```

Then upload `native/package/PPSA99422/` to `/data/homebrew/PPSA99422` on the
console (FTP), e.g. with `native/tools/deploy.ps1`:

```powershell
powershell -File native\tools\deploy.ps1 -Host_ <console-ip>
```

Close Action Man first — `eboot.bin` cannot be overwritten while the app is
running. Full details, layout and gotchas: [`native/README.md`](native/README.md).

---

## PC storefront + RomM server

The repo root is the original zero-dependency Node server. It gives you a web
storefront on your LAN and speaks the RomM API that EglantinePS5's Library
understands. Node 22+; 7-Zip or Windows' bundled `tar` for archive extraction.

```
ActionMan.bat          # or: node server.mjs
```

Console prints the LAN address and token. The storefront opens at
`http://localhost:8799`. First thing: **Refresh catalogue** in the bar (walks
romslab's REST index, ~100 s; interruptible and resumable).

To point EglantinePS5 at it: **Settings → Downloads → add source → RomM**, use
the LAN URL from the store window (e.g. `http://10.0.0.5:8799`) and the token
from **Settings → RomM token**, username/password empty. The feed only lists
games that are actually mirrored in `data/library/`.

**Get game** reads the post's download links and queues the base game, its
update and DLC as separate files, with mirrors as automatic fallbacks. Files
land in `data/downloads/`, are unpacked (RAR/ZIP/7z) and the ROM is moved to
`data/library/<id>/`. If a host hides the direct link, paste it into *Host
didn't give a direct link?* on the game page.

<details>
<summary><b>Data layout &amp; API</b></summary>

```
data/catalog.json        the indexed catalogue
data/library.json        what is mirrored, and the file ids the console asks for
data/library/<id>/       the ROM files the console pulls
data/downloads/<id>/     work area, cleaned after unpacking
data/cache/              covers served to the console
data/queue.json          the queue, so a restart does not forget it
data/settings.json       port, token, options
```

**Storefront** (LAN only, optional password in Settings):

```
POST   /api/datanodes/resolve       {url}
GET    /api/store/status
GET    /api/store/catalog?q=&format=&sort=&offset=&limit=
GET    /api/store/game/<id>?links=1
POST   /api/store/install           {id, links?: [{url, kind?}]}
POST   /api/store/refresh[?pages=N]
GET    /api/store/queue
POST   /api/store/queue/<id>/{retry,cancel,remove}
GET    /api/store/library
DELETE /api/store/library/<romId>
POST   /api/store/settings
```

**RomM** (Bearer token required — this is what the PS5 speaks):

```
GET /api/platforms
GET /api/roms?platform_ids=&with_files=true&limit=&offset=&order_by=&order_dir=
GET /api/roms/<file id>/files/content/<name>     200, or 206 with Range, 416 past end
GET /assets/romm/resources/covers/<file>
```

</details>

---

## What is verified, and what is not

Host-verified for v2.9.11 (same `switchd.c` built on the host with gcc, fake
Eglantine folders):

- `POST /api/library/delete` deletes a file from `roms/` or `updates/` (200 +
  freed bytes); `../` in the name → 400, bad JSON → 400, missing file → 404.
- The file map (`/data/switchstore/library-files.tsv`) is pruned on delete and
  `installed` drops only when a game's last mapped file is gone: deleting one
  of Game + Update kept `installed 2` (game still had the update; a legacy
  `library.tsv` entry without a map is preserved), deleting the other dropped
  the mapped game (`installed 1`).
- Unicode filenames delete cleanly; the app and service v2.9.11 build clean
  with the PS5 payload SDK (eboot.bin integrity valid).
- Not yet run on a console: the rebuilt Library screen layout and the delete
  confirmation prompt are build-verified only.

Verified on a real PS5 (firmware 13.60):

- v2.9.7: app 2.9.7 + service 2.9.7 boot, full 131-page crawl with 4 workers
  (0 failed pages), catalogue 3,924 playable games, gzip catalog page
  4,684 → 1,150 bytes decoded correctly by the app, diagnostics report
  uploaded from the console and archived, auto-update tested end-to-end with a
  local release feed (check → app prompt logged → API install → stage →
  `updater.elf` copied 6 files with 0 failures → relaunch → release discarded
  as already applied → up to date).
- v2.9.0 normal path: app boots, `service started from /app0/switchd.elf`,
  service 2.9.0 online (payload with free-space reporting)
- v2.9.0 in-process fallback (`inproc=1`): service 2.9.0 runs inside the title
  (freeBytes 0 marks the in-process path), full crawl completes, a direct test
  zip downloads + unpacks into `/data/eglantineps5/roms` and is recorded in
  `library.tsv`; logs clean
- v2.8.0 app boots ("Action Man 2.8.0 booting"), bundled service reports
  `switchd 2.8.0`, Library `/api/library` lists the downloaded NSP, and the
  GitHub release check reports up to date / stages a newer release.
- v2.7.0 app boots ("Action Man 2.7.0 booting"), bundled service reports
  2.7.0, catalogue loads 3,919 playable games
- v2.7.0 live dlarchive download on console: paused at 236,256 bytes → state
  `paused` with byte counter frozen for 1.5 s (`.part` kept) → resumed and
  advanced to 676,702 bytes → cancelled; `/api/library` still 0 files (no
  partial or cancelled file reached `/data/eglantineps5/roms`)
- v2.4.0 app boots, service reports 2.4.0, catalogue migration/purge runs
- synthetic game zip → `/data/eglantineps5/roms/*.nsp`; update zip →
  `/data/eglantineps5/updates/*.nsp`; direct `.nsp` → `roms/`; downloads folder
  is empty after unpacking

Verified on the PC side (v2.5.0 service logic, host build against the live
sources):

- full crawl of all five sources: 12,177 catalogue entries, 131 pages
- verification pass: 3,917 playable, 8,260 excluded, 0 pending
- categories mapped from per-site genre names (plus the dlarchive ← romsns slug
  join)
- dlarchive flow end to end: detail options → `files_api.php` resolve →
  direct `berkasdrive` download → `.nsp` moved into `updates/`
- quick refresh on restart: 0 new entries in ~30 s across all sources
- catalogue crawler (PC storefront): 9,597 Switch games indexed from 10,109
  posts in ~100 s
- RomM contract read from EglantinePS5's own source (`headless/remote/romm/`):
  `/api/platforms`, `/api/roms`, ranged content requests with `206`/`416`,
  Bearer and Basic auth
- whole PC pipeline on a fixture: queue → download → unpack → library → feed →
  ranged content request
- storefront in a real browser

Host-verified for v2.6.0 (daemon built from the same `switchd.c` against the
live sources):

- full cold crawl + verification of all five sources: 12,178 indexed →
  3,918 playable in ~84 s; games start appearing ~3 s after launch
- search (`/api/catalog?q=zelda` → 27 matches, `/api/catalog?q=mario` → 62)
- batch API: 100 posts with full content per request for dlarchive,
  nswitchroms, romsns and romsswitch; detail caches written for all of them
- the generated soundtrack (32 s test render: peak 0.24, RMS 0.058, no
  clipping)

Host-verified for v2.7.0 (`switchd` built from the same `switchd.c` with a
local HTTP fixture server):

- download → pause at ~49 KB → confirm state `paused` and byte counter frozen
  while the `.part` file is kept → resume → complete to
  `/data/eglantineps5/roms/*.nsp`
- concurrent game + update jobs run side by side; update zip unpacked to
  `/data/eglantineps5/updates/*.nsp`; downloads folder emptied
- cancel while downloading → `cancelled`, `.part` removed, no file reaches
  `roms/`; cancel while paused → same cleanup; pause on a terminal job is
  rejected
- API endpoints: `POST /api/pause/<id>`, `POST /api/resume/<id>`,
  `POST /api/cancel/<id>`

Not verified on a console yet: the full v2.6.0 title UI (search overlay and
soundtrack through PS5 SDL audio were build/host-tested only), and a full
download completing on firmware 12.20 with the new rwlock shim — the previous
`SSL connect error (HTTP 0)` on 12.20 was the OpenSSL/libkernel rwlock failure
that release removes. The v2.7.0 build is deployed on the console and its
pause/resume/cancel path is verified there (see above).

## Things that will bite

- **Keys and firmware are not here.** EglantinePS5 needs `prod.keys` and firmware
  dumped from your own console. Encrypted `.nsp`/`.xci` will not boot without
  them; unencrypted `.nup` and extracted game folders will.
- **Disk fills fast.** A Switch title is 2–20 GB. Remove games from the Library
  once the console has pulled them.
- **The first mirror tried may be wrong.** That is what fallbacks are for; if
  every mirror fails the job reports what each one said.
- **RomM compatibility is exact, the server is not RomM.** If Eglantine ever adds
  a call this store does not answer, the console gets an honest 404 rather than
  a silent failure.
- **Cover URLs point at romslab.** They are cached locally when a game is
  mirrored so the console never needs the internet for them.
- **1Fichier / nswvault were removed in v2.4.0.** Their free downloads enforce a
  per-IP cooldown that cannot be resolved on the console.
- **dlarchive old `mpu_…` ids are dead.** A handful of dlarchive posts (≈16)
  still carry `mpu_<uuid>` Fast Drive ids that the API answers 404 for; the
  verifier excludes them like any other game with no working option.
- **Some dlarchive covers are AVIF.** The SDL image decoder ships PNG/JPG/WEBP,
  so those few fall back to the letter placeholder (the app remembers and does
  not re-request them).
- **Several downloads can run at once** (v2.7.0). Each job has its own thread
  and `job<id>.part`; pause keeps the partial file and resume continues it with
  a Range request. Pause is only meaningful while resolving/downloading; an
  unpacking job can be cancelled but not paused.
- **Legacy PC link resolver:** `lib/datanodes-resolver.mjs` drives a hidden Edge
  over CDP (`POST /api/datanodes/resolve`); it is not needed by the native app.
  The native app and `switchd` never contact the PC — the app only talks to
  `127.0.0.1:34279` on the console.

## Credits & license

- **ps5-homebrew-ui / ps5-native-app-boilerplate** (Ken / BlackBearReloaded,
  GPL-3.0-or-later) — the
  PS5 title linker script, CRT and `ps5-native-tool` used to build `PPSA99422`,
  and the clean-room `libc.prx` runtime. See
  `native/tools/ps5app/LICENSE-ps5-homebrew-ui.txt`.
- **cJSON** (MIT), **SQLite** (public domain), **Inter** fonts (SIL OFL 1.1,
  `native/assets/fonts/Inter-LICENSE.txt`), Mozilla CA bundle (MPL 2.0).
- **License:** the native PS5 app tree (`native/`) is **GPL-3.0-or-later**
  because it links the GPL-3.0-or-later components above — see
  [`LICENSES/GPL-3.0-or-later.txt`](LICENSES/GPL-3.0-or-later.txt).
  Everything else in this repo (the PC storefront and tooling) is proprietary —
  all rights reserved. See [`LICENSE`](LICENSE) for the exact split.

## Support

Action Man is free to use. If it's useful to you and you'd like to say
thanks: **[ko-fi.com/action_man](https://ko-fi.com/action_man)** ☕

Not affiliated with Nintendo, romslab.com, or the EglantinePS5 authors. Built for
jailbroken consoles and homebrew; bring your own games, keys and firmware.
