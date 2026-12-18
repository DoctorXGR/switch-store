// The mirror queue: turns a catalogue entry into files in data/library, which is
// what the console can then pull. One download at a time on purpose - file
// lockers throttle hard, and a queue that hammers them just gets blocked.

import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { fetchPost } from "./romslab.mjs";
import { resolveDirect, fileNameOf } from "./hosts.mjs";
import { extract, isArchive, findRoms, sizeOf } from "./extract.mjs";
import { libraryDir } from "./library.mjs";
import { readJson, writeJson, formatBytes } from "./util.mjs";

const KIND_ORDER = { game: 0, update: 1, dlc: 2 };

function safeName(name) {
  let decoded = String(name || "");
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // leave as-is when the host sent a stray percent sign
  }
  const base = decoded.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim();
  return base || "file.bin";
}

// Resume a download. Returns {size, total, dispositionName}. The server may
// ignore Range; then the file is restarted rather than appended to, which would
// corrupt it. A locker URL often has no file name at all, so the name the host
// puts in Content-Disposition is taken when it is there.
async function downloadTo(url, dest, { signal, onProgress, referer }) {
  let have = await sizeOf(dest);
  const headers = {};
  if (referer) headers.Referer = referer;
  if (have > 0) headers.Range = `bytes=${have}-`;

  const res = await fetch(url, { headers, signal, redirect: "follow" });
  if (!res.ok && res.status !== 206) {
    throw new Error(`HTTP ${res.status} from the file host`);
  }
  const dispositionName = nameFromDisposition(res.headers.get("content-disposition"));
  let total = Number(res.headers.get("content-length") || 0);
  if (res.status === 206) total += have;
  else have = 0; // Range refused: start over

  const out = createWriteStream(dest, { flags: have > 0 ? "a" : "w" });
  try {
    for await (const chunk of res.body) {
      if (signal?.aborted) throw new DOMException("aborted", "AbortError");
      if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
      have += chunk.length;
      onProgress?.(have, total);
    }
  } finally {
    await new Promise((resolve, reject) => {
      out.end((err) => (err ? reject(err) : resolve()));
    });
  }
  return { size: have, total: total || have, dispositionName };
}

function nameFromDisposition(value) {
  if (!value) return "";
  const extended = value.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (extended) {
    try {
      return decodeURIComponent(extended[1].trim().replace(/^"|"$/g, ""));
    } catch {
      return extended[1].trim();
    }
  }
  const plain = value.match(/filename\s*=\s*"?([^";]+)"?/i);
  return plain ? plain[1].trim() : "";
}

export class MirrorQueue extends EventEmitter {
  constructor({ settings, paths, catalog, library }) {
    super();
    this.settings = settings;
    this.paths = paths;
    this.catalog = catalog;
    this.library = library;
    this.jobs = new Map();
    this.active = null;
    this.controllers = new Map();
    this.file = join(paths.data, "queue.json");
  }

  async load() {
    const saved = await readJson(this.file, { jobs: [] });
    for (const job of saved?.jobs || []) {
      // Anything that was mid-flight when the process died is now paused, not lost.
      if (["queued", "resolving", "downloading", "extracting"].includes(job.state)) job.state = "paused";
      this.jobs.set(job.id, job);
    }
    return this;
  }

  async persist() {
    await writeJson(this.file, { jobs: [...this.jobs.values()] });
  }

  snapshot() {
    return [...this.jobs.values()].sort((a, b) => String(b.created).localeCompare(String(a.created)));
  }

  get(id) {
    return this.jobs.get(id) || null;
  }

  touch(job, patch = {}) {
    Object.assign(job, patch, { updated: new Date().toISOString() });
    this.emit("change", job);
  }

