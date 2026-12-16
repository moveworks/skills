// Moveworks Evals window: a local helper that serves the results app and talks to the Eval API.
// Needs Node 18 or later and nothing else. Start it with start.sh or start.ps1, beside this file.
//
//   node server.mjs [--work DIR] [--suite NAME] [--port N] [--no-open]
//
// It reads and writes the same files as eval.sh and token.sh:
//   <work>/settings                  EVAL_HOST and EVAL_STATE_DIR, written by `eval.sh connect`
//                                    and EVAL_ORG, optional: the org's name in the window
//   <work>/<suite>/config.yaml       the suite's config
//   <work>/<suite>/tasks/*.yaml      its tests
//   <work>/<suite>/runs/<time>-run/  request.json, response.json, run_id, status.json, report.json,
//                                    plus inputs/ (a copy of what was sent) and meta.json when this app started it
//   <work>/<suite>/app.json          this app's own data: the suite's name and what it covers, the agent's
//                                    label, your marks on the judge, the defaults for new tasks
//                                    (`defaults`), and drafted tasks nobody has reviewed yet (`to_review`)
//   <state dir>/private_key.pem, credential.json, token   the login (default ~/.moveworks/eval_api)
//
// The window shows every suite in the work folder; --suite picks the one it opens on.
// A suite's version goes up with the first change to its config or tasks after a run. Each run
// records the SHA-256 of the suite as it was when the run started, in meta.json (`suite_hash`), or
// is hashed from its inputs/ copy.
//
// The login stays in this process. The page gets a session key in its link and sends it on every
// request. The helper listens on 127.0.0.1 only and checks Host and Origin.
//
// The window is the same for every user and every run: MANIFEST lists the SHA-256 of every file
// in this folder, and the helper refuses to start when one was changed, added or removed. It serves
// the page from memory, so an edit made while it runs doesn't reach the page either.
//
// Exit codes, for start.sh and start.ps1: 4 no suite found, 5 port in use, 10 files changed.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import yaml from "./vendor/js-yaml.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CATALOG_URL = "https://marketplace.moveworks.com/api/purple-suite/instances/systems";
const POLL_SECONDS = 30; // the docs ask for no more than one status poll every 30 s
const TERMINAL = new Set(["EVAL_RUN_STATUS_COMPLETED", "EVAL_RUN_STATUS_FAILED", "EVAL_RUN_STATUS_CANCELED"]);
const FILE_RE = /^[A-Za-z0-9_.-]{1,128}\.ya?ml$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISSUE_RE = /^(?<file>[^#\s]+)?(?:#(?<task>\S+))?\s*(?<code>ISSUE_CODE_[A-Z_]+)(?:\s+at\s+(?<path>\S+))?(?:\s*\(line (?<line>\d+)(?:, column (?<col>\d+))?\))?\s*(?<rest>.*)$/;
const SCHEMA = yaml.CORE_SCHEMA; // no timestamps or other surprises: values round-trip as written
const PAGE = new Map(); // index.html and static/*, read once at start after the MANIFEST check
const REGIONS = {
  "api.moveworks.ai": "United States", "api.prod3.us.moveworks.com": "United States, prod 3",
  "api.prod4.us.moveworks.com": "United States, prod 4", "api.am-ca-central.moveworks.ai": "Canada",
  "api.am-eu-central.moveworks.ai": "Europe", "api.am-ap-southeast.moveworks.ai": "Asia Pacific",
  "api.uk.moveworks.com": "United Kingdom", "api.jp.moveworks.com": "Japan", "api.moveworksgov.ai": "US Government",
};

// ---------- small helpers ----------
const args = parseArgs(process.argv.slice(2));
function parseArgs(argv) {
  const out = { work: process.env.EVAL_WORK || "./moveworks-evals", suite: null, port: 4477, open: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--work") out.work = argv[++i];
    else if (a === "--suite") out.suite = argv[++i];
    else if (a === "--port") out.port = Number(argv[++i]);
    else if (a === "--no-open") out.open = false;
    else if (a === "-h" || a === "--help") { console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\nimport ")[0].replace(/^\/\/ ?/gm, "")); process.exit(0); }
    else { console.error(`Unknown option ${a}. See --help.`); process.exit(2); }
  }
  return out;
}

class UserError extends Error {}
class ApiError extends Error {
  constructor(status, body) { super(`HTTP ${status}`); this.status = status; this.body = body; }
}

const exists = (p) => fs.existsSync(p);
const readText = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } };
function readJson(p) {
  const t = readText(p);
  if (t == null) return null;
  const i = t.indexOf("{");
  try { return i >= 0 ? JSON.parse(t.slice(i)) : null; } catch { return null; }
}
function writeAtomic(p, text, mode) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, text, mode ? { mode } : undefined);
  fs.renameSync(tmp, p);
}
const writeJson = (p, data) => writeAtomic(p, JSON.stringify(data, null, 2) + "\n");
const loadDocs = (text) => yaml.loadAll(text, null, { schema: SCHEMA }).filter((d) => d && typeof d === "object" && !Array.isArray(d));
const loadOne = (text) => yaml.load(text, { schema: SCHEMA });
const dumpDocs = (docs) => docs.map((d) => yaml.dump(d, { schema: SCHEMA, lineWidth: 100, noRefs: true })).join("---\n");
// Local time, as eval.sh names its folders: 20261215-183000.
const stamp = (d = new Date(), z = (n) => String(n).padStart(2, "0")) => `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
// One hash for a suite's content: config.yaml, then each task file by name. Line endings don't count.
function suiteHash(files) {
  const h = crypto.createHash("sha256");
  for (const [name, text] of files) h.update(`${name}\n${String(text ?? "").replace(/\r/g, "")}\n`);
  return h.digest("hex");
}
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const slug = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
const frozen = (date) => `${date}T09:00:00Z`;
function setting(work, key) {
  const t = readText(path.join(work, "settings"));
  if (!t) return null;
  const hits = t.split(/\r?\n/).filter((l) => l.startsWith(`${key}=`));
  return hits.length ? hits[hits.length - 1].slice(key.length + 1) : null;
}

// ---------- login: the same files and token as token.sh ----------
class Auth {
  constructor(work) {
    let dir = process.env.EVAL_STATE_DIR || setting(work, "EVAL_STATE_DIR") || path.join(os.homedir(), ".moveworks", "eval_api");
    if (dir.startsWith("~")) dir = path.join(os.homedir(), dir.slice(1));
    this.dir = dir;
    this.host = (process.env.EVAL_HOST || setting(work, "EVAL_HOST") || "https://api.moveworks.ai").replace(/\/+$/, "");
    this.tokenFile = process.env.EVAL_TOKEN_FILE || path.join(dir, "token");
    this.keyFile = path.join(dir, "private_key.pem");
    this.credFile = path.join(dir, "credential.json");
    this.ok = null;
    this.message = "Not checked yet";
    this.minting = null;
  }
  get mode() {
    if (exists(this.keyFile) && exists(this.credFile)) return "credential";
    if (exists(this.tokenFile)) return "token";
    return null;
  }
  get subject() {
    return (readJson(this.credFile) || readJson(path.join(this.dir, "identity.json")) || {}).user_email || null;
  }
  token() {
    const t = (readText(this.tokenFile) || "").trim();
    if (t) return t;
    if (this.mode === "credential") return this.mint();
    throw new UserError("No login found. Ask your coding agent to connect you to the Eval API (the setup skill).");
  }
  // One mint at a time; the result is written to the shared token file so eval.sh uses it too.
  mint() {
    this.minting ||= this._mint().finally(() => { this.minting = null; });
    return this.minting;
  }
  async _mint() {
    const cred = readJson(this.credFile);
    if (!cred?.issuer || !cred?.audience || !cred?.user_email) throw new UserError("The saved credential is incomplete. Ask your coding agent to run the setup skill again.");
    const now = Math.floor(Date.now() / 1000);
    const b64 = (s) => Buffer.from(s).toString("base64url");
    const head = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    // Backdated a minute so a laptop clock that runs slightly ahead still works, as token.sh does.
    const claims = b64(JSON.stringify({ iss: cred.issuer, aud: cred.audience, sub: cred.user_email, iat: now - 60, nbf: now - 60, exp: now + 300 }));
    const sig = crypto.sign("RSA-SHA256", Buffer.from(`${head}.${claims}`), fs.readFileSync(this.keyFile, "utf8")).toString("base64url");
    let r;
    try {
      r = await fetch(`${this.host}/oauth/v1/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assertion: `${head}.${claims}.${sig}`, grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer" }),
        signal: AbortSignal.timeout(60000),
      });
    } catch {
      throw new UserError(`Couldn't reach ${this.host}. Check the network; some data centers need your company VPN.`);
    }
    const text = await r.text();
    if (r.status !== 200) {
      if (text.includes("Client credentials not found")) throw new UserError("Moveworks found no published credential with this Issuer and Audience.");
      if (text.includes("signature verification failed")) throw new UserError("The saved key doesn't belong to that credential.");
      if (text.includes("dentifier claim")) throw new UserError("The saved email isn't a user in this org.");
      throw new UserError(`The token request answered ${r.status}.`);
    }
    const tok = JSON.parse(text).access_token;
    if (!tok) throw new UserError("The token request answered without a token.");
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeAtomic(this.tokenFile, tok, 0o600);
    return tok;
  }
}

