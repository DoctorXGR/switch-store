// File hosts. romslab links to file lockers (datanodes, filekeeper, vikingfile,
// akira...), not to the files themselves. A locker page sometimes hands out the
// real URL to a browser-ish GET; when it does not, the store asks for the direct
// link by hand instead of pretending it worked. No guessing, no magic.

import { request, decodeEntities, sleep, UA } from "./util.mjs";

const HOSTS = [
  { name: "datanodes", re: /datanodes\.to/i },
  { name: "filekeeper", re: /filekeeper\.net/i },
  { name: "dlarchive", re: /dlarchive\.my\.id/i },
  { name: "sharezip", re: /share\.zip/i },
  { name: "vikingfile", re: /vikingfile\.(?:com|online)/i },
  { name: "akirabox", re: /akirabox\.(?:com|to)/i },
  { name: "1fichier", re: /1fichier\.com/i },
  { name: "gofile", re: /gofile\.io/i },
  { name: "pixeldrain", re: /pixeldrain\.com/i },
  { name: "mediafire", re: /mediafire\.com/i },
  { name: "mega", re: /mega\.nz/i },
  { name: "terabox", re: /terabox/i },
  { name: "sharer", re: /sharer\.sh/i },
  { name: "buzzheavier", re: /buzzheavier\.com/i },
  { name: "fileditch", re: /fileditch\.com/i },
];

export const ARCHIVE_RE = /\.(rar|zip|7z|nsp|xci|nsz|nup)(?:\?|$)/i;

export function hostOf(url) {
  return HOSTS.find((h) => h.re.test(url))?.name || "";
}

export function looksDirect(url) {
  return ARCHIVE_RE.test(url) && !HOSTS.some((h) => h.re.test(url));
}

// Is this link worth showing? Only file hosts and direct archives.
export function classifyLink(url, label = "") {
  const host = hostOf(url);
  if (!host && !looksDirect(url)) return null;
  const text = `${label} ${url}`.toLowerCase();
  let kind = "game";
  if (/\bdlc\b|add-?ons?\b/.test(text)) kind = "dlc";
  else if (/\bupdate\b|\bpatch\b|\bv[0-9]/.test(text)) kind = "update";
  const mirror = /mirror|part|alternative/i.test(label);
  return { host: host || "direct", kind, mirror };
}

// Extract the file name from a locker URL: /id/Some-Game.rar
export function fileNameOf(url) {
  try {
    const path = new URL(url).pathname;
    const last = decodeURIComponent(path.split("/").filter(Boolean).pop() || "");
    return last;
  } catch {
    return "";
  }
}

