# Six matches. Two are wrong.

[Take the browser challenge](https://zfen0061-lang.github.io/csv-keycheck/six/?lang=en) · [中文](README.zh-CN.md) · [Back to CSV KeyCheck](../README.md)

Ask a teammate or a coding assistant to merge two tables. If they return the expected number of rows, how do you know they matched the right records?

In the small exercise, order `01` and order `1` are distinct. State codes `01` and `1` refer to the same place. Order `X-07` appears twice on the left. Both rows should match. Check the **pair of source row labels** for every match.

| Rule | Returned | Correct | Wrong | Missed |
| --- | ---: | ---: | ---: | ---: |
| Compare text, ignoring the kind of ID | 6 | 4 | 2 | 2 |
| Same kind, exact text everywhere | 4 | 4 | 0 | 2 |
| Same kind, strip leading zeros from all digit strings | 8 | 6 | 2 | 0 |
| Same kind, use the rule for that kind | 6 | 6 | 0 | 0 |

In the first result, order A2 is paired with state B3 and state A3 with order B2. The two missing matches are A3–B3 and A4–B4. Matching counts alone would have accepted that answer.

## Run a round

Use a trusted checkout of the current main branch. The exercise was added after the v0.1.0 release. Run from the repository root with Python 3.10+ and the standard library. Only the optional `probe` and replaying records containing that step require Node.js 20+. The lab makes no network requests.

~~~sh
python lab/pairs.py demo
python lab/pairs.py new local/round-1
python lab/pairs.py show local/round-1
python lab/pairs.py probe local/round-1
~~~

`show` prints the instructions and both CSVs. `probe` calls the [real KeyCheck CLI](../docs/cli.md) for each kind. It compares exact text with the Excel-style projection and cross-checks extra pairs using an independent enumeration. Both kinds gain two matches. Only the state matches should be added. Append `--json` to either command for machine-readable output.

For a fresh challenge, give the solver only `TASK.md`, `left.csv` and `right.csv` from a new folder. Ask for `answer.csv` and put it in that folder. Do not run a stranger's solution code. To walk through a worked solution yourself, use `python lab/reference.py local/round-1` in place of writing the answer. It uses a dictionary of lists so repeated keys keep all their matches.

~~~sh
python lab/pairs.py submit local/round-1
python lab/pairs.py replay local/round-1 --export local/result-1.json
python lab/pairs.py verify local/result-1.json
~~~

A valid submission has headers `left,right` and exactly one row for each correct pair of labels. Order is irrelevant. Repeated copies of the same pair count against the submission. A header-only answer is valid input with all pairs missing. Unknown labels, invalid columns and malformed CSV are rejected. Exit `0` means success, `1` means an input or usage error, and `2` means the answer was graded but incorrect. A replay can be consistent and still return `2`.

## Try a new case

- `python lab/pairs.py new local/variant --seed 527` creates a variation with long digits, quoted keys, duplicates, blanks, case and whitespace. Seeds 0–999999 produce deterministic exercises. A fresh folder with the same options resets a round without overwriting prior work.
- `python lab/pairs.py new local/codes --census /path/to/state.txt` accepts only the [pinned public state code table](../docs/public-codes.md). It takes the 57 numeric codes, makes a second version without leading zeros and adds fictional orders. The correct output has 57 state pairs and four order pairs. The combined table is a controlled exercise.
- `python -m unittest discover -s lab` checks the grader, reference solution, HTML challenge, CLI, export and replay. Node-dependent tests are skipped when Node is unavailable.

## What a replay can establish

[One recorded exercise](example-run.json) came from an internal coding assistant trial, seed `83267`. The assistant was given the task and inputs through `show`, inspected the conversion counts with `probe` and submitted its row labels. The grader accepted 19 of 19 pairs on the first submission. Run `python lab/pairs.py verify lab/example-run.json` to recompute the three recorded results. This is a single development check. It cannot establish a model's general performance or adoption by other users.

Each successful tool call and each well-formed submission writes one numbered JSON event. A folder can contain 64 steps, with the last slot reserved for submission. Finish with `submit`. To correct a result, edit just `answer.csv` and submit again. The grader displays up to three wrong and three missing examples per submission. Compare `first_passed`, `submissions` and final `passed` separately.

`replay` regenerates the original task, checks its bytes and the final submitted rows, and recomputes the recorded actions. Use a fresh export filename. `verify` works on the exported JSON alone. It reconstructs the task and checks the recorded tool outputs using the current trusted checkout. The export includes the controlled exercise, row labels and tool results. It omits shell history, prompts, solver code and machine paths. No commands from the export are executed.

Keep this distinction in mind if you share a run. A consistent record cannot establish who solved it, what else they saw or whether earlier attempts were omitted. The public generator, grader and reference are intentionally inspectable. Use a separate evaluator, unseen inputs and an independently recorded first attempt for any serious comparison.