class Api {
  constructor(auth) { this.auth = auth; }
  async call(method, p, { json, form, query } = {}, retried = false) {
    const url = new URL(`${this.auth.host}/rest/v1alpha1${p}`);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, String(v));
    const headers = { Authorization: `Bearer ${await this.auth.token()}` };
    let body;
    if (json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(json); }
    if (form) body = form;
    let r;
    try {
      r = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(120000) });
    } catch {
      throw new UserError(`Couldn't reach ${this.auth.host}. Check the network; some data centers need your company VPN.`);
    }
    // An expired token: get a new one once, as eval.sh does.
    if (r.status === 401 && !retried && this.auth.mode === "credential") {
      await this.auth.mint();
      return this.call(method, p, { json, form, query }, true);
    }
    const text = await r.text();
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = text; }
    if (r.status >= 400) throw new ApiError(r.status, parsed);
    return [r.status, parsed];
  }
  async upload(name, text) {
    const form = new FormData();
    form.append("purpose", "EVAL_RUNS_TASK"); // purpose must come before the file part
    form.append("file", new Blob([text], { type: "text/plain" }), name);
    const [, body] = await this.call("POST", "/files", { form });
    return body.id;
  }
}

// ---------- the suite folder ----------
function findSuites(work) {
  if (!exists(work)) return [];
  return fs.readdirSync(work, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("_") && !d.name.startsWith("."))
    .map((d) => path.join(work, d.name))
    .filter((d) => exists(path.join(d, "config.yaml")) || exists(path.join(d, "tasks")));
}
function newestMtime(dir) {
  let best = 0;
  for (const p of walk(dir)) best = Math.max(best, fs.statSync(p).mtimeMs);
  return best;
}
function* walk(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile() && !e.name.endsWith(".tmp") && !e.name.endsWith(".new")) yield p;
  }
}

