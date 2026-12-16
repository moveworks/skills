/* Overview screen: score hero, then failures grouped into named issues (issueGroups in issues.js).
   Owner while the UI is being reworked: overview. Shared globals (S, ui, api, esc, ico, render, go, ACTIONS ...) live in core.js. */
"use strict";

const ovPlural = (n, w, many) => `${n} ${n === 1 ? w : many || `${w}s`}`;
const ovFrac = (r) => { const s = runSummary(r); return s.total ? s.passed / s.total : 0; };
// "just now", "3 h ago" inside a day, then "Yesterday", "4 d ago", then a date.
function ovAgo(iso) {
  const t = ts(iso);
  if (isNaN(t)) return "";
  if (Date.now() - t < 86400e3) return when(iso);
  const day = (x) => { const d = new Date(x); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const days = Math.round((day(Date.now()) - day(t)) / 864e5);
  if (days <= 1) return "Yesterday";
  if (days < 30) return `${days} d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
const ovArrow = (up) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${up ? "M12 19V5M6 11l6-6 6 6" : "M12 5v14M6 13l6 6 6-6"}"/></svg>`;

/* ---------- score hero ---------- */
function ovHero(done, tests) {
  const last = done[0], prev = done[1], s = runSummary(last), f = ovFrac(last), at = last.status.lifecycle.created_at;
  let delta = `<span class="badge">First run</span>`;
  if (prev) {
    const p = ovFrac(prev), d = Math.round(f * 100) - Math.round(p * 100);
    delta = d > 0 ? `<span class="badge ok">${ovArrow(true)}Up from ${pct(p)}</span>` : d < 0 ? `<span class="badge bad">${ovArrow(false)}Down from ${pct(p)}</span>` : `<span class="badge">Same as the run before</span>`;
  }
  const hist = done.slice(0, 12).reverse();
  const chart = hist.length > 1 ? `<div class="ov-chart"><div class="ov-k">Pass rate, last ${ovPlural(hist.length, "run")}</div>
      <div class="ov-bars">${hist.map((r) => { const x = runSummary(r); return `<a href="#/runs/${encodeURIComponent(r.id)}" title="${esc(runTitle(r))}: ${x.passed} of ${x.total} passed, ${esc(ovAgo(r.status.lifecycle.created_at))}" aria-label="${esc(runTitle(r))}: ${x.passed} of ${x.total} passed" ${r === last ? 'aria-current="true"' : ""}><i style="height:${Math.round(ovFrac(r) * 100)}%"></i></a>`; }).join("")}</div></div>`
    : `<div class="ov-chart"><div class="ov-k">Pass rate over time</div><div class="small muted" style="margin-top:6px">Run your tests again to see a trend.</div></div>`;
  const notRun = tests.filter((t) => !lastResult(t.goal_id)).length;
  return `<div class="card ov-hero">
    <div class="ov-score">
      <div class="ov-k clamp1">Latest run · ${esc(ovAgo(at))}</div>
      <div class="ov-big">${pct(f)}<span>passed</span></div>
      <div class="row ov-meta"><span class="small">${s.passed} of ${ovPlural(s.total, "test")}</span>${delta}</div>
    </div>
    ${chart}
    <a class="ov-tests" href="#/tests"><span class="ov-k">Your tests</span><b>${tests.length}</b><span class="xs muted">${notRun ? `${notRun} not run yet` : tests.length ? "All have run" : "None yet"}</span></a>
    <div class="ov-go"><button class="btn" data-href="#/runs/${encodeURIComponent(last.id)}" title="${esc(runTitle(last))}">See results</button></div>
  </div>`;
}

/* ---------- issues ---------- */
const OV_CAT = { Setup: "cat-setup", "System problem": "cat-system", "Didn't finish": "cat-unfinished", "Missed check": "cat-check" };
const OV_SEV = { high: "High", medium: "Medium", low: "Low" };
function ovFix(f) {
  if (!f) return "";
  const data = f.href ? `data-href="${esc(f.href)}"` : `data-act="${esc(f.act)}"${f.file ? ` data-file="${esc(f.file)}"` : ""}${f.goal ? ` data-goal="${esc(f.goal)}"` : ""}${f.goals ? ` data-goals="${esc(f.goals)}"` : ""}`;
  return `<button class="btn sm" ${data}>${esc(f.label)}</button>`;
}
function ovRow(i) {
  const fixed = i.status === "fixed", r = findRun(i.runId);
  const names = i.testIds.map((id) => testTitle(runTest(r, id) || { goal_id: id }));
  return `<div class="iss-row${fixed ? " fixed" : ""}" data-href="${esc(i.href)}">
    <span class="sev ${fixed ? "done" : i.severity}" title="${OV_SEV[i.severity]} impact${fixed ? ", fixed" : ""}" role="img" aria-label="${OV_SEV[i.severity]} impact"><i></i><i></i><i></i></span>
    <div class="iss-name"><a class="iss-title" href="${esc(i.href)}" title="${esc(i.title)}">${esc(i.title)}</a><div class="iss-why">${esc(i.why)}</div></div>
    <span class="iss-n" title="${esc(names.join("\n"))}">${ovPlural(i.count, "test")}${i.runCount > 1 ? `<span class="xs faint">${i.runCount} runs</span>` : ""}</span>
    <span><span class="badge ${OV_CAT[i.category] || ""}">${esc(i.category)}</span></span>
    <span class="iss-seen" title="${esc(new Date(i.firstSeen).toLocaleString())}">${esc(ovAgo(i.firstSeen))}</span>
    <span class="iss-seen" title="${esc(new Date(i.lastSeen).toLocaleString())}">${esc(ovAgo(i.lastSeen))}</span>
    <span class="iss-act">${fixed ? `<span class="badge ok" title="${esc(i.fixedIn ? `Didn't happen in “${i.fixedIn.title}”, ${ovAgo(i.fixedIn.at)}` : "Didn't happen in the latest run")}">${ico("check")}Fixed</span>` : ovFix(i.fix)}</span>
  </div>`;
}
function ovIssues(done, live) {
  const last = done[0];
  const head = (note) => `<div class="sec-h"><h2 class="grow">Issues</h2><span class="small muted">${note}</span></div>`;
  if (!last) return `<section class="sec">${head("")}<div class="card ov-wait">${live.length ? `<span class="spinner"></span><span>Your first run is going. When it finishes, failed tests show up here, grouped by what went wrong.</span>` : ""}</div></section>`;
  const issues = issueGroups(S.runs), open = issues.filter((i) => i.status === "open"), fixed = issues.filter((i) => i.status === "fixed");
  const s = runSummary(last);
  const cols = `<div class="iss-cols" aria-hidden="true"><span></span><span>Issue</span><span>Affects</span><span>Type</span><span>First seen</span><span>Last seen</span><span></span></div>`;
  const openHtml = open.length
    ? `<div class="iss-group"><b>Open</b><span class="faint">${open.length}</span></div>${open.map(ovRow).join("")}`
    : `<div class="ov-allgood"><span class="result-ico ok">${ico("check")}</span><div><b>No open issues.</b> <span class="muted">${s.passed} of ${s.total} passed in the latest run.</span></div></div>`;
  const fixedHtml = fixed.length ? `<button class="iss-group toggle" data-act="ov-fixed" aria-expanded="${!!ui.ovFixedOpen}">${ico("chev")}<b>Fixed</b><span class="faint">${fixed.length}</span><span class="xs faint">Happened before, gone in the latest run</span></button>${ui.ovFixedOpen ? fixed.map(ovRow).join("") : ""}` : "";
  const note = live.length ? "A run is going; this updates when it finishes." : `Failed tests grouped by cause, across ${ovPlural(done.length, "run")}`;
  return `<section class="sec">${head(note)}<div class="card iss">${open.length || (fixed.length && ui.ovFixedOpen) ? cols : ""}${openHtml}${fixedHtml}</div></section>`;
}
ACTIONS["ov-fixed"] = () => { ui.ovFixedOpen = !ui.ovFixedOpen; render(); };

/* ---------- page ---------- */
function pageOverview() {
  const runs = S.runs, live = runs.filter(isLive), tests = allTests();
  const done = runs.filter((r) => r.report).sort((a, b) => ts(b.status.lifecycle.created_at) - ts(a.status.lifecycle.created_at));
  const runBtn = `<button class="btn primary" data-act="run" ${tests.length ? "" : "disabled"}>${ico("play")}Run tests</button>`;
  const head = `<div class="head"><div class="grow"><h1>Overview</h1><p class="lede">How ${esc(S.agent.label || "your agent")} is doing on your tests.</p></div>${runBtn}</div>`;
  if (!done.length && !live.length) {
    return `<div class="page">${head}<div class="card empty"><h2>No runs yet</h2><p>${tests.length
      ? `You have ${ovPlural(tests.length, "test")} ready. Run them to see how your agent does. Anything that fails shows up here, grouped by what went wrong.`
      : "Add a test: a question someone would ask, and what a good answer looks like."}</p>${tests.length
      ? `${runBtn} <a class="btn ghost" href="#/tests">See your tests</a>` : `<button class="btn primary" data-act="new-test">${ico("plus")}Add a test</button>`}</div></div>`;
  }
  return `<div class="page">${head}
    ${live.map((r) => liveCard(r)).join("")}
    ${done.length ? ovHero(done, tests) : ""}
    ${ovIssues(done, live)}
  </div>`;
}
