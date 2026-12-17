# Switch Store v2.9.15

**Every console counts once now, and downloads show how long is left.**

## Stable install id in diagnostic reports
- On first start `switchd` writes a random UUID v4 (from `/dev/urandom`, with a
  time/pid fallback) to `/data/switchstore/install-id` and keeps it there.
- The diagnostics report header now carries `install-id=<uuid>` (and the ntfy
  message starts with `id=<uuid> |`), so reports from the same console across
  boots, periodic uploads and updates count as one install instead of one per
  report. Consoles that have not updated yet keep reporting without an id.

## Time remaining (ETA) for downloads and unpacking
- The app now shows how long until a job is done: **"4m 10s left"**,
  **"45s left"**, **"1h 20m left"** — on the Downloads screen rows, in the
  game detail job panel, on the catalogue tile and in the top-bar status line.
- ETA is computed from a smoothed bytes/sec rate against the remaining bytes.
  The rate is now also tracked while unpacking (`extracting`), and it resets
  cleanly when a job changes phase, so no leftover download speed leaks into
  the unpack estimate. Paused jobs and unknown totals show no ETA.

- Version 2.9.15 (`contentVersion` `02.009.015`).
