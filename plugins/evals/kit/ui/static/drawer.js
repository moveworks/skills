/* Advanced mode + raw-data drawer. Owner: drawer.

   isAdvanced()                  -> boolean. Advanced mode on? (localStorage "evals-advanced")
   rawBtn(title, data, label?)   -> HTML string for a small "Raw" button, or "" when Advanced mode is off.
                                    `data` is any JSON value, or an array of {title, data} sections.
                                    Clicking it opens the raw-data drawer on the right.
   openRaw(title, data)          -> opens the drawer directly.
   sidebarExtras()               -> HTML injected near the bottom of the sidebar (the Advanced toggle).

   The drawer lives outside #root (appended to <body> once), so it survives re-renders.
   rawBtn stores its data in RAW under a key made from the title; the same title rendered twice in one
   render gets "-1", "-2" ... so siblings never share data, and the key stays the same across re-renders. */
"use strict";

const ADV_KEY = "evals-advanced", RAW_W_KEY = "evals-raw-width";
function isAdvanced() { return localStorage.getItem(ADV_KEY) === "1"; }

/* ---------- registry ---------- */
const RAW = new Map();          // key -> {title, data}
let rawBurst = null;            // per synchronous render: base key -> times seen
function rawHash(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); }
function rawKey(title) {
  const h = "r" + rawHash(String(title));
  if (!rawBurst) { rawBurst = new Map(); queueMicrotask(() => { rawBurst = null; }); }
  const n = rawBurst.get(h) || 0; rawBurst.set(h, n + 1);
  return n ? `${h}-${n}` : h;
}
function rawRemember(key, title, data) {
  RAW.delete(key); RAW.set(key, { title, data });
  if (RAW.size > 400) RAW.delete(RAW.keys().next().value);   // keep the newest 400
}

