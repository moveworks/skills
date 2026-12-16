/* Tests screen.
   Owner while the UI is being reworked: visual pass. Shared globals (S, ui, api, esc, ico, render, go, ACTIONS ...) live in core.js. */
"use strict";

/* Extra icons for the sidebar, Tests and Setup. Added to the shared set so any screen can use them. */
Object.assign(I, {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  folder: '<path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/>',
  updown: '<path d="m8 9 4-4 4 4M8 15l4 4 4-4"/>',
  file: '<path d="M14 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V7.5z"/><path d="M14 3v4.5h4.5"/>',
  user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  msg: '<path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 17h-8l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 5z"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2"/>',
  circle: '<circle cx="12" cy="12" r="8"/>',
  bolt: '<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>',
  server: '<rect x="4" y="4" width="16" height="7" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/><path d="M8 7.5h.01M8 16.5h.01"/>',
});

/* Most recent result for a test, with the run it came from. */
function lastResultInfo(goal) {
  for (const r of S.runs) { const t = r.report?.tasks?.find((x) => x.task_id === goal); if (t) return { v: verdict(t), run: r, at: r.status?.lifecycle?.created_at }; }
  return null;
}
const RESULT_BADGE = {
  pass: `<span class="badge ok">${ico("check")}Passed</span>`,
  fail: `<span class="badge bad">${ico("x")}Failed</span>`,
  error: `<span class="badge warn">${ico("alert")}Didn't finish</span>`,
  none: `<span class="badge">No checks ran</span>`,
};
const TEST_FILTERS = [
  ["all", "All"], ["failing", "Failing"], ["passing", "Passing"], ["notrun", "Not run yet"], ["nochecks", "No checks"],
];
function testBucket(t, info) {
  return { failing: !!info && info.v !== "pass", passing: info?.v === "pass", notrun: !info, nochecks: !passIf(t).length };
}