class Suite {
  constructor(root) {
    this.root = root;
    fs.mkdirSync(path.join(root, "tasks"), { recursive: true });
    fs.mkdirSync(path.join(root, "runs"), { recursive: true });
  }
  get id() { return path.basename(this.root); }
  get name() { return this.app().name || this.config()?.title || this.id; }
  get configPath() { return path.join(this.root, "config.yaml"); }
  configRaw() { return readText(this.configPath) || ""; }
  config() {
    try { const d = loadOne(this.configRaw()); return d && typeof d === "object" && !Array.isArray(d) ? d : null; } catch { return null; }
  }
  taskFiles() {
    return fs.readdirSync(path.join(this.root, "tasks")).filter((n) => FILE_RE.test(n)).sort().map((n) => path.join(this.root, "tasks", n));
  }
  filesState() {
    return this.taskFiles().map((p) => {
      const raw = readText(p) || "";
      let docs = [], error = null;
      try { docs = loadDocs(raw); } catch (e) { error = String(e.message || e); }
      const review = new Set(this.app().to_review || []);
      return { name: path.basename(p), raw, error, tasks: docs.map((d, index) => ({ index, ...d, ...(review.has(d.goal_id) ? { drafted: true } : {}) })) };
    });
  }
  tasks() { return this.filesState().flatMap((f) => f.tasks); }
  contentHash() {
    return suiteHash([["config.yaml", this.configRaw()], ...this.taskFiles().map((p) => [path.basename(p), readText(p)])]);
  }
  // Drafted tasks the user hasn't reviewed: goal ids in app.json, kept only while the task exists.
  toReview() {
    const ids = new Set(this.tasks().map((t) => t.goal_id));
    return (this.app().to_review || []).filter((id) => ids.has(id));
  }
  approveAll() { const a = this.app(); delete a.to_review; this.saveApp(a); }
  // The date every task pins, when they all pin the same one.
  commonDate() {
    const ds = [...new Set(this.tasks().map((t) => String(t.frozen_time || "").slice(0, 10)))];
    return ds.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(ds[0]) ? ds[0] : "";
  }
  defaults() {
    const d = this.app().defaults || {};
    return { person: d.person || "", date: d.date ?? this.commonDate(), seedNote: this.seedNote() };
  }
  // Saves the defaults. A new date goes into every task that pins none or the old one; clearing it
  // takes the old one out again. A task with a date of its own keeps it.
  saveDefaults({ person, date }) {
    const old = this.defaults().date;
    date = String(date || "").trim();
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new UserError("The date must look like 2027-01-13");
    if (date !== old) {
      for (const p of this.taskFiles()) {
        const raw = readText(p);
        let docs;
        try { docs = loadDocs(raw); } catch { continue; } // a broken file is left for the user to fix
        let changed = false;
        docs = docs.map((d) => {
          const mine = !d.frozen_time || (old && d.frozen_time === frozen(old));
          if (!mine) return d;
          const { goal_id, frozen_time, ...rest } = d;
          if (date) { changed = true; return { goal_id, frozen_time: frozen(date), ...rest }; }
          if (frozen_time) { changed = true; return { goal_id, ...rest }; }
          return d;
        });
        if (changed) writeAtomic(p, dumpDocs(docs));
      }
    }
    const a = this.app();
    a.defaults = { person: String(person || "").trim(), date };
    this.saveApp(a);
  }
  // Records that are in every task, word for word.
  seedNote() {
    const tasks = this.tasks();
    if (!tasks.length) return "No tasks yet";
    let shared = null;
    for (const t of tasks) {
      const mine = new Set();
      for (const [coll, recs] of Object.entries(t.import_data?.collections || {})) for (const r of recs || []) mine.add(`${coll}\u0000${JSON.stringify(r)}`);
      shared = shared ? new Set([...shared].filter((x) => mine.has(x))) : mine;
    }
    if (!shared.size) return "None yet. Each task has its own records.";
    const colls = [...new Set([...shared].map((x) => x.split("\u0000")[0]))];
    return `${shared.size} record${shared.size === 1 ? "" : "s"} in every task (${colls.join(", ")})`;
  }
  saveTask(file, original, task) {
    task = { ...task };
    delete task.drafted;
    if (!FILE_RE.test(file)) throw new UserError("File names can use letters, numbers, dots, dashes and underscores, and end in .yaml");
    if (!String(task.goal_id ?? "").trim()) throw new UserError("Every test needs a short id (goal_id)");
    const p = path.join(this.root, "tasks", file);
    const docs = exists(p) ? loadDocs(readText(p)) : [];
    if (docs.some((d) => d.goal_id === task.goal_id && d.goal_id !== original)) throw new UserError(`Another test in ${file} already uses the id ${task.goal_id}`);
    const i = original ? docs.findIndex((d) => d.goal_id === original) : -1;
    if (i >= 0) docs[i] = task; else docs.push(task);
    writeAtomic(p, dumpDocs(docs));
    // Saving a drafted task in the window counts as reviewing it.
    const a = this.app();
    if (a.to_review?.some((id) => id === original || id === task.goal_id)) {
      a.to_review = a.to_review.filter((id) => id !== original && id !== task.goal_id);
      this.saveApp(a);
    }
  }
  deleteTask(file, goalId) {
    if (!FILE_RE.test(file)) throw new UserError("Bad file name");
    const p = path.join(this.root, "tasks", file);
    const docs = loadDocs(readText(p) || "").filter((d) => d.goal_id !== goalId);
    if (docs.length) writeAtomic(p, dumpDocs(docs)); else fs.unlinkSync(p);
  }
  // The chosen tests, each file kept under its own name. All tests when goalIds is empty.
  subset(goalIds) {
    const out = [];
    for (const p of this.taskFiles()) {
      const raw = readText(p);
      if (!goalIds?.length) { out.push({ name: path.basename(p), text: raw }); continue; }
      const keep = loadDocs(raw).filter((d) => goalIds.includes(d.goal_id));
      if (keep.length) out.push({ name: path.basename(p), text: dumpDocs(keep) });
    }
    return out;
  }
  app() { return readJson(path.join(this.root, "app.json")) || { agent_label: null, calibration: {} }; }
  saveApp(data) { writeJson(path.join(this.root, "app.json"), data); }

