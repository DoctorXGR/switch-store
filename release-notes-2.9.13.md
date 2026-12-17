# Switch Store v2.9.13

**"Archive error at 100%" fixed, the catalogue no longer stalls at page 5/5, and Square can't cancel your download any more.**

## Fixed: full-size download ended in "archive error" (Pokemon Let's Go Eevee)
- The console reports showed FileKeeper's edge answering the first attempts with **HTTP 503**. Those responses carry an HTML/text body, and `dl_write()` used to write *every* response body into `jobN.part` - including error pages.
- The next attempt then sent `Range: bytes=<html size>-`, got the rest of the real archive, and appended it after the junk. The final file had the **exact Content-Length** (so the app reached 100%) but started with an HTML page, so libarchive could not open it.
- **Fixed in `download_to_file()`:**
  - `dl_write()` only writes **HTTP 200/206** bodies. 3xx/4xx/5xx bodies are discarded, so a 503 retry leaves the `.part` untouched (clean partial or empty).
  - Before resuming, a non-empty `.part` is sniffed: if its first bytes are not a real container (RAR/RAR5, ZIP, 7z, PFS0, XCI) it is deleted and the download restarts from zero.
  - A 206 response is checked against the requested resume offset (`Content-Range: bytes start-end/total`); if the server starts somewhere else, the `.part` is deleted and the download restarts.
- Verified from here: the live `Pokémon-LetS-Go-Eevee-NSP.rar` share resolves through FileKeeper to a 4,504,020,165-byte RAR5 file with one stored `.nsp`; the edge serves Range `206` correctly.

## Fixed: "Building the console catalogue" stuck on page 5/5 with a full bar
- When all five source probes failed (a blocked DNS / temporarily down network), the crawl queued the five bootstrap pages (`page 0/5 … 5/5`). If those failed too, the old code skipped the repair rounds and slept 8–30 s **without resetting the counters**, so the UI sat on "page 5 / 5" with the loading bar at 100%.
- **Fixed in `crawl_thread()`:** failed bootstrap pages now get the same two repair rounds as any partial crawl; when a pass still ends with 0 games the counters are reset to `0/0` before the retry sleep, `g_crawl_retrying` is set, and `/api/status` exposes `"crawlRetrying": true`.
- **Fixed in the app:** while retrying, "Building the console catalogue" shows an **indeterminate** sliding bar (never a frozen 100% bar), the real last error (`romslab HTTP 502 page 1` …) and "Connection problem - retrying automatically". The topbar progress does the same and reports the retry state.
- **Catalogue DNS fallback:** `curl_get_mem()`, `vcurl_get()`, `probe_wp_totals_url()`, `resolve_filekeeper()` and `download_to_file()` now fall back to the DoH-resolved, `CURLOPT_RESOLVE`-pinned connection when DNS lookup fails (`CURLE_COULDNT_RESOLVE_HOST`), using the same Cloudflare/Google/1.1.1.1 lookup that v2.9.12 added for the download gateway. Consoles whose DNS filters the catalogue or FileKeeper hosts no longer get stuck at "Building".

## Changed: Downloads cancel is now Triangle, not Square
- **Square** still opens Downloads from the Catalogue, Detail and Library screens.
- On the **Downloads** screen: **Cross** pauses/resumes the selected job, **Triangle** cancels it, **Circle** goes back, **Options** opens Library. Square does nothing there now - a double-tap of Square to open Downloads can no longer hit the cancel action.
- Paused-row text and the hints legend updated to "Cross to resume · Triangle to cancel".

## Verified
- Host build of the service logic: a local server answering the first request with HTTP 503 + an HTML body and the next request with a ZIP of a fake `.nsp` now downloads cleanly and unpacks the `.nsp` (the old code appended the 503 page and failed the magic/unpack check).
- `switchd.elf`, `updater.elf` and `eboot.bin` v2.9.13 build clean with the PS5 payload SDK (`eboot.bin` integrity valid). The console-side retry/UI paths are build-verified; the next diagnostics reports will confirm on consoles.

- Version 2.9.13 (`contentVersion` `02.009.013`).
