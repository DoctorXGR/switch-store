# Switch Store — native PS5 app (PPSA99420)

The storefront as a **native title on the PS5** that works entirely on the
console. It is distributed as a single folder (`PPSA99420`) that you copy into
`/data/homebrew/`; nothing is fetched from a PC. The bundled console-side
service payload (`switchd.elf`) talks to romslab.com over HTTPS, resolves the
FileKeeper download link on the console, downloads the archive directly to the
console and unpacks it into EglantinePS5's folders.

```
 PS5: Switch Store (PPSA99420, SDL UI)        PS5: switchd.elf (service payload)
 ─────────────────────────────────────       ───────────────────────────────────
 categories, cover grid, detail  ──loopback──►  catalogue crawl (romslab WP API)
 download progress / library       (34279)      cover cache, post link parser
      │                                              │  HTTPS download (libcurl)
      ▼                                              ▼  unpack (libarchive)
 /data/eglantineps5/roms | updates  ◄─────────  /data/switchstore/{catalog.tsv,covers,...}
```

## v2.4.0 changes

- **1Fichier / nswvault source removed.** 1Fichier's free downloads enforce a
  per-IP cooldown ("you must wait 46 minutes" and longer), which cannot be
  resolved automatically on the console. Every nswvault game was dropped from
  the catalogue (`catalog.tsv` is migrated to SS4; the 1,350 old entries are
  purged) and only **romslab.com FileKeeper** games that work stay listed.
- **Every download is unpacked.** Games go into `/data/eglantineps5/roms`,
  updates/DLC into `/data/eglantineps5/updates`. A direct `.nsp` download is
  moved as-is; an archive is unpacked and only its `.nsp`/`.xci`/`.nsz`/`.nup`
  files are kept. The archive/`.part` is deleted right after the unpack
  attempt, and stale archives/downloads are swept on service start.
- **No firmware-specific kernel work.** The service no longer compiles or uses
  the browser-memory capture path (no kstuff / kernel R/W calls); links are
  resolved with plain HTTP. Metadata (`param.json`, FSELF header) requires no
  minimum system software, and the clean-room `libc.prx` is the
  ps5-homebrew-ui runtime (verified on firmware 6.02, 12.70 and 13.60).
  Works on any jailbroken PS5 firmware where homebrew titles can be launched
  from `/data/homebrew` and `elfldr` (port 9021) or another payload loader is
  available. If your jailbreak has no elfldr, add
  `/data/homebrew/PPSA99420/switchd.elf` to your loader's autoload list — the
  app will find the service on 127.0.0.1:34279 either way.

## How it works

- **Self-contained.** `switchd.elf` is built with libcurl + OpenSSL + libarchive
  + SQLite and runs as a PS5 payload. The SDL app starts it automatically by
  streaming the ELF to the console's ELF loader (`elfldr`, port **9021** on
  loopback) whenever the service isn't answering on **127.0.0.1:34279**.
  nexHEN / etaHEN run `elfldr` as part of the normal jailbreak stack, so no PC
  is used.
- **Catalogue on console.** WordPress REST crawl of romslab Switch posts:
  100/page (~9,600 games), medium cover URL per game, genre categories from the
  post's categories. Cached to `/data/switchstore/catalog.tsv`; later launches
  only refresh new posts.
- **UI.** Orbit-style dark storefront:
  - top bar with online state and crawl/sync progress
  - sidebar categories (All Games, Recently Added, Action & Adventure, RPG,
    Puzzle & Strategy, Simulation, Fighting, Sports & Racing, Party, Education,
    Music & Fitness, First-Person Action, Switch 2, Switch Games) with counts
  - 6×2 cover grid, selection glow, format badge, IN EGLANTINE badge
  - covers fetched on demand through the service and cached on disk
    (`/data/switchstore/covers/<mediaId>.img`)
  - every category sorted **A → Z** by default; Triangle cycles A→Z / Z→A / NEWEST
- **Source (v2.4.0).**
  - **romslab.com** — WordPress catalogue. Only **FileKeeper** options are kept.
    All DataNodes / 1Fichier / other hosts are dropped from the parsed options.
  - **Console link verification.** `switchd` checks every indexed game once on
    the console (page fetch → filtered options), persists the result
    (`catalog.tsv` `check` column) and only serves games whose check is
    "downloadable". The verifier
    uses 6 worker threads with persistent libcurl handles (DNS/TLS reuse) so
    the full pass takes a few minutes instead of tens of minutes.
