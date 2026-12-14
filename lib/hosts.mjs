// File hosts. romslab links to file lockers (datanodes, filekeeper, vikingfile,
// akira...), not to the files themselves. A locker page sometimes hands out the
// real URL to a browser-ish GET; when it does not, the store asks for the direct
// link by hand instead of pretending it worked. No guessing, no magic.

import { request } from "./util.mjs";

const HOSTS = [
  { name: "datanodes", re: /datanodes\.to/i },
  { name: "filekeeper", re: /filekeeper\.net/i },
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

// Try to resolve a locker page to a direct URL. Returns {url} or {error}.
export async function resolveDirect(url) {
  if (looksDirect(url)) return { url, how: "direct" };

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
