/* Test detail panel: header, checks with inline thumbs, what happened (steps), what was sent.
   Owner while the UI is being reworked: results panel. Shared globals (S, ui, api, esc, ico, render, go, ACTIONS ...) live in core.js. */
// Contract: testPanel(run, task, baselineRun|null) -> HTML for the test detail panel.
// results.js owns the container around it; this file owns everything inside.
// Panel state kept in `ui` so it survives re-renders: ui.tpOpen {stepKey: bool}, ui.tpPop {key, draft} (open comment popover).

const TP_I = {
  up: '<path d="M7 10v11"/><path d="M15 5.9 14 10h5.8a2 2 0 0 1 1.9 2.6l-2.3 8a2 2 0 0 1-1.9 1.4H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.8a2 2 0 0 0 1.8-1.1L12 2a3.1 3.1 0 0 1 3 3.9Z"/>',
  down: '<path d="M17 14V3"/><path d="M9 18.1 10 14H4.2a2 2 0 0 1-1.9-2.6l2.3-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.8a2 2 0 0 0-1.8 1.1L12 22a3.1 3.1 0 0 1-3-3.9Z"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  tool: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/>',
  reply: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  prev: '<path d="m6 15 6-6 6 6"/>', next: '<path d="m6 9 6 6 6-6"/>',
};
const tpIco = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TP_I[n]}</svg>`;
const calKey = (r, t, g, i) => [r.id, t.task_id, g.name, i].join("|");

function testPanel(r, t, base) {
  ui.tpOpen = ui.tpOpen || {};
  const v = verdict(t), spec = runTest(r, t.task_id);
  // Follow the results table's visible order (filters included) when it has this test; else the report's order.
  const visible = typeof resultsRowIds === "function" ? resultsRowIds() : [];
  const order = visible.includes(t.task_id) ? visible : (r.report?.tasks || []).map((x) => x.task_id);
  const tasks = order, idx = order.indexOf(t.task_id);
  const q = typeof runRoute === "function" ? runRoute().q : "";
  const link = (goal) => (typeof runHref === "function" ? runHref(r.id, goal, q) : `#/runs/${r.id}${goal ? `/${encodeURIComponent(goal)}` : ""}`);
  const prev = order[idx - 1], next = order[idx + 1];
  const firstMsg = t.conversation?.turns?.[0]?.user?.content;
  const title = spec ? testTitle(spec) : firstMsg || t.task_id;
  const who = spec ? testWho(spec) : "";
  const label = v === "pass" ? "Passed" : v === "error" ? "Didn't finish" : v === "none" ? "No checks" : "Failed";
  const tone = v === "pass" ? "ok" : v === "error" ? "warn" : v === "none" ? "" : "bad";
  if (ui.tpPop) queueMicrotask(tpFocusNote);
  return `<div class="tp">
    <header class="tp-head">
      <div class="tp-top">
        <div class="tp-status"><span class="badge ${tone}">${label}</span>${tpBaseline(t, base)}</div>
        <div class="tp-ctl">${rawBtn("Whole test result", t)}
        <div class="tp-nav">
          <button class="iconbtn" ${prev ? `data-href="${esc(link(prev))}"` : "disabled"} aria-label="Previous test" title="Previous test (k)">${tpIco("prev")}</button>
          <span class="xs muted">${idx + 1} of ${tasks.length}</span>
          <button class="iconbtn" ${next ? `data-href="${esc(link(next))}"` : "disabled"} aria-label="Next test" title="Next test (j)">${tpIco("next")}</button>
        </div>
        <button class="iconbtn" data-href="${esc(link(null))}" aria-label="Close" title="Close">${ico("x")}</button></div>
      </div>
      <h2 class="tp-title">${esc(title)}</h2>
      <div class="tp-meta">${who ? `<span>Asked by ${esc(who)}</span>` : ""}${t.metrics?.latency_seconds != null ? `<span>Took ${dur(t.metrics.latency_seconds)}</span>` : ""}</div>
    </header>
    ${t.error ? tpError(t.error) : ""}
    ${tpChecks(r, t, spec)}
    ${tpSteps(r, t, spec)}
    ${tpSent(r, t, spec)}
  </div>`;
}

