/* Setup screen.
   Owner while the UI is being reworked: visual pass. Shared globals (S, ui, api, esc, ico, render, go, ACTIONS ...) live in core.js.
   Form ids and data-* hooks (f-*, #conns, .connector[data-i], data-k, data-mode, data-act) are read by saveSetup/readConns in core.js: keep them. */
"use strict";
/* ---------- Setup ---------- */
function pageSetup() {
  const c = S.config || {};
  const conns = c.connector_map || [];
  const agent = S.agent.label || "Your agent";
  const auth = S.auth.ok ? "ok" : S.auth.ok === false ? "bad" : "";
  const actions = `${rawBtn("Setup file", S.config)}<button class="btn primary" type="submit" form="setup-form">${ico("check")}Save setup</button>`;
  return `${topbar([{ label: "Home", href: "#/home" }, { label: S.suite?.name || agent, href: "#/overview" }, { label: "Setup" }], actions)}
  <div class="page setup">
    <div class="head"><div class="grow"><h1>Setup</h1><p class="lede">Which agent to test, who the conversations run as, and which systems are simulated or existing.</p></div></div>
    <form id="setup-form" autocomplete="off">
      <section class="setsec"><div class="about"><h2>Agent</h2><p>The agent your tasks talk to. Moveworks tests a copy, so the real agent is never changed.</p></div>
        <div class="card"><div class="fields">
          <div class="field"><label for="f-label">Agent name</label><div class="help">Only shown in this app.</div><input class="input" id="f-label" value="${esc(S.agent.label || "")}" placeholder="For example: IT help agent"></div>
          <div class="field"><label for="f-agent">Agent ID</label><div class="help">Open the agent in your Moveworks assistant. The ID is the long code in the address after <code>/assistant/agents/</code>.</div><input class="input mono" id="f-agent" value="${esc(c.scoped_agent_id || "")}" spellcheck="false"></div>
          <div class="field"><label for="f-title">Run name</label><div class="help">The name new runs get, so you can tell them apart.</div><input class="input" id="f-title" value="${esc(c.title || "")}"></div>
        </div></div></section>

      ${defaultsSection()}

      <section class="setsec"><div class="about"><h2>Runs as</h2><p>The person the simulated systems treat as "me". Use the person your credential belongs to${S.auth.subject ? ` (${esc(S.auth.subject)})` : ""}.</p></div>
        <div class="card"><div class="fields"><div class="cols2">
          <div class="field"><label for="f-rname">Name</label><input class="input" id="f-rname" value="${esc(c.requestor?.name || "")}"></div>
          <div class="field"><label for="f-remail">Email</label><input class="input" id="f-remail" type="email" value="${esc(c.requestor?.email || "")}"></div></div></div>
          <div class="card-foot"><span class="conn-status grow"><span class="dot ${auth}"></span><span title="${esc(S.auth.message || "")}">${esc(S.auth.message || "Connection not checked yet")}</span></span>
            <button type="button" class="btn sm" data-act="auth">${ico("refresh")}Task connection</button></div>
        </div></section>

      <section class="setsec"><div class="about"><h2>Systems your agent uses</h2><p>List every system the agent's plugins call. Anything missing here is cut off during the run, and the tasks that need it fail.</p>
          <p><b style="color:var(--text);font-weight:600">Simulated</b> systems start with the data from your tasks. <b style="color:var(--text);font-weight:600">Existing systems</b> read and change real records.</p></div>
        <div class="card"><div id="conns">${conns.map(connRow).join("")}</div>
          ${conns.length ? "" : `<div class="conns-empty">No systems yet. Add each system your agent's plugins call.</div>`}
          <div class="card-foot"><button type="button" class="btn sm" data-act="add-conn">${ico("plus")}Add a system</button></div></div></section>

      <section class="setsec"><div class="about"><h2>Setup file</h2><p>Everything above is saved to <code>config.yaml</code> in your workspace. You can also edit that file directly.</p></div>
        <div><details class="adv"><summary>${ico("chev")}Edit the setup as YAML</summary><div class="inner"><textarea class="input code" id="f-raw" spellcheck="false">${esc(S.config_raw)}</textarea>
          <div><button type="button" class="btn sm" data-act="save-raw-config">Save YAML</button></div></div></details></div></section>
    </form>
  </div>`;
}
function connRow(c, i) {
  const real = c.mode === "as_is";
  return `<div class="connector" data-i="${i}">
    <div class="conn-top"><input class="input" data-k="name" placeholder="System name, as in MW Setup → HTTP Connectors" value="${esc(c.name || "")}" aria-label="System name">
      <span class="modeseg" role="group" aria-label="Mode"><button type="button" class="y" aria-pressed="${!real}" data-mode="mocked">Simulated</button><button type="button" class="n" aria-pressed="${real}" data-mode="as_is">Existing system</button></span>
      <button type="button" class="iconbtn" data-act="del-conn" aria-label="Remove system" title="Remove system">${ico("trash")}</button></div>
    ${real ? `<input class="input mono" data-k="original_URL" placeholder="https://yourinstance.service-now.com" value="${esc(c.original_URL || "")}" aria-label="Real address" spellcheck="false">`
      : `<div class="row" style="gap:8px"><select class="input" data-k="sim" aria-label="Simulator" style="width:200px;flex:none">${simOptions(c.eval_URL)}</select><input class="input mono grow" data-k="eval_URL" placeholder="Simulator address" value="${esc(c.eval_URL || "")}" aria-label="Simulator address" spellcheck="false"></div>`}
    ${real ? `<input type="hidden" data-k="eval_URL" value="${esc(c.eval_URL || "")}">` : `<input type="hidden" data-k="original_URL" value="${esc(c.original_URL || "")}">`}
    <div class="note ${real ? "real" : ""}">${ico(real ? "alert" : "info")}${real ? "Existing system: conversations can read and change real records." : "Simulated: calls go to a PurpleSuite simulator, loaded with the seed data from your tasks."}</div></div>`;
}
function simOptions(current) {
  const base = "https://marketplace.moveworks.com/api/purple-suite/";
  const ids = (catalog?.systems || []).map((s) => s.id);
  const cur = current?.startsWith(base) ? current.slice(base.length).split("/")[0] : "";
  return `<option value="">Pick a simulator…</option>${ids.map((id) => `<option value="${id}" ${id === cur ? "selected" : ""}>${esc(humanize(id))}</option>`).join("")}`;
}
