"use strict";
/* ======================= connection ======================= */
const url = new URL(location.href);
if (url.searchParams.get("k")) { sessionStorage.setItem("evals-key", url.searchParams.get("k")); url.searchParams.delete("k"); history.replaceState(null, "", url.pathname + url.hash); }
const KEY = sessionStorage.getItem("evals-key") || "";
async function api(method, path, body) {
  const r = await fetch(path, { method, headers: { "X-Session": KEY, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || `Request failed (${r.status})`); e.data = data; throw e; }
  return data;
}

let S = null;               // server state
const ui = { picked: null, run: { open: false }, testView: {}, tab: "conversation", nextPoll: {} };
let catalog = null;
// Screens register click handlers here: ACTIONS["my-act"] = async (el, event) => {...}; then use data-act="my-act".
const ACTIONS = {};

/* ======================= small utils ======================= */
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ts = (iso) => (iso ? new Date(iso).getTime() : NaN);
function when(iso) {
  if (!iso) return "";
  const d = new Date(iso), s = (Date.now() - d) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "");
function dur(sec) {
  if (sec == null || isNaN(sec)) return "—";
  if (sec < 60) return `${Math.max(1, Math.round(sec))} s`;
  if (sec < 3600) return `${Math.floor(sec / 60)} min${sec % 60 >= 1 && sec < 600 ? ` ${Math.round(sec % 60)} s` : ""}`;
  return `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min`;
}
const pct = (x) => (x == null || isNaN(x) ? "—" : `${Math.round(x * 100)}%`);
const mean = (xs) => { const v = xs.filter((x) => typeof x === "number" && !isNaN(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
function toolName(id) {
  let s = String(id || "").replace(/_[0-9a-f]{6}$/i, "").replace(/^[a-z0-9]+_(?=[A-Z])/, "").replace(/_/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : String(id);
}
const humanize = (s) => { s = String(s || "").replace(/_/g, " ").trim(); return s ? s[0].toUpperCase() + s.slice(1) : ""; };
function toast(msg) { const t = document.getElementById("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 4000); }

const I = {
  home: '<path d="M3 10.5 12 4l9 6.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  tests: '<path d="M9 4h6M10 4v6l-5 8.5A1.7 1.7 0 0 0 6.5 21h11a1.7 1.7 0 0 0 1.5-2.5L14 10V4"/><path d="M7.5 15h9"/>',
  runs: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  setup: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  play: '<path d="M7 5v14l11-7z"/>', plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
  chev: '<path d="m9 6 6 6-6 6"/>', alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>', refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>', trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  compare: '<path d="M8 3v18M16 3v18M3 8h5M16 16h5"/>', edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>', dash: '<path d="M6 12h12"/>',
};
const ico = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n]}</svg>`;

/* ======================= domain helpers ======================= */
const allTests = () => (S?.files || []).flatMap((f) => f.tasks.map((t) => ({ ...t, file: f.name })));
function testTitle(t) {
  const u = t?.user_agent?.user_turns?.[0]?.utterance;
  if (u) return u;
  const p = (t?.user_agent?.user_agent_prompt || "").split("\n").map((s) => s.trim()).filter(Boolean);
  return p[1] || p[0] || t?.goal_id || "Untitled task";
}
function testWho(t) {
  const p = (t?.user_agent?.user_agent_prompt || "").split("\n")[0].trim();
  return p.replace(/^You are\s+/i, "").replace(/\.$/, "");
}
function passIf(t) {
  const out = [];
  for (const g of t?.graders || []) {
    if (g.type === "llm_as_judge") (g.high_level_behavior || "").split("\n").map((l) => l.replace(/^\s*-\s*/, "").trim()).filter(Boolean).forEach((l) => out.push(l));
    else if (g.type === "tool_sequence") out.push(`Uses ${(g.expected_sequence || []).map(toolName).join(", ")}`);
    else if (g.type === "deterministic") out.push(g.desc || `Data check "${humanize(g.name)}" returns ${g.expected_value}`);
  }
  return out;
}
const isLive = (r) => { const s = r.status?.lifecycle?.status; return s === "EVAL_RUN_STATUS_QUEUED" || s === "EVAL_RUN_STATUS_RUNNING" || (s === "EVAL_RUN_STATUS_COMPLETED" && !r.report); };
function verdict(t) {
  if (t.status && t.status !== "TASK_STATUS_COMPLETED") return "error";
  const g = t.graders || [];
  if (!g.length) return "none";
  if (g.every((x) => x.status === "GRADER_STATUS_PASSED")) return "pass";
  return "fail";
}
const score = (t) => mean((t.graders || []).map((g) => g.score));
function runSummary(r) {
  const tasks = r.report?.tasks || [];
  const v = tasks.map(verdict);
  return { total: r.report?.summary?.tasks?.total ?? tasks.length ?? r.status?.metadata?.tasks?.accepted, passed: v.filter((x) => x === "pass").length,
    failed: v.filter((x) => x !== "pass").length, score: mean(tasks.map(score)), latency: mean(tasks.map((t) => t.metrics?.latency_seconds)) };
}
const runTitle = (r) => r.status?.metadata?.title || "Untitled run";
const findRun = (id) => S?.runs.find((r) => r.id === id);
const runTest = (r, goal) => r.inputs?.tasks?.[goal] || allTests().find((t) => t.goal_id === goal);

function mergeCalls(calls) {
  const m = new Map();
  for (const c of calls || []) { const k = c.call_id || Math.random(); if (!m.has(k)) m.set(k, []); m.get(k).push(c); }
  return [...m.values()].map((g) => {
    const last = g.find((c) => c.status === "TOOL_CALL_STATUS_COMPLETED") || g[g.length - 1], a = last.arguments || {};
    return { tool: last.tool || g[0].tool || {}, status: last.status, args: a.action_arguments ?? a, output: last.output ?? last.error,
      ms: last.completed_at && g[0].requested_at ? ts(last.completed_at) - ts(g[0].requested_at) : null };
  });
}
const ERR = /\b[A-Z0-9_]*(UNAVAILABLE|ERROR|FAILED|FAILURE|DENIED|UNAUTHORI[SZ]ED|FORBIDDEN|NOT_FOUND|TIMEOUT|TIMED_OUT|INVALID)[A-Z0-9_]*\b/;
function callError(c) {
  if (c.status && !/COMPLETED|IN_PROGRESS/.test(c.status)) return humanize(c.status.replace(/^TOOL_CALL_STATUS_/, "").toLowerCase());
  let hit = null;
  (function walk(v, path) {
    if (hit || v == null) return;
    if (typeof v === "string") { const m = v.match(ERR); if (m && /status|error|code|result/i.test(path)) hit = m[0]; return; }
    if (typeof v === "object") for (const [k, x] of Object.entries(v)) { if (/^errors?$/i.test(k) && x && (typeof x !== "object" || Object.keys(x).length)) { hit = "an error"; return; } walk(x, path + "." + k); }
  })(c.output, "");
  return hit;
}
const unmapped = (r) => (r.status?.warnings || []).filter((w) => /UNMAPPED_CONNECTOR/.test(w.code || ""));
const connectorOf = (w) => (String(w.message || "").match(/`([^`]+)`/) || [])[1];

function splitReply(text) {
  const prog = [], rest = [];
  for (const l of String(text || "").split("\n")) { const m = l.match(/^\s*[✓✔]?\s*Running\s+(\S+)\s*$/); if (m) prog.push(m[1]); else rest.push(l); }
  return { prog, text: rest.join("\n").trim() };
}
function inlineMd(t) {
  return esc(t).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, a, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${a}</a>`);
}
function md(src) {
  const L = String(src || "").split("\n"), out = [], cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  for (let i = 0; i < L.length;) {
    const l = L[i];
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|?\s*:?-{2,}/.test(L[i + 1] || "")) {
      const h = cells(l); i += 2; const b = [];
      while (i < L.length && /^\s*\|.*\|\s*$/.test(L[i])) b.push(cells(L[i++]));
      out.push(`<div class="mdtable"><table><thead><tr>${h.map((x) => `<th>${inlineMd(x)}</th>`).join("")}</tr></thead><tbody>${b.map((r) => `<tr>${r.map((x) => `<td>${inlineMd(x)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const ol = /^\s*\d+\./.test(l), it = [];
      while (i < L.length && /^\s*([-*]|\d+\.)\s+/.test(L[i])) it.push(L[i++].replace(/^\s*([-*]|\d+\.)\s+/, ""));
      out.push(`<${ol ? "ol" : "ul"}>${it.map((x) => `<li>${inlineMd(x)}</li>`).join("")}</${ol ? "ol" : "ul"}>`); continue;
    }
    if (!l.trim()) { i++; continue; }
    const p = []; while (i < L.length && L[i].trim() && !/^\s*\|/.test(L[i]) && !/^\s*([-*]|\d+\.)\s+/.test(L[i])) p.push(inlineMd(L[i++].replace(/^#+\s*/, "")));
    out.push(`<p>${p.join("<br>")}</p>`);
  }
  return out.join("");
}

/* Plain-language fixes for dry-run issues */
function issueFix(i) {
  const p = i.path || "";
  const map = {
    ISSUE_CODE_MISSING_REQUIRED_FIELD: p.startsWith("import_data") ? "Every task needs some seed data. Open the task, then Advanced → Seed data, and add at least one record."
      : p.startsWith("connector_map") ? "A system in Setup is missing its address. For an existing system, fill in its original address (for example https://yourinstance.service-now.com)."
      : `Something required is missing: ${p || "see the message"}.`,
    ISSUE_CODE_MALFORMED_YAML: "The file can't be read. Open it with Advanced → Edit as YAML and fix the formatting near the line shown.",
    ISSUE_CODE_UNKNOWN_FIELD: `"${p}" isn't something the Eval API understands. Remove it, or check the spelling.`,
    ISSUE_CODE_REQUESTOR_NOT_EVAL_USER: "In Setup, \"Runs as\" must be the same person your credential belongs to.",
    ISSUE_CODE_UNMAPPED_CONNECTOR: "Add this system in Setup and choose Simulated or Existing system.",
    ISSUE_CODE_CONNECTOR_UNRESOLVABLE: "Setup lists a system this agent doesn't use. Check its name in Setup.",
    ISSUE_CODE_CONNECTOR_MODE_INVALID: "Choose Simulated or Existing system for this system in Setup.",
    ISSUE_CODE_NO_MOCK_AVAILABLE: "There's no simulator for this system. Use Existing system, or pick a different simulator.",
    ISSUE_CODE_AS_IS_CONNECTOR_NOT_ALLOWED: "Your org doesn't allow existing systems in evals. Switch this system to Simulated.",
    ISSUE_CODE_UNSUPPORTED_PLATFORM: "This agent needs a different platform. Agents with MCP connectors need Hera.",
    ISSUE_CODE_UNPREFIXED_JUDGE_ASSERTION: "Either every \"good answer\" line starts with a category (like \"Tone:\") or none do.",
    ISSUE_CODE_FILE_TOO_LARGE: "This file is too big. Split the tasks into smaller files.",
  };
  return map[i.code] || "See the message for details.";
}

/* ======================= routing + render ======================= */
const route = () => location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
function go(h) { location.hash = h; }
window.addEventListener("hashchange", render);

function render() {
  const root = document.getElementById("root");
  if (!KEY) { root.innerHTML = gate("Open this app from the link the helper printed.", "Run <code>uv run server.py --workspace …</code> and use the link it shows. The link carries a one-time key, so other websites can't use your credential."); return; }
  if (!S) { root.innerHTML = `<div class="gate"><div class="row"><span class="spinner"></span><span class="muted">Loading your workspace…</span></div></div>`; return; }
  let [view = "home", a, b] = route();
  if (!view) view = "home";
  const keep = {}; document.querySelectorAll("[data-keep-scroll]").forEach((n) => { keep[n.dataset.keepScroll] = n.scrollTop; });
  root.innerHTML = `<div class="shell">${sidebar(view)}<main class="main" id="main">${
    view === "tests" ? pageTests() : view === "runs" && a ? pageRun(a, b) : view === "runs" ? pageRuns() : view === "compare" ? pageCompare(a, b) : view === "setup" ? pageSetup()
      : view === "overview" ? pageOverview() : view === "allruns" ? pageAllRuns() : view === "connections" ? pageConnections() : pageHome()
  }</main></div>`;
  document.querySelectorAll("[data-keep-scroll]").forEach((n) => { if (keep[n.dataset.keepScroll] != null) n.scrollTop = keep[n.dataset.keepScroll]; });
  if (typeof afterRender === "function") afterRender(view, a, b);
  bindPage();
}
// Shared top bar for full-width pages. crumbs: [{label, href?}], right: HTML for actions on the right.
function topbar(crumbs, right = "") {
  return `<header class="topbar"><nav class="crumbs" aria-label="Breadcrumb">${crumbs.map((c, i) => (i ? `<span class="sep">/</span>` : "") + (c.href ? `<a href="${esc(c.href)}">${esc(c.label)}</a>` : `<span aria-current="page">${esc(c.label)}</span>`)).join("")}</nav><div class="actions">${right}</div></header>`;
}
function gate(title, text) { return `<div class="gate"><div style="max-width:440px"><h1>${title}</h1><p class="lede">${text}</p></div></div>`; }

function sidebar(view) {
  const live = S.runs.filter(isLive), inSuite = SUITE_VIEWS.has(view);
  const nav = (id, label, icon, count, cls = "") => `<a class="${cls}" href="#/${id}" ${view === id || (id === "runs" && view === "compare") ? 'aria-current="page"' : ""}>${ico(icon)}<span>${label}</span>${count != null ? `<span class="count">${count}</span>` : ""}</a>`;
  const bad = orgs().filter((c) => !c.ok);
  const top = multiOrg() ? `${orgs().length} orgs` : orgs()[0]?.id || "No org yet";
  const since = (r) => ts(r.status.lifecycle.started_at || r.status.lifecycle.created_at);
  const suites = (S.suites || []).map((x) => {
    const on = x.id === S.suite?.id && inSuite, flag = x.last && x.last.passed == null && x.last.status === "EVAL_RUN_STATUS_FAILED";
    return `<button class="suite-link" data-act="open-suite" data-suite="${esc(x.id)}" ${on ? 'aria-current="true"' : ""}><span class="grow clamp1">${esc(x.name)}</span>${x.toReview ? `<span class="count warn-t" title="${x.toReview} to review">${x.toReview}</span>` : flag ? `<span class="dot bad" title="The last run didn't start"></span>` : ""}</button>
      ${on ? `<div class="subnav">${nav("overview", "Overview", "home")}${nav("tests", "Tasks", "tests", allTests().length)}${nav("runs", "Runs", "runs", S.runs.length)}${nav("setup", "Setup", "setup")}</div>` : ""}`;
  }).join("");
  return `<nav class="side" aria-label="Main">
    <a class="agentbox" href="#/connections" title="Connections"><div class="mark" aria-hidden="true">${ico("tests")}</div><div class="grow">
      <div class="name">Evals</div>
      <div class="org"><span class="dot ${bad.length ? "bad" : "ok"}"></span>${esc(top)}${bad.length ? ` · ${bad.length} needs attention` : ""}</div></div></a>
    <div class="nav">${nav("home", "Home", "home", null)}${nav("allruns", "All runs", "runs", (S.allRuns || []).length)}</div>
    <div class="nav-h"><span class="grow">Suites</span><button class="iconbtn sm" data-act="new-suite" aria-label="New suite" title="New suite">${ico("plus")}</button></div>
    <div class="nav suites">${suites}</div>
    <div class="spacer"></div>
    ${live.map((r) => { const p = progress(r); return `<div class="livecard" data-href="#/runs/${r.id}" role="link" tabindex="0" aria-label="Running now: ${esc(runTitle(r))}"><div class="t"><span class="dot live"></span>Running now</div><div class="s clamp1" style="color:var(--text);font-weight:500">${esc(runTitle(r))}</div><div class="bar"><i style="width:${Math.max(8, Math.min(100, ((p.step + .5) / STEPS.length) * 100))}%"></i></div><div class="s row" style="gap:6px"><span class="grow clamp1">${esc(p.label)}</span><span data-tick="elapsed" data-since="${since(r)}">${dur((Date.now() - since(r)) / 1000)}</span></div></div>`; }).join("")}
    <div class="side-foot">${typeof sidebarExtras === "function" ? sidebarExtras() : ""}
      ${nav("connections", "Connections", "setup", bad.length ? "!" : null, bad.length ? "attn" : "")}</div>
  </nav>`;
}


// SERVICENOW_UNAVAILABLE -> "servicenow unavailable"; known codes get a sentence.
function plainCode(code) {
  const c = String(code || "");
  if (/UNAVAILABLE|TIMEOUT|TIMED_OUT/.test(c)) return "the system couldn't be reached";
  if (/UNAUTHORI[SZ]ED|FORBIDDEN|DENIED/.test(c)) return "the system refused access";
  if (/NOT_FOUND/.test(c)) return "the record wasn't found";
  return humanize(c.toLowerCase()).toLowerCase();
}
function failReason(r, t) {
  if (t.error) return `Didn't finish: ${humanize((t.error.code || "").replace(/^TASK_ERROR_CODE_/, "").toLowerCase())}`;
  const calls = (t.conversation?.turns || []).flatMap((tu) => mergeCalls(tu.trajectory?.tool_calls));
  const bad = calls.find(callError);
  if (bad) return `${toolName(bad.tool.id || bad.tool.name)} failed: ${plainCode(callError(bad))}${unmapped(r).length ? ". A system was missing from Setup" : ""}`;
  const a = (t.graders || []).flatMap((g) => (g.judge?.assertions || []).filter((x) => !x.passed))[0];
  return a ? `Missed: ${a.text}` : "A check failed";
}
function lastResult(goal) {
  for (const r of S.runs) { const t = r.report?.tasks?.find((x) => x.task_id === goal); if (t) return verdict(t); }
  return null;
}
const resultIco = (v) => v === "pass" ? `<span class="result-ico ok" title="Passed last time">${ico("check")}</span>` : v ? `<span class="result-ico bad" title="Failed last time">${ico("x")}</span>` : `<span class="result-ico none" title="Not run yet">${ico("dash")}</span>`;

/* ---------- Live progress ---------- */
const STEPS = ["Waiting to start", "Preparing", "Talking to your agent", "Grading", "Cleaning up"];
function progress(r) {
  const lc = r.status?.lifecycle || {}, st = lc.status, ph = lc.phase || "";
  if (st === "EVAL_RUN_STATUS_QUEUED") return { step: 0, label: lc.queue_reason === "QUEUE_REASON_SUBMITTER_LIMIT" ? "Waiting for your other run to finish" : lc.queue_reason === "QUEUE_REASON_SYSTEM_LIMIT" ? "Waiting: the service is busy" : "Waiting to start" };
  if (st === "EVAL_RUN_STATUS_RUNNING") {
    if (/CLEANING/.test(ph)) return { step: 4, label: "Cleaning up" };
    if (/RUNNING_TASKS/.test(ph)) return { step: 2, label: "Talking to your agent" };
    return { step: 1, label: "Preparing a safe copy of your agent" };
  }
  if (st === "EVAL_RUN_STATUS_COMPLETED" && !r.report) return { step: 3, label: "Grading the conversations" };
  if (st === "EVAL_RUN_STATUS_FAILED") return { step: -1, label: "Failed" };
  if (st === "EVAL_RUN_STATUS_CANCELED") return { step: -1, label: "Canceled" };
  return { step: 5, label: "Finished" };
}
function liveCard(r, inPage = false) {
  const p = progress(r), lc = r.status.lifecycle, since = ts(lc.started_at || lc.created_at);
  const next = ui.nextPoll[r.id] ? Math.max(0, Math.round((ui.nextPoll[r.id] - Date.now()) / 1000)) : null;
  const warn = unmapped(r);
  return `<div class="card pad" style="margin-bottom:16px;display:grid;gap:12px">
    <div class="row"><span class="dot live"></span><b class="grow">${inPage ? esc(p.label) : esc(runTitle(r))}</b>
      <span class="xs muted">Running for <span data-tick="elapsed" data-since="${since}">${dur((Date.now() - since) / 1000)}</span></span>
      ${inPage ? "" : `<button class="btn sm" data-href="#/runs/${r.id}">Open</button>`}</div>
    <div class="steps">${STEPS.map((s, i) => `<div class="st ${i < p.step ? "done" : i === p.step ? "now" : ""}"><i></i>${s}</div>`).join("")}</div>
    <div class="xs muted">${p.step <= 1 ? "Preparing usually takes about 15 minutes: Moveworks copies your agent so the real one is never changed. " : ""}Updates on its own${next != null ? ` · next check in <span data-tick="next" data-at="${ui.nextPoll[r.id]}">${next}</span> s` : ""}.</div>
    ${warn.map((w) => `<div class="alert warn">${ico("alert")}<div class="grow"><b>${esc(connectorOf(w) || "A system")} isn't in your Setup</b><span class="small">Its calls will fail in this run, so tasks that need it will probably fail. Add it to Setup for next time.</span></div><button class="btn sm" data-href="#/setup">Open Setup</button></div>`).join("")}
  </div>`;
}


/* ======================= sheet: run flow ======================= */
const sheet = document.getElementById("sheet"), scrim = document.getElementById("scrim");
function openSheet(html, after) { sheet.innerHTML = html; sheet.classList.add("open"); scrim.classList.add("open"); after && after(); setTimeout(() => sheet.querySelector("[autofocus],input,textarea,button")?.focus(), 60); }
function closeSheet() { sheet.classList.remove("open"); scrim.classList.remove("open"); ui.run.open = false; ui.editing = null; }
scrim.onclick = closeSheet;
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.defaultPrevented && sheet.classList.contains("open")) { e.preventDefault(); closeSheet(); } });

function openRun(goals) {
  const tests = allTests();
  ui.run = { open: true, picked: new Set(goals || tests.map((t) => t.goal_id)), check: null, checking: false, confirmed: false, starting: false };
  renderRunSheet();
  runCheck();
}
function renderRunSheet() {
  const R = ui.run, tests = allTests(), c = R.check;
  const real = (S.config?.connector_map || []).filter((x) => x.mode === "as_is");
  const warns = c?.ok ? c.body.warnings || [] : [];
  const needsConfirm = warns.some((w) => /AS_IS/.test(w.code));
  const canStart = c?.ok && !R.checking && (!needsConfirm || R.confirmed) && R.picked.size && !R.starting;
  let checkHtml;
  if (R.checking) checkHtml = `<div class="row"><span class="spinner"></span><span>Dry run: checking your tasks and setup… This takes a few seconds and runs no conversations.</span></div>`;
  else if (!c) checkHtml = "";
  else if (c.error) checkHtml = `<div class="alert bad">${ico("alert")}<div class="grow"><b>The dry run couldn't finish</b><span class="small">${esc(c.error)}</span></div></div>`;
  else if (!c.ok) {
    const items = (c.issues || []).filter((i) => i.code);
    checkHtml = `<div class="alert bad">${ico("alert")}<div class="grow"><b>${items.length || "Some"} thing${items.length === 1 ? "" : "s"} to fix first</b><span class="small">Nothing ran. Fix these, then do the dry run again.</span></div></div>
      ${items.map((i) => { const t = allTests().filter((x) => x.file === i.file)[Number(i.task)]; return `<div class="issue"><b>${esc(t ? testTitle(t) : i.file || "Setup")}</b><span class="small">${esc(issueFix(i))}</span>
        <span class="xs muted" ${i.path ? `title="${esc(i.path)}"` : ""}>${esc(i.file || "")}${i.line ? `, line ${i.line}` : ""}</span>${t ? `<button class="link xs" style="justify-self:start" data-act="edit-test" data-file="${esc(t.file)}" data-goal="${esc(t.goal_id)}">Open this task</button>` : i.path?.startsWith("connector_map") ? `<button class="link xs" style="justify-self:start" data-href="#/setup">Open Setup</button>` : ""}</div>`; }).join("")}`;
  } else {
    const n = c.body.metadata?.tasks?.accepted ?? R.picked.size;
    checkHtml = `<div class="alert ok">${ico("check")}<div class="grow"><b>${n} task${n === 1 ? "" : "s"} ready to run</b><span class="small">Your setup and tasks look right.</span></div></div>
      ${needsConfirm ? `<label class="confirm"><input type="checkbox" id="confirm-real" ${R.confirmed ? "checked" : ""}><span class="small"><b>I understand ${real.length} existing system${real.length === 1 ? "" : "s"} will be used.</b> Conversations can read and change real records in ${esc(real.map((x) => (x.original_URL || x.name).replace(/^https?:\/\//, "")).join(", "))}.</span></label>` : ""}
      ${warns.some((w) => /OTHER/.test(w.code)) ? `<div class="xs muted">Built-in actions like ticket updates, password resets and handoffs always act for real in your org.</div>` : ""}`;
  }
  openSheet(`<header><div class="grow"><h2 id="sheet-title">Run tasks</h2><p class="lede small">Moveworks runs each task as a conversation with a safe copy of your agent. It usually takes 15 to 40 minutes.</p></div><button class="iconbtn" data-act="close" aria-label="Close">${ico("x")}</button></header>
    <div class="body">
      <div class="field"><div class="label">Which tasks</div><div class="pick">${tests.map((t) => { const n = passIf(t).length, who = testWho(t); return `<label><input type="checkbox" data-pick="${esc(t.goal_id)}" ${R.picked.has(t.goal_id) ? "checked" : ""}><span class="grow"><span class="pt">${esc(testTitle(t))}</span><span class="xs muted">${who ? `${esc(who)} · ` : ""}${n} check${n === 1 ? "" : "s"}</span></span></label>`; }).join("")}</div></div>
      <div class="field"><div class="row"><div class="label grow">Dry run</div><button class="btn sm ghost" data-act="recheck" ${R.checking ? "disabled" : ""}>${ico("refresh")}Dry run again</button></div>${checkHtml}</div>
    </div>
    <footer><span class="xs muted grow">${R.picked.size} of ${tests.length} selected</span><button class="btn ghost" data-act="close">Not now</button><button class="btn primary" data-act="start" ${canStart ? "" : "disabled"}>${R.starting ? `<span class="spinner"></span>Starting…` : `${ico("play")}Start run`}</button></footer>`);
}
async function runCheck() {
  const R = ui.run; R.checking = true; R.check = null; R.confirmed = false; renderRunSheet();
  try { R.check = await api("POST", "/api/check", { goal_ids: [...R.picked] }); } catch (e) { R.check = { error: e.data?.body?.error?.message || e.message }; }
  R.checking = false; if (ui.run.open) renderRunSheet();
}
async function startRun() {
  const R = ui.run; R.starting = true; renderRunSheet();
  try {
    const res = await api("POST", "/api/runs", { goal_ids: [...R.picked], confirmed: true });
    closeSheet(); toast("Run started. This page updates on its own.");
    await refreshState(); go(`#/runs/${res.body.metadata.id}`);
  } catch (e) { R.starting = false; R.check = { error: e.message }; renderRunSheet(); }
}

/* ======================= sheet: test editor ======================= */
function openEditor(file, goal) {
  const t = goal ? allTests().find((x) => x.file === file && x.goal_id === goal) : null;
  const files = S.files.map((f) => f.name);
  const req = S.config?.requestor || {};
  const blank = { goal_id: `T-${String(allTests().length + 1).padStart(3, "0")}`,
    import_data: { collections: { employees: [{ id: "EMP-001", firstName: (req.name || "").split(" ")[0] || "", lastName: (req.name || "").split(" ").slice(1).join(" "), email: req.email || "" }] } },
    user_agent: { user_agent_prompt: S.suite?.defaults?.person ? `${S.suite.defaults.person.trim()}\n` : `You are ${req.name || "an employee"}${req.email ? ` (${req.email})` : ""}.\n`, user_turns: [{ utterance: "" }] },
    graders: [{ name: "good_answer", type: "llm_as_judge", high_level_behavior: "- " }],
    ...(S.suite?.defaults?.date ? { frozen_time: `${S.suite.defaults.date}T09:00:00Z` } : {}) };
  const d = JSON.parse(JSON.stringify(t || blank)); delete d.file; delete d.index; delete d.drafted;
  const judge = d.graders.find((g) => g.type === "llm_as_judge");
  const lines = judge ? judge.high_level_behavior.split("\n").map((l) => l.replace(/^\s*-\s?/, "")).filter((l, i, a) => l.trim() || a.length === 1) : [""];
  const otherGraders = d.graders.filter((g) => g !== judge);
  ui.editing = { file: file || files[0] || "my-tests.yaml", goal, raw: S.files.find((f) => f.name === file)?.raw, judgeName: judge?.name || "good_answer" };
  const rest = { ...d }; delete rest.goal_id; delete rest.user_agent; delete rest.graders; delete rest.import_data;
  openSheet(`<header><div class="grow"><h2 id="sheet-title">${t ? "Edit task" : "New task"}</h2><p class="lede small">Describe a conversation in plain words. You don't need to know YAML.</p></div><button class="iconbtn" data-act="close" aria-label="Close">${ico("x")}</button></header>
    <form class="body" id="ed" autocomplete="off">
      <div id="ed-changed"></div>
      <div class="field"><label for="ed-prompt">Who is asking, and what do they want?</label><div class="help">Write it as instructions to the simulated person: their name, role, time zone, and goal.</div>
        <textarea class="input" id="ed-prompt" rows="4">${esc(d.user_agent?.user_agent_prompt || "")}</textarea></div>
      <div class="field"><div class="label">What do they say?</div><div class="help">The exact messages they send, in order. Leave this empty to let them talk freely toward their goal.</div>
        <div class="rows" id="ed-turns">${(d.user_agent?.user_turns || []).map((u) => lineRow("turn", u.utterance)).join("")}</div>
        <div><button type="button" class="btn sm ghost" data-add="turn">${ico("plus")}Add a message</button></div></div>
      <div class="field"><div class="label">What does a good answer do?</div><div class="help">One check per line. Be specific: "Lists each open ticket with its number" beats "Answers well". An AI judge reads every line.</div>
        <div class="rows" id="ed-checks">${lines.map((l) => lineRow("check", l)).join("")}</div>
        <div><button type="button" class="btn sm ghost" data-add="check">${ico("plus")}Add a check</button></div></div>
      <div class="field"><label for="ed-file">Saved in</label><div class="help">The task file this task lives in. Type a new name to start a new file.</div><input class="input mono" id="ed-file" list="ed-files" value="${esc(ui.editing.file)}"><datalist id="ed-files">${files.map((f) => `<option value="${esc(f)}">`).join("")}</datalist></div>
      <details class="adv"><summary>${ico("chev")}Advanced</summary><div class="inner">
        <div class="field"><label for="ed-id">Short name</label><div class="help">How results refer to this task. Must be unique.</div><input class="input mono" id="ed-id" value="${esc(d.goal_id || "")}" required></div>
        <div class="field"><label for="ed-seed">Seed data</label><div class="help">Records the simulated systems start with, as JSON. Every task needs at least one.</div><textarea class="input code" id="ed-seed" spellcheck="false">${esc(JSON.stringify(d.import_data || { collections: {} }, null, 2))}</textarea></div>
        <div class="field"><label for="ed-other">Other checks (data and tool checks)</label><div class="help">As JSON. Leave as [] if you only use the checks above.</div><textarea class="input code" id="ed-other" spellcheck="false" style="min-height:90px">${esc(JSON.stringify(otherGraders, null, 2))}</textarea></div>
        <div class="field"><label for="ed-rest">Other fields (like frozen_time)</label><textarea class="input code" id="ed-rest" spellcheck="false" style="min-height:70px">${esc(JSON.stringify(rest, null, 2))}</textarea></div>
        ${t ? `<div><button type="button" class="btn sm ghost" data-act="raw-file" data-file="${esc(file)}">Edit the whole file as YAML</button></div>` : ""}
      </div></details>
      <div id="ed-err"></div>
    </form>
    <footer>${t ? `<button class="btn danger" data-act="delete-test">${ico("trash")}Delete</button>` : ""}<span class="grow"></span><button class="btn ghost" data-act="close">Cancel</button><button class="btn primary" data-act="save-test">${t ? "Save changes" : "Add task"}</button></footer>`);
}
const lineRow = (kind, v) => `<div class="r"><input class="input" data-line="${kind}" value="${esc(v || "")}" placeholder="${kind === "turn" ? "What IT tickets do I have open?" : "Lists each open ticket with its number"}"><button type="button" class="iconbtn" data-del-line aria-label="Remove">${ico("x")}</button></div>`;
async function saveTest() {
  const $ = (id) => document.getElementById(id), err = $("ed-err");
  try {
    const parse = (id, what) => { try { return JSON.parse($(id).value || "null"); } catch { throw new Error(`${what} isn't valid JSON.`); } };
    const checks = [...document.querySelectorAll('[data-line="check"]')].map((i) => i.value.trim()).filter(Boolean);
    const turns = [...document.querySelectorAll('[data-line="turn"]')].map((i) => i.value.trim()).filter(Boolean);
    if (!$("ed-prompt").value.trim()) throw new Error("Describe who is asking.");
    if (!checks.length) throw new Error("Add at least one thing a good answer does.");
    const task = { goal_id: $("ed-id").value.trim(), ...parse("ed-rest", "Other fields"), import_data: parse("ed-seed", "Seed data"),
      user_agent: { user_agent_prompt: $("ed-prompt").value.replace(/\s*$/, "\n"), ...(turns.length ? { user_turns: turns.map((u) => ({ utterance: u })) } : {}) },
      graders: [{ name: ui.editing.judgeName, type: "llm_as_judge", high_level_behavior: checks.map((c) => `- ${c}`).join("\n") + "\n" }, ...(parse("ed-other", "Other checks") || [])] };
    const file = $("ed-file").value.trim();
    if (ui.editing.goal && file !== ui.editing.file) { await api("PUT", "/api/tasks", { file, original_goal_id: null, task }); await api("DELETE", `/api/tasks?file=${encodeURIComponent(ui.editing.file)}&goal_id=${encodeURIComponent(ui.editing.goal)}`); }
    else await api("PUT", "/api/tasks", { file, original_goal_id: ui.editing.goal, task });
    closeSheet(); toast(ui.editing?.goal ? "Task saved" : "Task saved"); await refreshState();
  } catch (e) { err.innerHTML = `<div class="alert bad">${ico("alert")}<div class="grow small">${esc(e.message)}</div></div>`; }
}
function openRawFile(name) {
  const f = S.files.find((x) => x.name === name);
  openSheet(`<header><div class="grow"><h2 id="sheet-title">${esc(name)}</h2><p class="lede small">The task file as YAML. Tasks are separated by <code>---</code>.</p></div><button class="iconbtn" data-act="close" aria-label="Close">${ico("x")}</button></header>
    <div class="body"><textarea class="input code" id="raw" spellcheck="false" style="min-height:60vh">${esc(f?.raw || "")}</textarea><div id="raw-err"></div></div>
    <footer><span class="grow"></span><button class="btn ghost" data-act="close">Cancel</button><button class="btn primary" data-act="save-raw" data-file="${esc(name)}">Save file</button></footer>`);
}

/* ======================= events ======================= */
function bindPage() {
  const setup = document.getElementById("setup-form");
  if (setup) setup.onsubmit = (e) => { e.preventDefault(); saveSetup(); };
}
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-href],[data-act],[data-add],[data-del-line],[data-mode]");
  if (!el) return;
  if (el.dataset.href && !el.dataset.act) { if (el.closest("#sheet")) closeSheet(); go(el.dataset.href); return; }
  if (el.dataset.add) { document.getElementById(el.dataset.add === "turn" ? "ed-turns" : "ed-checks").insertAdjacentHTML("beforeend", lineRow(el.dataset.add, "")); document.querySelector(`#ed-${el.dataset.add === "turn" ? "turns" : "checks"} .r:last-child input`).focus(); return; }
  if (el.hasAttribute("data-del-line")) { el.closest(".r").remove(); return; }
  if (el.dataset.mode) { const row = el.closest(".connector"); const conns = readConns(); conns[row.dataset.i].mode = el.dataset.mode; document.getElementById("conns").innerHTML = conns.map(connRow).join(""); return; }
  const act = el.dataset.act;
  try {
    if (act === "run") openRun();
    else if (act === "close") closeSheet();
    else if (act === "recheck") runCheck();
    else if (act === "start") startRun();
    else if (act === "new-test") openEditor(null, null);
    else if (act === "edit-test") openEditor(el.dataset.file, el.dataset.goal);
    else if (act === "save-test") saveTest();
    else if (act === "delete-test") { if (confirm("Delete this task? This can't be undone.")) { await api("DELETE", `/api/tasks?file=${encodeURIComponent(ui.editing.file)}&goal_id=${encodeURIComponent(ui.editing.goal)}`); closeSheet(); toast("Task deleted"); await refreshState(); } }
    else if (act === "raw-file") openRawFile(el.dataset.file);
    else if (act === "save-raw") { try { await api("PUT", `/api/files/${encodeURIComponent(el.dataset.file)}`, { raw: document.getElementById("raw").value }); closeSheet(); toast("File saved"); await refreshState(); } catch (er) { document.getElementById("raw-err").innerHTML = `<div class="alert bad">${ico("alert")}<div class="grow small">${esc(er.message)}</div></div>`; } }
    else if (act === "cancel") { if (confirm("Cancel this run? Tasks that haven't finished won't get results.")) { await api("POST", `/api/runs/${el.dataset.id}/cancel`); toast("Run canceled"); await refreshState(); } }
    else if (act === "refresh") { el.disabled = true; await api("POST", `/api/runs/${el.dataset.id}/refresh`); ui.nextPoll[el.dataset.id] = Date.now() + S.poll_seconds * 1000; await refreshState(); toast("Up to date"); }
    else if (act === "add-conn") { const c = readConns(); c.push({ name: "", mode: "mocked" }); document.getElementById("conns").innerHTML = c.map(connRow).join(""); }
    else if (act === "del-conn") { const c = readConns(); c.splice(Number(el.closest(".connector").dataset.i), 1); document.getElementById("conns").innerHTML = c.map(connRow).join(""); }
    else if (act === "save-raw-config") { await api("PUT", "/api/config", { raw: document.getElementById("f-raw").value }); toast("Setup saved"); await refreshState(); }
    else if (act === "auth") { const r = await api("POST", "/api/auth/check"); toast(r.message); await refreshState(); }
    else if (ACTIONS[act]) await ACTIONS[act](el, e);
  } catch (er) { toast(er.message); }
});
document.addEventListener("change", (e) => {
  if (e.target.dataset.pick) { e.target.checked ? ui.run.picked.add(e.target.dataset.pick) : ui.run.picked.delete(e.target.dataset.pick); ui.run.check = null; renderRunSheet(); clearTimeout(ui.run.t); ui.run.t = setTimeout(runCheck, 500); }
  if (e.target.id === "confirm-real") { ui.run.confirmed = e.target.checked; renderRunSheet(); }
  if (e.target.dataset.k === "sim" && e.target.value) { e.target.closest(".row").querySelector('[data-k="eval_URL"]').value = `https://marketplace.moveworks.com/api/purple-suite/${e.target.value}`; }
});
function readConns() {
  return [...document.querySelectorAll("#conns .connector")].map((row) => {
    const v = (k) => row.querySelector(`[data-k="${k}"]`)?.value.trim() || "";
    const real = row.querySelector('[data-mode="as_is"]').getAttribute("aria-pressed") === "true";
    const keep = { ...(v("original_URL") ? { original_URL: v("original_URL") } : {}), ...(v("eval_URL") ? { eval_URL: v("eval_URL") } : {}) };
    return { name: v("name"), mode: real ? "as_is" : "mocked", ...keep };
  });
}
async function saveSetup() {
  const $ = (id) => document.getElementById(id).value.trim();
  const c = { ...(S.config || {}) };
  c.title = $("f-title"); c.scoped_agent_id = $("f-agent"); c.requestor = { ...(c.requestor || {}), name: $("f-rname"), email: $("f-remail") };
  // A real-system row sends no simulator address; a simulated row may keep its original address (it ties the row to the connector).
  const conns = readConns().filter((x) => x.name).map((x) => { if (x.mode === "as_is") { const { eval_URL, ...rest } = x; return rest; } return x; });
  const missing = conns.find((x) => x.mode === "as_is" && !x.original_URL) || conns.find((x) => x.mode === "mocked" && !x.eval_URL);
  if (missing) { toast(`${missing.name} needs an address`); return; }
  c.connector_map = conns;
  try { await api("PUT", "/api/config", { config: c }); await api("PUT", "/api/app", { agent_label: $("f-label") });
    if (document.getElementById("f-person")) await api("PUT", "/api/defaults", { person: $("f-person"), date: $("f-date") });
    toast("Setup saved"); await refreshState(); } catch (e) { toast(e.message); }
}

/* ======================= live updates ======================= */
async function refreshState() {
  S = await api("GET", "/api/state");
  for (const r of S.runs) if (isLive(r) && !ui.nextPoll[r.id]) ui.nextPoll[r.id] = Date.now() + S.poll_seconds * 1000;
  render();
  if (ui.run.open && !ui.run.checking) {/* keep the run sheet as is */}
  if (ui.editing && ui.editing.raw != null) {
    const now = S.files.find((f) => f.name === ui.editing.file)?.raw;
    const box = document.getElementById("ed-changed");
    if (box && now !== ui.editing.raw) box.innerHTML = `<div class="alert warn">${ico("alert")}<div class="grow small"><b>This file changed outside the app</b>Someone (maybe your coding agent) edited it. Saving now replaces only this task.</div><button class="btn sm" data-act="edit-test" data-file="${esc(ui.editing.file)}" data-goal="${esc(ui.editing.goal)}">Reload</button></div>`;
  }
}
let es, debounce;
function connect() {
  es = new EventSource(`/api/events?k=${encodeURIComponent(KEY)}`);
  es.addEventListener("changed", (ev) => {
    const d = JSON.parse(ev.data || "{}");
    if (d.what === "runs" && d.run) ui.nextPoll[d.run] = Date.now() + (S?.poll_seconds || 30) * 1000;
    clearTimeout(debounce); debounce = setTimeout(() => refreshState().catch(() => {}), 150);
  });
  es.onerror = () => { document.title = "Evals (reconnecting…)"; };
  es.onopen = () => { document.title = "Evals"; };
}
setInterval(() => {
  document.querySelectorAll('[data-tick="elapsed"]').forEach((n) => { n.textContent = dur((Date.now() - Number(n.dataset.since)) / 1000); });
  document.querySelectorAll('[data-tick="next"]').forEach((n) => { n.textContent = Math.max(0, Math.round((Number(n.dataset.at) - Date.now()) / 1000)); });
}, 1000);