- **Download flow.**
  1. Detail screen lists the console-resolvable download options (GAME /
     UPDATE / DLC, host label, filename). There are no DataNodes/1Fichier
     links in the UI.
  2. Pressing Cross starts a job. **Links resolve on the console itself with
     plain HTTP, no browser window, no captcha, no PC:**
     - **FileKeeper**: GET share link → countdown tag → wait → POST
       `op=download2&down_direct=1` → signed `fs*.filekeeper.net` URL.
     - **Pixeldrain**: public API `pixeldrain.com/api/file/<id>?download`.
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

| Input | Catalogue | Game detail | Active job |
| --- | --- | --- | --- |
| D-pad / left stick | move | move between download options | – |
| L2 / R2 | jump a row | – | – |
| Cross | open game | start download of the selected option | – |
| Circle | – | back (cancels a running job first) | cancel |
| L1 / R1 | previous / next category | – | – |
| Triangle | cycle sort (A→Z · Z→A · NEWEST) | – | – |
| Options | Library (Eglantine files) | Library | Library |
| Square | Downloads window | Downloads window | Downloads window |

## Build & deploy

Everything is built in WSL and deployed from Windows (no PC server needed).
Needs the `pacbrew` PS5 payload SDK at `/opt/ps5-payload-sdk` (with SDL2 /
SDL2_ttf / SDL2_image in `target/user/homebrew`), LLVM 21, `clang++`, `zlib` and
`python3`.

```bash
# from the switch-store repo root, inside WSL
bash native/build-service.sh    # service payload -> native/package/PPSA99420/switchd.elf
bash native/build.sh            # SDL title      -> native/package/PPSA99420/eboot.bin
```

```powershell
# from Windows: upload package/PPSA99420 (eboot.bin, switchd.elf, sce_module/libc.prx, sce_sys/*)
# FTP 2121 — close Switch Store first; eboot.bin cannot be overwritten while running
powershell -File native\tools\deploy.ps1 -Host_ <console-ip>
```

`build.sh` also compiles the WebBrowserDialog import stubs from
`tools/stubs/*.S` with the host clang/lld and passes them to
`ps5-native-tool link --stub`.

Files live in `/data/homebrew/PPSA99420/`; state lives in `/data/switchstore/`:

```
catalog.tsv      cached catalogue (SS4)
covers/          cached cover images
posts/           parsed romslab download-option caches
downloads/       in-flight archives (deleted after unpack)
library.tsv      installed game ids
service.log      switchd log
```

Optional testing hook: if `/data/switchstore.conf` contains
`autotest=<url>|expected_file.zip`, the app launches a test capture job for
that URL on startup (used during development; normally the file is absent).

**No PC helper is needed.** The console resolves FileKeeper
(`resolve_filekeeper()`) and Pixeldrain (`resolve_pixeldrain()`) links itself
in `service/switchd.c`. DataNodes, 1Fichier, ouo.io, Cloudflare-gated hosts and
multi-part listings are never exposed and games that only have those are
marked excluded (`check=2`) and hidden from the catalogue.

## Source layout

```
src/main.c          SDL UI: catalogue grid, detail, job orchestration
src/ui.c/.h         SDL2 software renderer, TTF cache, image cache helpers
src/browser_dialog.c  in-app PS5 WebBrowserDialog (legacy; never opened for
                    the supported FileKeeper/Pixeldrain options)
src/net.c/.h        plain HTTP/1.1 over BSD sockets for the loopback service
src/json.c/.h       tiny JSON parser
src/compat.c        libiconv pass-through + keyboard/IME no-ops
src/app_heap.c      128 MiB malloc space wrapper
src/fonts.h         embedded Segoe UI fonts

service/switchd.c   service: HTTP API, catalogue crawl, post parser, jobs,
                    libcurl download, extraction orchestration, library
service/extract.c   libarchive unpacker (only ROM files are written out)
service/cookies.c   reads PS5 WebKit NKCookie.jar.db via sqlite3
service/vendor/     cJSON, SQLite amalgamation, Mozilla CA bundle
```

## Notes / gotchas

- `elfldr` on port 9021 must be running on the console (nexHEN / etaHEN does
  this), or `switchd.elf` must already be running (any payload loader).
  If it isn't, the app shows "Starting the store service…" and retries.
- Service port is loopback **34279** on the console; it binds all interfaces so
  the API can be inspected from the LAN (`/api/status`, `/api/catalog`,
  `/api/job/<id>`, `/api/library`, `/api/shutdown`).
- Log on the console: `/data/eglantineps5/switchstore.log` (app) and
  `/data/switchstore/service.log` (service).
- Never launch a second download while another job is active: the service
  cancels the previous job and serialises jobs.
- EglantinePS5 itself still needs `prod.keys` and firmware dumped from your own
  console; encrypted `.nsp`/`.xci` will not boot without them.