/* ---------- icons (local) ---------- */
const DI = {
  braces: '<path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1"/><path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  expand: '<path d="m7 15 5 5 5-5M7 9l5-5 5 5"/>', collapse: '<path d="m7 20 5-5 5 5M7 4l5 5 5-5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', chev: '<path d="m9 6 6 6-6 6"/>',
  up: '<path d="m6 15 6-6 6 6"/>', down: '<path d="m6 9 6 6 6-6"/>',
};
const dIco = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DI[n]}</svg>`;

/* ---------- public API ---------- */
function rawBtn(title, data, label = "Raw") {
  if (!isAdvanced()) return "";
  const key = rawKey(title);
  rawRemember(key, title, data);
  return `<button type="button" class="btn sm ghost rawbtn" data-act="open-raw" data-raw="${key}" aria-label="${esc(label)}: ${esc(title)}" title="Show the raw API data: ${esc(title)}">${dIco("braces")}${esc(label)}</button>`;
}
ACTIONS["open-raw"] = async (el, e) => {
  e?.preventDefault();
  const hit = RAW.get(el.dataset.raw);
  if (!hit) { toast("This data is no longer available. Reload the page."); return; }
  openRaw(hit.title, hit.data, el);
};

function sidebarExtras() {
  const on = isAdvanced();
  return `<button type="button" class="advtoggle" role="switch" aria-checked="${on}" data-act="toggle-advanced">
    <span class="grow"><span class="advtoggle-t">Advanced mode</span><span class="advtoggle-h">Show raw data from the API</span></span>
    <span class="advswitch" aria-hidden="true"><i></i></span></button>`;
}
ACTIONS["toggle-advanced"] = async () => {
  const on = !isAdvanced();
  localStorage.setItem(ADV_KEY, on ? "1" : "0");
  if (!on && D.open) closeRaw(false);
  render();
  document.querySelector('[data-act="toggle-advanced"]')?.focus();
  toast(on ? "Advanced mode on. Look for the Raw buttons to see the API data." : "Advanced mode off");
};
window.addEventListener("storage", (e) => { if (e.key === ADV_KEY && typeof S !== "undefined" && S) render(); });

/* ---------- drawer state ---------- */
const D = { el: null, open: false, title: "", sections: [], tab: 0, q: "", opener: null, openerKey: null, cur: -1 };
const CHUNK = 200, STR_MAX = 1200, EXPAND_BUDGET = 15000;

function isSections(d) {
  return Array.isArray(d) && d.length > 0 && d.every((x) => x && typeof x === "object" && !Array.isArray(x) && "title" in x && "data" in x && Object.keys(x).length <= 3);
}
function rawWidth() {
  const w = Number(localStorage.getItem(RAW_W_KEY)) || 520;
  return Math.round(Math.max(360, Math.min(w, window.innerWidth - 200)));
}
function setWidth(w, save) {
  w = Math.round(Math.max(360, Math.min(w, window.innerWidth - 200)));
  document.documentElement.style.setProperty("--rawd-w", w + "px");
  updatePush();
  if (save) localStorage.setItem(RAW_W_KEY, String(w));
}
// Push the app aside when there's room, so the button you clicked stays visible; overlay on narrow windows.
function updatePush() {
  const w = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--rawd-w")) || 520;
  document.body.classList.toggle("rawd-push", D.open && window.innerWidth - w >= 860 && !document.querySelector(".rs-panel"));
  document.body.classList.toggle("rawd-open", D.open);
}

function drawerEl() {
  if (D.el) return D.el;
  const el = document.createElement("aside");
  el.className = "rawd"; el.id = "rawd";
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "false"); el.setAttribute("aria-label", "Raw data");
  el.inert = true;
  el.innerHTML = `<div class="rawd-grip" role="separator" aria-orientation="vertical" aria-label="Resize the raw data panel" tabindex="0"></div>
    <header class="rawd-head">
      <div class="grow"><div class="rawd-eyebrow">${dIco("braces")}Raw data</div><h2 class="rawd-title" id="rawd-title"></h2><div class="rawd-meta" id="rawd-meta"></div></div>
      <div class="rawd-acts">
        <button type="button" class="btn sm ghost" data-d="copy-all" title="Copy all as JSON">${dIco("copy")}<span>Copy all</span></button>
        <button type="button" class="btn sm ghost" data-d="download" title="Download as a .json file">${dIco("download")}<span>Download .json</span></button>
        <button type="button" class="iconbtn" data-d="close" aria-label="Close raw data">${dIco("x")}</button>
      </div>
    </header>
    <div class="rawd-tabbar" id="rawd-tabbar"><div class="rawd-tabs" role="tablist" aria-label="Sections" id="rawd-tabs"></div>
      <button type="button" class="btn sm ghost" data-d="copy-sec">${dIco("copy")}<span>Copy section</span></button></div>
    <div class="rawd-tools">
      <div class="rawd-filter">${dIco("search")}<input type="text" id="rawd-q" placeholder="Filter keys and values" aria-label="Filter keys and values" autocomplete="off" spellcheck="false">
        <span class="rawd-count" id="rawd-count" aria-live="polite"></span>
        <span class="rawd-nav" id="rawd-nav" hidden><button type="button" class="iconbtn" data-d="prev" aria-label="Previous match">${dIco("up")}</button><button type="button" class="iconbtn" data-d="next" aria-label="Next match">${dIco("down")}</button></span></div>
      <button type="button" class="btn sm ghost" data-d="expand" title="Expand all">${dIco("expand")}<span>Expand all</span></button>
      <button type="button" class="btn sm ghost" data-d="collapse" title="Collapse all">${dIco("collapse")}<span>Collapse all</span></button>
    </div>
    <div class="rawd-body" id="rawd-body" role="tabpanel" tabindex="-1"></div>`;
  document.body.appendChild(el);
  D.el = el;
  setWidth(rawWidth(), false);

  el.addEventListener("click", onDrawerClick);
  const q = el.querySelector("#rawd-q");
  let t;
  q.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { D.q = q.value.trim(); renderTree(); }, 140); });
  q.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); clearTimeout(t); if (q.value.trim() !== D.q) { D.q = q.value.trim(); renderTree(); } jump(e.shiftKey ? -1 : 1); }
  });
  el.querySelector("#rawd-tabs").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const n = D.sections.length; selectTab((D.tab + (e.key === "ArrowRight" ? 1 : n - 1)) % n, true);
  });
  bindGrip(el.querySelector(".rawd-grip"));
  window.addEventListener("resize", () => { if (D.el) setWidth(parseFloat(document.documentElement.style.getPropertyValue("--rawd-w")) || rawWidth(), false); });
  return el;
}

function bindGrip(g) {
  g.addEventListener("pointerdown", (e) => {
    e.preventDefault(); g.setPointerCapture(e.pointerId); document.body.classList.add("rawd-resizing");
    const move = (ev) => setWidth(window.innerWidth - ev.clientX, false);
    const up = (ev) => { g.releasePointerCapture(ev.pointerId); g.removeEventListener("pointermove", move); g.removeEventListener("pointerup", up); g.removeEventListener("pointercancel", up);
      document.body.classList.remove("rawd-resizing"); setWidth(window.innerWidth - ev.clientX, true); };
    g.addEventListener("pointermove", move); g.addEventListener("pointerup", up); g.addEventListener("pointercancel", up);
  });
  g.addEventListener("dblclick", () => setWidth(520, true));
  g.addEventListener("keydown", (e) => {
    const w = D.el.getBoundingClientRect().width;
    if (e.key === "ArrowLeft") { e.preventDefault(); setWidth(w + 32, true); }
    if (e.key === "ArrowRight") { e.preventDefault(); setWidth(w - 32, true); }
  });
}

function openRaw(title, data, opener) {
  const el = drawerEl();
  const active = document.activeElement;
  if (!D.open) { D.opener = opener || (active && active !== document.body && !el.contains(active) ? active : null); D.openerKey = D.opener?.dataset?.raw || null; }
  else if (opener) { D.opener = opener; D.openerKey = opener.dataset.raw || null; }
  D.title = String(title ?? "Raw data");
  D.sections = (isSections(data) ? data : [{ title: D.title, data }]).map((s) => ({ title: String(s.title ?? ""), data: s.data, open: null, limits: new Map() }));
  D.tab = 0; D.cur = -1;
  el.querySelector("#rawd-title").textContent = D.title;
  el.setAttribute("aria-label", `Raw data: ${D.title}`);
  let size = 0; try { size = new Blob([JSON.stringify(data) ?? ""]).size; } catch {}
  el.querySelector("#rawd-meta").textContent = [fmtBytes(size), D.sections.length > 1 ? `${D.sections.length} sections` : ""].filter(Boolean).join(" · ");
  renderTabs();
  renderTree();
  D.open = true; el.inert = false; el.classList.add("open"); updatePush();
  requestAnimationFrame(() => el.querySelector("#rawd-q").focus({ preventScroll: true }));
}
function closeRaw(restoreFocus = true) {
  if (!D.el || !D.open) return;
  D.open = false; D.el.classList.remove("open"); D.el.inert = true; updatePush();
  if (!restoreFocus) return;
  let target = D.opener && D.opener.isConnected ? D.opener : null;
  if (!target && D.openerKey) target = document.querySelector(`[data-raw="${D.openerKey}"]`);
  target?.focus({ preventScroll: false });
}
// Capture on window so this runs before core's Escape handler for the sheet: only the drawer closes.
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && D.open && !e.isComposing) { e.stopPropagation(); e.preventDefault(); closeRaw(); }
}, true);

function renderTabs() {
  const box = D.el.querySelector("#rawd-tabs"), many = D.sections.length > 1;
  D.el.querySelector("#rawd-tabbar").hidden = !many;
  box.innerHTML = many ? D.sections.map((s, i) => `<button type="button" role="tab" id="rawd-tab-${i}" aria-selected="${i === D.tab}" tabindex="${i === D.tab ? 0 : -1}" data-d="tab" data-i="${i}">${esc(s.title || `Section ${i + 1}`)}</button>`).join("") : "";
  const body = D.el.querySelector("#rawd-body");
  if (many) body.setAttribute("aria-labelledby", `rawd-tab-${D.tab}`); else body.removeAttribute("aria-labelledby");
}
function selectTab(i, focus) {
  D.tab = i; D.cur = -1; renderTabs(); renderTree();
  if (focus) D.el.querySelector(`#rawd-tab-${i}`)?.focus();
}

