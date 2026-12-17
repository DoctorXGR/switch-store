# Switch Store v2.9.14

**Archive folders are now sorted automatically: base games go to `roms/`, updates/DLC go to `updates/` - including archives that hold both - and existing folders are fixed on startup.**

## Fixed: archives with separate Base Game / Update folders
- RARs/ZIPs/7z dumps like the phone-extracted **Pokemon Let's Go Eevee** RAR keep a wrapper folder with two subfolders: `... (Base Game)` with the `.nsp`/`.nup`, and `... (Update 1.0.2)` with the update `.nsp`. Every entry used to be flattened into the single folder chosen by the download option, so the update landed in `roms/` next to the game.
- Extraction now classifies each entry from its **folder chain and filename** and writes it straight into the right Eglantine folder:
  - update/DLC folder (`Update`, `Updates`, `UPD`, `Patch`, `DLC`, `Add-on`, `... (Update 1.0.2)`) or update-named file (`[UPD]`, `Update`, `[v131072]`, `[v1.0.1]`, update title id `...800`) -> `/data/eglantineps5/updates`
  - base-game folder (`Base`, `Base Game`) or base file (`[Base]`, `[v0]`, base title id `...000`, `.nup` combined packages) -> `/data/eglantineps5/roms`
  - entries with no signal follow the job kind (game vs update/DLC).
- This works in both directions: a game-kind download that contains an update, or an update-kind download that contains the base game plus update, gets both files placed correctly. Direct `.nsp`/`.xci`/`.nsz`/`.nup` downloads are routed the same way.
- The Library file map records new files in **both** folders for the job, so the IN EGLANTINE badge and Library delete keep working for the update file too.

## Retrospective migration for already-downloaded games
- On every startup `switchd` rewrites the two folders before serving requests:
  - a file in `roms/` (top level or in a nested folder) that is clearly an update/DLC (folder name or update filename/version update title id) is moved to `updates/`;
  - files nested under `roms/` or `updates/` from old folder-preserving unzips are flattened into their folder's root;
  - if the same file is already in the destination with the same size, the duplicate is removed; if a different file has that name, the moved one gets a ` (2)` suffix instead of overwriting;
  - empty folders left behind are removed, and `library-files.tsv` entries are rewritten to the new folder/name;
  - extracted loose dumps (folders containing `exefs/`/`romfs/`) and non-ROMy files are left untouched.
- The migration is idempotent and logs each move (`migrate: moved ...` / `migrate: Eglantine layout fixed for N file(s)`).

## Verified
- Host build of the extraction code: a ZIP reproducing the Pokemon Let's Go Eevee folder layout (`Pokémon-LetS-Go-Eevee-NSP/... (Base Game)/... [0100187003A36000][v0].nsp` and `... (Update 1.0.2)/... [0100187003A36800][v131072].nsp`) unpacked the base game to `roms/` and the update to `updates/` (UTF-8 names included; extraction sets a UTF-8 ctype locale when the process starts in C/POSIX); the `.nup` combined package named with `[v131072]` stayed in `roms/`; an update-kind job with both folders still put the Base Game file in `roms/`.
- Host build of `switchd`: startup migration moved a misplaced update NSP (and a nested Base Game folder) from `roms/` to `updates/`, flattened nested files, updated `library-files.tsv` tokens, and left an `exefs/romfs` extracted dump untouched.
- `switchd.elf`, `updater.elf` and `eboot.bin` v2.9.14 build clean with the PS5 payload SDK (`eboot.bin` integrity valid).

- Version 2.9.14 (`contentVersion` `02.009.014`).
