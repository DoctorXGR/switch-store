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
  If your jailbreak has no elfldr, add `/data/homebrew/PPSA99420/switchd.elf`
  to your loader's autoload list — the app will find the service on
  127.0.0.1:34279 either way.

## How it works

- **Self-contained.** `switchd.elf` is built with libcurl + OpenSSL + libarchive
  + SQLite and runs as a PS5 payload. The SDL app starts it automatically by
  streaming the ELF to the console's ELF loader (`elfldr`, port **9021** on
  loopback) whenever the service isn't answering on **127.0.0.1:34279**.
  nexHEN / etaHEN run `elfldr` as part of the normal jailbreak stack, so no PC
  is used.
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