/* ---------- header bits ---------- */
function tpBaseline(t, base) {
  const b = base?.report?.tasks?.find((x) => x.task_id === t.task_id);
  if (!b) return "";
  const was = verdict(b), now = verdict(t);
  const word = (x) => (x === "pass" ? "passed" : x === "error" ? "didn't finish" : "failed");
  const chip = was === now ? `<span class="tp-chip">No change</span>`
    : now === "pass" ? `<span class="tp-chip ok">Fixed</span>` : was === "pass" ? `<span class="tp-chip bad">Newly failing</span>` : `<span class="tp-chip">Changed</span>`;
  return `<span class="tp-last xs muted">Last run: ${word(was)}</span>${chip}`;
}
function tpError(e) {
  const code = (e.code || "").replace(/^TASK_ERROR_CODE_/, "");
  const where = /CONVERSATION/.test(e.phase || "") ? " It stopped during the conversation." : /GRAD/.test(e.phase || "") ? " It stopped while grading." : "";
  const tries = e.attempts > 1 ? ` Moveworks tried ${e.attempts} times.` : "";
  const fix = code === "TIMEOUT"
    ? "Look at the last step under What happened to see where it got stuck. Often a tool never answered. Run the test again; if it keeps timing out, check that system in Setup."
    : "Run the test again. If it keeps happening, share this run with Moveworks support.";
  const why = code === "TIMEOUT" ? "It ran out of time." : `Reason: ${humanize(code.toLowerCase()) || "unknown"}.`;
  return `<div class="alert warn tp-err">${ico("alert")}<div class="grow"><b>This test didn't finish, so it wasn't graded</b>
    <span class="small">${esc(e.message || why)}${esc(where)}${esc(tries)}</span>
    <span class="small tp-try"><b>What to try:</b> ${esc(fix)}</span></div></div>`;
}

