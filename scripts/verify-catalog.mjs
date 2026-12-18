// Verify the PC storefront catalogue (data/catalog.json) against romslab.
//
// For every game post:
//   1. fetch the post page and parse its download buttons
//   2. keep only console-downloadable hosts (filekeeper / pixeldrain / dlarchive /
//      share.zip / direct)
//   3. check each candidate link is actually alive:
//        filekeeper  share -> /download countdown page (cookie replayed)
//        pixeldrain  /api/file/<id>/info
//        dlarchive   files_api.php?action=file-url&id=<id>
//        share.zip   api.share.zip/api/v1/public/files/<id>
//        direct      Range: bytes=0-1023 + archive magic sniff
//   4. a game is kept only when at least one live *base game* link exists
//   5. fresh romslab posts (not in the catalogue yet) are checked the same way
//      and added; dead / DataNodes-only / emulator-dump posts are dropped.
//
// Usage:
//   node scripts/verify-catalog.mjs            # verify + rewrite data/catalog.json
//   node scripts/verify-catalog.mjs --dry      # verify + report, do not write
//   node scripts/verify-catalog.mjs --limit=50 # quick sample run
//
// A cache of fetched post pages and link liveness lives under the OS temp dir
// (ACTIONMAN_VERIFY_CACHE overrides it) so an interrupted run resumes cleanly.

import { promises as fs } from "node:fs";
import { join } from "node:path";
import os from "node:os";
import { isSwitchPost, formatsOf } from "../lib/romslab.mjs";
import { stripTitle, decodeEntities, sleep, UA, writeJson } from "../lib/util.mjs";

const ROOT = join(import.meta.dirname, "..");
const CATALOG = join(ROOT, "data", "catalog.json");
const CACHE = process.env.ACTIONMAN_VERIFY_CACHE || join(os.tmpdir(), "actionman-verify");
const POST_CACHE = join(CACHE, "posts.json");
const LIVE_CACHE = join(CACHE, "live.json");
const REPORT = join(CACHE, "report.json");

const ARGS = new Set(process.argv.slice(2));
const DRY = ARGS.has("--dry");
const LIMIT = Number([...ARGS].find((a) => a.startsWith("--limit="))?.split("=")[1] || 0);
const POST_CONCURRENCY = Number([...ARGS].find((a) => a.startsWith("--workers="))?.split("=")[1] || 5);
const LIVE_CONCURRENCY = Number([...ARGS].find((a) => a.startsWith("--live-workers="))?.split("=")[1] || 4);
const POST_TTL_MS = 8 * 3600 * 1000;
const LIVE_TTL_MS = 4 * 3600 * 1000;
const BASE = "https://romslab.com";

// Posts whose archives are known emulator ROM dumps (from console reports),
// not installable packages.
const KNOWN_DUMPS = new Set([1834, 3983, 103075, 103253]);

const HOSTS = [
  { name: "filekeeper", re: /filekeeper\.net/i },
  { name: "pixeldrain", re: /pixeldrain\.com/i },
  { name: "dlarchive", re: /dlarchive\.my\.id/i },
  { name: "sharezip", re: /share\.zip/i },
  { name: "datanodes", re: /datanodes\.to/i },
  { name: "vikingfile", re: /vikingfile\.|vik1ngf1le\.|vik1ngfile\./i },
  { name: "akirabox", re: /akirabox\./i },
  { name: "1fichier", re: /1fichier\.com/i },
  { name: "gofile", re: /gofile\.io/i },
  { name: "mediafire", re: /mediafire\.com/i },
  { name: "mega", re: /mega\.nz/i },
  { name: "terabox", re: /terabox/i },
  { name: "sharer", re: /sharer\.sh/i },
  { name: "buzzheavier", re: /buzzheavier\.com/i },
  { name: "fileditch", re: /fileditch\.com/i },
];
const SUPPORTED = new Set(["filekeeper", "pixeldrain", "dlarchive", "sharezip", "direct"]);
const ARCHIVE_RE = /\.(rar|zip|7z|nsp|xci|nsz|nup)(?:\?|$)/i;

