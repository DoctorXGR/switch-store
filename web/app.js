// Storefront logic. Vanilla on purpose: one page, no build step, no framework.
// Everything talks to /api/store/* on the same origin.

const $ = (sel) => document.querySelector(sel);

const state = {
  q: "",
  format: "",
  sort: "new",
  offset: 0,
  limit: 60,
  total: 0,
  items: [],
  status: null,
  queueOpen: false,
  timer: null,
  detail: null,
};

const pass = {
  get() {
    return localStorage.getItem("ss_pass") || "";
  },
  set(value) {
    if (value) localStorage.setItem("ss_pass", value);
    else localStorage.removeItem("ss_pass");
  },
};

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (pass.get()) headers["x-store-pass"] = pass.get();
  if (options.body) headers["Content-Type"] = "application/json";
  const res = await fetch(path, { ...options, headers });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const error = new Error(data?.error || `HTTP ${res.status}`);
    error.status = res.status;
    throw error;
  }
  return data;
}

function toast(text, ms = 3200) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add("hidden"), ms);
}

function bytes(n) {
  if (!n) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

/* ---------------- catalogue ---------------- */

function card(item) {
  const el = document.createElement("button");
  el.className = "card";
  el.type = "button";
  el.dataset.id = item.id;

  const img = document.createElement("img");
  img.className = "cover";
  img.loading = "lazy";
  if (item.cover) {
    img.src = item.cover;
    img.addEventListener("error", () => fallback(img, item.title));
  } else {
    fallback(img, item.title);
  }

  const meta = document.createElement("div");
  meta.className = "card-meta";

  const title = document.createElement("div");
  title.className = "card-title";
  title.textContent = item.title;

  const badges = document.createElement("div");
  badges.className = "card-badges";
  for (const f of item.formats || []) {
    const b = document.createElement("span");
    b.className = "badge";
    b.textContent = f;
    badges.append(b);
  }
  if (item.ready) {
    const b = document.createElement("span");
    b.className = "badge ready";
    b.textContent = "ON DISK";
    badges.append(b);
    const dot = document.createElement("span");
    dot.className = "dot-ready";
    el.append(dot);
  }

  meta.append(title, badges);
  el.append(img, meta);
  el.addEventListener("click", () => openDetail(item.id));
  return el;
}

function fallback(img, title) {
  img.classList.add("fallback");
  img.removeAttribute("src");
  img.alt = title;
  img.textContent = (title || "?").slice(0, 2).toUpperCase();
}

async function loadCatalog({ append = false } = {}) {
  if (!append) state.offset = 0;
  const params = new URLSearchParams({
    q: state.q,
    format: state.format,
    sort: state.sort,
    offset: String(state.offset),
    limit: String(state.limit),
  });
  let data;
  try {
    data = await api(`/api/store/catalog?${params}`);
  } catch (err) {
    if (err.status === 401) return askPassword();
    throw err;
  }
  state.total = data.total;
  state.items = append ? [...state.items, ...data.items] : data.items;

  const grid = $("#grid");
  if (!append) grid.replaceChildren();
  for (const item of data.items) grid.append(card(item));

  state.offset = state.items.length;
  $("#more").classList.toggle("hidden", state.offset >= state.total);
  const empty = state.total === 0;
  $("#grid-empty").classList.toggle("hidden", !empty || Boolean(state.q || state.format));
  $("#more-wrap").classList.toggle("hidden", empty);
}

function askPassword() {
  const value = prompt("This store has a password:");
  if (value) {
    pass.set(value);
    loadAll();
  }
}

async function loadStatus() {
  const data = await api("/api/store/status");
  state.status = data;

  const count = data.catalog.count;
  $("#subtitle").textContent =
    count > 0
      ? `${count.toLocaleString()} Switch games · ${data.library.games} on disk`
      : "catalogue for EglantinePS5";
  $("#q").placeholder = `Search ${count.toLocaleString()} games`;
  $("#lib-count").textContent = String(data.library.games);
  $("#foot-lan").textContent = data.lan[0] ? `Console address: ${data.lan[0]}` : "";

  const el = $("#catalog-state");
  if (data.catalog.crawl.running) {
    el.textContent = `building catalogue · page ${data.catalog.crawl.page}/${data.catalog.crawl.pages || "?"} · ${data.catalog.count.toLocaleString()} indexed`;
  } else if (data.catalog.crawl.error) {
    el.textContent = `crawl stopped: ${data.catalog.crawl.error}`;
  } else if (count) {
    el.textContent = `${count.toLocaleString()} games · built ${new Date(data.catalog.lastBuilt).toLocaleDateString()}`;
  } else {
    el.textContent = "catalogue not built yet";
  }

  $("#s-url").textContent = data.lan[0] || `http://<this-pc>:${data.settings.port}`;
  $("#s-token").textContent = data.settings.token;
  $("#s-port").value = data.settings.port;
  $("#s-pass").value = data.settings.storePassword ? "********" : "";
  $("#s-archives").checked = data.settings.deleteArchives;
  const caps = data.capabilities;
  $("#s-caps").textContent = caps.canExtract
    ? `Unpacking: ${caps.sevenZip ? "7-Zip" : "tar"}`
    : "No 7-Zip or working tar found - archives cannot be unpacked (install 7-Zip).";

  renderQueue(data.queue);
  scheduleNextPoll();
}

function scheduleNextPoll() {
  clearTimeout(state.timer);
  const busy =
    state.status?.catalog.crawl.running ||
    state.status?.queue?.jobs?.some((job) => ["queued", "resolving", "downloading", "extracting"].includes(job.state)) ||
    state.queueOpen;
  state.timer = setTimeout(async () => {
    try {
      await loadStatus();
    } catch {
      state.timer = setTimeout(loadStatus, 5000);
    }
  }, busy ? 1200 : 10000);
}

/* ---------------- detail ---------------- */

async function openDetail(id) {
  const sheet = $("#detail");
  sheet.classList.remove("hidden");
  $("#d-title").textContent = "Loading…";
  $("#d-cover").removeAttribute("src");
  $("#d-links").replaceChildren();
  $("#d-install").disabled = true;
  $("#d-manual").value = "";

  let game;
  try {
    game = await api(`/api/store/game/${encodeURIComponent(id)}?links=1`);
  } catch (err) {
    toast(err.message);
    return;
  }
  state.detail = game;

  $("#d-title").textContent = game.title;
  $("#d-kicker").textContent = (game.formats || []).join(" / ") + (game.version ? `  ·  v${game.version}` : "");
  $("#d-page").href = game.url;
  if (game.cover) {
    $("#d-cover").src = game.cover;
    $("#d-cover").classList.remove("hidden");
  } else {
    $("#d-cover").classList.add("hidden");
  }

  const badges = $("#d-badges");
  badges.replaceChildren();
  if (game.library) {
    const b = document.createElement("span");
    b.className = "badge ready";
    b.textContent = `${game.library.files.length} FILE(S) ON DISK`;
    badges.append(b);
  }
  for (const f of game.formats || []) {
    const b = document.createElement("span");
    b.className = "badge";
    b.textContent = f;
    badges.append(b);
  }

  const links = $("#d-links");
  links.replaceChildren();
  if (game.linkError) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = `Could not read the links: ${game.linkError}`;
    links.append(p);
  } else if (!game.links?.length) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "No file links on the source page.";
    links.append(p);
  } else {
    for (const link of game.links) {
      const row = document.createElement("div");
      row.className = "link-row";
      const kind = document.createElement("span");
      kind.className = "kind";
      kind.textContent = link.kind;
      const a = document.createElement("a");
      a.href = link.url;
      a.target = "_blank";
      a.rel = "noreferrer";
      a.textContent = link.label || "Download";
      const host = document.createElement("span");
      host.className = "host";
      host.textContent = link.host;
      row.append(kind, a, host);
      links.append(row);
    }
  }

  $("#d-install").disabled = Boolean(game.library);
  $("#d-install").textContent = game.library ? "Already on disk" : "Get game";
}

