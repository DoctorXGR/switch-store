// The library: what is actually on this PC, ready for the console. One entry per
// game, each entry holding the ROM files Eglantine can play (game, update, DLC).
// This file is the source of truth for the RomM feed.

import { join } from "node:path";
import { readJson, writeJson } from "./util.mjs";

export class Library {
  constructor(file) {
    this.file = file;
    this.roms = [];
    this.nextId = 1;
  }

  async load() {
    const saved = await readJson(this.file, null);
    if (saved) {
      this.roms = saved.roms || [];
      this.nextId = saved.nextId || this.roms.length + 1;
    }
    return this;
  }

  allocate(entry) {
    const existing = this.roms.find((rom) => rom.slug === entry.slug);
    if (existing) return existing;
    const rom = {
      romId: this.nextId++,
      addedAt: new Date().toISOString(),
      files: [],
      ...entry,
    };
    this.roms.push(rom);
    return rom;
  }

  byRomId(romId) {
    return this.roms.find((rom) => rom.romId === Number(romId)) || null;
  }

  byFileId(fileId) {
    for (const rom of this.roms) {
      const file = (rom.files || []).find((f) => f.fileId === Number(fileId));
      if (file) return { rom, file };
    }
    return null;
  }

  bySlug(slug) {
    return this.roms.find((rom) => rom.slug === slug) || null;
  }

  addFile(rom, file) {
    rom.files = rom.files || [];
    if (!rom.files.some((f) => f.name === file.name)) rom.files.push(file);
  }

  removeRom(romId) {
    this.roms = this.roms.filter((rom) => rom.romId !== Number(romId));
  }

  async save() {
    await writeJson(this.file, { nextId: this.nextId, roms: this.roms });
  }

  // The feed the PS5 sees: ready games only, one item per ROM.
  feed() {
    return this.roms
      .filter((rom) => (rom.files || []).length > 0)
      .map((rom) => ({
        rom,
        files: rom.files,
      }));
  }
}

export function libraryDir(paths, romId) {
  return join(paths.library, String(romId));
}