  async enqueue(entry, { links = null } = {}) {
    const existing = [...this.jobs.values()].find(
      (job) => job.slug === entry.slug && ["queued", "resolving", "downloading", "extracting"].includes(job.state),
    );
    if (existing) return existing;

    const ready = this.library.bySlug(entry.slug);
    if (ready && (ready.files || []).length) {
      const job = {
        id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        romId: ready.romId,
        slug: entry.slug,
        title: entry.title,
        state: "ready",
        parts: [],
        message: "already in the library",
        created: new Date().toISOString(),
        updated: new Date().toISOString(),
      };
      this.jobs.set(job.id, job);
      await this.persist();
      return job;
    }

    // No library entry yet: a job that never gets its files should leave no
    // half-empty game behind. The entry is created when the first file lands.
    const job = {
      id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      romId: 0,
      slug: entry.slug,
      title: entry.title,
      url: entry.url,
      cover: entry.cover || "",
      state: "queued",
      parts: [],
      providedLinks: links,
      bytes: 0,
      total: 0,
      message: "queued",
      created: new Date().toISOString(),
      updated: new Date().toISOString(),
    };
    this.jobs.set(job.id, job);
    await this.persist();
    this.emit("change", job);
    this.pump();
    return job;
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job) return false;
    const stop = this.controllers.get(id);
    if (stop) stop.abort();
    this.touch(job, { state: "cancelled", message: "cancelled" });
    this.persist();
    return true;
  }

  async retry(id) {
    const job = this.jobs.get(id);
    if (!job) return false;
    if (this.active === job.id) return true;
    this.touch(job, { state: "queued", message: "queued again", error: undefined });
    await this.persist();
    this.pump();
    return true;
  }

  async remove(id) {
    const job = this.jobs.get(id);
    if (!job) return false;
    this.cancel(id);
    this.jobs.delete(id);
    await this.persist();
    return true;
  }

  pump() {
    if (this.active) return;
    const next = [...this.jobs.values()]
      .filter((job) => job.state === "queued")
      .sort((a, b) => String(a.created).localeCompare(String(b.created)))[0];
    if (!next) return;
    this.active = next.id;
    this.run(next)
      .catch((err) => {
        this.touch(next, { state: "failed", message: err.message || String(err) });
      })
      .finally(async () => {
        this.active = null;
        await this.persist();
        this.pump();
      });
  }

  async run(job) {
    const ctrl = new AbortController();
    this.controllers.set(job.id, ctrl);
    const { signal } = ctrl;

    try {
      this.touch(job, { state: "resolving", message: "finding the files" });

      let links = job.providedLinks;
      if (!links) {
        const entry = this.catalog.get(`wp${this.findWpId(job)}`) || null;
        const cached = entry?.links?.length ? entry.links : null;
        links = cached || (await fetchPost(this.settings.romslab, job.url)).links;
        if (entry) {
          entry.links = links;
          this.catalog.upsert(entry);
          await this.catalog.flush();
        }
      }
      if (!links?.length) throw new Error("no download links found on the game's page");

      // One source per kind (game, update, DLC), each with its mirrors as
      // fallbacks. A dead locker is expected here, not an emergency.
      const groups = new Map();
      for (const link of links) {
        if (!groups.has(link.kind)) groups.set(link.kind, []);
        groups.get(link.kind).push(link);
      }
      const hasName = (link) => /\.(rar|zip|7z|nsp|xci|nsz|nup)(\?|$)/i.test(link.url);

      job.parts = [...groups.entries()]
        .sort((a, b) => KIND_ORDER[a[0]] - KIND_ORDER[b[0]])
        .map(([kind, list]) => {
          const ordered = [...list].sort(
            (a, b) => Number(a.mirror) - Number(b.mirror) || Number(hasName(b)) - Number(hasName(a)),
          );
          const first = ordered[0];
          return {
            kind,
            label: first.label,
            host: first.host,
            url: first.url,
            name: safeName(fileNameOf(first.url) || `${job.slug}-${kind}.rar`),
            bytes: 0,
            total: 0,
            state: "pending",
            message: "",
            candidates: ordered.map((link) => ({
              url: link.url,
              host: link.host,
              label: link.label,
              name: safeName(fileNameOf(link.url) || `${job.slug}-${kind}.rar`),
            })),
          };
        });
      this.touch(job, { state: "downloading", message: "downloading" });
      await this.persist();

      const rom = this.library.byRomId(job.romId) || this.library.allocate({
        slug: job.slug,
        wpId: this.findWpId(job),
        title: job.title,
        coverUrl: job.cover,
      });
      job.romId = rom.romId;
      await this.library.save();

      await this.fetchCover(rom, job.cover);

      const dir = libraryDir(this.paths, rom.romId);
      const work = join(this.paths.downloads, String(rom.romId));
      await fs.mkdir(dir, { recursive: true });
      await fs.mkdir(work, { recursive: true });

      for (const part of job.parts) {
        if (signal.aborted) throw new DOMException("aborted", "AbortError");
        part.state = "downloading";
        this.touch(job);

        let dest = "";
        let lastError = "";

        for (const candidate of part.candidates) {
          if (signal.aborted) throw new DOMException("aborted", "AbortError");
          const resolved = await resolveDirect(candidate.url);
          if (resolved.error) {
            lastError = `${candidate.host}: ${resolved.error}`;
            continue;
          }
          const attempt = join(work, candidate.name);
          try {
            const { size, total, dispositionName } = await downloadTo(resolved.url, attempt, {
              signal,
              referer: resolved.how && resolved.how !== "direct" ? candidate.url : undefined,
              onProgress: (bytes, all) => {
                part.bytes = bytes;
                part.total = all;
                job.bytes = job.parts.reduce((sum, p) => sum + (p.bytes || 0), 0);
                job.total = job.parts.reduce((sum, p) => sum + (p.total || 0), 0);
                this.emit("progress", job);
              },
            });
            part.bytes = size;
            part.total = total;
            part.url = candidate.url;
            part.host = candidate.host;
            part.label = candidate.label;

            // A locker URL like /abc123 has no name in it; the host's
            // Content-Disposition does.
            let final = attempt;
            if (!/\.(rar|zip|7z|nsp|xci|nsz|nup)$/i.test(attempt) && dispositionName) {
              const renamed = join(work, safeName(dispositionName));
              await fs.rename(attempt, renamed).catch(() => {});
              final = renamed;
            }
            part.name = final.split(/[\\/]/).pop();
            dest = final;
            part.state = "done";
            break;
          } catch (err) {
            lastError = `${candidate.host}: ${err.message || err}`;
            part.bytes = 0;
            part.total = 0;
            await fs.rm(attempt, { force: true }).catch(() => {});
          }
        }

        if (!dest) {
          part.state = "failed";
          part.message = lastError || "no source worked";
          this.touch(job, { state: "failed", message: `${part.kind}: ${part.message}` });
          return;
        }

        const ext = (dest.match(/\.([a-z0-9]+)$/i) || [, ""])[1].toLowerCase();
        if (!["nsp", "xci", "nsz", "nup", "rar", "zip", "7z"].includes(ext)) {
          throw new Error(
            `the host returned a file with no usable extension (.${ext || "?"}). Open its page, copy the direct link, and paste it in the box.`,
          );
        }

        const outDir = join(work, `x-${part.kind}`);
        let romFiles = [];
        if (isArchive(dest)) {
          this.touch(job, { state: "extracting", message: `unpacking ${part.name}` });
          await extract(dest, outDir);
          romFiles = await findRoms(outDir);
          if (!romFiles.length) throw new Error(`${part.name} has no .nsp/.xci/.nsz/.nup inside`);
        } else {
          romFiles = [dest];
        }

        for (const source of romFiles) {
          const name = safeName(source.split(/[\\/]/).pop());
          const target = join(dir, name);
          if (source !== target) await fs.rename(source, target).catch(() => fs.copyFile(source, target));
          const sizeBytes = await sizeOf(target);
          const fileId = rom.romId * 100 + (rom.files.length + 1);
          this.library.addFile(rom, {
            fileId,
            name,
            category: part.kind,
            size: sizeBytes,
            addedAt: new Date().toISOString(),
          });
        }

        if (this.settings.deleteArchives) {
          // The ROMs have been moved into the library; the archive and its
          // unpacked leftovers are dead weight now.
          await fs.rm(outDir, { recursive: true, force: true }).catch(() => {});
          if (isArchive(dest)) await fs.rm(dest, { force: true }).catch(() => {});
        }
        await this.library.save();
        this.touch(job);
      }

      job.bytes = job.parts.reduce((sum, p) => sum + (p.bytes || 0), 0);
      job.total = job.parts.reduce((sum, p) => sum + (p.total || 0), 0);

      this.touch(job, {
        state: "ready",
        message: `ready - ${formatBytes(job.total)}`,
      });
      await this.library.save();
    } finally {
      // A failed or cancelled job must not leave an empty game in the library:
      // the console would list a title with nothing behind it.
      const rom = job.romId ? this.library.byRomId(job.romId) : null;
      if (rom && !(rom.files || []).length) {
        this.library.removeRom(rom.romId);
        await this.library.save();
      }
      this.controllers.delete(job.id);
      await this.persist();
    }
  }

  findWpId(job) {
    const entry = [...this.catalog.snapshot().values()].find((item) => item.slug === job.slug);
    return entry?.wpId || 0;
  }

  async fetchCover(rom, url) {
    if (!url) return;
    // Keep the real extension: the covers are .webp more often than not, and an
    // image loader that trusts the extension should not be lied to.
    let ext = ".jpg";
    try {
      const path = new URL(url).pathname;
      const match = path.match(/\.(jpe?g|png|webp)$/i);
      if (match) ext = `.${match[1].toLowerCase()}`;
    } catch {
      // keep .jpg
    }
    const name = `cover-${rom.romId}${ext}`;
    const file = join(this.paths.cache, name);
    try {
      await fs.access(file);
      rom.cover = name;
      return;
    } catch {
      // not cached yet
    }
    try {
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://romslab.com/" } });
      if (!res.ok) return;
      const buf = Buffer.from(await res.arrayBuffer());
      await fs.mkdir(this.paths.cache, { recursive: true });
      await fs.writeFile(file, buf);
      rom.cover = name;
      await this.library.save();
    } catch {
      // a missing cover is cosmetic, never a failed job
    }
  }

  async removeRom(romId) {
    const rom = this.library.byRomId(romId);
    if (!rom) return false;
    this.library.removeRom(romId);
    await this.library.save();
    await fs.rm(libraryDir(this.paths, romId), { recursive: true, force: true }).catch(() => {});
    await fs.rm(join(this.paths.downloads, String(romId)), { recursive: true, force: true }).catch(() => {});
    return true;
  }
}
