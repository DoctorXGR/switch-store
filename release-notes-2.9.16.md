# Switch Store v2.9.16

**share.zip downloads work now ("download gateway sent a web page instead of the game" on Red Dead Redemption and other share.zip posts), plus fixes from the console reports.**

## Fixed: share.zip links (nswitchroms.net / romsns.net "Download ROM")
- Posts whose download link is a `https://share.zip/file/<id>#Name.7z` share page were
  treated as a "direct" archive because the URL ends in `.7z` (the filename after `#`),
  so the download saved the share page HTML and stopped with `download gateway sent a
  web page instead of the game (blocked on this network?)`.
- `switchd` now resolves share.zip on the console: it reads the metadata from
  `api.share.zip/api/v1/public/files/<id>`, solves the site's Cap proof-of-work +
  instrumentation challenge (`/cap/challenge` -> `/cap/redeem`; the 50 SHA-256 PoW
  hashes and the generated instrumentation arithmetic run locally in `sharezip.c`)
  and obtains the signed download URL from `POST .../download`.
- The signed URL expires after ~5 minutes, so a failed/resumed share.zip transfer
  re-resolves the link (fresh challenge) and resumes from the `.part` file.
- Password-protected or email-verification shares are reported as such instead of
  failing with a generic error.
- Links with a `#fragment` no longer look like archive files: `url_basename()` uses the
  fragment as the filename, so the detail option shows `Red Dead Redemption.7z`.

## Fixed: game detail page stuck on "Loading..." on slow links
- Opening a romslab post on a slow connection hit the 10 s transfer budget
  (`154183 bytes received` in the v2.9.15 `detail-error` report) and failed with
  HTTP 502. The on-demand budget is 18 s now and the background verifier's 25 s.

## Fixed: confirming an update after a service restart said "no update ready to install"
- An announced release (state `available`) is now written to
  `/data/switchstore/update/pending.json` and restored when `switchd` starts, so the
  prompt the app already shows can be confirmed even if the service restarted in
  between (v2.9.13 `update-error` report).

## Fixed: update check / download when the console DNS blocks GitHub
- `update_http_get()` and `update_download()` now retry with the DoH-resolved,
  `CURLOPT_RESOLVE`-pinned address on `CURLE_COULDNT_RESOLVE_HOST`, like the
  catalogue fetches already did.

## Diagnostics
- A non-archive download response now logs the first 150 printable characters of the
  body (`... body="..." - not unpacking it`), so the next reports show what a block
  page or gateway answer actually says.

- Version 2.9.16 (`contentVersion` `02.009.016`).
