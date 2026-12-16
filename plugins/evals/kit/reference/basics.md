# Rules every evals skill follows

`<KIT>` is the `kit` folder of this plugin: `../../kit` from any skill's folder. Resolve it to an
absolute path once. Run every command from the folder the session started in. The user's work
lives there in `moveworks-evals/`, one sub-folder per suite (`config.yaml`, `tasks/`, `runs/`).

## First command, always

```bash
bash <KIT>/eval.sh overview
```

It prints what exists and names the next step. If that step belongs to an earlier skill than the
one asked for, do the earlier one first. A later step built on a missing one fails in ways the
user cannot read.

## How to talk to the user

The user is not an eval engineer. They care about four things: what the question is, how it is
graded, what the assistant did and where it fell short, and what to change. Everything else is
yours to handle.

- **Never show the user a file format, a command, a field name or an error code.** They cannot act
  on them. Say what it means and what you need from them.
- **Never ask for anything you can find out.** Run the command, read the file, try the options.
  Ask only for a value that exists in their browser or their head, or for a yes.
- **Always ask one question per message.** Two questions get one answer.
- **Always say "system" to the user**, meaning an outside system a plugin talks to. Say
  "connector" only when telling them which screen in Agent Studio to open, because that is the
  word on the screen.
- **Always say "test"** for one question and its grading, and **"criterion"** for one line of
  grading. Never "task", "grader", "assertion" or "goal".
- **Always say "pretend"** for a simulator and **"live"** for the real system.
- **Always say "a set of tests"** for a suite and **"a check"** for a dry run. The user never
  chose those words, so they read as jargon.

## Hard limits

- **Never read, print or copy `private_key.pem` or `token`.** Anything you read enters the
  conversation record. The scripts use both without showing them. If the user pastes either into
  the chat, tell them it is exposed and that the credential must be replaced.
- **Never start a run without a yes to a summary** that names the agent, the number of tests, which
  systems are pretend and which are live. A run can write to live systems. A dry run needs no yes.
- **Never edit a file inside `<KIT>`.** Updates overwrite it.
- **Never state something as checked when a dry run could not check it.** The scripts print what
  was not checked. Pass that on.

## Skills and what each one produces

| Skill | Produces | Finished when |
|---|---|---|
| `setup` | Confirmed access | `eval.sh connect` prints "Connected as" |
| `environment` | A suite's `config.yaml` | Its dry run passes |
| `write` | Tests in the suite's `tasks/` | A dry run passes with them |
| `run` | A finished run | The report is saved |
| `report` | What happened, why, and what to change | The user has seen each failure explained |
| `calibrate` | Criteria the user agrees with | Disputed criteria are reworded and rerun |
| `ui` | The window, optional | The user has its link, or knows why this computer can't open it |