/* ---------- Tests ---------- */
function pageTests() {
  const tests = allTests(), broken = S.files.filter((f) => f.error), agent = S.agent.label || "Your agent";
  const rows = tests.map((t) => ({ t, info: lastResultInfo(t.goal_id), checks: passIf(t), who: testWho(t) }));
  const f = ui.testFilter || "all", q = (ui.testQuery || "").trim().toLowerCase();
  const counts = Object.fromEntries(TEST_FILTERS.map(([k]) => [k, k === "all" ? rows.length : rows.filter((r) => testBucket(r.t, r.info)[k]).length]));
  const shown = rows.filter((r) => (f === "all" || testBucket(r.t, r.info)[f])
    && (!q || [testTitle(r.t), r.who, r.t.file, r.t.goal_id, ...r.checks].join(" ").toLowerCase().includes(q)));
  const multiFile = new Set(tests.map((t) => t.file)).size > 1 || broken.length;

  const actions = `${tests.length ? `<button class="btn" data-act="run">${ico("play")}Run tasks</button>` : ""}<button class="btn primary" data-act="new-test">${ico("plus")}Add a task</button>`;
  const brokenHtml = broken.map((bf) => `<div class="alert bad">${ico("alert")}<div class="grow"><b>${esc(bf.name)} can't be read</b><span class="small">${esc(bf.error.split("\n")[0])}</span></div><button class="btn sm" data-act="raw-file" data-file="${esc(bf.name)}">Fix it</button></div>`).join("");

  if (!tests.length) {
    return `${topbar([{ label: "Home", href: "#/home" }, { label: S.suite?.name || agent, href: "#/overview" }, { label: "Tasks" }], actions)}
    <div class="page full">${brokenHtml ? `<div class="stack" style="margin-bottom:16px">${brokenHtml}</div>` : ""}
      <div class="card empty tests-empty"><div class="tests-empty-ico">${ico("tests")}</div><h2>No tasks yet</h2><p>A task is a question someone would ask your agent, and what a good answer looks like.</p><button class="btn primary" data-act="new-test">${ico("plus")}Add your first task</button></div>
      ${filesNote()}</div>`;
  }

  return `${topbar([{ label: "Home", href: "#/home" }, { label: S.suite?.name || agent, href: "#/overview" }, { label: "Tasks" }], actions)}
  <div class="page full">
    <div class="head tests-head"><div class="grow"><h1>Tasks</h1><p class="lede">Each task is one conversation: who is asking, what they say, and what a good answer does.</p></div></div>
    ${brokenHtml ? `<div class="stack" style="margin-bottom:14px">${brokenHtml}</div>` : ""}
    ${S.suite?.toReview ? `<div class="alert warn" style="margin-bottom:14px">${ico("info")}<div class="grow"><b>${S.suite.toReview} drafted task${S.suite.toReview === 1 ? "" : "s"} to review</b><span class="small">Your coding agent wrote ${S.suite.toReview === 1 ? "it" : "them"}. Open each one and read its graders: they decide what counts as a pass.</span></div><button class="btn sm" data-act="approve-drafts">Mark all reviewed</button></div>` : ""}
    <div class="tbar">
      <label class="search">${ico("search")}<input id="t-search" type="search" placeholder="Search tasks" value="${esc(ui.testQuery || "")}" aria-label="Search tasks" autocomplete="off"></label>
      <div class="chips" role="group" aria-label="Show">${TEST_FILTERS.map(([k, label]) => counts[k] || k === "all" || k === f ? `<button type="button" class="chip" data-act="test-filter" data-f="${k}" aria-pressed="${k === f}">${label}<span class="n">${counts[k]}</span></button>` : "").join("")}</div>
      <span class="grow"></span><span class="xs muted">${shown.length === rows.length ? `${rows.length} task${rows.length === 1 ? "" : "s"}` : `${shown.length} of ${rows.length}`}</span>
    </div>
    <div class="card tests-table"><table class="plain">
      <colgroup><col><col style="width:21%"><col style="width:84px"><col style="width:196px">${multiFile ? `<col style="width:11%">` : ""}<col style="width:${isAdvanced() ? 96 : 40}px"></colgroup>
      <thead><tr><th>${ico("msg")}Task</th><th>${ico("user")}Asked by</th><th class="num">${ico("list")}Checks</th><th>${ico("circle")}Last result</th>${multiFile ? `<th>${ico("file")}File</th>` : ""}<th></th></tr></thead>
      <tbody>${shown.length ? shown.map(({ t, info, checks, who }) => {
        const raw = { ...t }; delete raw.file;
        return `<tr class="click" data-act="edit-test" data-file="${esc(t.file)}" data-goal="${esc(t.goal_id)}" tabindex="0" aria-label="Edit task: ${esc(testTitle(t))}">
          <td><div class="tq clamp1" title="${esc(testTitle(t))}">${esc(testTitle(t))}</div>${checks[0] ? `<div class="tc clamp1">${esc(checks[0])}${checks.length > 1 ? ` <span class="faint">+${checks.length - 1} more</span>` : ""}</div>` : ""}</td>
          <td class="muted"><div class="clamp1" title="${esc(who)}">${who ? esc(who) : `<span class="faint">Anyone</span>`}</div></td>
          <td class="num">${checks.length ? checks.length : `<span class="badge warn" title="Add what a good answer does">None</span>`}</td>
          <td>${info ? `<div class="row" style="gap:8px">${RESULT_BADGE[info.v] || RESULT_BADGE.none}<span class="xs faint clamp1">${esc(when(info.at))}</span></div>` : `<span class="faint small">Not run yet</span>`}</td>
          ${multiFile ? `<td class="muted small"><div class="clamp1" title="${esc(t.file)}">${esc(t.file.replace(/\.ya?ml$/i, ""))}</div></td>` : ""}
          <td class="ta">${rawBtn("Task", raw)}<span class="go">${ico("chev")}</span></td></tr>`;
      }).join("") : `<tr><td colspan="${multiFile ? 6 : 5}"><div class="empty" style="padding:28px 12px"><b style="color:var(--text)">No tasks match</b><div class="small">Try a different search or filter.</div><button class="btn sm" data-act="test-clear" style="margin-top:12px">Show all tasks</button></div></td></tr>`}</tbody>
    </table></div>
    ${filesNote()}
  </div>`;
}
const filesNote = () => `<p class="xs faint files-note">${ico("folder")}<span>Tasks are saved as files in <code>${esc(S.workspace.split("/").slice(-2).join("/"))}/tasks</code>. Changes your coding agent makes there show up here right away.</span></p>`;

ACTIONS["test-filter"] = (el) => { ui.testFilter = el.dataset.f; render(); };
ACTIONS["test-clear"] = () => { ui.testFilter = "all"; ui.testQuery = ""; render(); };

/* Search: re-render on each keystroke, and keep focus + caret through any re-render (live updates included). */
document.addEventListener("input", (e) => {
  if (e.target.id !== "t-search") return;
  ui.testQuery = e.target.value; ui.testCaret = e.target.selectionStart; ui.testSearchFocus = true; render();
});
document.addEventListener("focusin", (e) => { if (e.target.id === "t-search") ui.testSearchFocus = true; });
document.addEventListener("focusout", (e) => {
  const n = e.target; if (n.id !== "t-search") return;
  setTimeout(() => { if (n.isConnected) ui.testSearchFocus = false; }, 0);   // removed by a re-render: keep focus intent
});
new MutationObserver(() => {
  if (!ui.testSearchFocus || document.getElementById("sheet")?.classList.contains("open")) return;
  const n = document.getElementById("t-search");
  if (!n) { ui.testSearchFocus = false; return; }
  if (document.activeElement !== n) { n.focus({ preventScroll: true }); const c = ui.testCaret ?? n.value.length; n.setSelectionRange(c, c); }
}).observe(document.getElementById("root"), { childList: true });

/* Keyboard: Enter or Space opens clickable rows and cards that aren't buttons. */
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const el = e.target;
  if (el.matches?.('tr.click[data-act], .livecard[data-href], [role="link"][data-href]')) { e.preventDefault(); el.click(); }
  if (el.id === "t-search" && e.key === "Enter") e.preventDefault();
});
