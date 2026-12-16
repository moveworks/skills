/* Failure grouping ("issues", like Braintrust Patterns). Owner: overview.

   Contract other screens may call:

   issueGroups(runs = S.runs) -> Issue[]   (memoized per runs array; only finished runs with a report count)
     Issue = {
       key        stable id, e.g. "missing:servicenow jwks", "check:no fabrication does not state ..."
       title      plain-English name ("Servicenow JWKS isn't in Setup")
       why        one sentence
       short      very short reason for the ?why= chip on the results page
       fix        { label, href } or { label, act, file?, goal?, goals? }  (act = data-act name)
       severity   "high" | "medium" | "low"
       category   "Setup" | "System problem" | "Didn't finish" | "Missed check"
       status     "open"  = it happened in the latest run that included those tests
                  "fixed" = it happened before, but not in the latest run that included those tests
       tests      [{ run: runId, task: testId }]   every occurrence, newest run first
       testIds    distinct test ids (count = testIds.length)
       runs       [{ id, title, at, tests: [testId] }]   runs it happened in, newest first
       count, runCount, firstSeen, lastSeen (ISO), runId (latest run it happened in)
       fixedIn    { id, title, at } | null   the newer run where it no longer happened
       href       "#/runs/<runId>?only=<ids>&why=<short>"  the latest affected run, filtered to those tests
     }
   Ordered: open before fixed, then severity, then number of tests, then most recent.

   issueCauses(run, task) -> [{ key, kind, ... }]  the primary cause(s) of one failed test (empty if it passed).
   issuesFor(runId, testId) -> Issue[]  the issues one test result belongs to.

   One test result gets one cause: didn't finish > tool failure (missing system if the run warned about one,
   otherwise system not reachable) > each missed check. A missed check caused by a failed tool call is a symptom,
   so it is folded into the tool issue. */
"use strict";

const ISSUE_SEV = { high: 0, medium: 1, low: 2 };
const ISSUE_RISKY = /fabricat|halluc|invent|made.?up|safety|privacy|private|secur|harm|pii|leak|confidential/i;
const issueNorm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const issueAt = (r) => r.status?.lifecycle?.created_at || r.report?.generated_at || "";
const issuePlural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const issueAnd = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// "Correctness: Lists each ticket" -> { label: "Correctness", text: "Lists each ticket" }
function issueSplitCheck(text) {
  const s = String(text || "").trim(), m = s.match(/^([A-Za-z][\w &/-]{0,28}):\s+(.+)$/s);
  return m ? { label: m[1].trim(), text: m[2].trim() } : { label: "", text: s };
}

function issueCauses(r, t) {
  const v = verdict(t);
  if (v === "pass") return [];
  if (v === "error" || t.error) {
    const code = String(t.error?.code || t.status || "unknown").replace(/^TASK_(ERROR_CODE|STATUS)_/, "");
    return [{ key: `unfinished:${code.toLowerCase()}`, kind: "unfinished", code, message: t.error?.message, attempts: t.error?.attempts }];
  }
  const calls = (t.conversation?.turns || []).flatMap((tu) => mergeCalls(tu.trajectory?.tool_calls));
  const bad = calls.find((c) => callError(c));
  if (bad) {
    const tool = toolName(bad.tool.id || bad.tool.name), error = callError(bad), warn = unmapped(r);
    if (warn.length) {
      const systems = [...new Set(warn.map((w) => connectorOf(w) || "A system"))];
      return [{ key: `missing:${issueNorm(systems.join(" + "))}`, kind: "missing", systems, tool, error }];
    }
    return [{ key: `unreachable:${issueNorm(tool)}`, kind: "unreachable", tool, error }];
  }
  if (v === "none") return [{ key: "nochecks", kind: "nochecks" }];
  const out = [];
  for (const g of t.graders || []) {
    if (g.status === "GRADER_STATUS_PASSED") continue;
    const missed = (g.judge?.assertions || []).filter((a) => !a.passed);
    if (missed.length) for (const a of missed) { const c = issueSplitCheck(a.text); out.push({ key: `check:${issueNorm(a.text)}`, kind: "check", label: c.label, text: c.text }); }
    else out.push({ key: `grader:${issueNorm(g.name) || "unnamed"}`, kind: "grader", name: g.name || "", type: g.type || "" });
  }
  if (!out.length) out.push({ key: "grader:unnamed", kind: "grader", name: "", type: "" });
  return out.filter((c, i) => out.findIndex((x) => x.key === c.key) === i);
}