async function install() {
  const game = state.detail;
  if (!game) return;
  const btn = $("#d-install");
  btn.disabled = true;
  btn.textContent = "Queued…";
  try {
    // Manual links, if any, win - that is the whole point of the box.
    const manual = $("#d-manual").value
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [url, kind] = line.split(/\s+/);
        return { url, kind: /^(update|dlc|game)$/i.test(kind || "") ? kind.toLowerCase() : undefined };
      });

    const data = await api("/api/store/install", {
      method: "POST",
      body: JSON.stringify({ id: game.id, ...(manual.length ? { links: manual } : {}) }),
    });
    toast(`Queued: ${game.title}`);
    $("#detail").classList.add("hidden");
    await loadStatus();
    state.queueOpen = true;
    $("#queue").classList.remove("hidden");
    $("#queue-toggle").classList.add("hidden");
    await refreshQueue();
  } catch (err) {
    toast(err.message);
    btn.disabled = false;
    btn.textContent = "Get game";
  }
}

/* ---------------- queue ---------------- */

function renderQueue(queue) {
  const jobs = queue?.jobs || [];
  const live = jobs.filter((job) => !["ready", "cancelled"].includes(job.state) || job.state === "ready");
  const active = jobs.some((job) => ["queued", "resolving", "downloading", "extracting"].includes(job.state));
  $("#queue-toggle").classList.toggle("hidden", jobs.length === 0 || state.queueOpen);
  if (jobs.length) {
    const label = active ? "Downloading…" : `${jobs.length} in queue`;
    $("#queue-label").textContent = label;
  }
}

