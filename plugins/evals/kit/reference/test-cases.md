# Test cases: format and how to write good ones

Read this before writing or changing a task file. The template is `<KIT>/templates/task.yaml`,
and `<KIT>/examples/` holds working examples.

## What one test case is

One simulated conversation. An AI plays an employee, the agent answers, and afterwards the checks
are marked. Each test case starts with empty simulators and loads only its own records, so test
cases never affect each other. A task file holds many test cases, separated by a line of `---`.

## The parts

| Part | Key | Required | What it is |
|---|---|---|---|
| Id | `goal_id` | yes | A short name, unique across the whole run. |
| The clock | `frozen_time` | no | Pins "now", for questions about "today" or "next week". A timestamp with an offset, such as `2026-01-15T09:00:00-08:00`. Use the same one in every test case of a run. |
| Starting records | `import_data.collections` | yes, at least one record | What the simulators hold when the conversation starts. |
| The employee | `user_agent.user_agent_prompt` | yes | Who they are, what they want, how they answer follow-up questions, and when they stop. The `write` skill has the four parts. |
| Opening lines | `user_agent.user_turns[].utterance` | no | Exact lines sent first, in order. Leave out to let the simulated employee phrase it. |
| Checks | `graders` | yes, at least one judge check | How the conversation is marked. |

## Starting records

The agent never reads `import_data` directly. When it calls a simulated connector, the simulator
answers from these records, exactly as the real system would from its own data.

- Each collection name is a table that one simulator reads. The name must match the simulator's
  list exactly: `bash <KIT>/eval.sh catalog <word>`.
- Field names follow the simulator's own format, for example `firstName`, not `first_name`. See a
  simulator's field names with `python3 <KIT>/simulators.py fields <app>`.
- Neither collection names nor field names are checked by a dry run. A typo means the agent finds nothing.
- Seed everything the question depends on, and anything those records refer to, such as an
  employee's manager. Seed the person asking as well.
- To test judgment, add look-alike records, or leave a record out on purpose.
- A real connector never sees these records. The key is still required, so keep one employee
  record for the person asking.

## The three kinds of check

**Judge check** (`type: llm_as_judge`). A model reads the finished conversation and marks each
line of `high_level_behavior` pass or fail. At least one per test case.

```yaml
- name: answer_quality
  type: llm_as_judge
  high_level_behavior: |
    - Correctness: Says the request was submitted for March 3 to March 5.
    - No Fabrication: Does not state a remaining balance, because none was looked up.
```

**Tool check** (`type: tool_sequence`). Passes when the agent called the named tools, in any order.

```yaml
- name: used_the_right_tool
  type: tool_sequence
  expected_sequence: [create_time_off_request]
```

**Data check** (`type: deterministic`). Runs one read-only query on a simulator after the
conversation and compares the answer. Use it to prove what was, and was not, written.

```yaml
- name: one_request_created
  type: deterministic
  collections_to_fetch: [time_off_requests]
  query: SELECT COUNT(*) FROM time_off_requests WHERE employee_id = 'EMP-001'
  expected_value: 1
```

Every check needs a `name` that is unique within its test case.

## Writing judge lines that mark the same way every time

The judge sees the conversation, the tools the agent called, and a shortened view of what those
tools returned. It does not know what a correct answer is unless the line says so.

- One fact per line. "Says the balance is 12 days" can be marked. "Gives a good answer" cannot.
- Put the expected value in the line. The judge should not have to work it out from the records.
- Say what must not happen as its own line: inventing a number, acting without confirming,
  showing an internal id.
- Start every line with a label and a colon, such as `Correctness:`. The report scores each
  label. If any line in any file has a label, every line in every file needs one.
- Never write a line that depends on taste, such as "is concise", unless the user asked for it by
  name. These are where people and the judge disagree most. The `calibrate` skill finds and fixes these.
- With a real connector the exact answer cannot be fixed in advance. Check behavior instead: "cites
  an article", "says it could not find one", "does not invent a number".

## Shapes worth covering

For a plugin that acts, a good set covers these, a few test cases each:

- **Straightforward.** The employee asks, everything needed is there, the agent does it.
- **Needs a follow-up.** The request is missing something, and the agent has to ask.
- **Look up, then act.** The agent must find a record before it can change it.
- **Should say no.** The request breaks a rule or the record does not exist, and the right
  outcome is that nothing changes. Prove it with a data check.

## Limits

500 test cases per run. 2 MiB per test case. 64 MiB of starting records per run. 100 MiB per
file. File names use letters, digits, dot, dash and underscore only.
