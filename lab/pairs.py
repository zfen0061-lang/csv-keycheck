"""Grade a CSV join by its row pairs. Run from a trusted checkout. Python 3.10+."""
from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path
import subprocess
import sys

from cases import documents, inputs, read_bytes, specification
from judge import baselines, parse_answer, probe, score, validate

ACTIONS = ("show", "probe", "submit")
MAX_EVENTS = 64


class ExerciseCLI(argparse.ArgumentParser):
    def error(self, message):
        # Code 2 is reserved for a valid submission with incorrect row pairs.
        self.print_usage(sys.stderr)
        self.exit(1, f"{self.prog}: {message}\n")


def encode(obj) -> bytes:
    return (
        json.dumps(obj, sort_keys=True, indent=2, ensure_ascii=True, allow_nan=False) + "\n"
    ).encode()


def decode(data: bytes):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("Duplicate JSON field.")
            result[key] = value
        return result

    return json.loads(data, object_pairs_hook=unique)


def save(file: Path, data: bytes):
    with file.open("xb") as dest:
        dest.write(data)


def create(folder: Path, spec: dict) -> dict:
    files = documents(inputs(spec))
    folder.mkdir(parents=True, exist_ok=False)
    for name, text in files.items():
        save(folder / name, text.encode())
    save(folder / "exercise.json", encode(spec))
    return {
        "created": [*files, "exercise.json"],
        "next": "Read TASK.md. Save the pairs in answer.csv.",
    }


def load(folder: Path):
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError("Expected an existing exercise directory.")
    spec = decode(read_bytes(folder / "exercise.json", 1024))
    tables = inputs(spec)
    for name, expected in documents(tables).items():
        if read_bytes(folder / name) != expected.encode():
            raise ValueError("An input differs from the exercise. Create a fresh folder.")
    return tables, spec


def history(folder: Path) -> list[Path]:
    files = []
    for path in folder.glob("event-*.json"):
        if len(files) == MAX_EVENTS:
            raise ValueError("Too many events. Use a fresh exercise folder.")
        files.append(path)
    files.sort()
    for index, path in enumerate(files, 1):
        if path.name != f"event-{index:04}.json" or path.is_symlink():
            raise ValueError("Missing or invalid event. Start again in a fresh directory.")
    return files


def tool_result(action: str, payload, tables: dict) -> dict:
    if action == "submit":
        return score(tables, validate(payload, tables))
    if payload is None:
        if action == "show":
            return documents(tables)
        if action == "probe":
            return probe(tables)
    raise ValueError("Unrecognized exercise action or arguments.")


def event(index: int, action: str, payload, tables: dict) -> dict:
    return {
        "step": index,
        "action": action,
        "input": payload,
        "result": tool_result(action, payload, tables),
    }


def run_tool(folder: Path, action: str) -> dict:
    tables, _ = load(folder)
    index = len(history(folder)) + 1
    if index > MAX_EVENTS:
        raise ValueError("Event limit reached. Use a fresh exercise folder.")
    if index == MAX_EVENTS and action != "submit":
        raise ValueError("The last available step is reserved for submit.")
    payload = (
        parse_answer(read_bytes(folder / "answer.csv"), tables) if action == "submit" else None
    )
    recorded = event(index, action, payload, tables)
    save(folder / f"event-{index:04}.json", encode(recorded))
    return recorded["result"]


def recompute(tables: dict, events: list) -> list:
    if not isinstance(events, list) or not 1 <= len(events) <= MAX_EVENTS:
        raise ValueError("Expected a non-empty list of at most 64 events.")
    records = []
    for index, saved in enumerate(events, 1):
        if not isinstance(saved, dict) or saved.get("action") not in ACTIONS:
            raise ValueError("Invalid recorded action.")
        rebuilt = event(index, saved["action"], saved.get("input"), tables)
        if encode(rebuilt) != encode(saved):
            raise ValueError(f"Event {index} differs from the replayed result.")
        records.append(rebuilt)
    if records[-1]["action"] != "submit":
        raise ValueError("End a session with a submission before replaying.")
    return records


def verdict(records: list) -> dict:
    grades = [entry["result"] for entry in records if entry["action"] == "submit"]
    return {
        "replayed": len(records),
        "submissions": len(grades),
        "first_passed": grades[0]["passed"],
        "passed": grades[-1]["passed"],
    }


