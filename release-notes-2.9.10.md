# Switch Store v2.9.10

**FileKeeper share links resolve again on every console** — built from the diagnostic reports of user consoles running 2.9.9 on 2026-12-17.

## Fixed: FileKeeper links failing with HTTP 404
- FileKeeper now answers a share link with a **302 to `/download` plus a `file_code` cookie**; `/download` returns **404 without that cookie** and 200 with it (same countdown page, same parser). The resolver relied on libcurl's automatic redirect handling, which loses that cookie on some consoles — reports showed 179 jobs failing with `filekeeper page unexpected (HTTP 404)` (44 of 164 reports), while the same links resolved 200 from a PC with a cookie jar.
- `resolve_filekeeper()` now drives the redirect itself: it captures **`Location` + `Set-Cookie`** from the 302, replays `/download` with an **explicit `Cookie` header**, and **retries the share → `/download` chain once on 404**. The download POST/GET step also replays the captured cookie.
- A link that is genuinely dead (e.g. `filekeeper.net/uatygkz92cuk`) still reports 404 after the retry — only the cookie-loss failure is fixed.

## Verified
- Every live FileKeeper link from the failing logs (Yoshi, Mario Wonder, Kart, Tennis, Splatoon) returns the countdown page (HTTP 200) when the 302's `Set-Cookie` is replayed as an explicit `Cookie` header on `/download`; the previously dead example still 404s.
- Header capture (`Location`, multi `Set-Cookie`, cookie replacement) and relative/absolute redirect resolution unit-tested; `switchd.elf` and `eboot.bin` build clean with the PS5 payload SDK.
- Not changed (network/server side, not the store): console DNS/timeout failures, romslab 502 pages, dlarchive `HTTP 0`, and TLS `wrong version number` against fetchio/dlarchive.

- Version 2.9.10 (`contentVersion` `02.009.010`).
