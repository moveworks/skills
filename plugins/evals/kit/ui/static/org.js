/* Org level: every suite (Home), every run across suites, Connections, and starting a new suite.
   Shared globals (S, ui, api, esc, ico, render, go, ACTIONS ...) live in core.js.
   From the helper: S.suite, S.suites, S.allRuns, S.connections, POST /api/suite to switch suites,
   POST /api/suites to create one, POST /api/connections/check, PUT /api/defaults, POST /api/tasks/approve. */
"use strict";

const SUITE_VIEWS = new Set(["overview", "tests", "runs", "compare", "setup"]);
const orgs = () => S.connections || [];
const multiOrg = () => orgs().length > 1;
const connOf = (id) => orgs().find((c) => c.id === id);
const nTasks = (n) => `${n} task${n === 1 ? "" : "s"}`;

// A run that never started has no report: say why in one plain sentence, never a code.
function startReason(lc) {
  if (lc?.error?.message) return lc.error.message;
  if (lc?.status === "EVAL_RUN_STATUS_CANCELED") return "Canceled before it finished.";
  return "It stopped before any task ran.";
}
function resultCell(last) {
  if (!last) return `<span class="faint">Not run yet</span>`;
  if (last.status === "EVAL_RUN_STATUS_QUEUED" || last.status === "EVAL_RUN_STATUS_RUNNING") return `<span class="badge live"><span class="dot live"></span>Running</span>`;
  if (last.passed == null) return `<span class="badge bad">Didn't start</span><div class="xs muted org-why clamp2">${esc(startReason({ error: last.error, status: last.status }))}</div>`;
  const f = last.total ? last.passed / last.total : 0;
  return `<div class="rs-pass"><span class="rs-bar" aria-hidden="true"><i style="width:${f * 100}%"></i></span><span><b>${last.passed}</b> of ${last.total} passed</span></div>`;
}
const verChip = (s) => `<span class="badge ver" title="Version ${s.version}${s.edited ? ", edited since the last run" : ""}">v${s.version}</span>${s.edited ? `<span class="xs muted">edited since the last run</span>` : ""}`;

/* ---------- Home: every suite ---------- */
function pageHome() {
  const suites = S.suites || [], bad = orgs().filter((c) => !c.ok), review = suites.filter((s) => s.toReview);
  const attention = [
    ...bad.map((c) => `<div class="alert bad">${ico("alert")}<div class="grow"><b>${esc(c.id)}: ${esc(c.message)}</b><span class="small">Runs in this org can't sign in until the key is replaced. ${suites.filter((s) => s.conn === c.id).map((s) => esc(s.name)).join(", ")} can't run.</span></div><button class="btn sm" data-act="replace-key" data-id="${esc(c.id)}">Replace key</button></div>`),
    ...review.map((s) => `<div class="alert warn">${ico("info")}<div class="grow"><b>${esc(s.name)}: ${nTasks(s.toReview)} to review</b><span class="small">Your coding agent drafted ${s.toReview === 1 ? "this task" : "these tasks"}. Read the graders before the first run.</span></div><button class="btn sm" data-act="open-suite" data-suite="${esc(s.id)}" data-to="tests">Review</button></div>`),
  ].join("");
  const rows = suites.map((s) => `<tr class="click" data-act="open-suite" data-suite="${esc(s.id)}">
      <td><div class="row org-name"><span class="rs-runname">${esc(s.name)}</span>${verChip(s)}</div><div class="xs muted clamp1">${esc(s.about)}</div></td>
      <td class="nowrap">${s.tasks}${s.toReview ? `<div class="xs warn-t">${s.toReview} to review</div>` : ""}</td>
      <td><div class="clamp1">${esc(s.agent)}</div>${multiOrg() ? `<div class="xs muted">${esc(s.conn)}</div>` : ""}</td>
      <td class="nowrap">${s.last ? `<div class="clamp1">${esc(s.last.title)}</div><div class="xs muted">${when(s.last.at)}</div>` : `<span class="faint">—</span>`}</td>
      <td>${resultCell(s.last)}</td></tr>`).join("");
  return `<div class="page">
    <div class="head"><div class="grow"><h1>Home</h1><p class="lede">Your suites${multiOrg() ? ` across ${orgs().length} orgs` : ""}. A suite is a set of tasks run against one agent.</p></div><button class="btn primary" data-act="new-suite">${ico("plus")}New suite</button></div>
    ${attention ? `<div class="stack org-att">${attention}</div>` : ""}
    ${suites.length ? `<div class="card rs-runs"><table class="plain org-table"><colgroup><col><col style="width:96px"><col style="width:170px"><col style="width:170px"><col style="width:206px"></colgroup>
      <thead><tr><th>Suite</th><th>Tasks</th><th>Agent</th><th>Last run</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<div class="card empty"><h2>No suites yet</h2><p>A suite is a set of tasks: things someone asks your agent, and how to grade the answer.</p><button class="btn primary" data-act="new-suite">${ico("plus")}New suite</button></div>`}
  </div>`;
}