/* ---------- checks with inline thumbs ---------- */
function tpCheckRows(t, spec) {
  const rows = [];
  for (const g of t.graders || []) {
    const sg = (spec?.graders || []).find((x) => x.name === g.name);
    const as = g.judge?.assertions || [];
    if (as.length) { as.forEach((a, i) => { const m = String(a.text || "").match(/^([^:]{1,40}):\s+(.+)$/s); rows.push({ g, i, passed: !!a.passed, tag: m ? m[1] : "", text: m ? m[2] : a.text }); }); continue; }
    const passed = g.status === "GRADER_STATUS_PASSED";
    if (/TOOL_SEQUENCE/.test(g.type)) rows.push({ g, i: 0, passed, tag: "Tools", text: sg?.expected_sequence?.length ? `Uses ${sg.expected_sequence.map(toolName).join(", then ")}` : `Uses the expected tools (${humanize(g.name)})` });
    else if (/DETERMINISTIC|DATA/.test(g.type) || sg?.type === "deterministic") rows.push({ g, i: 0, passed, tag: "Data", text: sg?.desc || (sg ? `Data check "${humanize(sg.name)}" returns ${sg.expected_value}` : humanize(g.name)) });
    else rows.push({ g, i: 0, passed, tag: "", text: humanize(g.name) });
  }
  return rows;
}
function tpChecks(r, t, spec) {
  const rows = tpCheckRows(t, spec);
  if (!rows.length) return `<section class="tp-sec"><div class="tp-sec-h"><h3>Checks</h3></div><div class="tp-empty small muted">${t.error ? "No checks ran because the test didn't finish." : "No checks ran on this test."}</div></section>`;
  const nPass = rows.filter((x) => x.passed).length;
  const nDis = rows.filter((x) => S.calibration[calKey(r, t, x.g, x.i)]?.verdict === "disagree").length;
  return `<section class="tp-sec"><div class="tp-sec-h"><h3>Checks</h3><span class="xs muted">${nPass} of ${rows.length} passed${nDis ? ` · you disagree with ${nDis}` : ""}</span></div>
    <div class="tp-checks">${rows.map((x) => tpCheck(r, t, spec, x)).join("")}</div>
    <p class="xs faint tp-hint">Thumbs up if you agree with a grade, thumbs down if you don't. The judge doesn't explain itself, so your marks show which checks to reword.</p></section>`;
}
function tpCheck(r, t, spec, x) {
  const key = calKey(r, t, x.g, x.i), cal = S.calibration[key] || {}, dis = cal.verdict === "disagree";
  const data = `data-run="${esc(r.id)}" data-goal="${esc(t.task_id)}" data-g="${esc(x.g.name)}" data-i="${x.i}"`;
  const pop = ui.tpPop?.key === key;
  return `<div class="tp-check ${dis ? "dis" : ""}">
    <span class="result-ico ${x.passed ? "ok" : "bad"}" title="${x.passed ? "The judge said it did this" : "The judge said it didn't do this"}">${ico(x.passed ? "check" : "x")}</span>
    <div class="tp-ctext"><span>${esc(x.text)}</span>${x.tag ? ` <span class="tp-tag">${esc(x.tag)}</span>` : ""}
      ${dis ? `<div class="tp-cnote xs">${cal.note ? `<span class="muted">Your note: </span>${esc(cal.note)} · <button class="link xs" data-act="tp-note" ${data}>Edit</button>` : `<button class="link xs" data-act="tp-note" ${data}>Add a note</button>`}${spec?.file ? ` · <button class="link xs" data-act="edit-test" data-file="${esc(spec.file)}" data-goal="${esc(t.task_id)}">Reword this check</button>` : ""}</div>` : ""}
    </div>
    <div class="tp-thumbs" role="group" aria-label="Do you agree with this grade?">
      <button class="tp-thumb up" data-act="tp-thumb" data-v="agree" ${data} aria-pressed="${cal.verdict === "agree"}" aria-label="I agree with this grade" title="I agree with this grade">${tpIco("up")}</button>
      <button class="tp-thumb down" data-act="tp-thumb" data-v="disagree" ${data} aria-pressed="${dis}" aria-label="I don't agree with this grade" title="I don't agree with this grade">${tpIco("down")}</button>
    </div>
    ${pop ? `<div class="tp-pop" role="dialog" aria-label="Why you disagree">
      <label for="tp-note" class="small"><b>You don't agree with this grade</b></label>
      <textarea id="tp-note" class="input" rows="3" placeholder="What did the judge get wrong? (optional)">${esc(ui.tpPop.draft || "")}</textarea>
      <div class="row"><span class="xs faint grow">⌘ Enter to save</span><button class="btn sm ghost" data-act="tp-pop-close">Cancel</button><button class="btn sm primary" data-act="tp-pop-save">Save</button></div>
    </div>` : ""}
  </div>`;
}
function tpFocusNote() {
  const ta = document.getElementById("tp-note");
  if (!ta || document.activeElement === ta) return;
  ta.focus({ preventScroll: true }); ta.setSelectionRange(ta.value.length, ta.value.length);
}
async function tpSave(runId, goal, grader, index, verdictVal, note) {
  const key = [runId, goal, grader, index].join("|");
  if (verdictVal) S.calibration[key] = { verdict: verdictVal, note: note || "", at: new Date().toISOString() }; else delete S.calibration[key];
  render();
  try { await api("PUT", "/api/calibration", { run_id: runId, goal_id: goal, grader, index: Number(index), verdict: verdictVal, note: note || "" }); }
  catch (er) { toast(`Couldn't save your mark: ${er.message}`); }
}
ACTIONS["tp-thumb"] = async (el) => {
  const d = el.dataset, key = [d.run, d.goal, d.g, d.i].join("|"), cur = S.calibration[key];
  const next = cur?.verdict === d.v ? null : d.v;
  ui.tpPop = next === "disagree" ? { key, run: d.run, goal: d.goal, g: d.g, i: d.i, draft: cur?.note || "" } : null;
  await tpSave(d.run, d.goal, d.g, d.i, next, next === "disagree" ? cur?.note : "");
};
ACTIONS["tp-note"] = async (el) => {
  const d = el.dataset, key = [d.run, d.goal, d.g, d.i].join("|");
  ui.tpPop = { key, run: d.run, goal: d.goal, g: d.g, i: d.i, draft: S.calibration[key]?.note || "" };
  render();
};
ACTIONS["tp-pop-close"] = async () => { ui.tpPop = null; render(); };
ACTIONS["tp-pop-save"] = async () => {
  const p = ui.tpPop; if (!p) return;
  const note = (document.getElementById("tp-note")?.value ?? p.draft ?? "").trim();
  ui.tpPop = null;
  await tpSave(p.run, p.goal, p.g, p.i, "disagree", note);
  toast(note ? "Note saved" : "Marked as disagree");
};
document.addEventListener("input", (e) => { if (e.target.id === "tp-note" && ui.tpPop) ui.tpPop.draft = e.target.value; });
document.addEventListener("keydown", (e) => {
  if (!ui.tpPop) return;
  if (e.key === "Escape") { e.preventDefault(); ui.tpPop = null; render(); }
  else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.target.id === "tp-note") { e.preventDefault(); ACTIONS["tp-pop-save"](); }
});
document.addEventListener("click", (e) => {
  if (!ui.tpPop || e.target.closest(".tp-pop,[data-act='tp-thumb'],[data-act='tp-note']")) return;
  // Clicking away keeps a typed note instead of throwing it away.
  const p = ui.tpPop, draft = (p.draft || "").trim(), had = S.calibration[p.key]?.note || "";
  ui.tpPop = null;
  if (draft && draft !== had) tpSave(p.run, p.goal, p.g, p.i, "disagree", draft); else render();
});
document.addEventListener("toggle", (e) => { const k = e.target?.dataset?.tpOpen; if (k) ui.tpOpen[k] = e.target.open; }, true);