def verify(path: Path) -> dict:
    packet = decode(read_bytes(path, 32_000_000))
    if not isinstance(packet, dict) or set(packet) != {"exercise", "files", "events"}:
        raise ValueError("Invalid exercise export.")
    tables = inputs(packet["exercise"])
    if documents(tables) != packet["files"]:
        raise ValueError("Exported files differ from the exercise.")
    return verdict(recompute(tables, packet["events"]))


def replay(folder: Path, export: Path | None = None) -> dict:
    tables, spec = load(folder)
    if export is not None and export.parent.samefile(folder):
        name = export.name.casefold().rstrip(" .")
        if name.startswith("event-") and name.endswith(".json"):
            raise ValueError("Use another export name. event-*.json is reserved for tool events.")
    records = recompute(tables, [decode(read_bytes(p)) for p in history(folder)])
    if parse_answer(read_bytes(folder / "answer.csv"), tables) != records[-1]["input"]:
        raise ValueError("The current answer differs from the final submission.")
    if export is not None:
        # Rebuild every field from the fixed task or validated row labels.
        # No workspace paths, arbitrary input, source code, timestamps or prompts.
        data = encode({"exercise": spec, "files": documents(tables), "events": records})
        if len(data) > 32_000_000:
            raise ValueError("Export too large. Use a smaller exercise.")
        save(export, data)
    return verdict(records)


def parser() -> argparse.ArgumentParser:
    cli = ExerciseCLI(description=__doc__)
    commands = cli.add_subparsers(dest="command", required=True)
    for command, description in [
        ("demo", "Compare three shortcuts with the business rules."),
        ("new", "Create a fresh exercise. Existing paths are never overwritten."),
        ("show", "Read and record the exact instructions and input tables."),
        ("probe", "Compare exact text with Excel conversion by kind (Node.js 20+)."),
        ("submit", "Grade answer.csv and record its row labels and score."),
        ("replay", "Recompute each event, then check the submitted file."),
        ("verify", "Recompute an exported JSON record without the original directory."),
    ]:
        task = commands.add_parser(command, help=description, description=description)
        if command == "verify":
            task.add_argument("record", type=Path)
        elif command != "demo":
            task.add_argument("folder", type=Path)
        if command in ("show", "probe"):
            task.add_argument(
                "--json", action="store_true", help="Emit a machine-readable result."
            )
        if command in ("new", "demo"):
            variant = task.add_mutually_exclusive_group()
            variant.add_argument("--seed", type=int, help="Generated variation, 0 to 999999.")
            variant.add_argument(
                "--census", type=Path, help="Path to the pinned public state.txt."
            )
        if command == "replay":
            task.add_argument(
                "--export", type=Path, help="Write a new JSON record. Never overwrites."
            )
    return cli


def main(argv=None) -> int:
    args = parser().parse_args(argv)
    try:
        if args.command in ("new", "demo"):
            spec = specification(args.seed, args.census)
            result = (
                baselines(inputs(spec)) if args.command == "demo" else create(args.folder, spec)
            )
        elif args.command == "replay":
            result = replay(args.folder, args.export)
        elif args.command == "verify":
            result = verify(args.record)
        else:
            result = run_tool(args.folder, args.command)
    except FileExistsError:
        print("Destination exists. Use a new path.", file=sys.stderr)
        return 1
    except (UnicodeError, json.JSONDecodeError, csv.Error, RecursionError):
        print("Invalid CSV or recorded data. Check the exercise files.", file=sys.stderr)
        return 1
    except ValueError as error:
        print(str(error), file=sys.stderr)
        return 1
    except (OSError, subprocess.SubprocessError):
        print("Check the folder, required files, and Node.js if using probe.", file=sys.stderr)
        return 1
    if args.command == "show" and not args.json:
        for name in ("TASK.md", "left.csv", "right.csv"):
            print(f"--- {name} ---")
            print(result[name])
    elif args.command == "probe" and not args.json:
        print(result["model"])
        print("Extra means additional matches versus exact text. They can be intentional.")
        print("额外匹配是相对原文增加的行对。是否配错，取决于该类编号的规则。")
        for kind in ("ORDER", "STATE"):
            item = result[kind]
            print(
                f"{kind}  {item['exactPairs']} -> {item['projectedPairs']}  (+{item['extraPairs']})"
            )
            for a, b in item["extraExamples"]:
                print(f"  {a} -> {b}")
    else:
        print(encode(result).decode(), end="")
    return 2 if result.get("passed") is False else 0


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
