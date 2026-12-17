# Switch Store v2.9.12

**"Download failed — archive could not be opened" fixed on consoles whose network blocks the FileKeeper gateway.**

## What the console reports showed
- 281 jobs across the uploaded reports failed with `failed: archive could not be opened` (the screenshot error for *Mario_Kart_World_NS2_+_Emulator.rar*). Every single one followed the same sequence:
  1. FileKeeper resolved the share link fine and returned a signed `https://edge01.fetchio.cc/f/...` URL.
  2. The HTTPS download failed immediately with rc=35 `TLS connect error: error:0A00010B:SSL routines::wrong version number` — the address answered **plain HTTP on port 443**, the signature of a poisoned/filtered DNS answer or ISP block page.
  3. The v2.9.1 fallback retried the same signed URL over `http://`, got an HTTP 200 **web/block page**, saved it under the `.rar` filename, and handed that page to libarchive → `archive could not be opened`.
- On the affected consoles (11 reports, 280 "answered plain HTTP" lines) **every** FileKeeper gateway download failed this way while `direct` (berkasdrive) downloads in the same session succeeded. From a normal connection the same signed `edge01.fetchio.cc` URL returns the real RAR5 archive (`Rar!\x1A\x07\x01\x00`) over both HTTPS and HTTP, so the server and the parsed link were fine — only the console's route to the gateway hostname was not.

## Fixed
- **DoH-pinned HTTPS retry when a gateway answers plain HTTP on :443.** When an `https://` download fails with a TLS connect / plain-HTTP-on-443 error (or the CDN answers with a web page instead of the archive), `switchd` now resolves the real A records for the URL host over **DNS-over-HTTPS** (Cloudflare `cloudflare-dns.com`, Google `dns.google`, `1.1.1.1` as fallbacks), pins libcurl to those addresses with `CURLOPT_RESOLVE`, and retries the same signed HTTPS URL. Certificate verification stays on, so only the genuine Cloudflare edge can complete the handshake. On networks where the gateway name is hijacked or filtered by DNS / a local DNS filter, this bypasses the bad answer and the download proceeds normally.
- **The `http://` fallback no longer accepts a block page as the game.** If the retry over HTTP still returns HTML/JSON/text instead of archive bytes, the file is deleted and the job stops with `download gateway sent a web page instead of the game (blocked on this network?)` rather than `archive could not be opened`. If a network genuinely serves the archive over HTTP (the original v2.9.1 case) it still succeeds.
- **Every finished download is sniffed before unpacking.** `download_to_file` checks the file's first bytes for a real container signature (RAR/RAR5, ZIP, 7z, PFS0 / NSP / NSZ / NUP, XCI `HEAD`) and rejects anything that starts like HTML, JSON or plain text; it also records the response `Content-Type` and logs `server sent a non-archive response (type=... size=...)` so the next diagnostics report names the real cause. Resumed files get the same check.
- **Gateway attempt order:** normal HTTPS → DoH-pinned HTTPS (real IPs) → plain-HTTP retry → clear error. Each fallback still respects cancel/pause and the 6-attempt limit.

## Verified
- Host-side network check (same DoH JSON the new parser reads): `cloudflare-dns.com/dns-query?name=edge01.fetchio.cc&type=A` returns the zone's three Cloudflare A records; a signed FileKeeper URL resolved from a live share link returned `HTTP 206`, `Content-Range: bytes 0-511/26192071412`, RAR5 magic over both HTTPS and HTTP.
- `switchd.elf`, `updater.elf` and `eboot.bin` v2.9.12 build clean with the PS5 payload SDK (`eboot.bin` integrity valid). The DoH-pinned retry, block-page rejection and magic sniff are build-verified only — not yet exercised on a blocked console; the next diagnostics report from an affected console will show either a completed download or the new `non-archive response` line.

- Version 2.9.12 (`contentVersion` `02.009.012`).