  // Runs: every folder under runs/ with a run_id (eval.sh and this app), plus folders named by a
  // run id (older copies of this app).
  runDirs() {
    const runs = new Map();
    const base = path.join(this.root, "runs");
    for (const name of fs.readdirSync(base)) {
      const d = path.join(base, name);
      if (!fs.statSync(d).isDirectory()) continue;
      const id = (readText(path.join(d, "run_id")) || "").trim() || (UUID_RE.test(name) ? name : null);
      if (id) runs.set(id, d);
    }
    return runs;
  }
  runDir(id) {
    const d = this.runDirs().get(id);
    if (d) return d;
    const out = path.join(this.root, "runs", `${stamp()}-run`);
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, "run_id"), `${id}\n`);
    return out;
  }
  runState(id, d) {
    const status = readJson(path.join(d, "status.json")) || readJson(path.join(d, "response.json"));
    const report = readJson(path.join(d, "report.json"));
    const meta = readJson(path.join(d, "meta.json")) || { source: "agent" };
    const inputs = { config: null, tasks: {} };
    const inp = path.join(d, "inputs");
    if (exists(inp)) {
      for (const n of fs.readdirSync(inp).filter((n) => /\.ya?ml$/.test(n)).sort()) {
        try {
          for (const doc of loadDocs(readText(path.join(inp, n)))) {
            if ("goal_id" in doc) inputs.tasks[doc.goal_id] = { file: n, ...doc };
            else if ("connector_map" in doc || "scoped_agent_id" in doc) inputs.config = doc;
          }
        } catch { /* a broken copy shows as missing inputs */ }
      }
    } else {
      const req = readJson(path.join(d, "request.json"));
      try { inputs.config = loadOne(req?.eval_config?.content || "") || null; } catch { /* ignore */ }
    }
    return { id, source: meta.source || "agent", status, report, inputs, dir: path.relative(this.root, d), hash: this.runHash(d, meta) };
  }
  // The suite as it was when the run started: recorded by this app, or hashed from the inputs/ copy
  // eval.sh makes of the whole suite. Runs with neither have no version.
  runHash(d, meta) {
    if (meta.suite_hash) return meta.suite_hash;
    const inp = path.join(d, "inputs");
    if (meta.source === "app" && meta.goal_ids?.length) return null; // only some of the tasks were copied
    if (!exists(inp) || !exists(path.join(inp, "config.yaml"))) return null;
    const names = fs.readdirSync(inp).filter((n) => FILE_RE.test(n) && n !== "config.yaml").sort(byName);
    return suiteHash([["config.yaml", readText(path.join(inp, "config.yaml"))], ...names.map((n) => [n, readText(path.join(inp, n))])]);
  }
  runsState() {
    const rs = [...this.runDirs()].map(([id, d]) => this.runState(id, d)).filter((r) => r.status);
    const created = (r) => r.status?.lifecycle?.created_at || "";
    rs.sort((a, b) => created(a).localeCompare(created(b)));
    // Versions: each new content hash, oldest first, is the next number.
    const seen = new Map();
    for (const r of rs) { if (r.hash && !seen.has(r.hash)) seen.set(r.hash, seen.size + 1); r.version = r.hash ? seen.get(r.hash) : null; }
    const now = this.contentHash(), latest = [...rs].reverse().find((r) => r.hash);
    this.versionInfo = !latest ? { version: 1, edited: false } : now === latest.hash ? { version: latest.version, edited: false } : { version: seen.size + 1, edited: true };
    return rs.reverse();
  }
}

function parseIssues(body) {
  const msg = body && typeof body.error === "object" ? body.error.message || "" : String(JSON.stringify(body));
  return msg.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const m = ISSUE_RE.exec(line);
    if (!m) return { text: line };
    const g = m.groups;
    return { file: g.file || null, task: g.task || null, code: g.code, path: g.path || null, line: g.line ? +g.line : null, column: g.col ? +g.col : null, text: line };
  });
}

