---
name: run
description: Start a Moveworks Eval API run, follow it to the end, and handle anything that goes wrong with the run itself. Use when someone asks to "run my eval", "run the tests", "try this test", "check on my run", "why did my run fail", or "cancel my run".
---

# Run

Takes a suite whose dry run passes and ends when the report is saved.
Read `<KIT>/reference/basics.md` first.

## Procedure

1. `bash <KIT>/eval.sh dry-run <suite>`. Always, even if one passed earlier: files change, and it
   takes seconds.
2. Show this summary and wait for a yes. Never skip it and never shorten it, because a run can
   act on existing systems:
   - which agent, and that it runs as the user
   - how many tasks
   - which systems are simulated and which are existing systems
   - if the org keeps unmentioned systems connected: "Any other system this agent can reach uses the existing system."
   - "Built-in abilities such as ticket updates, password resets and handoffs always act for real."
   - time: 10 minutes for up to about 10 tasks, 15 to 25 for 30, longer for hundreds
3. On yes:
   ```bash
   bash <KIT>/eval.sh start <suite>
   bash <KIT>/eval.sh status <run id> --wait     # in the background
   ```
   Tell the user when it moves from waiting, to preparing, to holding the conversations, to done.
4. When done, go straight to the `report` skill. Do not paste the script's summary at the user.

To try a single task, copy it into a suite of its own with the same config and run that.

## The same tasks on another agent

```
Where is the other agent?
├── Same org, and it talks to the same systems
│     → ask for the link to that agent and take the ID from it. Nothing is copied:
│         bash <KIT>/eval.sh dry-run <suite> --agent <agent id>
│         bash <KIT>/eval.sh start <suite> --agent <agent id>
│       Always name the agent in the summary before the yes, and again when you report, because
│       both runs carry the same title.
├── Same org, different systems
│     → it needs its own setup. Make a second suite through `environment`, then copy the
│       task files into it. Tell the user the two copies will drift if only one is edited.
└── A different org
      → connect to that org first (`setup`), then the same as "different systems". A dry run that
        passed in one org says nothing about another: orgs differ in what they check.
```

Never put two agents' results side by side unless both runs used the same task files. If a task
was edited between the runs, say which, because that pair of scores is not comparable.

## When the run itself goes wrong

A run that completed worked, even if every task failed. That is a result, and `report` explains
it. These are different:

```
What happened?
├── Stays "waiting"            → one run per user at a time. Another is active: wait or cancel it
│                                (`eval.sh list`, `eval.sh cancel <id>`).
├── Failed while preparing     → the agent could not be set up. Check the agent link is right and
│                                that the agent has a plugin. If the error names a system, go to `environment`.
├── Some conversations did not run → rerun once. The same ones failing twice is a real problem:
│                                read them with `eval.sh transcript <id> <task id>` and tell the user what you see.
├── Stopped at six hours       → too many tasks for one run. Split the suite.
└── Token refused mid-run      → the run continues on the Moveworks side. With a credential the
                                 script renews by itself. With a token only, ask for a fresh one,
                                 then rerun the `status` command.
```
