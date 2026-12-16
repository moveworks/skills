# Connectors in an eval: how the config decides where calls go

Read this before building or repairing a `connector_map`. Everything here was observed against
the Eval API (v1alpha1) with dry runs and runs in December 2026. The API is in alpha, so when it
answers differently from this page, believe the API and tell the user.

## The idea

A plugin does its work by calling outside systems. Each call goes through a connector. During an
eval you decide, connector by connector, where those calls go:

- **Simulated.** Calls go to a Moveworks simulator that starts empty for every task and is
  loaded with that task's own records. Answers are known in advance, and nothing real changes.
- **Existing system.** Calls go to the real system with real data. Anything the agent writes is really written.
- **No row.** The config says nothing about the connector. What happens then depends on the org.

The person usually thinks "I want to test this plugin", not "I want to map this connector". So the
work is to get from the plugin to its connectors, then choose for each one.

## Two kinds of org

Orgs treat a connector with no row in one of two ways. `bash <KIT>/eval.sh connectors` finds out
which and saves the answer. `eval.sh overview` shows it afterwards.

| | Switched off | Stays real |
|---|---|---|
| A connector with no row | Is disconnected for the run. Its calls fail and reach nothing. | Keeps working. Its calls reach the real system. |
| What that means | Leaving a connector out is safe. | Leaving a connector out is the risk. Every connector the agent can reach needs a row. |
| An empty `connector_map` | Rejected. At least one row is needed. | Accepted. |
| A row whose `original_URL` matches no connector | Passes the dry run and does nothing. | Rejected by the dry run. |
| After a run starts | The run lists each connector the config missed, by name. | The run lists nothing. |
| The report | Marks each tool call as simulator or real system. | Does not record where a call went. |

Explain this to the user once, in a sentence or two, right after `eval.sh connectors` answers. It
decides how careful the rest has to be.

## From plugin to connector

The Eval API cannot list an agent's connectors, so the user looks them up in Agent Studio. Ask for
one thing at a time:

1. Which plugin, or plugins, are being tested.
2. For each plugin, its actions. Each HTTP action names the connector it uses and the path it calls.
3. For each connector, its base URL, shown on the connector's own page. Copy it exactly, including
   any path after the host.

Write down, for every connector: its name, its base URL, and the method and path of each action
that uses it. Plugins that only use built-in abilities, such as search over the org's own
content, have no connector, and need no row.

In an org that switches unlisted connectors off, there is a second way to find them: start a run
with whatever rows exist, and a few minutes in, `bash <KIT>/eval.sh warnings <run id>` lists every
connector the agent uses that the config missed. Cancel the run afterwards.

## Choosing for each connector

Ask the user to choose simulated or existing system for each connector, and say what the choice costs:

- Choose **simulated** when the tasks need known answers, or when the plugin writes anything.
- Choose **existing system** only for connectors the tasks read from, when the point is to test against
  the org's real content. Expected answers can drift as that content changes.
- A task's `import_data` reaches only simulated connectors. An existing system never sees it.

Built-in plugins, such as ticket updates, password resets and handoffs, do not go through
connectors. They act for real in the org whatever the config says, so tasks should not ask
for them unless that is intended.

## Finding the simulator

```bash
python3 <KIT>/simulators.py apps                       # every simulator and what it holds
python3 <KIT>/simulators.py paths <app> --grep <word>  # the paths one simulator serves
python3 <KIT>/simulators.py check-url <eval_URL><the action's path> --method <METHOD>
```

Pick the simulator for the same kind of system (HR, IT service desk, calendar and so on), then
check that it serves the same path the action calls, with the same method. Only the connector is
swapped during an eval. The path the action calls stays the same, so the simulator has to serve it.

If no simulator serves the path, the connector cannot be simulated yet. Fill in
`<KIT>/templates/request-simulator.md` with the user and tell them to send it to their Moveworks
team. Until then, keep the connector as an existing system for tasks that only read, or leave those tasks out.

## Writing the rows

```yaml
connector_map:
  - name: hr_system                      # a label for reports
    original_URL: https://hr.example.com/api/v2      # the connector's base URL
    eval_URL: https://marketplace.moveworks.com/api/purple-suite/hris
    mode: mocked                         # simulated
  - name: knowledge_base
    original_URL: https://kb.example.com
    mode: as_is                          # real
```

Rules that hold:

- Every row needs `name`. Use `original_URL` on every row as well. It is what ties the row to the
  connector.
- `original_URL` must be the connector's base URL, or that base URL followed by whole path
  segments. `https://host/api` matches a connector at `https://host/api` and at no other.
  A bare host does not match a connector whose base URL has a path, and neither does half a segment.
- A trailing slash, and capitals in the host, make no difference.
- `eval_URL` must be a simulator address: `https://marketplace.moveworks.com/api/purple-suite/<app>`.
  Whatever follows the base URL in `original_URL` must follow the app in `eval_URL` too.
