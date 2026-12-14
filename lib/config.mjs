// The one settings file. Everything the store needs at runtime lives here,
// and the file doubles as what you paste into Eglantine: url + token.

import { join } from "node:path";
import { readJson, writeJson, token } from "./util.mjs";

export function paths(root) {
  const data = join(root, "data");
  return {
    root,
    data,
    settings: join(data, "settings.json"),
    catalog: join(data, "catalog.json"),
    library: join(data, "library"),
    libraryIndex: join(data, "library.json"),
    downloads: join(data, "downloads"),
    cache: join(data, "cache"),
  };
}

export const DEFAULTS = {
  // 8787 is taken on this machine (artex), so the store sits just above it.
  port: 8799,
  // 0.0.0.0 so the PS5 can reach it. The RomM routes still demand the token.
  host: "0.0.0.0",
  token: "",
  // 4 is the id the mock server uses for "switch"; the real id is looked up by slug anyway.
  platformId: 4,
  // Only games already mirrored locally go into the feed the console sees.
  feedOnlyReady: true,
  // Downloaded archives are deleted after the ROM inside is extracted.
  deleteArchives: true,
  // 0 = the store's own UI needs no password (it is LAN-only already).
  storePassword: "",
  romslab: "https://romslab.com",
};

export async function loadSettings(root) {
  const p = paths(root);
  const saved = (await readJson(p.settings, {})) || {};
  const settings = { ...DEFAULTS, ...saved };
  let changed = false;
  if (!settings.token) {
    settings.token = token();
    changed = true;
  }
  settings.paths = p;
  if (changed) await saveSettings(root, settings);
  return settings;
}

export async function saveSettings(root, settings) {
  const p = paths(root);
  const { paths: _drop, ...clean } = settings;
  await writeJson(p.settings, clean);
  return clean;
}

// The address to type into Eglantine's RomM source, as seen from the LAN.
export function lanAddresses(settings) {
  const { networkInterfaces } = process.getBuiltinModule("node:os");
  const out = [];
  for (const list of Object.values(networkInterfaces() || {})) {
    for (const iface of list || []) {
      if (iface.family === "IPv4" && !iface.internal) out.push(iface.address);
    }
  }
  return out.map((ip) => `http://${ip}:${settings.port}`);
}