/* ---------- clicks inside the drawer ---------- */
async function onDrawerClick(e) {
  const t = e.target.closest("[data-d],.jt-t,.jt-more,.jt-cp");
  if (!t || !D.el.contains(t)) return;
  const sec = D.sections[D.tab];
  if (t.classList.contains("jt-t")) return toggleNode(t.closest(".jt-n"), e.altKey);
  if (t.classList.contains("jt-more")) {
    const p = t.dataset.p;
    sec.limits.set(p, t.dataset.full ? Infinity : (sec.limits.get(p) || CHUNK) + CHUNK * 5);
    rerenderNode(D.el.querySelector(`.jt-n[data-p="${CSS.escape(p)}"]`) || t.closest(".jt-n"), p);
    if (D.q) countMatches();
    return;
  }
  if (t.classList.contains("jt-cp")) { const v = resolve(sec.data, t.dataset.p); return copyText(JSON.stringify(v, null, 2), t, "Copied"); }
  const d = t.dataset.d;
  if (d === "close") closeRaw();
  else if (d === "tab") selectTab(Number(t.dataset.i), false);
  else if (d === "copy-all") copyText(allJSON(), t);
  else if (d === "copy-sec") copyText(JSON.stringify(sec.data, null, 2), t);
  else if (d === "download") download();
  else if (d === "expand") expandAll();
  else if (d === "collapse") { sec.open = new Set([""]); sec.fopen = new Set(); renderTree(); }
  else if (d === "next") jump(1);
  else if (d === "prev") jump(-1);
}
function allJSON() {
  if (D.sections.length === 1) return JSON.stringify(D.sections[0].data, null, 2);
  const o = {}; D.sections.forEach((s, i) => { let k = s.title || `Section ${i + 1}`; while (k in o) k += " "; o[k] = s.data; });
  return JSON.stringify(o, null, 2);
}
async function copyText(text, btn, done = "Copied") {
  try { await navigator.clipboard.writeText(text); }
  catch { const ta = document.createElement("textarea"); ta.value = text; ta.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
  if (!btn) return;
  const span = btn.querySelector("span");
  if (span) { const old = span.textContent; span.textContent = done; btn.classList.add("done"); clearTimeout(btn._t); btn._t = setTimeout(() => { span.textContent = old; btn.classList.remove("done"); }, 1400); }
  else toast(done);
}
function download() {
  const slug = D.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "raw-data";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([allJSON()], { type: "application/json" }));
  a.download = `${slug}.json`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const fmtBytes = (n) => (!n ? "" : n < 1024 ? `${n} bytes` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/* ---------- JSON tree ---------- */
const isObj = (v) => v !== null && typeof v === "object";
const segEsc = (k) => String(k).replace(/~/g, "~0").replace(/\//g, "~1");
const childPath = (p, k) => `${p}/${segEsc(k)}`;
function resolve(root, p) {
  if (!p) return root;
  let v = root;
  for (const s of p.slice(1).split("/")) { if (!isObj(v)) return undefined; v = v[s.replace(/~1/g, "/").replace(/~0/g, "~")]; }
  return v;
}
function defaultOpen(data) {
  const s = new Set([""]);
  if (isObj(data)) for (const [k, v] of Object.entries(data)) if (isObj(v) && Object.keys(v).length <= 30) s.add(childPath("", k));
  return s;
}
const isOpen = (sec, p) => sec.open.has(p) || (D.q && sec.fopen?.has(p));

// Highlight q inside text (case-insensitive); returns escaped HTML.
function hl(text, cls) {
  const q = D.q;
  if (!q) return esc(text);
  const lo = text.toLowerCase(), ql = q.toLowerCase();
  let i = lo.indexOf(ql); if (i < 0) return esc(text);
  let out = "", last = 0;
  while (i >= 0) { out += esc(text.slice(last, i)) + `<mark class="jt-m">${esc(text.slice(i, i + q.length))}</mark>`; last = i + q.length; i = lo.indexOf(ql, last); }
  return out + esc(text.slice(last));
}
function primHTML(v, p) {
  if (v === null) return `<span class="jt-null">${hl("null")}</span>`;
  if (typeof v === "boolean") return `<span class="jt-bool">${hl(String(v))}</span>`;
  if (typeof v === "number") return `<span class="jt-num">${hl(String(v))}</span>`;
  if (v === undefined) return `<span class="jt-null">undefined</span>`;
  const s = String(v);
  const full = (D.q && s.toLowerCase().includes(D.q.toLowerCase())) || D.sections[D.tab].limits.get(p) === Infinity;
  if (s.length > STR_MAX && !full) return `<span class="jt-str">"${hl(s.slice(0, STR_MAX))}…"</span> <button type="button" class="jt-more" data-p="${esc(p)}" data-full="1">Show all ${s.length.toLocaleString()} characters</button>`;
  return `<span class="jt-str">"${hl(s)}"</span>`;
}
function preview(v) {
  const bits = [], ents = Array.isArray(v) ? v.map((x) => [null, x]) : Object.entries(v);
  for (const [k, x] of ents) {
    const val = isObj(x) ? (Array.isArray(x) ? `[${x.length}]` : `{${Object.keys(x).length}}`) : typeof x === "string" ? `"${x.length > 40 ? x.slice(0, 40) + "…" : x}"` : String(x);
    bits.push(k == null ? val : `${k}: ${val}`);
    if (bits.join(", ").length > 90 || bits.length >= 4) break;
  }
  const s = bits.join(", ");
  return s.length > 100 ? s.slice(0, 100) + "…" : s + (bits.length < ents.length ? ", …" : "");
}
// One node. kind: "root" | "obj" | "arr" (what the parent is).
function nodeHTML(key, kind, v, p, budget) {
  const keyHTML = kind === "root" ? "" : kind === "arr" ? `<span class="jt-i">${esc(key)}</span>` : `<span class="jt-k">${hl(String(key))}</span>`;
  if (!isObj(v)) return `<div class="jt-n jt-leaf" data-p="${esc(p)}">${keyHTML ? keyHTML + `<span class="jt-p">:</span> ` : ""}${primHTML(v, p)}</div>`;
  const sec = D.sections[D.tab], arr = Array.isArray(v), n = arr ? v.length : Object.keys(v).length;
  const open = n > 0 && isOpen(sec, p);
  const count = `<span class="jt-c">${arr ? `[${n}]` : `{${n}}`}</span>`;
  let kids = "";
  if (open) {
    const ents = arr ? v : Object.entries(v), lim = Math.max(sec.limits.get(p) || CHUNK, (D.q && sec.flimits?.get(p)) || 0);
    const parts = [];
    for (let i = 0; i < Math.min(ents.length, lim); i++) {
      if (budget && budget.n-- <= 0) break;
      parts.push(arr ? nodeHTML(i, "arr", v[i], childPath(p, i), budget) : nodeHTML(ents[i][0], "obj", ents[i][1], childPath(p, ents[i][0]), budget));
    }
    if (ents.length > lim) parts.push(`<div class="jt-n"><button type="button" class="jt-more" data-p="${esc(p)}">Show ${Math.min(CHUNK * 5, ents.length - lim).toLocaleString()} more of ${(ents.length - lim).toLocaleString()}</button></div>`);
    kids = `<div class="jt-kids" role="group">${parts.join("")}</div>`;
  }
  return `<div class="jt-n" data-p="${esc(p)}"><div class="jt-row">${n ? `<button type="button" class="jt-t" aria-expanded="${open}">${dIco("chev")}${keyHTML}${count}</button>` : `<span class="jt-t jt-empty">${keyHTML}${count}</span>`}${!open && n ? `<span class="jt-pre">${esc(preview(v))}</span>` : ""}<button type="button" class="jt-cp" data-p="${esc(p)}" aria-label="Copy this ${arr ? "list" : "object"}" title="Copy as JSON">${dIco("copy")}</button></div>${kids}</div>`;
}
function rerenderNode(node, p) {
  const sec = D.sections[D.tab];
  if (!p) { renderTree(); return; }
  const segs = p.slice(1).split("/"), parentP = segs.length > 1 ? p.slice(0, p.lastIndexOf("/")) : "";
  const parent = resolve(sec.data, parentP), key = segs[segs.length - 1].replace(/~1/g, "/").replace(/~0/g, "~");
  const tmp = document.createElement("div");
  tmp.innerHTML = nodeHTML(Array.isArray(parent) ? Number(key) : key, Array.isArray(parent) ? "arr" : "obj", resolve(sec.data, p), p, { n: EXPAND_BUDGET });
  const fresh = tmp.firstElementChild;
  node.replaceWith(fresh);
  return fresh;
}
function toggleNode(node, deep) {
  const sec = D.sections[D.tab], p = node.dataset.p;
  if (isOpen(sec, p) && !deep) { sec.open.delete(p); sec.fopen?.delete(p); }
  else if (deep) { const n = openAll(resolve(sec.data, p), p, sec.open); if (n <= 0) toast("That's a lot of data: some parts stay folded."); }
  else sec.open.add(p);
  const fresh = rerenderNode(node, p);
  (fresh || D.el.querySelector(`.jt-n[data-p="${CSS.escape(p)}"]`))?.querySelector(".jt-t")?.focus({ preventScroll: true });
  if (D.q) countMatches();
}
function openAll(v, p, set) {
  let budget = EXPAND_BUDGET;
  (function walk(x, path) {
    if (!isObj(x) || budget <= 0) return;
    set.add(path); budget--;
    if (Array.isArray(x)) { for (let i = 0; i < Math.min(x.length, CHUNK); i++) walk(x[i], childPath(path, i)); }
    else for (const [k, y] of Object.entries(x)) walk(y, childPath(path, k));
  })(v, p);
  return budget;
}
function expandAll() {
  const sec = D.sections[D.tab];
  const left = openAll(sec.data, "", sec.open);
  renderTree();
  if (left <= 0) toast("That's a lot of data: some parts stay folded.");
}

// Filter: find matching keys/values, open their ancestors, and show "n matches".
function search(sec) {
  sec.fopen = new Set(); sec.flimits = new Map();
  const q = D.q.toLowerCase(); let hits = 0;
  (function walk(v, p) {
    let found = false;
    const ents = Array.isArray(v) ? v.map((x, i) => [i, x]) : Object.entries(v);
    for (const [k, x] of ents) {
      const cp = childPath(p, k);
      let here = !Array.isArray(v) && String(k).toLowerCase().includes(q);
      if (here) hits++;
      if (isObj(x)) { if (walk(x, cp)) { sec.fopen.add(cp); here = true; } }
      else if (String(x).toLowerCase().includes(q)) { hits++; here = true; }
      if (here) { found = true; if (Array.isArray(v) && k >= CHUNK) sec.flimits.set(p, Math.max(sec.flimits.get(p) || 0, k + 1)); }
    }
    return found;
  })(isObj(sec.data) ? sec.data : [sec.data], "");
  if (isObj(sec.data)) sec.fopen.add("");
  return hits;
}
function renderTree() {
  if (!D.el) return;
  const sec = D.sections[D.tab], body = D.el.querySelector("#rawd-body");
  if (!sec) { body.innerHTML = ""; return; }
  if (!sec.open) sec.open = defaultOpen(sec.data);
  if (D.q) search(sec);
  const t0 = performance.now();
  body.innerHTML = sec.data === undefined ? `<p class="rawd-empty">Nothing to show yet.</p>` : `<div class="jt">${nodeHTML("", "root", sec.data, "", { n: EXPAND_BUDGET })}</div>`;
  D.cur = -1;
  countMatches();
  D.lastRenderMs = performance.now() - t0;
}
function countMatches() {
  const marks = D.el.querySelectorAll("mark.jt-m"), c = D.el.querySelector("#rawd-count"), nav = D.el.querySelector("#rawd-nav");
  if (!D.q) { c.textContent = ""; nav.hidden = true; return; }
  c.textContent = marks.length ? `${marks.length.toLocaleString()} match${marks.length === 1 ? "" : "es"}` : "No matches";
  nav.hidden = marks.length < 1;
}
function jump(dir) {
  const marks = [...D.el.querySelectorAll("mark.jt-m")];
  if (!marks.length) return;
  marks[D.cur]?.classList.remove("cur");
  D.cur = (D.cur + dir + marks.length) % marks.length;
  const m = marks[D.cur]; m.classList.add("cur"); m.scrollIntoView({ block: "center" });
  D.el.querySelector("#rawd-count").textContent = `${D.cur + 1} of ${marks.length.toLocaleString()}`;
}
