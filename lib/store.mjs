// A tiny JSON collection with an in-memory index and an atomic flush.
// The catalogue is ~10k entries, so a Map keyed by id is plenty.

import { readJson, writeJson } from "./util.mjs";

export class Store {
  constructor(file) {
    this.file = file;
    this.map = new Map();
    this.dirty = false;
  }

  async load() {
    const saved = await readJson(this.file, { items: [] });
    for (const item of saved?.items || []) this.map.set(item.id, item);
    return this;
  }

  size() {
    return this.map.size;
  }

  get(id) {
    return this.map.get(id) || null;
  }

  upsert(item) {
    this.map.set(item.id, { ...this.map.get(item.id), ...item });
    this.dirty = true;
  }

  remove(id) {
    this.dirty = this.map.delete(id) || this.dirty;
  }

  snapshot() {
    return this.map;
  }

  all() {
    return [...this.map.values()];
  }

  async flush() {
    if (!this.dirty) return;
    this.dirty = false;
    await writeJson(this.file, {
      builtAt: new Date().toISOString(),
      count: this.map.size,
      items: [...this.map.values()],
    });
  }

  lastBuilt() {
    return readJson(this.file, null).then((saved) => saved?.builtAt || null);
  }
}

// Search + filter + sort for the storefront. Cheap enough over 10k rows.
export function query(items, { q = "", format = "", letter = "", sort = "new", offset = 0, limit = 60 } = {}) {
  let out = items;
  const needle = q.trim().toLowerCase();
  if (needle) {
    const words = needle.split(/\s+/);
    out = out.filter((item) => {
      const hay = `${item.title} ${item.slug}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }
  if (format) out = out.filter((item) => (item.formats || []).includes(format.toUpperCase()));
  // First-letter jump for the TV app: "A".."Z", or "#" for anything not starting with a letter.
  if (letter) {
    if (letter === "#") out = out.filter((item) => !/^[a-z]/i.test(String(item.title || "").trim()));
    else out = out.filter((item) => String(item.title || "").trim().toLowerCase().startsWith(letter.toLowerCase()));
  }

  if (sort === "az") out = [...out].sort((a, b) => a.title.localeCompare(b.title));
  else if (sort === "za") out = [...out].sort((a, b) => b.title.localeCompare(a.title));
  else out = [...out].sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const total = out.length;
  return { total, items: out.slice(offset, offset + limit) };
}
