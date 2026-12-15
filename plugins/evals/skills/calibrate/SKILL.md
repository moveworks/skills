---
name: calibrate
description: Check whether a Moveworks eval grades answers the way a person would, and reword the grading criteria where it does not. Use when someone asks to "calibrate the judge", "the grading is wrong", "this should have passed", "can I trust these scores", or disagrees with a result.
---

# Calibrate

Ends when every criterion the user disputed is reworded, approved and rerun.
Read `<KIT>/reference/basics.md` first. A run with a saved report must exist.

Tell the user once: the judge is a model that Moveworks picks, and it marks exactly what a
criterion says. It gives no reasons. So the only thing that can change is the criterion's wording.

## 1. Get the user's verdicts

Show 20 graded criteria, one per message: all the failed ones first (at most 10), then passed
ones spread across labels. For each show the question, the assistant's reply, the criterion, and
the judge's verdict. Ask "Do you agree?" When they do not, ask why in one sentence. If the user
already named the grades they disagree with, start from those and skip to step 3.

Twenty, because fewer hides a pattern and more loses the user.

## 2. Say the agreement, as a count

"You agreed with 17 of 20." If 20 of 20, say the criteria look sound on this sample and stop.

## 3. Find the cause of each disagreement

Read the conversation, then walk this:

```
Why did the user and the judge differ?
├── The criterion names no value ("gives the correct balance")      → write the value in.
├── The criterion holds two or more facts                            → one fact per criterion.
├── The criterion demands exact wording and the reply was equivalent → say what must be conveyed, and that format does not matter.
├── The criterion is a matter of taste                               → replace with something countable, or delete it.
├── The criterion needs knowledge the judge lacks ("the newest policy") → state that knowledge in the criterion.
├── The expected answer itself is out of date                        → fix the test, not the wording.
└── The judge was right                                              → change nothing, and tell the user why.
```

## 4. Reword, with approval

Show each change as before and after with its cause. Edit only after a yes. Never change a
criterion's label: scores are tracked per label, and a renamed label breaks comparison with
earlier runs. If other criteria share the same cause, say how many and offer to fix them too.

## 5. Rerun

Dry run, then rerun the changed tests through `run`. Scores for a reworded criterion are not
comparable with runs before the change. Say so.