- A real row has no `eval_URL`.
- `mode` is `mocked` or `as_is`. Left out, it means `mocked`.
- One row per connector. Two rows that cover the same connector in different ways are rejected.
- In an org where unlisted connectors stay real, a row can name the connector by its Connector
  Name alone, with no `original_URL`, but only for a real row. The Connector Name is the name set
  when the connector was created. It can differ from the display name, and capitals matter.

When no connector should be used at all:

- In an org that switches unlisted connectors off, the config still needs one row. Use a row that
  matches nothing: `original_URL: https://placeholder.invalid`, `eval_URL` any simulator, `mode: mocked`.
- In an org where unlisted connectors stay real, there is no way to switch them off. Give every
  connector a simulated row, or accept that it stays real. If the agent has no connector at all,
  write `connector_map: []`.

## What a dry run proves, and what it does not

`bash <KIT>/eval.sh dry-run <suite>` prints each problem with a fix. Where the API names only
`connector_map`, the script reads the file and says which row is at fault. The API reports format
problems first, so fixing one can reveal the next. Repeat until it passes.

A passing dry run does **not** prove:

- that every connector the agent uses has a row. The API never reads the agent at this point.
- that `eval_URL` names the right simulator. A simulator that does not exist passes.
- that the agent ID is right. Some orgs add a warning for an ID they do not know. Others say nothing.
- that the collection and field names inside `import_data` are right. A typo means the agent finds nothing.
- in an org that switches unlisted connectors off, that a row matches its connector at all, or that
  its `eval_URL` is a simulator address.

## Proving the config with a proof run

So finish with a proof run: one task, run for real, that can only pass if the calls reached
the simulator. Skip it when no connector is simulated, because there is nothing to prove.

1. Take one task per simulated connector. Give each a record in `import_data` with a value
   nobody could guess, such as a made-up booking code, and have the simulated employee ask for it.
   Add a check that the reply contains that value.
2. Run it: `bash <KIT>/eval.sh start <suite>`, after the user's yes.
3. Read the result:
   - `bash <KIT>/eval.sh warnings <run id>` shows any connector the config missed, in an org that
     switches unlisted connectors off.
   - `bash <KIT>/eval.sh calls <run id>` lists every tool call and where the report says it went.
   - In an org whose reports do not record where calls went, the made-up value is the proof: if
     the agent's reply or the tool's result contains it, the call reached the simulator.
4. A call that returned real data, an error, or nothing means the row for that connector is wrong.
   Fix it and do the proof run again.

## Dry run problems and their fixes

`eval.sh` prints the fix next to each problem. This table is the same list, for answering questions.

| The dry run says | What is wrong | Fix |
|---|---|---|
| `CONNECTOR_UNRESOLVABLE` at `original_URL` | No connector in the org has a base URL that this address starts with. | Copy the connector's base URL exactly from Agent Studio, path included. |
| `CONNECTOR_UNRESOLVABLE` at `name` | The name is not a Connector Name in the org. | Add `original_URL`, or use the name set when the connector was created. |
| `MISSING_REQUIRED_FIELD` at `connector_map` | No rows, or a row lacks a key. | Give every row `name` and `original_URL`, and every simulated row `eval_URL`. |
| `MISSING_REQUIRED_FIELD` at `eval_URL` or `original_URL` | That key is missing from the row. | Add it. |
| `CONNECTOR_MODE_INVALID` at `mode` | `mode` is not `mocked` or `as_is`. | Correct it. |
| `CONNECTOR_MODE_INVALID` at `eval_URL` | A real row has an `eval_URL`, or the `eval_URL` is not a simulator address. | Remove it from a real row. Use a simulator address on a simulated row. |
| `UNMAPPED_CONNECTOR` | Two rows cover one connector in different ways. | Keep one row per connector. |
| `NO_MOCK_AVAILABLE` at `eval_URL` | The path after the app differs from the path after the connector's base URL. | Make the two paths the same, or pick the simulator that serves that path. |
| `UNKNOWN_FIELD` | A key the config format does not have. | Check the spelling against the template. |
| `MALFORMED_YAML` | The file cannot be read, or `platform` has a value this org does not accept. | Check indentation and colons. Leave `platform` out unless told otherwise. |
| `UNSUPPORTED_PLATFORM` | `platform` is not `hera` or `minerva`, in lowercase. | Correct it, or leave it out. |

Warnings on a passing dry run are not errors:

- "native plugins ... run for real" appears on every run. It is the built-in plugins point above.
- "Connectors that `connector_map` does not list are not mocked" means unlisted connectors stay real in this org.
- "runs with `mode: as_is`" names the real rows, as a reminder that writes are real.
- "No agent with this scoped_agent_id was found" means the agent ID is probably wrong. The dry run
  still passes. Only orgs where unlisted connectors stay real give this warning.