/* ---------- what happened, as steps ---------- */
const TP_WORDS = { servicenow: "ServiceNow", jwks: "JWKS", hr: "HR", it: "IT", api: "API", mcp: "MCP", sap: "SAP", workday: "Workday", jira: "Jira", okta: "Okta" };
const tpSystem = (n) => String(n || "").replace(/[_-]connector$/i, "").split(/[_\s-]+/).filter(Boolean).map((w, i) => TP_WORDS[w.toLowerCase()] || (i ? w : w[0].toUpperCase() + w.slice(1))).join(" ");
function tpCalls(raw) {
  const groups = new Map();
  for (const c of raw || []) { const k = c.call_id || Math.random(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); }
  return [...groups.values()].map((g) => ({ ...mergeCalls(g)[0], raw: g, done: g.some((c) => c.status && !/IN_PROGRESS/.test(c.status)),
    connectors: (g.find((c) => (c.connectors || []).length) || {}).connectors || [], at: g[0].requested_at }));
}
function tpVal(x) {
  if (x == null || x === "") return "—";
  if (Array.isArray(x)) return x.every((y) => y == null || typeof y !== "object") ? x.join(", ") : `${x.length} item${x.length === 1 ? "" : "s"}`;
  if (typeof x === "object") { const e = Object.entries(x); return e.length ? e.slice(0, 4).map(([k, y]) => `${humanize(k)}: ${typeof y === "object" && y ? "…" : y}`).join(", ") + (e.length > 4 ? ", …" : "") : "—"; }
  return String(x);
}
const tpTrim = (s, n = 160) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
function tpKv(obj) {
  // Flatten to plain "key: value" rows. Wrappers like {result: {...}} are opened one level.
  const out = [];
  (function walk(v, label, depth) {
    if (out.length >= 8) return;
    if (v && typeof v === "object" && !Array.isArray(v) && depth < 2 && Object.keys(v).length) { for (const [k, x] of Object.entries(v)) walk(x, k, depth + 1); return; }
    out.push([label ? humanize(label) : "Value", tpTrim(tpVal(v))]);
  })(obj, "", 0);
  return out.length ? `<div class="tp-kv">${out.map(([k, x]) => `<span class="k">${esc(k)}</span><span>${esc(x)}</span>`).join("")}</div>` : "";
}
function tpFailText(c) {
  let msg = null;
  (function walk(v, k) { if (msg || v == null) return; if (typeof v === "string") { if (/message|detail|reason|description/i.test(k) && v.trim()) msg = v.trim(); return; } if (typeof v === "object") for (const [kk, x] of Object.entries(v)) walk(x, kk); })(c.output, "");
  const code = callError(c);
  return msg || (code && code !== "an error" ? humanize(code.toLowerCase()) : "It returned an error");
}
function tpSteps(r, t, spec) {
  const turns = t.conversation?.turns || [];
  const cfg = r.inputs?.config, setupNames = new Set((cfg?.connector_map || []).map((c) => c.name));
  const miss = unmapped(r), missNames = miss.map(connectorOf).filter(Boolean);
  const who = (spec ? testWho(spec) : "").split(",")[0].trim() || "The person";
  const steps = [];
  turns.forEach((tu, ti) => {
    if (tu.user) steps.push({ kind: "person", key: `${ti}u`, title: `${who} said`, sub: "Simulated person", right: clock(tu.user.created_at), open: true,
      body: `<div class="tp-said">${esc(tu.user.content)}</div>` });
    tpCalls(tu.trajectory?.tool_calls).forEach((c, ci) => {
      const err = c.done ? callError(c) : null, stuck = !c.done;
      const name = toolName(c.tool.id || c.tool.name);
      const conns = c.connectors.map((x) => {
        const notInSetup = cfg && miss.length && !setupNames.has(x.name);
        const row = (cfg?.connector_map || []).find((y) => y.name === x.name);
        const mode = notInSetup ? `<span class="tp-chip warn">Not in Setup</span>` : (row?.mode || x.mode || "").match(/AS_IS/i) ? `<span class="tp-chip">Real system</span>` : `<span class="tp-chip">Simulated</span>`;
        return `<span title="${esc(row?.original_URL || row?.eval_URL || x.name)}">${esc(tpSystem(x.name))}</span> ${mode}`;
      });
      const notInSetup = cfg && miss.length && c.connectors.some((x) => !setupNames.has(x.name));
      const status = stuck ? `<span class="tp-st bad">${t.error ? "No answer came back before the test stopped" : "No answer recorded"}</span>`
        : err ? `<span class="tp-st bad">Failed: ${esc(tpFailText(c))}</span>` : `<span class="tp-st ok">Worked</span>`;
      const cause = err && miss.length ? `<div class="tp-cause small">${notInSetup || !c.connectors.length
          ? `Likely cause: ${esc(missNames.join(", ") || "this system")} wasn't in Setup for this run, so its calls went nowhere.`
          : `${esc(missNames.join(", ") || "A system")} wasn't in Setup for this run. That may be why this failed.`} <button class="link small" data-href="#/setup">Open Setup</button></div>` : "";
      const args = c.args && typeof c.args === "object" ? c.args : c.args != null ? { value: c.args } : {};
      const body = `${cause}
        ${Object.keys(args).length ? `<div class="tp-lbl xs muted">What it was asked</div>${tpKv(args)}` : ""}
        ${c.output !== undefined && c.output !== null ? `<div class="tp-lbl xs muted">What came back</div>${tpKv(c.output)}` : stuck ? "" : `<div class="xs muted">Nothing came back.</div>`}
        ${rawBtn(`Tool call: ${name}`, [{ title: "What it was asked", data: args }, { title: "What came back", data: c.output ?? null }, { title: "Call records", data: c.raw }])}`;
      steps.push({ kind: "tool", key: `${ti}c${ci}`, bad: !!(err || stuck), title: `Used <b>${esc(name)}</b>`, titleHtml: true,
        sub: conns.join(`<span class="faint"> · </span>`), subHtml: true, status, right: c.ms != null ? dur(c.ms / 1000) : "", open: !!(err || stuck), body });
    });
    const msgs = tu.assistant?.messages || [];
    if (msgs.length) {
      const text = msgs.map((m) => splitReply(m.content).text).filter(Boolean).join("\n\n");
      const took = tu.user && tu.assistant.completed_at ? (ts(tu.assistant.completed_at) - ts(tu.user.created_at)) / 1000 : null;
      steps.push({ kind: "reply", key: `${ti}a`, title: "Your agent replied", sub: clock(msgs[msgs.length - 1].created_at), right: took != null ? dur(took) : "", open: true,
        body: `<div class="tp-reply">${text ? md(text) : '<span class="faint">(empty reply)</span>'}</div>` });
    } else if (tu.user) {
      steps.push({ kind: "reply", key: `${ti}a`, bad: true, title: "Your agent didn't reply", sub: t.error ? "The test stopped before an answer came back" : "", open: false, body: "" });
    }
  });
  const content = steps.length ? `<ol class="tp-steps">${steps.map((s) => {
    const k = `${r.id}|${t.task_id}|${s.key}`, open = ui.tpOpen[k] ?? s.open;
    const head = `<span class="tp-dot">${tpIco(s.kind)}</span><span class="tp-sum"><span class="tp-row"><span class="tp-t grow">${s.titleHtml ? s.title : esc(s.title)}</span>${s.right ? `<span class="xs faint tp-right">${esc(s.right)}</span>` : ""}</span>
      ${s.sub ? `<span class="tp-sub xs muted">${s.subHtml ? s.sub : esc(s.sub)}</span>` : ""}${s.status ? `<span class="tp-sub xs">${s.status}</span>` : ""}</span>`;
    return `<li class="tp-step ${s.kind} ${s.bad ? "bad" : ""}">${s.body
      ? `<details data-tp-open="${esc(k)}" ${open ? "open" : ""}><summary>${head}${ico("chev")}</summary><div class="tp-body">${s.body}</div></details>`
      : `<div class="tp-flat">${head}</div>`}</li>`;
  }).join("")}</ol>` : `<div class="tp-empty small muted">No conversation was recorded.</div>`;
  return `<section class="tp-sec"><div class="tp-sec-h"><h3>What happened</h3><span class="xs muted">${steps.filter((s) => s.kind === "tool").length || "No"} tool${steps.filter((s) => s.kind === "tool").length === 1 ? "" : "s"} used</span></div>${content}</section>`;
}

/* ---------- what was sent (collapsed) ---------- */
function tpRecordName(o) {
  if (!o || typeof o !== "object") return String(o);
  const n = [o.firstName, o.lastName].filter(Boolean).join(" ") || o.name || o.title || o.short_description || o.number || o.id;
  return n ? String(n) : "1 record";
}
function tpSent(r, t, spec) {
  const cfg = r.inputs?.config || {}, conns = cfg.connector_map || [], miss = unmapped(r).map(connectorOf).filter(Boolean);
  const seed = spec?.import_data?.collections || {};
  const k = `${r.id}|${t.task_id}|sent`, open = ui.tpOpen[k] ?? false;
  const turns = spec?.user_agent?.user_turns || [];
  const body = !spec ? `<div class="small muted">This test's details weren't saved with the run.</div>` : `
    <div class="tp-sent">
      <div><div class="tp-lbl xs muted">The simulated person</div><p class="small tp-pre">${esc((spec.user_agent?.user_agent_prompt || "").trim() || "Not described")}</p></div>
      <div><div class="tp-lbl xs muted">What they said</div>${turns.length ? `<ol class="small tp-list">${turns.map((u) => `<li>${esc(u.utterance)}</li>`).join("")}</ol>` : `<p class="small muted">No scripted messages. The person talked freely toward their goal.</p>`}</div>
      <div><div class="tp-lbl xs muted">Starting data</div>${Object.keys(seed).length ? `<ul class="small tp-list">${Object.entries(seed).map(([name, v]) => { const a = Array.isArray(v) ? v : [v];
        const noun = humanize(name).toLowerCase(); return `<li><b>${a.length} ${esc(a.length === 1 ? noun.replace(/s$/, "") : noun)}</b>${a.length ? `: ${esc(a.slice(0, 3).map(tpRecordName).join(", "))}${a.length > 3 ? ` and ${a.length - 3} more` : ""}` : ""}</li>`; }).join("")}</ul>` : `<p class="small muted">None</p>`}</div>
      <div><div class="tp-lbl xs muted">Systems in this run</div>${conns.length || miss.length ? `<ul class="small tp-list plain">${conns.map((c) => `<li><span class="tp-chip ${c.mode === "as_is" ? "warn" : ""}">${c.mode === "as_is" ? "Real system" : "Simulated"}</span> <span title="${esc(c.original_URL || c.eval_URL || "")}">${esc(tpSystem(c.name))}</span></li>`).join("")}${miss.map((m) => `<li><span class="tp-chip bad">Not in Setup</span> ${esc(m)}</li>`).join("")}</ul>` : `<p class="small muted">Not recorded.</p>`}
        ${cfg.requestor?.name ? `<p class="xs muted" style="margin:6px 0 0">Ran as ${esc(cfg.requestor.name)}</p>` : ""}</div>
      <div class="row">${rawBtn("The test as it was sent", spec)}${rawBtn("Setup for this run", cfg, "Raw setup")}</div>
    </div>`;
  return `<section class="tp-sec"><details class="tp-more" data-tp-open="${esc(k)}" ${open ? "open" : ""}><summary>${ico("chev")}<h3>What was sent</h3><span class="xs muted">The person, their messages, starting data and systems</span></summary>${body}</details></section>`;
}
