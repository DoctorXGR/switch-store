// Datanodes resolver: drives a hidden Edge (Chromium) over CDP to turn a
// datanodes.to share link into the signed direct download URL with no user input.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import os from "node:os";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findEdge() {
  const candidates = [];
  const pf = process.env["ProgramFiles"] || "C:\\Program Files";
  const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const local = process.env["LOCALAPPDATA"] || join(os.homedir(), "AppData", "Local");
  for (const base of [join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"), join(pf, "Microsoft", "Edge", "Application", "msedge.exe")]) candidates.push(base);
  // Microsoft EdgeCore versioned layout
  for (const root of [join(pf86, "Microsoft", "EdgeCore"), join(pf, "Microsoft", "EdgeCore")]) {
    try {
      for (const v of readdirSync(root)) candidates.push(join(root, v, "msedge.exe"));
    } catch {}
  }
  for (const p of [join(local, "Google", "Chrome", "Application", "chrome.exe"), join(pf, "Google", "Chrome", "Application", "chrome.exe"), join(pf86, "Google", "Chrome", "Application", "chrome.exe")]) candidates.push(p);
  for (const c of candidates) if (existsSync(c)) return c;
  return null;
}

export class DatanodesResolver {
  constructor(opts = {}) {
    this.port = opts.port || 9334;
    this.profileDir = opts.profileDir || join(os.tmpdir(), "switch-store-edge-profile");
    this.exe = opts.executable || findEdge();
    this.browser = null;
    this.queue = Promise.resolve();
    this.idleTimer = null;
    this.spawned = false;
  }

  async cdpVersion(port = this.port) {
    try {
      const ctl = AbortSignal.timeout(1500);
      const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: ctl });
      if (!r.ok) return null;
      return await r.json();
    } catch { return null; }
  }

  async ensureBrowser() {
    let ver = await this.cdpVersion();
    if (!ver) {
      if (!this.exe) throw new Error("Microsoft Edge / Chrome not found on this PC");
      mkdirSync(this.profileDir, { recursive: true });
      const args = [
        `--remote-debugging-port=${this.port}`,
        `--user-data-dir=${this.profileDir}`,
        "--no-first-run", "--no-default-browser-check",
        "--window-size=1400,900",
        "--window-position=-32000,-32000",
        "--hide-crash-restore-bubble",
        "--disable-features=Translate,OptimizationHints",
        "--autoplay-policy=no-user-gesture-required",
        "about:blank",
      ];
      this.browser = spawn(this.exe, args, { stdio: "ignore", windowsHide: true, detached: false });
      this.spawned = true;
      for (let i = 0; i < 40; i++) {
        await sleep(250);
        ver = await this.cdpVersion();
        if (ver) break;
      }
      if (!ver) throw new Error("hidden Edge did not open a debugging port");
    }
    return ver;
  }

  async resolve(shareUrl, opts = {}) {
    const timeoutMs = opts.timeoutMs || 90000;
    const run = async () => {
      if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
      try {
        const result = await this._resolve(shareUrl, timeoutMs);
        return result;
      } finally {
        // Keep the browser warm briefly, then close it so it does not linger.
        if (this.idleTimer) clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(() => { this.close(); }, 90000);
        if (this.idleTimer.unref) this.idleTimer.unref();
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  async _resolve(shareUrl, timeoutMs) {
    const ver = await this.ensureBrowser();
    const ws = new WebSocket(ver.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("CDP connect failed")); });
    let seq = 0;
    const pend = new Map();
    const listeners = new Set();
    ws.onmessage = (m) => {
      let d; try { d = JSON.parse(m.data); } catch { return; }
      if (d.id && pend.has(d.id)) {
        const p = pend.get(d.id); pend.delete(d.id);
        if (d.error) p.rej(new Error(d.error.message || "CDP error")); else p.res(d.result);
      } else if (d.method) {
        for (const l of listeners) { try { l(d); } catch {} }
      }
    };
    const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
      const id = ++seq;
      pend.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
    let targetId = null, sessionId = null;
    try {
      const created = await send("Target.createTarget", { url: "about:blank", background: true });
      targetId = created.targetId;
      const att = await send("Target.attachToTarget", { targetId, flatten: true });
      sessionId = att.sessionId;
      const S = (method, params) => send(method, params, sessionId);
      await S("Page.enable"); await S("Runtime.enable"); await S("Network.enable");
      await send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(() => {});
      await S("Network.setBlockedURLs", { urls: ["*dlproxy.uk*", "*://*.dlproxy.uk/*"] }).catch(() => {});
      // Hook the page's fetch so the download2 JSON answer is stashed in
      // window.__dnLast (robust even if CDP response-body retrieval races).
      const hookSource =
        "(function(){" +
        "try{" +
        "var of=window.fetch;if(!of||of.__dnHooked)return;" +
        "var wf=function(input,init){return of.apply(this,arguments).then(function(resp){try{var h=init&&init.headers;var flag=h&&(h['X-Dn-Dl']||h['x-dn-dl']||(typeof h.get==='function'&&(h.get('X-Dn-Dl')||h.get('x-dn-dl'))));if(flag){resp.clone().text().then(function(t){window.__dnLast=t;}).catch(function(){});}}catch(e){}return resp;});};" +
        "wf.__dnHooked=true;window.fetch=wf;" +
        "}catch(e){}" +
        "})();";
      await S("Page.addScriptToEvaluateOnNewDocument", { source: hookSource }).catch(() => {});
      const ev = async (expression) => {
        try {
          const r = await S("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
          return r?.result?.value;
        } catch { return undefined; }
      };
      let jsonUrl = null, dl2ReqId = null, lastProblem = "";
      listeners.add(async (d) => {
        if (d.sessionId !== sessionId) return;
        if (d.method === "Network.requestWillBeSent") {
          const r = d.params.request;
          if (r.method === "POST" && r.url.includes("datanodes.to/download") && (r.postData || "").includes("download2")) {
            dl2ReqId = d.params.requestId;
          }

        }
        if (d.method === "Network.responseReceived" && dl2ReqId && d.params.requestId === dl2ReqId) {
          for (let attempt = 0; attempt < 4 && !jsonUrl; attempt++) {
            try {
              const b = await S("Network.getResponseBody", { requestId: d.params.requestId });
              const parsed = JSON.parse(b.body);
              if (parsed && parsed.reload) lastProblem = "reload";
              else if (parsed && parsed.error) lastProblem = String(parsed.error);
              else if (parsed && parsed.url) {
                try { jsonUrl = decodeURIComponent(parsed.url); } catch { jsonUrl = parsed.url; }
              }
              break;
            } catch (e) { lastProblem = "body:" + e.message; await sleep(150); }
          }
        }
      });
      const deadline = Date.now() + timeoutMs;
      await S("Page.navigate", { url: shareUrl }).catch(() => {});
      // wait for step-1 form (Continue)
      let formReady = false;
      while (Date.now() < deadline && !jsonUrl) {
        await sleep(400);
        const has = await ev(`!!document.getElementById('downloadForm')`);
        if (has) { formReady = true; break; }
        if (await ev(`/step\\s*2\\s*of\\s*2/i.test(document.body ? document.body.innerText : '')`)) { formReady = true; break; }
      }
      if (!formReady) throw new Error("datanodes page did not load");
      // submit step 1 (reveal + enable the Continue form)
      await ev(`(()=>{
        const f=document.getElementById('downloadForm');
        const w=document.getElementById('downloadReveal');
        if(w){w.style.maxHeight='none';w.style.opacity='1';w.style.pointerEvents='auto';}
        const b=document.getElementById('method_free'); if(b) b.disabled=false;
        if(f){
          if(!f.querySelector('input[type=hidden][name=method_free]')){const i=document.createElement('input');i.type='hidden';i.name='method_free';i.value='Free Download >>';f.appendChild(i);}
          try { f.submit(); } catch(e) {}
        }
      })()`);
      // wait for Turnstile token to appear
      let token = "";
      let clicked = false;
      while (Date.now() < deadline && !jsonUrl) {
        await sleep(500);
        const st = await ev(`(()=>{const t=document.querySelector('[name="cf-turnstile-response"]'); const b=document.querySelector('[data-dl-free]'); return JSON.stringify({tok:t?t.value.length:0, btn:!!b, txt:(document.body.innerText||'').slice(0,200)});})()`);
        const last = await ev(`window.__dnLast || ""`);
        if (typeof last === "string" && last.trim().startsWith("{")) {
          try {
            const parsed = JSON.parse(last);
            if (parsed && parsed.reload) lastProblem = "reload";
            else if (parsed && parsed.error) lastProblem = String(parsed.error);
            else if (parsed && parsed.url) { try { jsonUrl = decodeURIComponent(parsed.url); } catch { jsonUrl = parsed.url; } }
          } catch {}
        }
        if (jsonUrl) break;
        if (!st) continue;
        let s; try { s = JSON.parse(st); } catch { continue; }
        if (s.tok > 100 && !clicked) {
          token = s.tok; clicked = true;
          await ev(`(()=>{const b=document.querySelector('[data-dl-free]'); if(b){ b.click(); return true; } return false;})()`);
        } else if (s.tok > 100 && clicked && !jsonUrl) {
          // retry click every ~3s in case the first click was lost
          await ev(`(()=>{const b=document.querySelector('[data-dl-free]'); if(b) b.click();})()`);
        } else if (!clicked && /stuck|troubleshoot|failed/i.test(s.txt)) {
          // reload once if the widget says it's stuck
          await ev(`location.reload()`).catch(()=>{});
          await sleep(4000);
          await ev(`(()=>{const f=document.getElementById('downloadForm'); const w=document.getElementById('downloadReveal'); if(w){w.style.maxHeight='none';w.style.opacity='1';w.style.pointerEvents='auto';} const b=document.getElementById('method_free'); if(b) b.disabled=false; if(f){ if(!f.querySelector('input[name=method_free]')){const i=document.createElement('input');i.type='hidden';i.name='method_free';i.value='Free Download >>';f.appendChild(i);} try{f.submit();}catch(e){} } })()`).catch(()=>{});
        }
      }
      if (!jsonUrl) throw new Error("timed out resolving datanodes link" + (lastProblem ? " (" + lastProblem + ")" : ""));
      if (!/^https?:\/\//.test(jsonUrl)) throw new Error("resolved URL is not http(s)");
      return jsonUrl;
    } finally {
      try { if (targetId) await send("Target.closeTarget", { targetId }); } catch {}
      // Close any ad popup tabs the provider page opened in our dedicated profile.
      try {
        const tl = await send("Target.getTargets");
        for (const ti of (tl && tl.targetInfos) || []) {
          if (ti.type === "page" && ti.targetId !== targetId) {
            await send("Target.closeTarget", { targetId: ti.targetId }).catch(() => {});
          }
        }
      } catch {}
      try { ws.close(); } catch {}
    }
  }

  async close() {
    try { if (this.spawned && this.browser) this.browser.kill(); } catch {}
    this.spawned = false; this.browser = null;
  }
}

if (process.argv[1] && process.argv[1].endsWith("datanodes-resolver.mjs")) {
  const r = new DatanodesResolver({ port: 9334, profileDir: process.argv[3] || undefined });
  const t0 = Date.now();
  try {
    const u = await r.resolve(process.argv[2] || "https://datanodes.to/gr923pt8ol09");
    console.log(`RESOLVED in ${Date.now()-t0}ms:`, u.slice(0, 160));
    console.log(u);
  } catch (e) { console.error("RESOLVE FAILED:", e.message); process.exitCode = 1; }
  process.exit(process.exitCode || 0);
}