// ---------- the app ----------
class App {
  constructor(work, suiteDir) {
    this.work = work;
    this.suite = new Suite(suiteDir);
    this.auth = new Auth(work);
    this.api = new Api(this.auth);
    this.key = crypto.randomBytes(24).toString("base64url");
    this.version = 0;
    this.clients = new Set();
    this.catalogCache = null;
    this.lastPoll = new Map();
    this.checkedAt = null;
  }
  suites() { return findSuites(this.work).sort((a, b) => byName(path.basename(a), path.basename(b))).map((d) => (d === this.suite.root ? this.suite : new Suite(d))); }
  findSuite(id) {
    const s = this.suites().find((x) => x.id === id);
    if (!s) throw new UserError(`There is no suite called ${id}`);
    return s;
  }
  // The suite that holds a run, or the open one for a run it doesn't know yet.
  suiteOfRun(id) { return this.suites().find((x) => x.runDirs().has(id)) || this.suite; }
  // Each work folder signs in to one org, with one login.
  connection() {
    const cred = readJson(this.auth.credFile) || readJson(path.join(this.auth.dir, "identity.json")) || {};
    const host = this.auth.host.replace(/^https:\/\//, "");
    const email = cred.user_email || null;
    return { id: setting(this.work, "EVAL_ORG") || email?.split("@")[1] || "Your org", region: REGIONS[host] || host,
      user: cred.user_name || null, email, ok: this.auth.ok !== false, message: this.auth.message, checked: this.checkedAt };
  }
  summary(suite, runs = suite.runsState()) {
    const last = runs[0];
    const tasks = suite.tasks();
    let passed = null, total = null;
    if (last?.report) {
      const ts = last.report.tasks || [];
      passed = ts.filter((t) => (!t.status || t.status === "TASK_STATUS_COMPLETED") && (t.graders || []).length && t.graders.every((g) => g.status === "GRADER_STATUS_PASSED")).length;
      total = last.report.summary?.tasks?.total ?? ts.length;
    }
    const cfg = suite.config(), app = suite.app();
    return { id: suite.id, name: suite.name, about: app.about || "", conn: this.connection().id, ...suite.versionInfo,
      tasks: tasks.length, toReview: suite.toReview().length, agent: app.agent_label || cfg?.title || null, runs: runs.length,
      defaults: suite.defaults(),
      last: last ? { id: last.id, title: last.status?.metadata?.title || null, at: last.status?.lifecycle?.created_at || null, status: last.status?.lifecycle?.status || null,
        error: last.status?.lifecycle?.error || null, version: last.version, passed, total } : null };
  }
  notify(what, extra = {}) {
    this.version += 1;
    const data = JSON.stringify({ what, version: this.version, ...extra });
    for (const res of this.clients) res.write(`event: changed\ndata: ${data}\n\n`);
  }
  state() {
    // The open suite's folder was deleted or renamed: open the one worked on last instead.
    if (!exists(this.suite.root)) {
      const left = findSuites(this.work).sort((a, b) => newestMtime(b) - newestMtime(a));
      if (!left.length) throw new UserError("There are no suites in this work folder anymore. Ask your coding agent to create one.");
      this.suite = new Suite(left[0]);
    }
    const cfg = this.suite.config();
    const app = this.suite.app();
    const conn = this.connection();
    const all = this.suites().map((x) => [x, x.runsState()]);
    const runs = all.find(([x]) => x === this.suite)?.[1] || this.suite.runsState();
    // Runs of other suites carry only what the All runs list shows: no inputs, and each task's verdicts.
    const slim = (r) => ({ id: r.id, source: r.source, version: r.version, status: r.status, inputs: null,
      report: r.report ? { summary: r.report.summary, tasks: (r.report.tasks || []).map((t) => ({ task_id: t.task_id, status: t.status, graders: (t.graders || []).map((g) => ({ status: g.status, score: g.score })), metrics: t.metrics })) } : null });
    return {
      workspace: this.suite.root,
      version: this.version,
      auth: { mode: this.auth.mode, ok: this.auth.ok, message: this.auth.message, subject: this.auth.subject },
      agent: { label: app.agent_label || cfg?.title || null, scoped_agent_id: cfg?.scoped_agent_id || null, org: conn.id },
      config: cfg,
      config_raw: this.suite.configRaw(),
      files: this.suite.filesState(),
      runs,
      calibration: app.calibration || {},
      poll_seconds: POLL_SECONDS,
      suite: this.summary(this.suite, runs),
      suites: all.map(([x, rs]) => this.summary(x, rs)),
      allRuns: all.flatMap(([x, rs]) => rs.map((r) => ({ suite: x.id, suiteName: x.name, conn: conn.id, agent: x.app().agent_label || x.config()?.title || null, run: slim(r) }))),
      connections: [conn],
    };
  }
  switchSuite(id) {
    this.suite = this.findSuite(id);
    this.notify("suite");
  }
  // A new suite: the folder `eval.sh new` makes, plus its name and what it covers in app.json.
  createSuite({ name, about }) {
    name = String(name || "").trim();
    if (!name) throw new UserError("Give the suite a name");
    const base = slug(name) || "suite";
    let id = base;
    for (let n = 2; exists(path.join(this.work, id)); n++) id = `${base}-${n}`;
    const root = path.join(this.work, id);
    const template = readText(path.join(HERE, "..", "templates", "config.yaml")) || "";
    fs.mkdirSync(path.join(root, "tasks"), { recursive: true });
    fs.mkdirSync(path.join(root, "runs"), { recursive: true });
    fs.writeFileSync(path.join(root, "config.yaml"), template.replace("<A NAME FOR THIS RUN>", name.replace(/[\r\n]/g, " ")));
    const suite = new Suite(root);
    suite.saveApp({ name, about: String(about || "").trim(), calibration: {} });
    this.suite = suite;
    this.notify("suite");
    return { ok: true, id };
  }
  async checkAuth() {
    try {
      if (!this.auth.mode) throw new UserError("No login found. Ask your coding agent to connect you to the Eval API (the setup skill).");
      await this.api.call("GET", "/eval_runs", { query: { limit: 1 } });
      this.auth.ok = true; this.auth.message = "Connected"; this.checkedAt = new Date().toISOString();
    } catch (e) {
      this.auth.ok = false;
      if (e instanceof ApiError) {
        this.auth.message = { 401: "The login was rejected or has expired.", 403: "This user lacks access to the Eval API.", 404: "The Eval API isn't on for this org, or the data center is wrong." }[e.status] || `HTTP ${e.status}`;
      } else this.auth.message = e.message;
      this.checkedAt = new Date().toISOString();
    }
    this.notify("auth");
    return { ok: this.auth.ok, message: this.auth.message };
  }
  async submit(goalIds, validateOnly) {
    const cfgRaw = this.suite.configRaw();
    if (!cfgRaw.trim()) throw new UserError("There is no setup yet (config.yaml is empty)");
    const files = this.suite.subset(goalIds);
    if (!files.length) throw new UserError("Pick at least one test");
    // eval.sh refuses to submit while a template placeholder is left. So does this app.
    for (const [name, text] of [["config.yaml", cfgRaw], ...files.map((f) => [f.name, f.text])]) {
      const left = [...new Set((text.replace(/#.*/g, "").match(/<[A-Z][A-Z _-]*>/g) || []))];
      if (left.length) throw new UserError(`${name} still has placeholders to fill in: ${left.join(" ")}`);
    }
    const kind = validateOnly ? "dry" : "run";
    const out = path.join(this.suite.root, "runs", `${stamp()}-${kind}`);
    fs.mkdirSync(out, { recursive: true });
    const ids = [];
    for (const f of files) ids.push(await this.api.upload(f.name, f.text));
    const body = { eval_config: { content: cfgRaw }, task_files: ids.map((file_id) => ({ file_id })), on_invalid_task: "ON_INVALID_TASK_REJECT_RUN" };
    if (validateOnly) body.validate_only = true;
    writeJson(path.join(out, "request.json"), body);
    let status, resp;
    try {
      [status, resp] = await this.api.call("POST", "/eval_runs", { json: body });
    } catch (e) {
      if (e instanceof ApiError) writeJson(path.join(out, "response.json"), e.body);
      if (e instanceof ApiError && e.status === 400 && typeof e.body === "object") {
        fs.writeFileSync(path.join(out, "result"), "failed\n");
        return { ok: false, status: 400, issues: parseIssues(e.body), body: e.body };
      }
      throw e;
    }
    writeJson(path.join(out, "response.json"), resp);
    const unlisted = (resp.warnings || []).some((w) => /does not list are not mocked/.test(w.message || "")) ? "real" : "off";
    fs.writeFileSync(path.join(out, "unlisted_connectors"), `${unlisted}\n`);
    if (validateOnly) {
      fs.writeFileSync(path.join(out, "result"), "passed\n");
    } else {
      const id = resp.metadata.id;
      fs.writeFileSync(path.join(out, "run_id"), `${id}\n`);
      fs.mkdirSync(path.join(out, "inputs"), { recursive: true });
      fs.writeFileSync(path.join(out, "inputs", "config.yaml"), cfgRaw);
      for (const f of files) fs.writeFileSync(path.join(out, "inputs", f.name), f.text);
      writeJson(path.join(out, "status.json"), resp);
      writeJson(path.join(out, "meta.json"), { source: "app", goal_ids: goalIds?.length ? goalIds : null, suite_hash: this.suite.contentHash() });
      this.lastPoll.set(id, Date.now());
      this.notify("runs", { run: id });
    }
    return { ok: true, status, body: resp };
  }
  async refresh(id, force = false) {
    const suite = this.suiteOfRun(id);
    if (!force && Date.now() - (this.lastPoll.get(id) || 0) < POLL_SECONDS * 1000) return suite.runState(id, suite.runDir(id));
    this.lastPoll.set(id, Date.now());
    const [, status] = await this.api.call("GET", `/eval_runs/${id}`);
    const d = suite.runDir(id);
    writeJson(path.join(d, "status.json"), status);
    if (status?.lifecycle?.report?.status === "REPORT_STATUS_AVAILABLE" && !exists(path.join(d, "report.json"))) {
      const [, report] = await this.api.call("GET", `/eval_runs/${id}/report`);
      writeJson(path.join(d, "report.json"), report);
    }
    this.notify("runs", { run: id });
    return suite.runState(id, d);
  }
  async cancel(id) {
    try { await this.api.call("POST", `/eval_runs/${id}/cancel`); } catch (e) { if (!(e instanceof ApiError) || e.status !== 409) throw e; }
    return this.refresh(id, true);
  }
  async catalog() {
    if (this.catalogCache && Date.now() - this.catalogCache[0] < 3600_000) return this.catalogCache[1];
    const r = await fetch(CATALOG_URL, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new ApiError(r.status, await r.text());
    this.catalogCache = [Date.now(), await r.json()];
    return this.catalogCache[1];
  }
  startLoops() {
    // Follow unfinished runs. finished_at is set once both the run and its cleanup are done.
    const poll = async () => {
      try {
        for (const r of this.suites().flatMap((x) => x.runsState())) {
          const lc = r.status?.lifecycle || {};
          const reportSettled = r.report || lc.status !== "EVAL_RUN_STATUS_COMPLETED";
          if (!(TERMINAL.has(lc.status) && lc.finished_at && reportSettled) && this.auth.mode) await this.refresh(r.id);
        }
      } catch (e) { console.error("poll:", e.message); }
      setTimeout(poll, 5000);
    };
    setTimeout(poll, 2000);
    // Anything that changes the work folder, such as eval.sh or the coding agent, shows up live.
    const signature = () => { const parts = []; for (const p of walk(this.work)) { const s = fs.statSync(p); parts.push(`${p}:${s.mtimeMs}:${s.size}`); } return parts.sort().join("\n"); };
    let sig = signature();
    setInterval(() => {
      try { const s = signature(); if (s !== sig) { sig = s; this.notify("files"); } } catch { /* mid-write */ }
    }, 1000);
    setInterval(() => { for (const res of this.clients) res.write("event: ping\ndata: {}\n\n"); }, 15000);
  }
}

// ---------- HTTP ----------
function serve(app, port) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins = new Set([...hosts].map((h) => `http://${h}`));
  const send = (res, code, body, type = "application/json") => {
    const data = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    res.writeHead(code, { "Content-Type": type, "Content-Length": data.length, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(data);
  };
  const readBody = (req) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => { size += c.length; if (size > 5e6) { reject(new UserError("Too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { reject(new UserError("Bad JSON")); } });
    req.on("error", reject);
  });
  const run = async (res, fn) => {
    try { send(res, 200, (await fn()) ?? { ok: true }); }
    catch (e) {
      if (e instanceof ApiError) send(res, 502, { error: `The Eval API answered ${e.status}`, status: e.status, body: e.body });
      else if (e instanceof UserError || e instanceof yaml.YAMLException) send(res, 400, { error: e.message });
      else if (e.code === "ENOENT") send(res, 404, { error: "Not found" });
      else { console.error(e); send(res, 500, { error: `${e.name}: ${e.message}` }); }
    }
  };
  const safeEqual = (a, b) => { const x = Buffer.from(a || ""), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

  return http.createServer(async (req, res) => {
    const u = new URL(req.url, `http://${req.headers.host || "x"}`);
    if (!hosts.has(req.headers.host)) return send(res, 403, { error: "Wrong host" });
    if (req.method === "GET" && u.pathname === "/health") return send(res, 200, { ok: true, app: "moveworks-evals", suite: app.suite.root, work: app.work });
    if (req.method === "GET" && (u.pathname === "/" || u.pathname === "/index.html")) return send(res, 200, PAGE.get("index.html"), "text/html; charset=utf-8");
    if (req.method === "GET" && u.pathname.startsWith("/static/")) {
      const name = u.pathname.slice(8);
      const body = /^[a-z0-9-]+\.(js|css)$/.test(name) && PAGE.get(`static/${name}`);
      if (!body) return send(res, 404, { error: "Not found" });
      return send(res, 200, body, `${name.endsWith(".js") ? "text/javascript" : "text/css"}; charset=utf-8`);
    }
    if (!u.pathname.startsWith("/api/")) return send(res, 404, { error: "Not found" });
    if (req.headers.origin && !origins.has(req.headers.origin)) return send(res, 403, { error: "Wrong origin" });
    if (!safeEqual(req.headers["x-session"] || u.searchParams.get("k"), app.key)) return send(res, 401, { error: "Missing or wrong session key. Open the link the helper printed." });

    const p = u.pathname;
    if (req.method === "GET") {
      if (p === "/api/state") return run(res, () => app.state());
      if (p === "/api/catalog") return run(res, () => app.catalog());
      if (p === "/api/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
        res.write(`event: hello\ndata: ${JSON.stringify({ version: app.version })}\n\n`);
        app.clients.add(res);
        req.on("close", () => app.clients.delete(res));
        return;
      }
      return send(res, 404, { error: "Not found" });
    }
    let body;
    try { body = await readBody(req); } catch (e) { return send(res, 400, { error: e.message }); }
    if (req.method === "POST") {
      if (p === "/api/check") return run(res, () => app.submit(body.goal_ids, true));
      if (p === "/api/runs") {
        if (!body.confirmed) return send(res, 400, { error: "Confirm the summary before starting a run" });
        return run(res, () => app.submit(body.goal_ids, false));
      }
      const m = /^\/api\/runs\/([0-9a-f-]{36})\/(cancel|refresh)$/.exec(p);
      if (m) return run(res, () => (m[2] === "cancel" ? app.cancel(m[1]) : app.refresh(m[1], true)));
      if (p === "/api/auth/check" || p === "/api/connections/check") return run(res, () => app.checkAuth());
      if (p === "/api/suite") return run(res, () => app.switchSuite(String(body.id || "")));
      if (p === "/api/suites") return run(res, () => app.createSuite(body));
      if (p === "/api/tasks/approve") return run(res, () => app.suite.approveAll());
    }
    if (req.method === "PUT") {
      if (p === "/api/tasks") return run(res, () => app.suite.saveTask(body.file, body.original_goal_id, body.task));
      if (p === "/api/config") return run(res, () => {
        const raw = "raw" in body ? body.raw : dumpDocs([body.config]);
        const d = loadOne(raw);
        if (!d || typeof d !== "object" || Array.isArray(d)) throw new UserError("The setup must be a YAML mapping");
        writeAtomic(app.suite.configPath, raw);
      });
      const m = /^\/api\/files\/([^/]+)$/.exec(p);
      if (m) return run(res, () => {
        const name = decodeURIComponent(m[1]);
        if (!FILE_RE.test(name)) throw new UserError("Bad file name");
        loadDocs(body.raw); // must parse
        writeAtomic(path.join(app.suite.root, "tasks", name), body.raw);
      });
      if (p === "/api/calibration") return run(res, () => {
        const data = app.suite.app();
        const k = ["run_id", "goal_id", "grader", "index"].map((x) => String(body[x])).join("|");
        data.calibration ||= {};
        if (body.verdict) data.calibration[k] = { verdict: body.verdict, note: body.note || "", at: new Date().toISOString().replace(/\.\d+Z$/, "Z") };
        else delete data.calibration[k];
        app.suite.saveApp(data);
      });
      if (p === "/api/defaults") return run(res, () => app.suite.saveDefaults(body));
      if (p === "/api/app") return run(res, () => {
        const data = app.suite.app();
        data.agent_label = String(body.agent_label || "").trim() || null;
        app.suite.saveApp(data);
      });
    }
    if (req.method === "DELETE" && p === "/api/tasks") return run(res, () => app.suite.deleteTask(u.searchParams.get("file"), u.searchParams.get("goal_id")));
    return send(res, 404, { error: "Not found" });
  });
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(port));
  });
}

function openBrowser(url) {
  const [cmd, argv] = process.platform === "darwin" ? ["open", [url]]
    : process.platform === "win32" ? ["cmd", ["/c", "start", '""', url.replace(/&/g, "^&")]]
    : ["xdg-open", [url]];
  try { spawn(cmd, argv, { detached: true, stdio: "ignore", windowsHide: true }).on("error", () => {}).unref(); } catch { /* the link is printed anyway */ }
}

// Every file here except MANIFEST and dotfiles (.DS_Store and the like), as forward-slash paths.
function uiFiles(dir = HERE, rel = "") {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith(".") || (!rel && e.name === "MANIFEST")) return [];
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? uiFiles(path.join(dir, e.name), r) : [r];
  }).sort();
}
// Line endings don't count, so a Windows checkout that turned LF into CRLF still matches.
const fileHash = (rel) => crypto.createHash("sha256").update(fs.readFileSync(path.join(HERE, rel), "utf8").replace(/\r\n/g, "\n")).digest("hex");
function changedFiles() {
  const listed = new Map((readText(path.join(HERE, "MANIFEST")) || "").split("\n")
    .map((l) => l.match(/^([0-9a-f]{64})  (\S+)$/)).filter(Boolean).map((m) => [m[2], m[1]]));
  if (!listed.size) return ["MANIFEST (missing)"];
  const here = uiFiles();
  return [...new Set([...listed.keys(), ...here])].sort().flatMap((f) =>
    !here.includes(f) ? [`${f} (removed)`] : !listed.has(f) ? [`${f} (added)`] : fileHash(f) !== listed.get(f) ? [`${f} (changed)`] : []);
}

async function main() {
  const changed = changedFiles();
  if (changed.length) { console.error(`CHANGED: the window's files don't match the evals plugin: ${changed.join(", ")}`); process.exit(10); }
  for (const f of uiFiles()) if (f === "index.html" || f.startsWith("static/")) PAGE.set(f, fs.readFileSync(path.join(HERE, f)));
  const work = path.resolve(args.work);
  const suites = findSuites(work);
  let suiteDir = args.suite ? path.join(work, args.suite) : null;
  if (args.suite && !exists(suiteDir)) { console.error(`NO_SUITE: there is no suite called ${args.suite} in ${work}.`); process.exit(4); }
  if (!suiteDir) {
    if (!suites.length) { console.error(`NO_SUITE: no suites in ${work} yet. Create one first (eval.sh new SUITE).`); process.exit(4); }
    suiteDir = suites.sort((a, b) => newestMtime(b) - newestMtime(a))[0]; // the one worked on last
  }
  const app = new App(work, suiteDir);
  // The port asked for, or the next one once. Two busy ports means something else is going on.
  let port = args.port, server;
  for (const p of [args.port, args.port + 1]) {
    server = serve(app, p);
    try { port = await listen(server, p); break; } catch (e) {
      if (e.code !== "EADDRINUSE") throw e;
      if (p === args.port + 1) { console.error(`PORT_IN_USE: ports ${args.port} and ${p} are both taken.`); process.exit(5); }
    }
  }
  app.startLoops();
  app.checkAuth();
  // Asked for a suite: open on it. Otherwise open on Home, which lists every suite.
  const url = `http://127.0.0.1:${port}/?k=${app.key}#/${args.suite ? "overview" : "home"}`;
  // start.sh and start.ps1 read this file to find a running window and its link.
  const sessionFile = path.join(os.homedir(), ".moveworks", "ui", "session.json");
  writeAtomic(sessionFile, JSON.stringify({ url, port, pid: process.pid, suite: suiteDir, started: new Date().toISOString() }, null, 2), 0o600);
  console.log(`Moveworks Evals is running for ${work}: ${suites.length} suite${suites.length === 1 ? "" : "s"}, open on ${path.basename(suiteDir)}`);
  console.log(`OPEN ${url}`);
  if (args.open) openBrowser(url);
  const stop = () => { try { if (readJson(sessionFile)?.pid === process.pid) fs.unlinkSync(sessionFile); } catch { /* gone */ } process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main();