/* ---------- All runs, across suites ---------- */
function pageAllRuns() {
  const items = [...(S.allRuns || [])].sort((a, b) => ts(b.run.status.lifecycle.created_at) - ts(a.run.status.lifecycle.created_at));
  const rows = items.map(({ suite, suiteName, conn, run: r }) => {
    const lc = r.status.lifecycle, s = runSummary(r);
    let result;
    if (r.report) { const f = s.total ? s.passed / s.total : 0; result = `<div class="rs-pass"><span class="rs-bar" aria-hidden="true"><i style="width:${f * 100}%"></i></span><span><b>${s.passed}</b> of ${s.total} passed</span></div>`; }
    else if (isLive(r)) result = `<span class="badge live"><span class="dot live"></span>${esc(progress(r).label)}</span>`;
    else result = `<span class="badge bad">Didn't start</span>`;
    return `<tr class="click" data-act="open-suite" data-suite="${esc(suite)}" data-to="runs/${esc(r.id)}">
      <td><div class="rs-runname clamp1">${esc(runTitle(r))}</div><div class="xs muted">${esc(suiteName)}${r.version ? ` · v${r.version}` : ""}${multiOrg() ? ` · ${esc(conn)}` : ""}</div></td>
      <td class="muted nowrap">${when(lc.created_at)}</td><td>${result}</td>
      <td class="xs muted">${!r.report && !isLive(r) ? esc(startReason(lc)) : ""}</td></tr>`;
  }).join("");
  return `<div class="page">
    <div class="head"><div class="grow"><h1>All runs</h1><p class="lede">Every run of every suite, newest first.</p></div></div>
    ${items.length ? `<div class="card rs-runs"><table class="plain org-table"><colgroup><col><col style="width:140px"><col style="width:200px"><col style="width:32%"></colgroup>
      <thead><tr><th>Run</th><th>Started</th><th>Result</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<div class="card rs-empty"><h2>No runs yet</h2><p>Open a suite and run its tasks.</p></div>`}
  </div>`;
}

/* ---------- Connections: one org is enough, more are optional ---------- */
function pageConnections() {
  const cards = orgs().map((c) => `<div class="card org-conn">
      <div class="row"><div class="grow"><div class="row" style="gap:8px"><b>${esc(c.id)}</b><span class="xs muted">${esc(c.region)}</span></div>
        <div class="small muted">Runs sign in as ${esc(c.user)}, ${esc(c.email)}</div></div>
        <span class="conn-status"><span class="dot ${c.ok ? "ok" : "bad"}"></span>${esc(c.message)}</span></div>
      <div class="row org-conn-foot"><span class="xs faint grow">Checked ${when(c.checked)} · used by ${(S.suites || []).filter((s) => s.conn === c.id).map((s) => esc(s.name)).join(", ") || "no suite yet"}</span>
        <button class="btn sm" data-act="test-conn" data-id="${esc(c.id)}">${ico("refresh")}Test</button><button class="btn sm ${c.ok ? "" : "primary"}" data-act="replace-key" data-id="${esc(c.id)}">Replace key</button></div>
    </div>`).join("");
  return `<div class="page setup">
    <div class="head"><div class="grow"><h1>Connections</h1><p class="lede">The Moveworks orgs your runs sign in to. Set each one once.</p></div><button class="btn" data-act="add-org">${ico("plus")}Connect another org</button></div>
    <div class="stack">${cards}</div>
    <p class="small muted org-note">Most teams need one org. To test a staging or sandbox org next to production, connect it in a second work folder.</p>
  </div>`;
}