function saneCandidate(url) {
  if (!/^https?:\/\//i.test(url)) return false;
  if (!ARCHIVE_RE.test(url)) return false;
  // Do not hand back the locker's own page.
  if (HOSTS.some((h) => h.re.test(url)) && !ARCHIVE_RE.test(url)) return false;
  return true;
}

function rawFetch(url, init = {}, timeout = 30000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  return fetch(url, {
    redirect: "manual",
    ...init,
    headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", ...(init.headers || {}) },
    signal: ctrl.signal,
  }).finally(() => clearTimeout(timer));
}

// FileKeeper: share link -> 302 /download + file_code cookie -> countdown page
// -> wait -> op=download2 (GET first, POST fallback) -> signed gateway URL.
// Mirrors the console's resolve_filekeeper() in native/service/switchd.c.
async function resolveFileKeeper(shareUrl) {
  let cookie = "";
  let cur = shareUrl;
  let status = 0;
  let page = "";
  let ok = false;
  for (let attempt = 0; attempt < 2 && !ok; attempt += 1) {
    cur = shareUrl;
    cookie = "";
    for (let hop = 0; hop < 5; hop += 1) {
      const r = await rawFetch(cur, { headers: { Referer: "https://romslab.com/", ...(cookie ? { Cookie: cookie } : {}) } });
      status = r.status;
      const cookies = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [];
      for (const sc of cookies) {
        const kv = String(sc).split(";")[0];
        if (kv.startsWith("file_code=")) cookie = kv;
      }
      const loc = r.headers.get("location");
      if ([301, 302, 303, 307, 308].includes(status) && loc) {
        cur = new URL(loc, cur).toString();
        continue;
      }
      page = await r.text().catch(() => "");
      break;
    }
    if (status === 200 && page.includes("download-countdown")) {
      ok = true;
      break;
    }
    if (status === 404 && attempt === 0) continue;
    break;
  }
  if (!ok) return { error: `filekeeper page unexpected (HTTP ${status})` };

  const tag = (page.match(/<[^>]*id=["']download-countdown["'][^>]*>/i) || [])[0];
  if (!tag) return { error: "filekeeper page missing countdown tag" };
  const attr = (name) => {
    const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i"));
    return m ? decodeEntities(m[1]) : "";
  };
  const code = attr("code");
  const referer = attr("referer");
  const randv = attr("rand");
  const method = attr("method") || "Free download";
  const cd = attr("countdown");
  if (/^true$/i.test(attr("has-captcha"))) return { error: "filekeeper wants a captcha for this link" };
  if (!code) return { error: "filekeeper page gave no file code" };

  let waitS = cd ? parseInt(cd, 10) : 5;
  if (!Number.isFinite(waitS) || waitS < 0) waitS = 0;
  if (waitS > 30) waitS = 30;
  if (waitS) await sleep(waitS * 1000 + 300);

  const form = new URLSearchParams({
    op: "download2",
    id: code,
    rand: randv,
    referer: referer || shareUrl,
    method_free: method,
    down_direct: "1",
  }).toString();
  const effective = cur || "https://filekeeper.net/download";
  for (let mode = 0; mode < 2; mode += 1) {
    const u = mode === 0 ? `${effective}${effective.includes("?") ? "&" : "?"}${form}` : effective;
    const headers = { Referer: effective, Origin: "https://filekeeper.net", ...(cookie ? { Cookie: cookie } : {}) };
    const init = mode === 0 ? { headers } : { method: "POST", headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" }, body: form };
    const r = await rawFetch(u, init);
    const loc = r.headers.get("location");
    if ([301, 302, 303, 307, 308].includes(r.status) && loc) {
      return { url: new URL(loc, u).toString(), how: "filekeeper" };
    }
    if (r.status === 200) {
      const text = await r.text().catch(() => "");
      const m = text.match(/https?:\/\/[^"'\s<>]+\.(?:rar|zip|7z|nsp|xci|nsz|nup)[^"'\s<>]*/i);
      if (m) return { url: decodeEntities(m[0]), how: "filekeeper" };
    }
  }
  return { error: "filekeeper refused the download" };
}

// Pixeldrain's public API serves the file directly.
function resolvePixeldrain(url) {
  const m = String(url).match(/pixeldrain\.com\/(?:u|api\/file|file)\/([A-Za-z0-9_-]{4,})/i);
  if (!m) return { error: "bad pixeldrain link" };
  return { url: `https://pixeldrain.com/api/file/${m[1]}?download`, how: "pixeldrain" };
}

// dlarchive drive page is JS-only; files_api.php answers with a direct URL.
async function resolveDlarchive(url) {
  const m = String(url).match(/[?&]id=([A-Za-z0-9_-]{4,})/);
  if (!m) return { error: "bad dlarchive link" };
  const api = `https://uptobox.dlarchive.my.id/files_api.php?action=file-url&id=${encodeURIComponent(m[1])}`;
  let res;
  try {
    res = await request(api, { timeout: 30000 });
  } catch (err) {
    return { error: `dlarchive api: ${err.message}` };
  }
  if (!res.ok) return { error: `dlarchive api: HTTP ${res.status}` };
  const j = await res.json().catch(() => null);
  const direct = j && (j.url || j.link || j.downloadUrl);
  if (!direct || !/^https?:\/\//i.test(direct)) return { error: "dlarchive gave no direct link" };
  return { url: direct, how: "dlarchive" };
}

// Try to resolve a locker page to a direct URL. Returns {url} or {error}.
export async function resolveDirect(url) {
  if (looksDirect(url)) return { url, how: "direct" };
  const host = hostOf(url);
  if (host === "filekeeper") return resolveFileKeeper(url);
  if (host === "pixeldrain") return resolvePixeldrain(url);
  if (host === "dlarchive") return resolveDlarchive(url);
  if (host === "sharezip") {
    return { error: "share.zip links are resolved on the PS5 service; paste a direct link here" };
  }

  let res;
  try {
    res = await request(url, {
      headers: {
        Accept: "text/html,application/xhtml+xml",
        Referer: "https://romslab.com/",
      },
      timeout: 30000,
    });
  } catch (err) {
    return { error: `could not open the host page: ${err.message}` };
  }
  if (!res.ok) return { error: `host page answered HTTP ${res.status}` };
  const type = (res.headers.get("content-type") || "").toLowerCase();
  // Not a web page at all: the URL *is* the file, it just has no extension.
  if (type && !type.includes("text/html") && !type.includes("application/xhtml")) {
    return { url, how: "direct" };
  }
  const html = await res.text();

  const patterns = [
    /<a[^>]+id=["']downloadbtn["'][^>]+href=["']([^"']+)["']/i,
    /<a[^>]+href=["']([^"']+)["'][^>]+id=["']downloadbtn["']/i,
    /<form[^>]+action=["']([^"']+)["'][^>]*method=["']?post/i,
    /(?:window\.location(?:\.href)?|location\.href)\s*=\s*["']([^"']+)["']/i,
    /data-(?:url|href|download)=["']([^"']+)["']/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (!m) continue;
    const candidate = m[1].replace(/&amp;/g, "&");
    if (saneCandidate(candidate)) return { url: candidate, how: "page" };
  }

  // Any absolute archive URL in the page, best effort.
  for (const m of html.matchAll(/https?:\/\/[^"'\s<>]+\.(?:rar|zip|7z|nsp|xci|nsz|nup)[^"'\s<>]*/gi)) {
    if (saneCandidate(m[0])) return { url: m[0], how: "page" };
  }

  return {
    error:
      "this host hides the file behind its own page (captcha or a timer). Open it in a browser, copy the direct link, and paste it in the box.",
  };
}
