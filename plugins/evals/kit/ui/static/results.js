/* Runs list and the run results screen (results table, built-in compare, summary rail, detail panel container).
   Owner while the UI is being reworked: results table. Shared globals (S, ui, api, esc, ico, render, go, ACTIONS ...) live in core.js.

   Routes:  #/runs                         runs list
            #/runs/<id>[/<testId>][?q]     results; a test id opens the detail panel on the right
            #/compare/<newer>/<older>      old link, redirects to #/runs/<newer>?vs=<older>
   Query:   vs=<runId|none>   baseline to compare with (default: previous finished run of the same agent)
            only=<id,id,...>  show only these tests; why=<text> explains the chip ("Showing 3 tests for: <why>")
   Panel:   testPanel(run, task, baselineRun|null) from panel.js fills the panel.
   Exposes: runRoute() -> {view, id, goal, q}, runHref(id, goal, q, patch), resultsRowIds(), previousRun(run). */
"use strict";

/* ---------- route + query helpers ---------- */
// core route() decodes before splitting, so a "?" in a test id would break; parse the raw hash here.
function runRoute() {
  const h = location.hash.replace(/^#\/?/, ""), i = h.indexOf("?");
  const parts = (i < 0 ? h : h.slice(0, i)).split("/").map(decodeURIComponent);
  return { view: parts[0], id: parts[1], goal: parts[2], q: new URLSearchParams(i < 0 ? "" : h.slice(i + 1)) };
}
function runHref(id, goal, q, patch = {}) {
  const p = new URLSearchParams(q || "");
  for (const [k, v] of Object.entries(patch)) v == null || v === "" ? p.delete(k) : p.set(k, v);
  const s = p.toString();
  return `#/runs/${encodeURIComponent(id)}${goal ? `/${encodeURIComponent(goal)}` : ""}${s ? `?${s}` : ""}`;
}
function previousRun(r) {
  const agent = r.inputs?.config?.scoped_agent_id, t0 = ts(r.status.lifecycle.created_at);
  return S.runs.filter((x) => x.report && x.id !== r.id && ts(x.status.lifecycle.created_at) < t0 && (!agent || x.inputs?.config?.scoped_agent_id === agent))
    .sort((a, b) => ts(b.status.lifecycle.created_at) - ts(a.status.lifecycle.created_at))[0];
}
function baselineFor(r, q) {
  const vs = q.get("vs");
  if (vs === "none") return null;
  if (vs) { const b = findRun(vs); return b && b.report && b.id !== r.id ? b : null; }
  return previousRun(r) || null;
}
const RS = { panelWas: false };
const railPref = () => localStorage.getItem("evals-rail") !== "closed";

/* ---------- checks: group judge assertions by their "Label:" prefix ---------- */
const LABEL_RE = /^\s*([A-Za-z][\w ()&/'-]{0,38}?)\s*:\s+(.+)$/s;
function checkItems(t) {
  const out = [];
  for (const g of t?.graders || []) {
    const as = g.judge?.assertions || [];
    if (as.length) for (const a of as) { const m = String(a.text || "").match(LABEL_RE); out.push({ label: m ? m[1].trim() : "Checks", text: m ? m[2] : a.text, passed: !!a.passed }); }
    else if (/TOOL_SEQUENCE/.test(g.type || "")) out.push({ label: "Tools used", text: humanize(g.name), passed: g.status === "GRADER_STATUS_PASSED" });
    else if (/DETERMINISTIC/.test(g.type || "")) out.push({ label: "Data checks", text: humanize(g.name), passed: g.status === "GRADER_STATUS_PASSED" });
    else out.push({ label: "Checks", text: humanize(g.name), passed: g.status === "GRADER_STATUS_PASSED" });
  }
  return out;
}
function specLabels(spec) { return passIf(spec).map((l) => { const m = l.match(LABEL_RE); return m ? m[1].trim() : /^Uses /.test(l) ? "Tools used" : /^Data check/.test(l) ? "Data checks" : "Checks"; }); }
// { label: {pass, total, items[]} } for one test result
function byLabel(t) {
  const m = {};
  for (const c of checkItems(t)) { const x = (m[c.label] ||= { pass: 0, total: 0, items: [] }); x.total++; if (c.passed) x.pass++; x.items.push(c); }
  return m;
}
function labelTotals(tasks) {
  const m = {};
  for (const t of tasks) if (!t.error) for (const [k, v] of Object.entries(byLabel(t))) { const x = (m[k] ||= { pass: 0, total: 0 }); x.pass += v.pass; x.total += v.total; }
  return m;
}
// Rank a test result so two runs can be compared: didn't finish < failed (by share of checks) < passed.
function standing(t) {
  if (!t) return null;
  const v = verdict(t), cs = checkItems(t), share = cs.length ? cs.filter((c) => c.passed).length / cs.length : 0;
  return { v, share, key: cs.map((c) => `${c.label}|${c.text}|${c.passed}`).join("\n") };
}
function changeOf(cur, base) {
  if (!cur || !base) return null;
  const a = standing(base), b = standing(cur), rank = (s) => (s.v === "pass" ? 2 : s.v === "error" ? 0 : 1);
  if (rank(b) !== rank(a)) return rank(b) > rank(a) ? "better" : "worse";
  if (b.v === "fail" && Math.abs(b.share - a.share) > 1e-9) return b.share > a.share ? "better" : "worse";
  return a.key !== b.key ? "mixed" : null;
}
const passedOf = (t) => (t ? verdict(t) === "pass" : false);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const sysName = (n) => humanize(String(n || "").replace(/_connector$/i, ""));
const chip = (d, unit = "", invert = false) => {
  if (!d) return "";
  const good = invert ? d < 0 : d > 0;
  return `<span class="rs-chip ${good ? "up" : "down"}">${d > 0 ? "+" : "−"}${Math.abs(d)}${unit}</span>`;
};

/* ---------- setup diff (what changed since the baseline) ---------- */
function setupChanges(cur, base) {
  const ma = new Map((base.inputs?.config?.connector_map || []).map((c) => [c.name, c])), mb = new Map((cur.inputs?.config?.connector_map || []).map((c) => [c.name, c]));
  const lab = (c) => (c.mode === "as_is" ? "existing system" : "simulated");
  const out = [...new Set([...ma.keys(), ...mb.keys()])].flatMap((n) => {
    const x = ma.get(n), y = mb.get(n);
    if (!x) return [`Added <b>${esc(sysName(n))}</b> as ${y.mode === "as_is" ? "an existing system" : "simulated"}`];
    if (!y) return [`Removed <b>${esc(sysName(n))}</b>`];
    if (x.mode !== y.mode) return [`Switched <b>${esc(sysName(n))}</b> from ${lab(x)} to ${lab(y)}`];
    if (JSON.stringify(x) !== JSON.stringify(y)) return [`Changed the address for <b>${esc(sysName(n))}</b>`];
    return [];
  });
  const ga = new Set(Object.keys(base.inputs?.tasks || {})), gb = new Set(Object.keys(cur.inputs?.tasks || {}));
  const added = [...gb].filter((g) => !ga.has(g)).length, removed = [...ga].filter((g) => !gb.has(g)).length;
  if (added) out.push(`${plural(added, "task")} added`);
  if (removed) out.push(`${plural(removed, "task")} not in this run`);
  const edited = [...gb].filter((g) => ga.has(g) && JSON.stringify(base.inputs.tasks[g]) !== JSON.stringify(cur.inputs.tasks[g])).length;
  if (edited) out.push(`${plural(edited, "task")} edited`);
  return out;
}

/* ---------- warnings in plain words ---------- */
function triagedWarnings(r) {
  const tasks = r.report?.tasks || [];
  return (r.status?.warnings || []).map((w) => {
    const code = w.code || "", names = [...String(w.message || "").matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((n) => !/[:=]/.test(n)).map(sysName);
    if (/UNMAPPED_CONNECTOR/.test(code)) {
      const hit = tasks.filter((t) => (t.conversation?.turns || []).some((tu) => mergeCalls(tu.trajectory?.tool_calls).some(callError))).length;
      return { level: "warn", html: `<b>${esc(names[0] || "A system")} isn't in Setup, so its calls failed.</b>${hit ? ` ${plural(hit, "task")} hit a failed call.` : ""} Add it in Setup as simulated or as an existing system.`, action: `<a class="link xs" href="#/setup">Open Setup</a>` };
    }
    if (/AS_IS/.test(code)) return { level: "quiet", html: `Used ${names.length ? names.map((n) => `<b>${esc(n)}</b>`).join(", ") : "existing systems"} for real. Conversations could read and change real records.` };
    if (/OTHER/.test(code)) return { level: "quiet", html: "Built-in actions like ticket updates, password resets and handoffs ran for real in your org." };
    return { level: "quiet", html: esc(String(w.message || humanize(code.replace(/^WARNING_CODE_/, "").toLowerCase()))).replace(/`([^`]+)`/g, "<b>$1</b>") };
  });
}

/* ---------- Runs list ---------- */
function pageRuns() {
  const runs = S.runs;
  const rows = runs.map((r) => {
    const s = runSummary(r), p = progress(r), lc = r.status.lifecycle, prev = r.report ? previousRun(r) : null;
    const frac = s.total ? s.passed / s.total : 0;
    const took = (ts(lc.report?.available_at || lc.finished_at) - ts(lc.created_at)) / 1000;
    let result, change = `<span class="faint">—</span>`;
    if (r.report) {
      result = `<div class="rs-pass"><span class="rs-bar" aria-hidden="true"><i style="width:${frac * 100}%"></i></span><span><b>${s.passed}</b> of ${s.total} passed</span></div>`;
      if (prev) { const d = s.passed - runSummary(prev).passed; change = d ? `${chip(d)} <span class="xs muted">${d > 0 ? "more" : "fewer"} passed than ${esc(runTitle(prev))}</span>` : `<span class="xs muted">Same as before</span>`; }
    } else if (isLive(r)) {
      const since = ts(lc.started_at || lc.created_at);
      result = `<span class="badge live"><span class="dot live"></span>${esc(p.label)} · <span data-tick="elapsed" data-since="${since}">${dur((Date.now() - since) / 1000)}</span></span>`;
    } else { result = `<span class="badge bad">Didn't start</span>`; change = `<span class="xs muted">${esc(startReason(lc))}</span>`; }
    return `<tr class="click" data-href="#/runs/${encodeURIComponent(r.id)}">
      <td><div class="rs-runname clamp1">${esc(runTitle(r))}</div><div class="xs muted">${esc(startedBy(r))}</div></td>
      <td class="muted nowrap">${when(lc.created_at)}</td><td>${result}</td><td>${change}</td>
      <td class="num muted">${r.report && !isNaN(took) ? dur(took) : ""}</td></tr>`;
  }).join("");
  return `<div class="page">
    <div class="head"><div class="grow"><h1>Runs</h1><p class="lede">Every time your tasks ran against the agent. Open one to see each task and compare it with an earlier run.</p></div><button class="btn primary" data-act="run" ${allTests().length ? "" : "disabled"}>${ico("play")}Run tasks</button></div>
    ${runs.length ? `<div class="card rs-runs"><table class="plain"><thead><tr><th>Run</th><th>Started</th><th>Result</th><th>Change from the run before</th><th class="num">Took</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<div class="card rs-empty"><h2>No runs yet</h2><p>Run your tasks to see how your agent does.</p></div>`}
  </div>`;
}
function startedBy(r) {
  const cfg = r.inputs?.config || {}, email = r.status?.metadata?.submitted_by?.email_addr;
  const who = email && cfg.requestor?.email === email ? cfg.requestor.name : email || cfg.requestor?.name || "";
  const how = r.source === "app" ? "from this app" : r.source === "demo" ? "sample data" : "from your coding agent";
  return who ? `${who}, ${how}` : how[0].toUpperCase() + how.slice(1);
}

/* ---------- Run (results) ---------- */
function pageRun() {
  const { id, goal, q } = runRoute();
  const r = findRun(id);
  if (!r) return `<div class="page"><div class="card rs-empty"><h2>That run isn't here</h2><p>It may belong to another workspace.</p><a class="btn" href="#/runs">Back to runs</a></div></div>`;
  const base = baselineFor(r, q), tasks = r.report?.tasks || [];
  const bt = new Map((base?.report?.tasks || []).map((t) => [t.task_id, t]));
  // Rows: reported tests, then tests still waiting for results (live runs fill in as results arrive).
  const seen = new Set(tasks.map((t) => t.task_id));
  const pending = Object.keys(r.inputs?.tasks || {}).filter((g) => !seen.has(g)).map((g) => ({ task_id: g, pending: true }));
  let rows = [...tasks, ...(r.report ? [] : pending)].map((t) => ({ t, b: bt.get(t.task_id), ch: t.pending ? null : changeOf(t, bt.get(t.task_id)) }));
  const only = (q.get("only") || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (only.length) rows = rows.filter((x) => only.includes(x.t.task_id));
  const filter = (ui.resultsFilter === "changed" && !base) ? "all" : ui.resultsFilter || "all";
  const counts = { all: rows.length, failed: rows.filter((x) => !x.t.pending && verdict(x.t) !== "pass").length, changed: rows.filter((x) => x.ch).length };
  const shown = rows.filter((x) => filter === "failed" ? !x.t.pending && verdict(x.t) !== "pass" : filter === "changed" ? x.ch : true);
  ui.rsOrder = { run: r.id, ids: shown.map((x) => x.t.task_id) }; // the panel's prev/next follow this order
  const sel = goal ? tasks.find((t) => t.task_id === goal) : null;
  const panelOpen = !!sel, enter = panelOpen && !RS.panelWas;
  RS.panelWas = panelOpen;
  const railOpen = panelOpen ? !!ui.railPeek : railPref();

  // Columns: one per check label, in order of first appearance (this run, then baseline, then specs for live runs).
  const labels = [];
  const addL = (l) => { if (!labels.includes(l)) labels.push(l); };
  tasks.forEach((t) => checkItems(t).forEach((c) => addL(c.label)));
  (base?.report?.tasks || []).forEach((t) => checkItems(t).forEach((c) => addL(c.label)));
  if (!r.report) Object.values(r.inputs?.tasks || {}).forEach((s) => specLabels(s).forEach(addL));
  if (!labels.length) labels.push("Checks");
  const tot = labelTotals(tasks), btot = base ? labelTotals(base.report.tasks || []) : {};

  const others = S.runs.filter((x) => x.report && x.id !== r.id).sort((a, b) => ts(b.status.lifecycle.created_at) - ts(a.status.lifecycle.created_at));
  const picker = r.report || isLive(r) ? `<label class="rs-vs"><span class="xs muted">Compare with</span><select class="input" data-vs-pick aria-label="Compare with">
      <option value="none" ${!base ? "selected" : ""}>Nothing</option>
      ${others.map((x) => `<option value="${esc(x.id)}" ${base && x.id === base.id ? "selected" : ""}>${esc(runTitle(x))} · ${esc(when(x.status.lifecycle.created_at))}</option>`).join("")}</select></label>` : "";
  const actions = `${picker}
    ${typeof rawBtn === "function" ? rawBtn("Run status", r.status, "Status") + rawBtn("Full report", r.report, "Report") : ""}
    ${isLive(r) ? `<button class="btn danger sm" data-act="cancel" data-id="${esc(r.id)}">Cancel run</button>` : ""}
    <button class="iconbtn" data-act="refresh" data-id="${esc(r.id)}" title="Check for updates now" aria-label="Check for updates now">${ico("refresh")}</button>`;

  // Header: overall result and change
  const s = runSummary(r), bs = base ? runSummary(base) : null;
  const better = rows.filter((x) => x.ch === "better").length, worse = rows.filter((x) => x.ch === "worse").length;
  const lc = r.status.lifecycle;
  let headline;
  if (r.report) headline = `<div class="rs-head"><div class="rs-big"><b>${s.passed} of ${s.total}</b> passed</div>
      ${bs ? `<div class="rs-was"><span class="rs-dot base"></span>was ${bs.passed} of ${bs.total}</div>
        <div class="rs-moves">${better ? `<span class="rs-chip up">${better} better</span>` : ""}${worse ? `<span class="rs-chip down">${worse} worse</span>` : ""}${!better && !worse ? `<span class="xs muted">No task got better or worse</span>` : ""}</div>` : ""}</div>`;
  else headline = "";
  const failErr = !r.report && lc.error ? `<div class="alert bad">${ico("alert")}<div class="grow"><b>The run failed: ${esc(humanize((lc.error.code || "").replace(/^RUN_ERROR_CODE_/, "").toLowerCase()))}</b><span class="small">${esc(lc.error.message || "")}${lc.error.reference ? ` · Reference for support: <code>${esc(lc.error.reference)}</code>` : ""}</span></div></div>` : "";
  const noResults = !r.report && !isLive(r) && !lc.error ? `<div class="card rs-empty"><h2>${esc(progress(r).label)}</h2><p>There are no results for this run.</p></div>` : "";

  const filters = `<div class="rs-tools">
      ${!railOpen ? `<button class="btn sm ghost" data-act="rail-toggle" title="Show the summary">${ico("runs")}Summary</button>` : ""}
      <div class="rs-filters" role="group" aria-label="Show">${[["all", "All"], ["failed", "Failed"], ...(base ? [["changed", "Changed"]] : [])].map(([k, l]) => `<button class="rs-fchip" data-act="results-filter" data-f="${k}" aria-pressed="${filter === k}">${l}<span>${counts[k]}</span></button>`).join("")}</div>
      ${only.length ? `<span class="rs-only">${ico("info")}<span class="clamp1">Showing ${plural(only.length, "task")}${q.get("why") ? ` for: ${esc(q.get("why"))}` : ""}</span><button class="iconbtn" data-act="clear-only" aria-label="Show all tasks">${ico("x")}</button></span>` : ""}
    </div>`;

  const colHead = labels.map((l) => {
    const a = tot[l], b = btot[l], ra = a?.total ? a.pass / a.total : null, rb = b?.total ? b.pass / b.total : null;
    const d = ra != null && rb != null ? Math.round(ra * 100) - Math.round(rb * 100) : 0;
    return `<th class="rs-col" scope="col"><div class="rs-colname clamp1" title="${esc(l)}">${esc(l)}</div>
      <div class="rs-colval">${base ? `<span class="rs-dot cur"></span>` : ""}<b>${pct(ra)}</b>${base ? chip(d, "%") : ""}</div>
      ${base ? `<div class="rs-colval base"><span class="rs-dot base"></span>${pct(rb)}</div>` : ""}</th>`;
  }).join("");
  const showBaseTime = base && shown.some((x) => x.b);
  const body = shown.map(({ t, b, ch }) => {
    const spec = runTest(r, t.task_id) || runTest(base || r, t.task_id);
    const title = esc(testTitle(spec));
    if (t.pending) return `<tr class="rs-pending"><td class="rs-res"><span class="result-ico none">${ico("dash")}</span></td><td class="rs-title"><div class="t clamp1">${title}</div></td><td colspan="${labels.length}" class="muted small">Waiting for results</td><td></td></tr>`;
    const v = verdict(t), cur = byLabel(t), was = b ? byLabel(b) : null;
    const reason = v === "pass" ? "" : t.error?.message || failReason(r, t).replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, (m) => humanize(m.toLowerCase()).toLowerCase());
    const chTag = ch === "better" ? `<span class="rs-chip up">${passedOf(t) && !passedOf(b) ? "Now passes" : "Better"}</span>` : ch === "worse" ? `<span class="rs-chip down">${passedOf(b) && !passedOf(t) ? "Now fails" : "Worse"}</span>` : ch === "mixed" ? `<span class="rs-chip">Different checks</span>` : base && !b ? `<span class="rs-chip">New</span>` : "";
    const cells = t.error
      ? `<td colspan="${labels.length}" class="rs-dnf"><span class="badge bad">Didn't finish</span><span class="small muted"> ${esc(humanize((t.error.code || "").replace(/^TASK_ERROR_CODE_/, "").toLowerCase()))}</span>${b ? `<div class="rs-colval base xs"><span class="rs-dot base"></span>${b.error ? "Didn't finish before either" : verdict(b) === "pass" ? "Passed before" : "Failed before"}</div>` : ""}</td>`
      : labels.map((l) => cell(cur[l], was && !b.error ? was[l] : null, !!b, b?.error)).join("");
    const lat = t.metrics?.latency_seconds, blat = b?.metrics?.latency_seconds;
    const dl = lat != null && blat != null ? Math.round(lat - blat) : 0;
    return `<tr class="click" data-href="${esc(runHref(r.id, t.task_id, q))}" aria-selected="${sel === t}" data-goal="${esc(t.task_id)}">
      <td class="rs-res"><span class="result-ico ${v === "pass" ? "ok" : "bad"}" title="${v === "pass" ? "Passed" : v === "error" ? "Didn't finish" : "Failed"}">${ico(v === "pass" ? "check" : "x")}</span></td>
      <td class="rs-title"><div class="t clamp1" title="${title}">${title}</div><div class="s"><span class="clamp1">${reason ? esc(reason) : testWho(spec) ? `<span class="faint">Asked by ${esc(testWho(spec))}</span>` : ""}</span>${chTag}</div></td>
      ${cells}
      <td class="num rs-time">${base ? `<div><span class="rs-dot cur"></span>${dur(lat)}</div>${showBaseTime ? `<div class="base"><span class="rs-dot base"></span>${b ? dur(blat) : "—"}${Math.abs(dl) >= 3 ? chip(dl, " s", true) : ""}</div>` : ""}` : dur(lat)}</td></tr>`;
  }).join("");
  const empty = !shown.length && rows.length ? `<div class="rs-none">No tasks match. <button class="link" data-act="results-filter" data-f="all">Show all</button></div>` : "";
  const table = rows.length || r.report ? `<div class="rs-tablewrap"><table class="rs-table ${base ? "cmp" : ""}">
      <thead><tr><th class="rs-res" aria-label="Result"></th><th scope="col">Task</th>${colHead}<th class="num rs-time" scope="col">Time</th></tr></thead>
      <tbody>${body}</tbody></table>${empty}</div>` : "";

  const panel = panelOpen ? `<aside class="rs-panel ${enter ? "enter" : ""}" data-keep-scroll="panel" aria-label="Task details">
      ${typeof testPanel === "function" ? testPanel(r, sel, base) : ""}</aside>` : "";

  return `<div class="page wide rs-page">
    ${topbar([{ label: S.suite?.name || "Suite", href: "#/overview" }, { label: "Runs", href: "#/runs" }, { label: runTitle(r) }], actions)}
    <div class="rs-body ${railOpen ? "" : "rail-off"} ${panelOpen ? "panel-on" : ""}">
      ${railOpen ? rail(r, base, tasks, labels, tot, btot, panelOpen) : ""}
      <section class="rs-main" data-keep-scroll="results">
        ${isLive(r) ? liveCard(r, true) : ""}${failErr}${noResults}
        ${headline}${rows.length ? filters : ""}${table}
      </section>
      ${panel}
    </div></div>`;
}
// One check-label cell: current value, optional baseline value, change chip.
function cell(a, b, hasBase, baseErr) {
  if (!a && !b) return `<td class="rs-cell"><span class="faint">—</span></td>`;
  const val = (x) => !x ? `<span class="faint">—</span>` : x.total === 1 ? `<span class="rs-mark ${x.pass ? "ok" : "bad"}">${ico(x.pass ? "check" : "x")}</span>` : `<span class="rs-frac ${x.pass === x.total ? "ok" : x.pass ? "part" : "bad"}">${x.pass}/${x.total}</span>`;
  const tip = (a?.items || []).map((c) => `${c.passed ? "Passed" : "Missed"}: ${c.text}`).join("\n");
  if (!hasBase) return `<td class="rs-cell" title="${esc(tip)}">${val(a)}</td>`;
  const d = a && b ? a.pass - b.pass : 0;
  return `<td class="rs-cell" title="${esc(tip)}"><div><span class="rs-dot cur"></span>${val(a)}${chip(d)}</div><div class="base"><span class="rs-dot base"></span>${baseErr ? `<span class="faint xs">didn't finish</span>` : val(b)}</div></td>`;
}

/* ---------- summary rail ---------- */
function rail(r, base, tasks, labels, tot, btot, panelOpen) {
  const lc = r.status.lifecycle, cfg = r.inputs?.config || {};
  const took = (ts(lc.report?.available_at || lc.finished_at) - ts(lc.created_at)) / 1000;
  const since = ts(lc.started_at || lc.created_at);
  const agent = cfg.scoped_agent_id && S.agent?.scoped_agent_id && cfg.scoped_agent_id !== S.agent.scoped_agent_id ? "A different agent" : S.agent?.label || "Your agent";
  const nTests = r.report?.summary?.tasks?.total ?? tasks.length ?? r.status?.metadata?.tasks?.accepted ?? Object.keys(r.inputs?.tasks || {}).length;
  const kv = (k, v) => `<div class="rs-kv"><span>${k}</span><span>${v}</span></div>`;
  const conns = cfg.connector_map || [];
  const warns = triagedWarnings(r);
  const changes = base ? setupChanges(r, base) : [];
  return `<aside class="rs-rail" data-keep-scroll="rail" aria-label="Run summary">
    <div class="rs-railhead"><b class="grow">Summary</b><button class="iconbtn" data-act="rail-toggle" aria-label="Hide the summary" title="Hide the summary">${ico("chev")}</button></div>
    <div class="rs-sec">
      ${kv("Ran", `${esc(when(lc.created_at))}`)}
      ${kv("Took", r.report && !isNaN(took) ? dur(took) : isLive(r) ? `<span data-tick="elapsed" data-since="${since}">${dur((Date.now() - since) / 1000)}</span> so far` : "—")}
      ${kv("Started by", esc(startedBy(r)))}
      ${kv("Agent", esc(agent))}
      ${kv("Tasks", esc(nTests ?? "—"))}
    </div>
    ${warns.filter((w) => w.level === "warn").map((w) => `<div class="rs-warn">${ico("alert")}<div><div class="small">${w.html}</div>${w.action || ""}</div></div>`).join("")}
    ${base ? `<div class="rs-sec"><div class="rs-h">What changed since <span class="rs-dot base"></span>${esc(runTitle(base))}</div>
      ${changes.length ? `<ul class="rs-list">${changes.map((c) => `<li>${c}</li>`).join("")}</ul>` : `<div class="small muted">Same setup and tasks.</div>`}</div>` : ""}
    <div class="rs-sec"><div class="rs-h">Checks</div>
      ${labels.filter((l) => tot[l] || btot[l]).map((l) => distRow(l, tot[l], base ? btot[l] : null)).join("") || `<div class="small muted">${r.report ? "No checks ran." : "Shows up when results arrive."}</div>`}</div>
    <div class="rs-sec"><div class="rs-h">Systems</div>
      ${conns.length ? conns.map((c) => `<div class="rs-sys" title="${esc(c.original_URL || c.eval_URL || "")}"><span class="clamp1">${esc(sysName(c.name))}</span><span class="badge ${c.mode === "as_is" ? "warn" : ""}">${c.mode === "as_is" ? "Existing system" : "Simulated"}</span></div>`).join("") : `<div class="small muted">None listed in Setup for this run.</div>`}</div>
    ${warns.some((w) => w.level === "quiet") ? `<div class="rs-sec"><div class="rs-h">Notes</div>${warns.filter((w) => w.level === "quiet").map((w) => `<p class="rs-note">${w.html}</p>`).join("")}</div>` : ""}
  </aside>`;
}
function distRow(l, a, b) {
  const bar = (x, cls) => x?.total ? `<span class="rs-dist ${cls}" aria-hidden="true"><i class="p" style="flex:${x.pass}"></i><i class="f" style="flex:${x.total - x.pass}"></i></span>` : "";
  return `<div class="rs-check"><div class="rs-kv"><span class="clamp1" title="${esc(l)}">${esc(l)}</span><span>${a?.total ? `${a.pass}/${a.total}` : "—"}</span></div>${bar(a, "cur")}${b ? `${bar(b, "base")}<div class="xs faint">was ${b.total ? `${b.pass}/${b.total}` : "—"}</div>` : ""}</div>`;
}

// Test ids in the order the results table shows them (after filters and ?only=). For the panel's prev/next.
function resultsRowIds() {
  const { id } = runRoute();
  if (ui.rsOrder && ui.rsOrder.run === id) return ui.rsOrder.ids;
  return [...document.querySelectorAll(".rs-table tbody tr[data-goal]")].map((n) => n.dataset.goal);
}

/* ---------- Compare (old route) ---------- */
function pageCompare(newer, older) {
  setTimeout(() => location.replace(newer ? runHref(newer, null, "", { vs: older || null }) : "#/runs"), 0);
  return "";
}

/* ---------- handlers ---------- */
ACTIONS["rail-toggle"] = () => {
  const { goal } = runRoute();
  if (goal) ui.railPeek = !ui.railPeek;
  else localStorage.setItem("evals-rail", railPref() ? "closed" : "open");
  render();
};
ACTIONS["results-filter"] = (el) => { ui.resultsFilter = el.dataset.f; render(); };
ACTIONS["clear-only"] = () => { const { id, goal, q } = runRoute(); go(runHref(id, goal, q, { only: null, why: null })); };
window.addEventListener("hashchange", () => {
  const { view, goal } = runRoute();
  if (view !== "runs") RS.panelWas = false;
  if (!goal) ui.railPeek = false;
});
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-tab]"); if (!el) return;
  ui.tab = el.dataset.tab; render();
});
document.addEventListener("change", (e) => {
  if (!e.target.matches("[data-vs-pick]")) return;
  const { id, goal, q } = runRoute(), r = findRun(id), def = r && previousRun(r);
  const v = e.target.value;
  go(runHref(id, goal, q, { vs: def && v === def.id ? null : !def && v === "none" ? null : v }));
});
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || ui.tpPop || e.metaKey || e.ctrlKey || e.altKey || e.target.closest("input,textarea,select,[contenteditable]") || sheet.classList.contains("open")) return;
  const { view, id, goal, q } = runRoute();
  if (view !== "runs" || !id) return;
  if (e.key === "Escape" && goal) { e.preventDefault(); go(runHref(id, null, q)); return; }
  if (e.key !== "j" && e.key !== "k") return;
  const rows = resultsRowIds();
  if (!rows.length) return;
  const i = rows.indexOf(goal), n = i < 0 ? (e.key === "j" ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, i + (e.key === "j" ? 1 : -1)));
  go(runHref(id, rows[n], q));
  setTimeout(() => document.querySelector('.rs-table tr[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }), 0);
});
