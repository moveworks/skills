---
name: ui
description: Open the Moveworks Evals window, a local app that shows every set of tests in the work folder, their runs, why each test failed, and what changed since the last run, and lets the user edit tests, start runs and create new sets with buttons. Use when someone asks to "open the evals app", "show my results in a window", "see this in a UI", "open the dashboard", or "stop the window". Also offer it once, after the first report of a session.
---

# UI

Ends when the user has the window's link, or knows in one sentence why this computer can't open
it. Read `<KIT>/reference/basics.md` first. The window is optional: every other skill works without
it, so a failure here never blocks the user's eval work.

The window is a page served by a small helper on this computer (`<KIT>/ui/server.mjs`). It reads
and writes the same `moveworks-evals/` folder and the same login as `eval.sh`, so a run started in
chat appears in the window within seconds, and a test edited in the window is the file you read.

## Procedure

1. `bash <KIT>/eval.sh overview`. The window needs only two things, so ignore the overview's
   "Next step" here: the user asked for the window, not for the next eval step.
   - **A suite.** None → do `environment` first. The window lists every suite in the work
     folder, so never ask which one. The user named one or worked on one this session → pass it
     with `--suite`, and the window opens on it. Otherwise leave `--suite` out: the window opens
     on Home, which lists them all.
   - **A login.** The Access line says both `private key: missing` and `token: missing` → do
     `setup` first. Anything else is enough: the window checks the login itself and tells the
     user in plain words if it fails.
2. Start it:

   ```bash
   bash <KIT>/ui/start.sh [--suite <suite>]                                       # macOS, Linux
   powershell -NoProfile -ExecutionPolicy Bypass -File <KIT>\ui\start.ps1 [-Suite <suite>]   # Windows
   ```

   On Windows, always run it exactly that way. `-ExecutionPolicy Bypass` on the command line
   relaxes the script policy for this one process; it changes nothing on the computer.
3. Read only the last line it printed and walk the tree. Non-zero exit codes are normal answers
   here, not errors to troubleshoot: each one matches a branch. Make only the reruns the tree
   lists. Never try a blocked step another way: a blocked step is a policy someone set on
   purpose, and a workaround is the kind of thing an IT team flags.

```
Last line starts with...
├── OPEN <link>       → it is running and opened a browser tab. That line is the confirmation;
│                       don't open or fetch the link yourself. Say: "Your results for <suite, in
│                       plain words, or "your tests" without --suite> are open in your browser.
│                       If no tab appeared, open this link: <link>". Stop.
├── NEEDS_RUNTIME     → ask exactly this, and wait:
│                       "I can download a small free program (Node, about 30 MB, from nodejs.org)
│                       into your user folder to show your results in a window. It doesn't need
│                       an admin password or change anything else on your computer. OK?"
│   ├── Yes → run step 2 again with --download (Windows: -Download). Walk this tree again.
│   └── No  → "No problem. I'll show your results here in chat." Then do `report` for the suite.
│             Never ask again this session.
├── NO_SUITE          → the suite name is wrong. Run `eval.sh overview`, pick the right one, run step 2 again.
├── PORT_IN_USE       → run step 2 again once with --port 4600 (Windows: -Port 4600). Still busy → say
│                       "Something else on this computer is using the ports the window needs." Stop.
├── DOWNLOAD_FAILED   → "I couldn't download the window app from nodejs.org. Your network may
│                       block it. Everything still works here in chat." Stop.
├── CHECKSUM_FAILED   → "The download didn't arrive intact, so I deleted it and stopped.
│                       Everything still works here in chat." Stop.
├── BLOCKED           → "This computer doesn't allow downloaded programs to run, so I can't open
│                       a results window. Your IT team can allow it. Everything still works
│                       here in chat." Stop.
├── START_FAILED      → read the log lines printed above it. Tell the user in one sentence what
│                       they say, without file paths or codes, and continue in chat. Stop.
└── CHANGED           → "The window's files on this computer were changed, so I won't open it.
                        Reinstall or update the evals plugin to get the original back. Everything
                        still works here in chat." Stop. Never restore, edit or re-hash the files
                        yourself.
```

To close the window's helper: `start.sh --stop` (Windows: `start.ps1 -Stop`). Running step 2
again while it runs reuses it; with another suite, it switches to that suite.

## The window is the same every time

Every user sees the same window on every run, so a screenshot, a teammate's help or a fix in
the plugin means the same thing to everyone. A window an agent changed for one person would show
numbers or words no one else can check.

- Never edit, add or remove a file in `<KIT>/ui/`, and never write a page, chart or HTML report of
  your own to show results. The helper checks every file against `<KIT>/ui/MANIFEST` and refuses to
  start when one differs.
- The user asks for a change to the window (a column, a color, a new view) → say: "The window is
  the same for everyone, so I can't change it here. I can show that here in chat instead, or you
  can ask for it in the evals plugin's repository." Then answer in chat with `report`'s format.

## Never

Each of these turns a convenience into a security incident on a managed computer.

- Never ask for an admin password, use sudo, or run anything as administrator.
- Never change PATH, a shell profile, the registry, or the computer-wide script policy.
- Never turn off or work around antivirus, Gatekeeper, SmartScreen or an IT policy.
- Never install Node with an installer, a package manager or a script of your own. `start.sh` and
  `start.ps1` are the only way, because they check the download against its published checksum
  and keep it inside `~/.moveworks/runtime/`.
- Never pass `--download` without the user's yes to the question above in this session.
- Never open or fetch the link yourself, and never post it anywhere but this chat. It carries the
  session key that lets the page act with the user's login, valid until the helper stops.

## While the window is open

- The window uses the Eval API's words, so the user can match it to the docs: **suite** for a set
  of tests, **task** for a test, **check** for a criterion, **dry run** for a check of the files,
  **seed data** for starting records, **Simulated** for pretend and **Existing system** for live.
  When the user quotes the window, use its words back.
- Buttons for work only you can do (Replace key, Connect another org, drafting tasks, turning a
  file into tasks, shared seed data) give the user a sentence to paste to you. Treat it as a
  request to the matching skill: `setup` for keys and orgs, `write` for tasks and seed data.
  Each work folder signs in to one org, so another org gets its own work folder, with its own
  `EVAL_STATE_DIR` in that folder's `settings`. The window shows `EVAL_ORG` from `settings` as
  the org's name; without it, the domain of the user's email.
- The user's thumbs on the judge are saved in `<suite>/app.json` under `calibration`, each with
  the run, the test, the criterion and an optional note. When the user says the grading is wrong,
  read those marks and give them to `calibrate` as the grades the user already disputed.
- The window's **Run tests** button checks the tests first, shows which systems are real, and
  makes the user tick a box before a run that uses one. That is the user's yes: don't ask again in
  chat. The window follows the run by itself. To follow it in chat as well, run
  `eval.sh status <run id> --wait`, then go to `report`.
