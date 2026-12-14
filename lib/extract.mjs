// Archives. romslab hands out .rar / .zip / .7z, almost always holding one .nsp
// or .xci. Node cannot read rar, so this shells out to whatever the machine has:
// 7-Zip if installed, otherwise Windows' own bsdtar (which reads zip and, on
// modern builds, rar too). If neither can do it, the job says exactly that.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import { existsSync } from "node:fs";
import { join, extname, basename } from "node:path";

const run = promisify(execFile);

const SEVEN_CANDIDATES = [
  "C:\\Program Files\\7-Zip\\7z.exe",
  "C:\\Program Files (x86)\\7-Zip\\7z.exe",
  "C:\\Program Files\\NanaZip\\NanaZip.exe",
];

let sevenZip = null;
let sevenChecked = false;

export async function findSevenZip() {
  if (sevenChecked) return sevenZip;
  sevenChecked = true;
  for (const candidate of SEVEN_CANDIDATES) {
    if (existsSync(candidate)) {
      sevenZip = candidate;
      return sevenZip;
    }
  }
  try {
    await run("7z", ["i"], { timeout: 8000 });
    sevenZip = "7z";
  } catch {
    sevenZip = null;
  }
  return sevenZip;
}

export async function tarVersion() {
  try {
    const { stdout } = await run("tar", ["--version"], { timeout: 8000 });
    return stdout.trim().split("\n")[0];
  } catch {
    return null;
  }
}

// What this machine can actually open, for the settings screen.
export async function capabilities() {
  const seven = await findSevenZip();
  const tar = await tarVersion();
  return { sevenZip: seven || null, tar: tar || null, canExtract: Boolean(seven || tar) };
}

const ROM_EXT = new Set([".nsp", ".xci", ".nsz", ".nup"]);

export function isArchive(file) {
  return [".rar", ".zip", ".7z"].includes(extname(file).toLowerCase());
}

export function isRom(file) {
  return ROM_EXT.has(extname(file).toLowerCase());
}

// Extract into `dir`, return the list of archives handled. Throws a readable error.
export async function extract(archive, dir) {
  await fs.mkdir(dir, { recursive: true });
  const seven = await findSevenZip();
  if (seven) {
    await run(seven, ["x", "-y", `-o${dir}`, archive], { timeout: 1000 * 60 * 60 * 2, maxBuffer: 8 * 1024 * 1024 });
    return { tool: "7z" };
  }
  try {
    await run("tar", ["-xf", archive, "-C", dir], { timeout: 1000 * 60 * 60 * 2, maxBuffer: 8 * 1024 * 1024 });
    return { tool: "tar" };
  } catch (err) {
    const detail = (err.stderr || err.message || "").toString().trim().slice(0, 400);
    throw new Error(
      `cannot open ${basename(archive)}: no 7-Zip here and tar refused it (${detail}). Install 7-Zip, then press retry.`,
    );
  }
}

// Walk a directory for ROM files, deepest first is irrelevant - names are unique enough.
export async function findRoms(dir) {
  const out = [];
  async function walk(current) {
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (isRom(entry.name)) out.push(full);
    }
  }
  await walk(dir);
  return out;
}

export async function sizeOf(file) {
  try {
    return (await fs.stat(file)).size;
  } catch {
    return 0;
  }
}