// Plain words for one group. n = distinct tests, runs = runs it happened in.
function issueDescribe(c, testIds, runCount) {
  const n = testIds.length, times = runCount > 1 ? ` in ${runCount} runs` : "";
  const one = n === 1 ? allTests().find((t) => t.goal_id === testIds[0]) : null;
  const openTest = one ? { label: "Open the task", act: "edit-test", file: one.file, goal: one.goal_id } : { label: "Open tasks", href: "#/tests" };
  switch (c.kind) {
    case "missing": {
      const names = issueAnd(c.systems), many = c.systems.length > 1;
      return { title: `${names} ${many ? "aren't" : "isn't"} in Setup`, category: "Setup", severity: "high",
        why: `Setup didn't list ${names}, which your agent uses, so calls like ${c.tool} failed and the agent had nothing to answer with.`,
        short: `${names} ${many ? "were" : "was"} missing from Setup`, fix: { label: "Open Setup", href: "#/setup" } };
    }
    case "unreachable":
      return { title: `${c.tool} couldn't reach its system`, category: "System problem", severity: "high",
        why: `The agent called ${c.tool} and got "${humanize(String(c.error).toLowerCase())}" back. Check that system's address and sign-in in Setup.`,
        short: `${c.tool} failed`, fix: { label: "Open Setup", href: "#/setup" } };
    case "unfinished": {
      const timeout = /TIME/.test(c.code), tries = c.attempts > 1 ? ` Moveworks tried ${c.attempts} times.` : "";
      return { title: timeout ? (n > 1 ? "Conversations run out of time" : "The conversation runs out of time") : `${n > 1 ? "Tasks don't" : "The task doesn't"} finish: ${humanize(c.code.toLowerCase())}`,
        category: "Didn't finish", severity: n > 2 || runCount > 1 ? "high" : "medium",
        why: `${c.message ? c.message.replace(/\.?$/, ".") : "The conversation stopped before it finished, so nothing was graded."}${tries} Try again; if it keeps happening, make the task shorter.`,
        short: timeout ? "Didn't finish in time" : "Didn't finish", fix: { label: n > 1 ? "Run these again" : "Run it again", act: "issue-rerun", goals: testIds.join(",") } };
    }
    case "check":
      return { title: `Missed: “${c.text}”`, category: "Missed check",
        severity: ISSUE_RISKY.test(`${c.label} ${c.text}`) ? "high" : runCount > 1 || n > 1 ? "medium" : "low",
        why: `${c.label ? `${c.label} check. ` : ""}The judge said the reply didn't do this${times}${n > 1 ? ` across ${n} tasks` : ""}. Change the agent, or reword the check if it asks for the wrong thing.`,
        short: `Missed: ${c.text.length > 70 ? `${c.text.slice(0, 68)}…` : c.text}`,
        fix: one ? { ...openTest, label: "Reword this check" } : openTest };
    case "grader": {
      const seq = /SEQUENCE/i.test(c.type), data = /DETERMIN|SQL/i.test(c.type);
      return { title: c.name ? `The "${humanize(c.name)}" check didn't pass` : "A check didn't pass", category: "Missed check", severity: runCount > 1 || n > 1 ? "medium" : "low",
        why: seq ? "The agent didn't use the tools in the order the task expects." : data ? "A data check didn't return the value the task expects." : "A check failed without saying which part was missed.",
        short: c.name ? `Missed: ${humanize(c.name)}` : "A check failed", fix: openTest };
    }
    default:
      return { title: n > 1 ? "Tasks have no checks" : "The task has no checks", category: "Setup", severity: "low",
        why: "A task can't pass without a check. Add one line that says what a good answer does.", short: "No checks", fix: openTest };
  }
}

let issueMemo = { runs: null, out: [] };
function issueGroups(runs = S?.runs || []) {
  if (runs === issueMemo.runs) return issueMemo.out;
  const done = runs.filter((r) => r.report).sort((a, b) => (ts(issueAt(b)) || 0) - (ts(issueAt(a)) || 0));
  const latestWith = new Map(); // test id -> newest finished run that included it
  for (const r of done) for (const t of r.report.tasks || []) if (!latestWith.has(t.task_id)) latestWith.set(t.task_id, r);
  const G = new Map();
  for (const r of done) for (const t of r.report.tasks || []) for (const c of issueCauses(r, t)) {
    let g = G.get(c.key);
    if (!g) G.set(c.key, (g = { cause: c, occ: new Map() }));
    if (!g.occ.has(r.id)) g.occ.set(r.id, { run: r, tests: [] });
    if (!g.occ.get(r.id).tests.includes(t.task_id)) g.occ.get(r.id).tests.push(t.task_id);
  }
  const out = [...G.entries()].map(([key, g]) => {
    const occ = [...g.occ.values()]; // newest first (done is sorted)
    const testIds = [...new Set(occ.flatMap((o) => o.tests))];
    const open = testIds.some((id) => g.occ.get(latestWith.get(id)?.id)?.tests.includes(id));
    const newer = open ? null : testIds.map((id) => latestWith.get(id)).filter(Boolean).sort((a, b) => ts(issueAt(b)) - ts(issueAt(a)))[0];
    const d = issueDescribe(g.cause, testIds, occ.length), last = occ[0];
    const q = new URLSearchParams({ only: last.tests.join(","), why: d.short });
    return { key, ...d, status: open ? "open" : "fixed",
      tests: occ.flatMap((o) => o.tests.map((task) => ({ run: o.run.id, task }))), testIds,
      runs: occ.map((o) => ({ id: o.run.id, title: runTitle(o.run), at: issueAt(o.run), tests: o.tests })),
      count: testIds.length, runCount: occ.length, firstSeen: issueAt(occ[occ.length - 1].run), lastSeen: issueAt(last.run),
      runId: last.run.id, fixedIn: newer ? { id: newer.id, title: runTitle(newer), at: issueAt(newer) } : null,
      href: `#/runs/${encodeURIComponent(last.run.id)}?${q}` };
  });
  out.sort((a, b) => (a.status === b.status ? 0 : a.status === "open" ? -1 : 1) || ISSUE_SEV[a.severity] - ISSUE_SEV[b.severity]
    || b.count - a.count || (ts(b.lastSeen) || 0) - (ts(a.lastSeen) || 0));
  issueMemo = { runs, out };
  return out;
}
const issuesFor = (runId, testId) => issueGroups().filter((i) => i.tests.some((x) => x.run === runId && x.task === testId));

// Fix action for "didn't finish": open the Run tests sheet with just those tests picked.
ACTIONS["issue-rerun"] = (el) => { const have = new Set(allTests().map((t) => t.goal_id)); const goals = (el.dataset.goals || "").split(",").filter((g) => have.has(g)); openRun(goals.length ? goals : undefined); };
