# Switch Store v2.9.11

**A rebuilt Library tab you can navigate and delete from — plus a fuller, nicer catalogue grid.**

## Library tab: browse every file and delete games from the console
- The Library screen is no longer two static panels that stop after a few rows. It is one navigable list with **Games** and **Updates & DLC** tabs (counts on each). **L1/R1** or **left/right** switches sections; **D-pad** moves the cursor (hold repeats) and **L2/R2** pages; 8 rows are shown at once and the list scrolls with a slim position rail. Each row shows the filename and its size, and the right side of the tab row shows the section's file count and total size.
- **Delete files from the Library:** press **Cross** on a file to open a confirmation prompt ("Delete this file?" with the name and folder). **Cross** confirms, **Circle** keeps it. The console service deletes the file from `/data/eglantineps5/roms` or `/data/eglantineps5/updates` and the list refreshes immediately; a short "Deleted / Could not delete" note shows next to the tabs for 5 seconds.
- **New service endpoint `POST /api/library/delete`** (`{"dir":"roms"|"updates","name":"..."}`): rejects `../` / path separators (400), missing files (404) and refuses while an unpack is writing the Eglantine folders (409). Deletion goes through the service so it works even when the app's sandbox can't see `/data`.
- **Installed markers stay honest.** Every successful unpack now records which files it added for that game (`/data/switchstore/library-files.tsv`). Deleting a file prunes that map, and once a game has no mapped files left on disk its **IN EGLANTINE** / **ON DISK** markers and the Library tab count are cleared (`library.tsv` is rewritten). Entries from older builds without a map are left alone.
- Square still opens Downloads and Options still goes to the Store; the selection and scroll position are remembered per section.

## Catalogue grid
- **The whole catalogue is reachable in the grid.** Pages are 60 games (was 36) and the app keeps up to 8,192 loaded (was 360), prefetching the next page when the cursor is 18 items from the loaded end so scrolling past a page seam no longer stalls. The subheader now says how many games are loaded so far.
- **Polish:** covers fade in over ~240 ms; the selected game's cover washes the catalogue backdrop and the focused tile lifts off the grid with a drop shadow; a slim scroll rail on the right shows your position in the list (bright thumb) and how much is loaded (faint bar); the active category gets a soft red halo and tick; Library / Downloads / detail headers carry the Switch-red accent bar.

## Verified
- Host build of `switchd` (same source, gcc): `POST /api/library/delete` deleted files from both folders (200 + freed bytes), rejected `../` names and bad JSON (400) and missing files (404). With a game + update mapped, deleting the game kept `installed 2` (update still mapped) and deleting the update dropped the game (`installed 1`); a legacy `library.tsv` entry with no map was preserved. Unicode filenames delete cleanly.
- `switchd.elf`, `updater.elf` and `eboot.bin` v2.9.11 build clean with the PS5 payload SDK (`eboot.bin` integrity valid). The rebuilt Library layout and delete prompt are build-verified only — not yet run on a console.

- Version 2.9.11 (`contentVersion` `02.009.011`).
