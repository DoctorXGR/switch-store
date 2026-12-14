// The RomM side. This is not "RomM-inspired": it is the exact contract
// EglantinePS5's headless client speaks (headless/remote/romm/*.cpp):
//
//   GET /api/platforms                     -> [{id, slug, fs_slug}]
//   GET /api/roms?platform_ids=&with_files=true&limit=&offset=&order_by=...
//                                          -> {items, total, limit, offset}
//   GET /api/roms/<file id>/files/content/<name>   (Range honoured, 200 or 206)
//   GET /assets/romm/resources/<path>       -> covers
//
// Auth: "Authorization: Bearer <token>", or Basic with the token as password.

import { createReadStream, promises as fs } from "node:fs";
import { join, basename } from "node:path";

export function authorized(req, settings) {
  const header = req.headers.authorization || "";
  if (!header) return false;
  if (header.toLowerCase().startsWith("bearer ")) {
    return header.slice(7).trim() === settings.token;
  }
  if (header.toLowerCase().startsWith("basic ")) {
    try {
      const raw = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
      const password = raw.slice(raw.indexOf(":") + 1);
      return password === settings.token;
    } catch {
      return false;
    }
  }
  return false;
}

function sendJson(res, status, value) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function noExtension(name) {
  return name.replace(/\.[^.]+$/, "");
}

export function rommItem(rom) {
  const files = (rom.files || []).map((file) => ({
    id: file.fileId,
    file_name: file.name,
    file_size_bytes: file.size || 0,
    category: file.category,
    is_top_level: file.category === "game",
  }));
  const top = files.find((file) => file.category === "game") || files[0];
  return {
    id: rom.romId,
    name: rom.title,
    fs_name: top ? top.file_name : rom.title,
    fs_name_no_ext: top ? noExtension(top.file_name) : rom.title,
    files,
    // RomM reads these with the server's keys; we do not have them, so games are
    // matched by name on the console. That is allowed and it works.
    title_id: "",
    is_identified: false,
    path_cover_small: rom.cover ? `covers/${rom.cover}` : "",
    path_cover_large: rom.cover ? `covers/${rom.cover}` : "",
  };
}

// Handles one request. Returns true when it owned the response.
export async function handleRomm(req, res, { settings, library, paths, url }) {
  const { pathname, searchParams } = url;

  // Covers: the client fetches these with the token too, but never mind auth -
  // it is a JPEG of a box art on the owner's own LAN.
  if (req.method === "GET" && pathname.startsWith("/assets/romm/resources/")) {
    const name = basename(decodeURIComponent(pathname.slice("/assets/romm/resources/".length)));
    if (!/^cover-\d+\.(jpe?g|png|webp)$/i.test(name)) {
      sendJson(res, 404, { detail: "Not Found" });
      return true;
    }
    const file = join(paths.cache, name);
    const type = name.toLowerCase().endsWith(".png")
      ? "image/png"
      : name.toLowerCase().endsWith(".webp")
        ? "image/webp"
        : "image/jpeg";
    try {
      const stat = await fs.stat(file);
      res.writeHead(200, {
        "Content-Type": type,
        "Content-Length": stat.size,
        "Cache-Control": "max-age=3600",
      });
      createReadStream(file).pipe(res);
    } catch {
      sendJson(res, 404, { detail: "Not Found" });
    }
    return true;
  }

  if (!pathname.startsWith("/api/")) return false;

  if (!authorized(req, settings)) {
    sendJson(res, 401, { detail: "Unauthorized" });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/platforms") {
    sendJson(res, 200, [{ id: settings.platformId, slug: "switch", fs_slug: "switch" }]);
    return true;
  }

  if (req.method === "GET" && pathname === "/api/roms") {
    const limit = Math.min(Math.max(Number(searchParams.get("limit") || 200), 1), 500);
    const offset = Math.max(Number(searchParams.get("offset") || 0), 0);
    const orderDir = (searchParams.get("order_dir") || "asc").toLowerCase();

    const items = library
      .feed()
      .map(({ rom }) => rommItem(rom))
      .filter((item) => item.files.some((file) => file.category === "game"))
      .sort((a, b) =>
        orderDir === "desc" ? b.name.localeCompare(a.name) : a.name.localeCompare(b.name),
      );

    sendJson(res, 200, {
      items: items.slice(offset, offset + limit),
      total: items.length,
      limit,
      offset,
    });
    return true;
  }

  const contentMatch = pathname.match(/^\/api\/roms\/(\d+)\/files\/content\/(.+)$/);
  if (req.method === "GET" && contentMatch) {
    const fileId = Number(contentMatch[1]);
    let wanted = contentMatch[2];
    try {
      wanted = decodeURIComponent(wanted);
    } catch {
      // keep the raw segment
    }

    const byFile = library.byFileId(fileId);
    let rom = byFile?.rom || null;
    let file = byFile?.file || null;
    if (!rom) {
      rom = library.byRomId(fileId);
      file = rom?.files?.find((entry) => entry.name === wanted) || null;
    }
    if (!rom || !file || file.name !== wanted) {
      sendJson(res, 404, { detail: "File not found" });
      return true;
    }
    return serveFile(req, res, join(paths.library, String(rom.romId), file.name));
  }

  // Unknown API: say so honestly. The client turns 404 into "is this RomM's?".
  sendJson(res, 404, { detail: "Not Found" });
  return true;
}

async function serveFile(req, res, file) {
  let stat;
  try {
    stat = await fs.stat(file);
  } catch {
    sendJson(res, 404, { detail: "File not found" });
    return true;
  }
  if (!stat.isFile()) {
    sendJson(res, 404, { detail: "Not a file" });
    return true;
  }

  const size = stat.size;
  const range = req.headers.range;
  const headers = {
    "Content-Type": "application/octet-stream",
    "Accept-Ranges": "bytes",
  };

  if (range) {
    const match = range.match(/^bytes=(\d+)-(\d*)$/);
    if (!match) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      res.end();
      return true;
    }
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      res.end();
      return true;
    }
    res.writeHead(206, {
      ...headers,
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Content-Length": end - start + 1,
    });
    createReadStream(file, { start, end }).pipe(res);
    return true;
  }

  res.writeHead(200, { ...headers, "Content-Length": size });
  createReadStream(file).pipe(res);
  return true;
}