async function refreshQueue() {
  const data = await api("/api/store/queue");
  const list = $("#queue-list");
  list.replaceChildren();

  if (!data.jobs.length) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "Nothing queued.";
    list.append(p);
  }

  for (const job of data.jobs) {
    const el = document.createElement("div");
    el.className = "job";

    const top = document.createElement("div");
    top.className = "job-top";
    const title = document.createElement("span");
    title.className = "job-title";
    title.textContent = job.title;
    const st = document.createElement("span");
    st.className = `job-state ${job.state}`;
    st.textContent = job.state;
    top.append(title, st);

    const pct = job.total ? Math.min(100, Math.round((job.bytes / job.total) * 100)) : job.state === "ready" ? 100 : 0;
    const bar = document.createElement("div");
    bar.className = "bar";
    const fill = document.createElement("i");
    fill.style.width = `${pct}%`;
    bar.append(fill);

    const sub = document.createElement("div");
    sub.className = "job-sub";
    if (job.total) {
      const a = document.createElement("span");
      a.textContent = `${bytes(job.bytes)} / ${bytes(job.total)}`;
      const b = document.createElement("span");
      b.textContent = `${pct}%`;
      sub.append(a, b);
    }
    if (job.message) {
      const m = document.createElement("span");
      m.textContent = job.message;
      sub.append(m);
    }

    el.append(top, bar, sub);

    const actions = document.createElement("div");
    actions.className = "job-actions";
    const add = (label, action) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = label;
      btn.addEventListener("click", async () => {
        try {
          await api(`/api/store/queue/${job.id}/${action}`, { method: "POST" });
          await refreshQueue();
          await loadStatus();
        } catch (err) {
          toast(err.message);
        }
      });
      actions.append(btn);
    };
    if (["failed", "paused", "cancelled"].includes(job.state)) add("Retry", "retry");
    if (["queued", "resolving", "downloading", "extracting"].includes(job.state)) add("Cancel", "cancel");
    if (["ready", "failed", "cancelled", "paused"].includes(job.state)) add("Remove", "remove");
    el.append(actions);

    list.append(el);
  }
  renderQueue({ jobs: data.jobs });
}

/* ---------------- library ---------------- */

async function openLibrary() {
  $("#library").classList.remove("hidden");
  const data = await api("/api/store/library");
  const list = $("#lib-list");
  list.replaceChildren();
  if (!data.games.length) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "Nothing on disk yet. Get a game from the catalogue first.";
    list.append(p);
    return;
  }
  for (const game of data.games) {
    const el = document.createElement("div");
    el.className = "lib-item";
    const img = document.createElement("img");
    if (game.cover) img.src = `/assets/romm/resources/covers/${game.cover}`;
    const grow = document.createElement("div");
    grow.className = "grow";
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = game.title;
    const sub = document.createElement("div");
    sub.className = "sub";
    sub.textContent = `${game.files.length} file(s) · ${bytes(game.bytes)}`;
    grow.append(name, sub);
    const del = document.createElement("button");
    del.className = "ghost small";
    del.type = "button";
    del.textContent = "Remove";
    del.addEventListener("click", async () => {
      if (!confirm(`Remove ${game.title} from the library and delete its files?`)) return;
      await api(`/api/store/library/${game.romId}`, { method: "DELETE" });
      toast("Removed");
      openLibrary();
      loadStatus();
    });
    el.append(img, grow, del);
    list.append(el);
  }
}

