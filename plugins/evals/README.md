# Moveworks Evals plugin

Evaluate a Moveworks agent with the
[Moveworks Eval API](https://docs.moveworks.com/api-reference/alpha-eval-api/overview), guided by your
coding agent in Claude Code or Codex. You say what you want in plain words. It does the work, shows
you each test as a question and how it is graded, and stops for your yes before anything runs.

## The skills

Each one produces a single thing the next one needs.

| Skill | What you say | What you get |
|---|---|---|
| `setup` | "Connect me to the Eval API" | Confirmed access, starting from a credential or token you already hold. It finds your data center by itself. |
| `environment` | "I want to test my time-off plugin" | What the tests run against: for each outside system the plugin talks to, pretend data or the live system. Repaired until it checks out. |
| `write` | "Turn these questions into tests" | Tests: each question, and how its answer is graded, in plain language. |
| `run` | "Run my tests" | A finished run. Nothing starts without your yes. |
| `report` | "Why did these fail?" | For each test: what the assistant said and did, which criterion failed and why, and what to change. Also a trace file of every conversation. |
| `calibrate` | "This should have passed" | Grading criteria reworded where you and the grader disagree. |
| `ui` | "Show my results in a window" | A window in your browser with your tests, runs, why each failed and what changed since the last run. Optional: everything else works in chat. |

## Before you start

- Your org is enabled for the Eval API and the Files API, and has a Conversations API bot with your user on it.
- You hold a credential for your org (a private key, its Issuer and its Audience), or an access token.
  The `setup` skill tells you what to ask your admin for if you have neither. Moveworks documents
  credentials [here](https://docs.moveworks.com/api-reference/conversations-api/set-up-service-to-service-authentication).
- `bash`, `curl`, `jq`, `openssl` and `python3` are installed. The scripts run on your own computer.
- The `ui` window needs Node 18 or later. If the computer has none, the agent asks before it downloads
  a copy into `~/.moveworks/runtime/`. No admin rights needed, and nothing else changes.

Never paste a private key or token into the chat. The scripts read them from files and never print them.

## Install

In Claude Code:

```
/plugin install evals --marketplace moveworks/skills
```

For Codex and older Claude Code versions, see the [repository README](../../README.md#install).

## What's inside

| Path | What it is |
|---|---|
| `skills/` | the seven skills |
| `kit/eval.sh` | every Eval API call, and the state of your work folder (`bash eval.sh --help`) |
| `kit/token.sh` | gets access tokens from your credential, and renews them |
| `kit/simulators.py` | looks up Moveworks simulators, the paths they serve and the fields of their records |
| `kit/traces.py` | exports every conversation of a run as one file |
| `kit/ui/` | the window: `start.sh` and `start.ps1` start it, `server.mjs` is its helper (Node, no packages), `index.html` and `static/` are the page. `MANIFEST` locks every file: the helper won't start if one differs, so everyone sees the same window. After a deliberate change, run `node scripts/ui-manifest.mjs` from the repo root |
| `kit/templates/`, `kit/examples/` | the config and test templates, and ready-made tests |
| `kit/reference/` | what the skills read: shared rules, connector rules, test format |
| `kit/vendor/yaml/` | PyYAML (MIT), bundled so nothing needs installing |
| `kit/ui/vendor/` | js-yaml (MIT), the same for the window |

Your work goes in a `moveworks-evals/` folder where you start your session. Keys and tokens stay
in `~/.moveworks/eval_api/`.

The Eval API is in alpha (`v1alpha1`) and can change. If something behaves differently from what a
skill says, the API is right.
