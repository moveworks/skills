---
name: report
description: Explain the results of a Moveworks Eval API run in plain terms. For each test it shows the question, what the assistant said and did, which grading criterion failed and why, and what to change. Can also export every conversation as a trace file. Use when someone asks to "show my results", "why did this fail", "explain my eval", "what should I fix", or "export the traces".
---

# Report

Takes a finished run and ends when the user has seen each failure explained.
Read `<KIT>/reference/basics.md` first.

```bash
bash <KIT>/eval.sh report <run id>               # saves report.json; `eval.sh overview` shows the latest run
bash <KIT>/eval.sh transcript <run id> <test id>  # one conversation with every tool call
```

## What to say, in this order

1. **The count.** "14 of 30 tests passed." A test passes only when every criterion does.
2. **Where failures cluster**, if they do: one plugin, one label, one kind of request.
3. **Each failed test**, worst first, at most five before asking whether to continue. For each,
   always these four parts, because they are the four things the user came for:
   - **Question:** what the employee asked.
   - **What the assistant did:** its reply in a sentence, and the steps it took in plain words
     ("Looked up your desk bookings and found two. Cancelled the Tuesday one.").
   - **What failed:** the criterion, what was expected, and what happened instead.
     "Expected 43 new bookings. None were made."
   - **What to change:** one concrete action.
4. **The window**, once per session: offer to show the results in a window (the `ui` skill).

The judge returns pass or fail for each criterion and never a reason. Every explanation you give
is yours, from the conversation. Say it as what happened, never as what the judge thought.

Never say a test failed without reading its conversation first. The score says that it failed.
Only the conversation says why.

## Deciding why, and what to change

Walk this for every failed test. The fix lives in a different place for each answer.

```
Read the conversation.
├── The assistant never had the right tool among those it could choose from
│     → kind: setup.     Change: the agent is missing a plugin, or the plugin was not offered.
├── A tool call shows ERROR
│   ├── The error names missing details ("missing arguments: user_confirmation", "missing arguments: floor")
│   │     → not a failure. The plugin paused to get that detail, and the assistant's next message
│   │       asks for it. Read the following turns: the same call appears again once the employee
│   │       answers. Judge the test on how that exchange ended.
│   │       ├── The employee never gave the detail → kind: test. Change: the employee's instructions (`write`).
│   │       └── The assistant never asked, or asked for the wrong thing → kind: assistant.
│   └── Any other error (not found, refused, timed out, unreachable)
│         → kind: setup.     Change: the system setup (`environment`).
├── A tool call returned nothing, or data that is not from the test's records
│     → kind: setup.     Change: the system setup or the test's starting records (`environment`, `write`).
├── The assistant did the right thing and said the right thing, and a criterion still failed
│     → kind: criterion. Change: reword the criterion. Give the new wording.
├── The assistant chose the wrong tool, sent wrong details, stopped early, or answered wrongly
│     → kind: assistant. Change: what the assistant should have done. This is the real result.
└── You cannot tell from the conversation
      → say so. Never pick one to seem decisive: a wrong cause sends the user to fix the wrong thing.
```

## Traces

```bash
python3 <KIT>/traces.py <report.json path>
```

One line per conversation in `traces.jsonl`. Tell the user what the script printed about what
was and was not recorded. Never claim a trace holds the model's name, the system prompt, tool
descriptions or the model's reasoning: the Eval API does not return them.