/* ---------- sheets that hand work to the coding agent ---------- */
// The window can't make a key or draft tasks by itself: those need the coding agent. Give the user the exact words.
function agentSheet(title, lede, prompt) {
  openSheet(`<header><div class="grow"><h2 id="sheet-title">${esc(title)}</h2><p class="lede small">${lede}</p></div><button class="iconbtn" data-act="close" aria-label="Close">${ico("x")}</button></header>
    <div class="body"><div class="field"><div class="label">Say this to your coding agent</div><div class="org-prompt" id="agent-prompt">${esc(prompt)}</div></div>
      <p class="xs muted">This window updates by itself when your agent is done.</p></div>
    <footer><span class="grow"></span><button class="btn ghost" data-act="close">Close</button><button class="btn primary" data-act="copy-prompt">Copy</button></footer>`);
}
ACTIONS["copy-prompt"] = async () => { await navigator.clipboard?.writeText(document.getElementById("agent-prompt").textContent).catch(() => {}); toast("Copied. Paste it to your coding agent."); };
ACTIONS["replace-key"] = (el) => agentSheet(`Replace the key for ${el.dataset.id}`, "A new key is made on this computer by your coding agent. It never passes through this window.", `Replace the Moveworks Eval API key for the ${el.dataset.id} org.`);
ACTIONS["add-org"] = () => agentSheet("Connect another org", "Each work folder signs in to one org. Your coding agent sets up a second folder with its own key, and you open its window from there. You need to be an admin in that org, or ask one to add the key.", "Set up Moveworks evals for another org, <org name>, in a new work folder.");
ACTIONS["test-conn"] = async (el) => { const r = await api("POST", "/api/connections/check", { id: el.dataset.id }); toast(r.message); await refreshState(); };

