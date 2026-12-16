---
name: environment
description: Decide what an eval of a Moveworks agent runs against. Starts from the plugin someone wants to test, works out which outside systems it talks to, sets each one to pretend data (a Moveworks simulator) or the live system, and repairs the setup until it passes a check. Use when someone asks to "set up an eval", "test my plugin", "mock a system", "use pretend data", or when a dry run fails on anything about systems or connectors.
---

# Environment

Produces one file, `moveworks-evals/<suite>/config.yaml`, and ends when its dry run passes.
Read `<KIT>/reference/basics.md` and `<KIT>/reference/connectors.md` first. The second holds the
rules for writing the file. The user never sees that file.

## 1. What is being tested

Ask: "What do you want to test?" Then ask them to paste the link to the agent from their browser.
Take the agent ID from the link yourself: it is the code after `/assistant/agents/`. Never ask
for "the agent ID", because they do not know the term.

```bash
bash <KIT>/eval.sh new <short-name-from-their-answer>
```

Fill in `title`, `scoped_agent_id`, and `requestor` (from `bash <KIT>/token.sh whoami`).

## 2. Which systems, and pretend or live

`eval.sh overview` says how this org treats a system the config does not mention. That decides
everything here, so walk this tree every time:

```
Does the thing being tested talk to any outside system?
(A plugin that books, files, updates or looks up records in another product does.
 Questions answered from the org's own content do not.)
├── No
│   ├── Org switches unmentioned systems OFF → write the one placeholder row from connectors.md.
│   └── Org keeps unmentioned systems LIVE  → write `connector_map: []`, and tell the user:
│         "Your agent's other plugins stay live during the test. If a test question triggers one,
│          it acts for real."
└── Yes → for each system, one at a time:
    1. Ask: "During the test, should <system> use pretend data, or your live <system>?"
       Recommend pretend. Live is only safe for tests that read, because writes are real.
    2. Ask for its address: "Open the plugin in Agent Studio, open the connector it uses, and
       paste the base URL shown there." Never guess an address. A wrong one is silently ignored
       in some orgs.
    3. Pretend → pick the simulator yourself (step 3). Live → no more questions.
    Then, only if the org keeps unmentioned systems LIVE:
    4. Ask: "Does this agent have other plugins that talk to outside systems?" Each one needs the
       same three steps, or it stays live during the test. Say that plainly.
```

## 3. Picking the simulator

The user does not choose this. You do, then tell them in one sentence which pretend system
stands in.

```bash
python3 <KIT>/simulators.py apps
python3 <KIT>/simulators.py paths <app> --grep <word>
python3 <KIT>/simulators.py check-url <simulator address><the action's path> --method <METHOD>
```

To match paths you need the path and method of each action. Ask for them only if the kind of
system is ambiguous between two simulators. If no simulator serves the path, the system cannot
be pretend yet: fill in `<KIT>/templates/request-simulator.md`, tell the user to send it to their
Moveworks team, and offer live for read-only tests in the meantime.

## 4. Check, and repair without the user

```bash
cp <KIT>/examples/hello.yaml moveworks-evals/<suite>/tasks/hello.yaml   # only if the suite has no tests; fill its placeholders from whoami
bash <KIT>/eval.sh dry-run <suite>
```

```
Did it pass?
├── Yes → tell the user what is set up, in their words: which systems are pretend, which are live.
│         Then tell them the lines the script printed under "not checked here". Never drop these:
│         a passing check does not prove the right pretend system was chosen.
└── No  → the script prints each problem and a fix, and names the row at fault when it can tell.
    ├── The fix needs no new information (a missing key, a wrong word, two rows for one system)
    │     → fix it and rerun. Do not tell the user.
    └── The fix needs something only the user has (an address that matched nothing)
          → ask for that one thing, in their words, then rerun.
    Repeat. The API reports one layer of problems at a time, so three rounds is normal.
```

## 5. Prove a pretend system is the right one

Do this whenever at least one system is pretend. Skip it otherwise.

A check cannot tell whether the chosen simulator answers the plugin correctly. One real test can.
Write one test whose answer exists only in a made-up record, such as a booking code nobody could
guess, with a criterion that the reply contains it. Run it through the `run` skill. If the reply
contains the made-up value, the call reached the pretend system. If it does not, the row is
wrong: fix it and run that one test again.
