// Writes or checks plugins/evals/kit/ui/MANIFEST, the SHA-256 of every file in the evals window.
// The helper (server.mjs) refuses to start when a file doesn't match, so the window is the same for
// every user and every run. This script is not shipped with the plugin: changing the window is a
// pull request to this repo, never an edit on someone's computer.
//
//   node scripts/ui-manifest.mjs           rewrite MANIFEST after you changed the window on purpose
//   node scripts/ui-manifest.mjs --check   exit 1 when MANIFEST is out of date (validate.sh runs this)
//
// Hashes match server.mjs: forward-slash paths, dotfiles skipped, CRLF read as LF.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "plugins", "evals", "kit", "ui");
const MANIFEST = path.join(UI, "MANIFEST");

function files(dir = UI, rel = "") {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith(".") || (!rel && e.name === "MANIFEST")) return [];
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? files(path.join(dir, e.name), r) : [r];
  }).sort();
}
const hash = (rel) => crypto.createHash("sha256").update(fs.readFileSync(path.join(UI, rel), "utf8").replace(/\r\n/g, "\n")).digest("hex");

const want = files().map((f) => `${hash(f)}  ${f}\n`).join("");
if (process.argv.includes("--check")) {
  const have = fs.existsSync(MANIFEST) ? fs.readFileSync(MANIFEST, "utf8").replace(/\r\n/g, "\n") : "";
  if (have !== want) {
    console.error("plugins/evals/kit/ui/MANIFEST is out of date. If you changed the window on purpose, run: node scripts/ui-manifest.mjs");
    process.exit(1);
  }
} else {
  fs.writeFileSync(MANIFEST, want);
  console.log(`Wrote ${path.relative(process.cwd(), MANIFEST)} (${want.split("\n").length - 1} files).`);
}
