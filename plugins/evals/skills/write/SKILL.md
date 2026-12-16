---
name: write
description: Turn what someone wants an agent to get right into tests for the Moveworks Eval API. Takes questions with expected answers, as a list, a CSV or a description, and writes each test with its grading criteria in plain language. Use when someone asks to "write eval tests", "turn my questions into an eval", "build a benchmark", "convert my golden set", "add a test", or "how will this be graded".
---

# Write

Produces tests in `moveworks-evals/<suite>/tasks/` and ends when a dry run passes with them.
Read `<KIT>/reference/basics.md` and `<KIT>/reference/test-cases.md` first. A suite with a
passing config must exist. If not, do `environment` first, because tests load records into the
pretend systems that config chose.

## What a test is, to the user

Three things: **who is asking**, **the question**, and **how it is graded**. Always present a
test that way, never as a file:

> **Who.** An employee with 12 vacation days. Says yes if asked to confirm. Stops once it is booked.
> **Question.** "I need March 3 to 5 off."
> **Graded on.**
> 1. Says the request was submitted for March 3 to March 5.
> 2. Does not state a remaining balance, because it never looked one up.
> 3. Afterwards, exactly one new time-off request exists for this employee.

## Procedure

1. **Get the questions.** Ask what they have: a file, a pasted list, or nothing written down.
   For a file, ask for its path and read it. For nothing, ask for one real question an employee
   asks and what a right answer is, and build from there.
2. **Write one test and show it** in the form above. Ask: "Is this how you would grade it?"
   Always stop here. One test is cheap to correct. Two hundred are not.
3. **Write the rest the same way**, then show a count and the three you are least sure of.
4. **Dry run**: `bash <KIT>/eval.sh dry-run <suite>`. Fix what it reports yourself.
5. **Mark what the user hasn't read.** Add the goal_id of every test from step 3 that you didn't
   show in full to `to_review` in `<suite>/app.json`, keeping its other keys. The `ui` window
   flags them until the user saves each one or marks them reviewed, because the criteria decide
   what passes and a test nobody read is a guess.

When `<suite>/app.json` has `defaults`, the user set them in the window's Setup: start every new
test's `user_agent_prompt` from `defaults.person`, and when `defaults.date` is set, give the test
`frozen_time: <date>T09:00:00Z`. A new test without them stands out there as the odd one.

## Writing the employee

An AI plays the employee for the whole conversation, from a prompt you write. The assistant often
asks something back before it acts, and the prompt is the only thing that answers. Always write
these four parts, in this order:

```
1. Who they are            → one sentence. Their name and role come from the records you seed.
2. What they want          → the goal, with every detail the assistant may ask for (dates, ids, amounts).
                             A detail missing here gets invented by the simulated employee.
3. How they answer         → "Answer questions briefly from the details above."
   ├── The test expects the action to happen     → "Say yes when asked to confirm."
   ├── The test expects the employee to back out → "Say no when asked to confirm."
   └── The test is about the assistant asking    → leave the detail out of the opening line,
                                                    keep it in part 2, so it is given only when asked.
4. When they stop          → "Stop once <the goal> is done or the assistant says it cannot do it."
                             Without this the conversation runs until it times out.
```

Always write the opening line too, word for word as the user gave it. Without one the simulated
employee phrases the question itself, and the same test asks something different on every run.

**Pin the date whenever a question or a record uses a relative day** ("today", "next Friday",
"this week"). Set `frozen_time` to one timestamp and use the same one in every test of the set.
Otherwise the test means something different each day it runs, and passes or fails by the calendar.

## Turning an expected answer into criteria

```
For each thing the expected answer contains:
├── A fact the reply must state (a number, a date, a name, a decision)
│     → one criterion per fact, with the value written in: "Says the balance is 12 days."
│       Never "gives the correct balance": the judge does not know what correct is.
├── Something that must end up true in a pretend system (a record created, changed, or untouched)
│     → a data check, because a reply can claim something that did not happen.
│       Always add `desc` in plain words: "Afterwards, exactly one new request exists."
├── Something the assistant must not do (invent a number, act without confirming, change other records)
│     → its own criterion. Stated only as the absence of the good thing, it gets missed.
└── A matter of taste ("is concise", "is friendly")
      → leave it out unless the user asked for it by name. These are the criteria people and the
        judge disagree on most.
```

Rules that hold for every test:

- **Every criterion starts with a label and a colon** (`Correctness:`, `No Fabrication:`). Use
  the same 2 to 4 labels across the whole suite. The report scores per label, and the API rejects
  a suite where some criteria have labels and some do not.
- **Every tool check and data check carries `desc`**, one plain sentence saying what it proves.
  Without it a later reader, and the report skill, has only a query and two numbers to go on.
- **Seed every record the question depends on**, plus the person asking. Each test starts with
  empty pretend systems. Get field names from `python3 <KIT>/simulators.py fields <app>`, never
  from memory: a wrong field name is not caught by any check and the assistant finds nothing.
- **A row you cannot turn into a clear criterion is flagged, not guessed.** Tell the user which
  rows and why.
