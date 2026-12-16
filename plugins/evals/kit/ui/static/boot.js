"use strict";
(async function boot() {
  render();
  if (!KEY) return;
  try { await refreshState(); connect(); api("GET", "/api/catalog").then((c) => { catalog = c; if (route()[0] === "setup") render(); }).catch(() => {}); }
  catch (e) { document.getElementById("root").innerHTML = gate("Can't reach the helper", `${esc(e.message)}. The window's helper may have stopped. Ask your coding agent to open the evals window again, then reload.`); }
})();