const H = {
  "User-Agent": UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

function hostOf(url) {
  return HOSTS.find((h) => h.re.test(url))?.name || "";
}

function looksDirect(url) {
  if (!ARCHIVE_RE.test(url)) return false;
  return !HOSTS.some((h) => h.re.test(url));
}

function kindOf(label, url) {
  const text = `${label} ${url}`.toLowerCase();
  if (/emulator|eglantine|eden[-_ ]?nx|ryujinx|yuzu/.test(text)) return "dump";
  if (/\bdlc\b|add-?ons?\b/.test(text)) return "dlc";
  if (/\bupdate\b|\bpatch(?:es)?\b|\bv\d+(?:\.\d+)?\b/.test(text)) return "update";
  return "game";
}

function filenameOf(url) {
  const hash = url.indexOf("#");
  const frag = hash >= 0 ? url.slice(hash + 1) : "";
  if (frag && /\.[a-z0-9]{2,4}$/i.test(frag)) {
    try {
      return decodeURIComponent(frag);
    } catch {
      return frag;
    }
  }
  try {
    const p = new URL(url).pathname;
    const last = p.split("/").filter(Boolean).pop() || "";
    try {
      return decodeURIComponent(last);
    } catch {
      return last;
    }
  } catch {
    return "";
  }
}

function parsePostHtml(html) {
  const links = [];
  const seen = new Set();
  const addAnchor = (hrefRaw, labelRaw) => {
    const href = decodeEntities(hrefRaw).trim();
    const label = decodeEntities(String(labelRaw || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (!/^https?:\/\//i.test(href)) return;
    const host = hostOf(href);
    if (!host && !looksDirect(href)) return;
    if (/discord|facebook|twitter|telegram|whatsapp|pinterest|romslab\.com/i.test(href)) return;
    if (seen.has(href)) return;
    seen.add(href);
    links.push({
      url: href,
      label: label || "Download",
      host: host || "direct",
      kind: kindOf(label, href),
      mirror: /mirror|alternative|part/i.test(label),
    });
  };

  // The download buttons live in <div class="btns"> ... </div>.
  const block = html.match(/<div class="btns">([\s\S]*?)<\/div>/i);
  if (block) {
    const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi;
    let m;
    while ((m = re.exec(block[1]))) addAnchor(m[1], m[2]);
  }
  // Fallback / extra: bare locker URLs anywhere in the page.
  for (const m of html.matchAll(/https?:\/\/[^"'<>\s]+/g)) {
    const u = decodeEntities(m[0]);
    const host = hostOf(u);
    if (host && SUPPORTED.has(host) && !/discord|facebook|twitter|telegram/i.test(u)) addAnchor(u, "");
  }
  return links;
}

async function fetchWithRetry(url, { timeout = 30000, headers = H, method = "GET", body, redirect = "follow", retries = 3 } = {}) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, { method, body, headers, redirect, signal: ctrl.signal });
      clearTimeout(timer);
      if ((res.status >= 500 || res.status === 429) && attempt < retries) {
        last = new Error(`HTTP ${res.status}`);
        await res.arrayBuffer().catch(() => {});
        await sleep(900 * (attempt + 1) ** 2);
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      last = err;
      if (attempt < retries) await sleep(900 * (attempt + 1) ** 2);
    }
  }
  throw last || new Error("request failed");
}

async function fetchPostPage(url) {
  const res = await fetchWithRetry(url);
  if (!res.ok) {
    await res.arrayBuffer().catch(() => {});
    return { status: res.status, links: [] };
  }
  const html = await res.text();
  return { status: res.status, links: parsePostHtml(html) };
}

async function fetchAllPostIndex() {
  const posts = [];
  let page = 1;
  let pages = 1;
  while (page <= pages) {
    const url = `${BASE}/wp-json/wp/v2/posts?per_page=100&page=${page}&orderby=date&order=desc&_fields=id,slug,link,title,date,featured_media`;
    const res = await fetchWithRetry(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (res.status === 400) break;
    if (!res.ok) throw new Error(`post index page ${page}: HTTP ${res.status}`);
    pages = Number(res.headers.get("x-wp-totalpages") || pages);
    const items = await res.json();
    if (!Array.isArray(items) || !items.length) break;
    posts.push(...items);
    if (page % 10 === 0) console.log(`  index page ${page}/${pages} (${posts.length} posts)`);
    page += 1;
    await sleep(40);
  }
  return posts;
}

async function fetchCovers(ids) {
  const out = new Map();
  const clean = [...new Set(ids.filter((id) => id > 0))];
  for (let i = 0; i < clean.length; i += 100) {
    const chunk = clean.slice(i, i + 100);
    const url = `${BASE}/wp-json/wp/v2/media?include=${chunk.join(",")}&per_page=100&_fields=id,source_url`;
    try {
      const res = await fetchWithRetry(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
      if (!res.ok) continue;
      for (const m of await res.json()) out.set(m.id, m.source_url || "");
    } catch {
      // cover stays empty; cosmetic only
    }
    await sleep(50);
  }
  return out;
}

/* ---------------- link liveness ---------------- */

async function rawFetch(url, init = {}, timeout = 25000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    return await fetch(url, {
      redirect: "manual",
      ...init,
      headers: { ...H, ...(init.headers || {}) },
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/* FileKeeper rate-limits bursts with HTTP 429. Checks run one at a time with
   a pause between them; a 429 pauses all FileKeeper checks for a while and
   comes back as "transient" (never as a dead-link verdict). */
let fkChain = Promise.resolve();
let fkPausedUntil = 0;
let fkPauseMs = 10000;
const FK_PACE_MS = Number(process.env.ACTIONMAN_FK_PACE_MS || 600);
function filekeeperSerial(fn) {
  const run = fkChain.then(async () => {
    const wait = fkPausedUntil - Date.now();
    if (wait > 0) {
      console.log(`  filekeeper rate-limited, pausing ${Math.ceil(wait / 1000)}s`);
      await sleep(wait);
    }
    const r = await fn();
    await sleep(FK_PACE_MS);
    return r;
  });
  fkChain = run.catch(() => {});
  return run;
}

async function checkFileKeeper(shareUrl) {
  let cookie = "";
  let cur = shareUrl;
  let status = 0;
  let page = "";
  let ok = false;
  let transient = false;
  for (let attempt = 0; attempt < 2 && !ok; attempt += 1) {
    cur = shareUrl;
    cookie = "";
    for (let hop = 0; hop < 5; hop += 1) {
      let r;
      try {
        r = await rawFetch(cur, { headers: { Referer: "https://romslab.com/", ...(cookie ? { Cookie: cookie } : {}) } });
      } catch (err) {
        return { ok: false, why: `filekeeper ${err.message}`, transient: true };
      }
      status = r.status;
      const setCookies = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [];
      for (const sc of setCookies) {
        const kv = String(sc).split(";")[0];
        if (kv.startsWith("file_code=")) cookie = kv;
      }
      const loc = r.headers.get("location");
      if ([301, 302, 303, 307, 308].includes(status) && loc) {
        cur = new URL(loc, cur).toString();
        continue;
      }
      if (status === 429 || status >= 500) {
        fkPausedUntil = Date.now() + fkPauseMs;
        fkPauseMs = Math.min(60000, Math.round(fkPauseMs * 1.6));
        await r.arrayBuffer().catch(() => {});
        return { ok: false, why: `filekeeper HTTP ${status}`, transient: true };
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
  if (ok) fkPauseMs = 10000;
  if (!ok) {
    transient = status === 0 || status === 429 || status >= 500;
    return { ok: false, why: `filekeeper HTTP ${status}`, transient };
  }
  const tag = (page.match(/<[^>]*id=["']download-countdown["'][^>]*>/i) || [])[0] || "";
  if (/has-captcha\s*=\s*["']true["']/i.test(tag)) return { ok: false, why: "filekeeper captcha" };
  return { ok: true, why: "filekeeper countdown page" };
}

async function checkPixeldrain(url) {
  const m = String(url).match(/pixeldrain\.com\/(?:u|api\/file|file)\/([A-Za-z0-9_-]{4,})/i);
  if (!m) return { ok: false, why: "bad pixeldrain link" };
  let res;
  try {
    res = await fetchWithRetry(`https://pixeldrain.com/api/file/${m[1]}/info`, { headers: { "User-Agent": UA, Accept: "application/json" }, retries: 2 });
  } catch (err) {
    return { ok: false, why: `pixeldrain ${err.message}`, transient: true };
  }
  if (res.status === 429 || res.status >= 500) return { ok: false, why: `pixeldrain HTTP ${res.status}`, transient: true };
  if (!res.ok) return { ok: false, why: `pixeldrain HTTP ${res.status}` };
  const j = await res.json().catch(() => null);
  if (!j || j.success === false) return { ok: false, why: "pixeldrain unavailable" };
  return { ok: true, why: "pixeldrain api" };
}

async function checkDlarchive(url) {
  const m = String(url).match(/[?&]id=([A-Za-z0-9_-]{4,})/);
  if (!m) return { ok: false, why: "bad dlarchive link" };
  let res;
  try {
    res = await fetchWithRetry(`https://uptobox.dlarchive.my.id/files_api.php?action=file-url&id=${encodeURIComponent(m[1])}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
  } catch (err) {
    return { ok: false, why: `dlarchive ${err.message}`, transient: true };
  }
  if (res.status === 429 || res.status >= 500) return { ok: false, why: `dlarchive API HTTP ${res.status}`, transient: true };
  if (!res.ok) return { ok: false, why: `dlarchive API HTTP ${res.status}` };
  const j = await res.json().catch(() => null);
  const direct = j && (j.url || j.link || j.downloadUrl);
  if (!direct || !/^https?:\/\//i.test(direct)) return { ok: false, why: "dlarchive gave no link" };
  return { ok: true, why: "dlarchive api" };
}

async function checkSharezip(url) {
  const m = String(url).match(/share\.zip\/file\/([A-Za-z0-9_-]+)/i);
  if (!m) return { ok: false, why: "bad share.zip link" };
  let res;
  try {
    res = await fetchWithRetry(`https://api.share.zip/api/v1/public/files/${m[1]}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
  } catch (err) {
    return { ok: false, why: `share.zip ${err.message}`, transient: true };
  }
  if (res.status === 429 || res.status >= 500) return { ok: false, why: `share.zip HTTP ${res.status}`, transient: true };
  if (!res.ok) return { ok: false, why: `share.zip HTTP ${res.status}` };
  const j = await res.json().catch(() => null);
  if (!j || j.success === false) return { ok: false, why: "share.zip unavailable" };
  if (j.passwordProtected || j.emailRequired) return { ok: false, why: "share.zip protected" };
  return { ok: true, why: "share.zip api" };
}

function looksLikeArchive(buf) {
  if (!buf || buf.length < 4) return false;
  const b = Buffer.from(buf);
  if (b[0] === 0x52 && b[1] === 0x61 && b[2] === 0x72 && b[3] === 0x21) return true; // Rar!
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return true; // PK
  if (b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf) return true; // 7z
  if (b.slice(0, 4).toString("ascii") === "PFS0") return true; // NSP/NSZ/NUP
  if (b.slice(0, 4).toString("ascii") === "HEAD") return true; // XCI
  return false;
}

async function checkDirect(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const res = await fetch(url, {
      headers: { ...H, Range: "bytes=0-1023" },
      redirect: "follow",
      signal: ctrl.signal,
    });
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (!res.ok && res.status !== 206) return { ok: false, why: `direct HTTP ${res.status}` };
    if (ct.includes("text/html") || ct.includes("application/json")) return { ok: false, why: `direct ${ct}` };
    const reader = res.body?.getReader();
    let bytes = null;
    if (reader) {
      const { value } = await reader.read();
      bytes = value;
      await reader.cancel().catch(() => {});
    }
    if (bytes && bytes.length && !looksLikeArchive(bytes)) return { ok: false, why: "direct body is not an archive" };
    return { ok: true, why: "direct" };
  } catch (err) {
    return { ok: false, why: err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function checkLink(url, host) {
  if (host === "filekeeper") return filekeeperSerial(() => checkFileKeeper(url));
  if (host === "pixeldrain") return checkPixeldrain(url);
  if (host === "dlarchive") return checkDlarchive(url);
  if (host === "sharezip") return checkSharezip(url);
  if (host === "direct") return checkDirect(url);
  return { ok: false, why: "unsupported host" };
}

/* ---------------- main ---------------- */

function makeSaveGuard(fn) {
  let chain = Promise.resolve();
  return () => {
    chain = chain.then(fn).catch((e) => console.error("cache save failed:", e.message));
    return chain;
  };
}

async function main() {
  await fs.mkdir(CACHE, { recursive: true });
  const started = Date.now();
  console.log(`verifying catalogue ~ cache: ${CACHE}`);

  const catalog = JSON.parse(await fs.readFile(CATALOG, "utf8"));
  const existing = new Map((catalog.items || []).map((it) => [it.wpId, it]));
  console.log(`catalog: ${existing.size} games (built ${catalog.builtAt})`);

  let postCache = {};
  let liveCache = {};
  try {
    postCache = JSON.parse(await fs.readFile(POST_CACHE, "utf8"));
  } catch {
    postCache = {};
  }
  try {
    liveCache = JSON.parse(await fs.readFile(LIVE_CACHE, "utf8"));
  } catch {
    liveCache = {};
  }
  const now = Date.now();

  console.log("fetching romslab post index...");
  const index = await fetchAllPostIndex();
  console.log(`index: ${index.length} posts`);

  // Candidates: every catalogue entry + any romslab post the store crawl would
  // accept that is not in the catalogue yet (fresh games).
  const candidates = new Map();
  for (const p of index) {
    if (!isSwitchPost(p)) continue;
    candidates.set(p.id, p);
  }
  // Keep catalogue entries even when isSwitchPost would now reject them; they
  // get re-checked (and dropped unless they have a live base-game link).
  for (const it of catalog.items || []) {
    if (!candidates.has(it.wpId)) {
      candidates.set(it.wpId, { id: it.wpId, slug: it.slug, link: it.url, title: { rendered: it.title }, date: it.date });
    }
  }
  const list = LIMIT ? [...candidates.values()].slice(0, LIMIT) : [...candidates.values()];
  const freshCount = [...candidates.keys()].filter((id) => !existing.has(id)).length;
  console.log(`candidates: ${list.length} (${freshCount} fresh not in catalog)`);

  // 1) fetch post pages (cached, resumable)
  let fetched = 0;
  let cacheDirty = 0;
  const savePostCache = makeSaveGuard(() => writeJson(POST_CACHE, postCache));
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(POST_CONCURRENCY, list.length)) }, async () => {
      for (;;) {
        const idx = fetched++;
        if (idx >= list.length) return;
        const post = list[idx];
        const key = String(post.id);
        const hit = postCache[key];
        if (hit && hit.status === 200 && Array.isArray(hit.links) && now - hit.at < POST_TTL_MS) continue;
        const url = post.link || `${BASE}/${post.slug}/`;
        try {
          const r = await fetchPostPage(url);
          postCache[key] = { status: r.status, links: r.links, at: Date.now() };
        } catch (err) {
          postCache[key] = { status: 0, error: err.message, links: [], at: Date.now() };
        }
        if (idx % 100 === 0) await savePostCache();
        if (idx % 500 === 0 && idx) console.log(`  pages ${idx}/${list.length}`);
        await sleep(60);
      }
    }),
  );
  await savePostCache();
  const withLinks = list.filter((p) => (postCache[String(p.id)]?.links || []).some((l) => SUPPORTED.has(l.host))).length;
  console.log(`pages fetched. posts with supported-host links: ${withLinks}/${list.length}`);

  // 2) liveness checks (cached by URL)
  const urlsToCheck = new Map(); // url -> host
  for (const post of list) {
    const entry = postCache[String(post.id)];
    if (!entry || entry.status !== 200) continue;
    for (const l of entry.links) {
      if (!SUPPORTED.has(l.host) || l.kind === "dump") continue;
      urlsToCheck.set(l.url, l.host);
    }
  }
  const checkList = [...urlsToCheck.entries()].filter(([url]) => {
    const hit = liveCache[url];
    if (!hit) return true;
    if (hit.transient) return true;
    if (now - hit.at > LIVE_TTL_MS) return true;
    if (!hit.ok && /HTTP (429|5\d\d)\b|timed out|abort|fetch failed|socket/i.test(hit.why || "")) return true;
    return false;
  });
  console.log(`link liveness: ${urlsToCheck.size} unique links, ${checkList.length} to check`);
  let liveDone = 0;
  let liveDirty = 0;
  const saveLiveCache = makeSaveGuard(() => writeJson(LIVE_CACHE, liveCache));
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(LIVE_CONCURRENCY, checkList.length)) }, async () => {
      for (;;) {
        const idx = liveDone++;
        if (idx >= checkList.length) return;
        const [url, host] = checkList[idx];
        let r = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            r = await checkLink(url, host);
          } catch (err) {
            r = { ok: false, why: err.message, transient: true };
          }
          if (!r.transient) break;
          await sleep(1500 * (attempt + 1));
        }
        if (r && r.transient) {
          liveCache[url] = { ok: false, why: r.why || "transient", transient: true, at: 0 };
        } else {
          liveCache[url] = { ok: Boolean(r && r.ok), why: (r && r.why) || "", at: Date.now() };
        }
        if (idx % 150 === 0) await saveLiveCache();
        if (idx % 300 === 0 && idx) console.log(`  live ${idx}/${checkList.length}`);
        await sleep(40);
      }
    }),
  );
  await saveLiveCache();

  // 3) decide
  const kept = [];
  const dropped = { notFound: 0, noLinks: 0, datanodesOnly: 0, dead: 0, noBaseGame: 0, dump: 0, other: 0, unresolved: 0 };
  const details = [];
  for (const post of list) {
    const id = post.id;
    const entry = postCache[String(id)];
    const old = existing.get(id) || null;
    if (!entry) continue;
    if (entry.status !== 200) {
      dropped.notFound += 1;
      details.push({ id, slug: post.slug, reason: `post HTTP ${entry.status}` });
      continue;
    }
    const links = entry.links || [];
    if (!links.length) {
      dropped.noLinks += 1;
      details.push({ id, slug: post.slug, reason: "no download links on page" });
      continue;
    }
    if (KNOWN_DUMPS.has(id)) {
      dropped.dump += 1;
      details.push({ id, slug: post.slug, reason: "known emulator ROM dump" });
      continue;
    }
    const supported = links.filter((l) => SUPPORTED.has(l.host));
    if (!supported.length) {
      if (links.some((l) => l.host === "datanodes")) dropped.datanodesOnly += 1;
      else dropped.other += 1;
      details.push({ id, slug: post.slug, reason: `no supported host (${[...new Set(links.map((l) => l.host))].join(",")})` });
      continue;
    }
    const liveLinks = supported.filter((l) => liveCache[l.url]?.ok);
    const unresolved = supported.filter((l) => liveCache[l.url]?.transient || !liveCache[l.url]);
    if (!liveLinks.length && unresolved.length) {
      dropped.unresolved += 1;
      // keep it: a source/network hiccup is not proof the game is dead
    } else if (!liveLinks.length) {
      dropped.dead += 1;
      details.push({
        id,
        slug: post.slug,
        reason: `all supported links dead (${supported.map((l) => `${l.host}:${liveCache[l.url]?.why || "?"}`).join("; ")})`,
      });
      continue;
    }
    const liveGame = liveLinks.filter((l) => l.kind === "game");
    const unresolvedGame = unresolved.filter((l) => l.kind === "game");
    if (liveLinks.length && !liveGame.length && !unresolvedGame.length) {
      dropped.noBaseGame += 1;
      details.push({ id, slug: post.slug, reason: `no live base-game link (live kinds: ${[...new Set(liveLinks.map((l) => l.kind))].join(",")})` });
      continue;
    }
    const slug = post.slug || old?.slug || "";
    const title = stripTitle(post.title?.rendered || old?.title || slug);
    const date = String(post.date || old?.date || "").slice(0, 19);
    const formats = formatsOf({ slug, title: { rendered: title } });
    // version from an update link name
    let version = old?.version || "";
    for (const l of liveLinks) {
      if (l.kind !== "update") continue;
      const m = `${l.label} ${decodeURIComponent(l.url)}`.match(/update[_\- ]*v?(\d+(?:\.\d+)+)/i);
      if (m) version = m[1];
    }
    kept.push({
      id: `wp${id}`,
      wpId: id,
      slug,
      title,
      url: post.link || old?.url || `${BASE}/${slug}/`,
      date,
      cover: old?.cover || "",
      formats,
      links: (liveGame.length ? liveLinks : supported).map((l) => ({
        url: l.url,
        label: l.label,
        host: l.host,
        kind: l.kind,
        mirror: Boolean(l.mirror),
      })),
      version,
      featured_media: post.featured_media || 0,
    });
  }

  // covers for entries that don't have one yet (fresh posts)
  const needCover = kept.filter((k) => !k.cover && k.featured_media > 0);
  if (needCover.length) {
    console.log(`fetching covers for ${needCover.length} new games...`);
    const covers = await fetchCovers(needCover.map((k) => k.featured_media));
    for (const k of needCover) if (covers.get(k.featured_media)) k.cover = covers.get(k.featured_media);
  }
  for (const k of kept) delete k.featured_media;
  kept.sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.wpId - a.wpId);

  const oldIds = new Set((catalog.items || []).map((i) => i.wpId));
  const added = kept.filter((k) => !oldIds.has(k.wpId)).length;
  const removed = [...oldIds].filter((id) => !kept.some((k) => k.wpId === id)).length;

  const report = {
    ranAt: new Date().toISOString(),
    seconds: Math.round((Date.now() - started) / 1000),
    before: existing.size,
    after: kept.length,
    added,
    removed,
    dropped,
    sampleDropped: details.slice(0, 60),
    keptIds: kept.map((k) => k.wpId),
  };
  await writeJson(REPORT, report);
  console.log(
    `\nresult: ${existing.size} -> ${kept.length} games (+${added} fresh, -${removed} removed) in ${report.seconds}s\n` +
      `dropped: ${JSON.stringify(dropped)}\nreport: ${REPORT}`,
  );

  if (!DRY && !LIMIT) {
    await writeJson(CATALOG, { builtAt: new Date().toISOString(), count: kept.length, items: kept });
    console.log(`wrote ${CATALOG}`);
  } else {
    console.log("dry/limit run - catalog not modified");
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