/* ---------------- settings ---------------- */

async function saveSettings() {
  const body = {
    token: $("#s-token").textContent.trim(),
    port: Number($("#s-port").value),
    storePassword: $("#s-pass").value === "********" ? undefined : $("#s-pass").value,
    deleteArchives: $("#s-archives").checked,
  };
  // "" means "no password" and must reach the server, not be dropped.
  if (body.storePassword === undefined) delete body.storePassword;
  if ($("#s-pass").value === "") body.storePassword = "";

  const data = await api("/api/store/settings", { method: "POST", body: JSON.stringify(body) });
  toast(data.restart ? "Saved. Restart the store to change the port." : "Saved.");
  if (data.restart) {
    $("#s-port").value = state.status.settings.port;
  }
  await loadStatus();
}

/* ---------------- wiring ---------------- */

function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

const search = debounce(async () => {
  state.q = $("#q").value.trim();
  await loadCatalog();
}, 260);

$("#q").addEventListener("input", search);
$("#sort").addEventListener("change", async () => {
  state.sort = $("#sort").value;
  await loadCatalog();
});
$("#more").addEventListener("click", () => loadCatalog({ append: true }));

$("#formats").addEventListener("click", async (event) => {
  const chip = event.target.closest(".chip");
  if (!chip) return;
  for (const el of document.querySelectorAll(".chip")) el.classList.toggle("on", el === chip);
  state.format = chip.dataset.format;
  await loadCatalog();
});

$("#refresh").addEventListener("click", refreshCrawl);
$("#refresh-empty").addEventListener("click", refreshCrawl);

async function refreshCrawl() {
  try {
    await api("/api/store/refresh", { method: "POST" });
    toast("Building the catalogue in the background.");
    $("#grid-empty").classList.add("hidden");
    await loadStatus();
  } catch (err) {
    toast(err.message);
  }
}

$("#open-library").addEventListener("click", openLibrary);
$("#open-settings").addEventListener("click", () => {
  $("#settings").classList.remove("hidden");
  loadStatus().catch(() => {});
});
$("#d-install").addEventListener("click", install);

for (const el of document.querySelectorAll("[data-close]")) {
  el.addEventListener("click", () => {
    const id = el.dataset.close;
    $(`#${id}`).classList.add("hidden");
    if (id === "queue") {
      state.queueOpen = false;
      $("#queue-toggle").classList.remove("hidden");
    }
  });
}

for (const sheet of document.querySelectorAll(".sheet")) {
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) sheet.classList.add("hidden");
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key === "/" && document.activeElement !== $("#q")) {
    event.preventDefault();
    $("#q").focus();
  }
  if (event.key === "Escape") {
    for (const sheet of document.querySelectorAll(".sheet")) sheet.classList.add("hidden");
  }
});

$("#s-save").addEventListener("click", () => saveSettings().catch((err) => toast(err.message)));
$("#s-rotate").addEventListener("click", async () => {
  const fresh = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
  $("#s-token").textContent = fresh;
  await saveSettings();
  toast("New token set. Update it on the console.");
});

for (const btn of document.querySelectorAll("[data-copy]")) {
  btn.addEventListener("click", async () => {
    const text = $(`#${btn.dataset.copy}`).textContent;
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied");
    } catch {
      toast(text);
    }
  });
}

$("#queue-toggle").addEventListener("click", async () => {
  state.queueOpen = true;
  $("#queue").classList.remove("hidden");
  $("#queue-toggle").classList.add("hidden");
  await refreshQueue();
});

$("#d-manual-go").addEventListener("click", install);

async function loadAll() {
  try {
    await loadStatus();
    await loadCatalog();
  } catch (err) {
    if (err.status === 401) askPassword();
    else toast(err.message);
  }
}

loadAll();
setInterval(() => {
  if (state.queueOpen) refreshQueue().catch(() => {});
}, 2000);