/* ---------- switching and starting suites ---------- */
ACTIONS["open-suite"] = async (el) => {
  const id = el.dataset.suite, to = el.dataset.to || "overview";
  if (S.suite?.id !== id) { await api("POST", "/api/suite", { id }); ui.testFilter = null; ui.testQuery = ""; await refreshState(); }
  go(`#/${to}`);
};
function newSuiteSheet() {
  const N = ui.newSuite;
  const opt = (k, title, text) => `<label class="org-opt"><input type="radio" name="ns-from" value="${k}" ${N.from === k ? "checked" : ""}><span class="grow"><b>${title}</b><span class="xs muted">${text}</span></span></label>`;
  openSheet(`<header><div class="grow"><h2 id="sheet-title">New suite</h2><p class="lede small">A suite is a set of tasks run against one agent. Name it for what it tests, not for the agent.</p></div><button class="iconbtn" data-act="close" aria-label="Close">${ico("x")}</button></header>
    <div class="body">
      <div class="field"><label class="label" for="ns-name">Name</label><input class="input" id="ns-name" value="${esc(N.name)}" placeholder="For example: Password resets" autofocus></div>
      <div class="field"><label class="label" for="ns-about">What should it cover?</label><textarea class="input" id="ns-about" rows="3" placeholder="For example: people who are locked out, forgot their password, or need MFA reset">${esc(N.about)}</textarea></div>
      ${multiOrg() ? `<div class="field"><label class="label" for="ns-conn">Org</label><select class="input" id="ns-conn">${orgs().map((c) => `<option value="${esc(c.id)}">${esc(c.id)}${c.ok ? "" : ` (${esc(c.message)})`}</option>`).join("")}</select></div>` : ""}
      <div class="field"><div class="label">Where do the tasks come from?</div><div class="stack" style="gap:8px">
        ${opt("draft", "Your coding agent drafts them", "From what it should cover. You get tasks, seed data and graders to review.")}
        ${opt("upload", "Turn a file into tasks", "A spreadsheet of questions and expected answers, or existing task files. Your coding agent reads it.")}
        ${opt("write", "Write them yourself", "Start with an empty suite.")}</div></div>
      <div id="ns-err"></div>
    </div>
    <footer><span class="grow"></span><button class="btn ghost" data-act="close">Cancel</button><button class="btn primary" data-act="create-suite">Create suite</button></footer>`);
}
ACTIONS["new-suite"] = () => { ui.newSuite = { name: "", about: "", from: "draft" }; newSuiteSheet(); };
ACTIONS["create-suite"] = async () => {
  const $ = (id) => document.getElementById(id), name = $("ns-name").value.trim(), about = $("ns-about").value.trim();
  const from = document.querySelector('input[name="ns-from"]:checked')?.value || "draft";
  if (!name) { $("ns-err").innerHTML = `<div class="alert bad">${ico("alert")}<div class="grow small">Give the suite a name.</div></div>`; return; }
  await api("POST", "/api/suites", { name, about, conn: $("ns-conn")?.value, from });
  await refreshState();
  if (from === "draft") { go("#/tests"); agentSheet(`Draft tasks for ${name}`, "Drafting needs your coding agent. The tasks show up here as it writes them, marked for review.", `Draft tasks for my "${name}" suite: ${about || "<what it should cover>"}`); }
  else if (from === "write") { closeSheet(); go("#/tests"); openEditor(null, null); }
  else { go("#/tests"); agentSheet(`Turn a file into tasks for ${name}`, "Your coding agent reads the file on your computer and writes a task for each row. They show up here as it writes them, marked for review.", `Turn <path to your file> into tasks for my "${name}" suite.`); }
};
ACTIONS["approve-drafts"] = async () => { await api("POST", "/api/tasks/approve"); toast("Marked as reviewed"); await refreshState(); };

/* ---------- Setup: defaults every task shares ---------- */
function defaultsSection() {
  const d = S.suite?.defaults || {};
  return `<section class="setsec"><div class="about"><h2>Defaults for every task</h2><p>What every task in this suite shares. A task adds its own goal and seed data on top.</p></div>
    <div class="card"><div class="fields">
      <div class="field"><label for="f-person">The simulated person</label><div class="help">Who the AI plays. Every new task starts from this, and your coding agent uses it when it drafts tasks. A task adds what they want.</div><textarea class="input" id="f-person" rows="2">${esc(d.person || "")}</textarea></div>
      <div class="field"><label for="f-date">Today's date in every task</label><div class="help">Pinned so "next Friday" means the same day on every run. Leave empty to use the real date.</div><input class="input" id="f-date" type="date" value="${esc(d.date || "")}" style="max-width:200px"></div>
      <div class="field"><label>Shared seed data</label><div class="help">People, tickets and other records every task starts with.</div><div class="row" style="gap:10px"><span class="small grow">${esc(d.seedNote || "None yet")}</span><button type="button" class="btn sm" data-act="shared-seed">Change</button></div></div>
    </div></div></section>
  <section class="setsec"><div class="about"><h2>Version</h2><p>The first change after a run starts the next version. Every run records the version it used, so results stay comparable.</p></div>
    <div class="card"><div class="fields"><div class="row" style="gap:8px">${S.suite ? verChip(S.suite) : ""}<span class="grow"></span><span class="xs muted">${S.runs.length ? `${S.runs.length} run${S.runs.length === 1 ? "" : "s"} so far` : "No runs yet"}</span></div></div></div></section>`;
}
ACTIONS["shared-seed"] = () => agentSheet("Change the shared seed data", "Your coding agent adds the records to every task in this suite. Each task keeps its own records too.", `Add these records to every task in my "${S.suite?.name || "current"}" suite: <the people, tickets or other records>.`);
