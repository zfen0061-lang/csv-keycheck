"""Independent exercise grader. The production JavaScript audit does not decide correctness."""
from __future__ import annotations

import csv
import io
import json
import subprocess
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory

from cases import csv_text

ROOT = Path(__file__).resolve().parents[1]


def expected(tables: dict) -> set[tuple[str, str]]:
    """A deliberately small, exhaustive oracle. Never use this on general CSV files."""
    pairs = set()
    for a, ak, x in tables["left"]:
        for b, bk, y in tables["right"]:
            if ak != bk or not x or not y:
                continue
            if (ak == "ORDER" and x == y) or (ak == "STATE" and int(x) == int(y)):
                pairs.add((a, b))
    return pairs


def validate(answer: list, tables: dict) -> list[tuple[str, str]]:
    allowed = [{row[0] for row in tables[side]} for side in ("left", "right")]
    if not isinstance(answer, list) or len(answer) > 10_000:
        raise ValueError("Expected a list of at most 10000 row pairs.")
    for pair in answer:
        if not (
            isinstance(pair, list)
            and len(pair) == 2
            and all(type(s) is str and s in ids for s, ids in zip(pair, allowed))
        ):
            raise ValueError("Expected two known row labels in left,right order.")
    return [tuple(p) for p in answer]


def parse_answer(data: bytes, tables: dict) -> list:
    src = io.StringIO(data.decode("utf-8-sig"), newline="")
    reader = csv.reader(src, strict=True)
    if next(reader, None) != ["left", "right"]:
        raise ValueError("Expected the header left,right in answer.csv.")
    rows = []
    for row in reader:
        if len(rows) >= 10_000:
            raise ValueError("Too many answer rows.")
        rows.append(row)
    validate(rows, tables)
    return rows


def score(tables: dict, answer: list[tuple[str, str]]) -> dict:
    valid = expected(tables)
    counts = Counter(answer)
    correct = len(valid.intersection(counts))
    extras = set(counts).difference(valid)
    missing = valid.difference(counts)
    repeats = sum(n - 1 for n in counts.values())
    return {
        "passed": not (extras or missing or repeats),
        "submitted": len(answer),
        "expected": len(valid),
        "correct": correct,
        "wrong_unique": len(extras),
        "missing": len(missing),
        "duplicate_copies": repeats,
        "wrong_examples": [list(p) for p in sorted(extras)[:3]],
        "missing_examples": [list(p) for p in sorted(missing)[:3]],
    }


def baselines(tables: dict) -> dict:
    """Three tempting shortcuts. The grader itself uses none of these indexes."""

    def digits(key):
        return (key.lstrip("0") or "0") if key.isdigit() else key

    policies = {
        "key_only": lambda kind, key: key,
        "type_and_text": lambda kind, key: (kind, key),
        "type_and_numeric": lambda kind, key: (kind, digits(key)),
    }
    result = {}
    for name, lookup in policies.items():
        index = {}
        for row, kind, key in tables["right"]:
            if key:
                index.setdefault(lookup(kind, key), []).append(row)
        pairs = [
            (a, b)
            for a, kind, key in tables["left"]
            if key
            for b in index.get(lookup(kind, key), [])
        ]
        result[name] = score(tables, pairs)
    return result


def projected_examples(tables, kind):
    """Independently enumerate the tiny fixture, keeping only original row labels."""

    def excel(key):
        if not key.isascii() or not key.isdigit():
            return key
        digits = key.lstrip("0") or "0"
        return digits[:15].ljust(len(digits), "0")

    return [
        [a, b]
        for a, ak, x in tables["left"]
        for b, bk, y in tables["right"]
        if ak == bk == kind and x and y and x != y and excel(x) == excel(y)
    ]


def probe(tables: dict) -> dict:
    """Ask the actual CLI about each namespace, not about the business rule."""
    result = {
        "model": "Excel model on ASCII digit keys only. Drop leading zeros, zero digits after "
        "the 15th significant digit. Decide which pairs to keep from TASK.md.",
    }
    with TemporaryDirectory(prefix="keycheck-pairs-") as folder:
        root = Path(folder)
        for kind in ("ORDER", "STATE"):
            for side, records in tables.items():
                values = [(key,) for _, k, key in records if k == kind]
                (root / (side + ".csv")).write_bytes(csv_text([("key",), *values]).encode())
            run = subprocess.run(
                [
                    "node",
                    str(ROOT / "bin/keycheck.mjs"),
                    "left.csv",
                    "--against",
                    "right.csv",
                    "--key",
                    "key",
                    "--model",
                    "excel",
                    "--json",
                ],
                cwd=root,
                check=True,
                capture_output=True,
                timeout=25,
            )
            summary = json.loads(run.stdout)
            result[kind] = {k: summary[k] for k in ("exactPairs", "projectedPairs", "extraPairs")}
            examples = projected_examples(tables, kind)
            if len(examples) != result[kind]["extraPairs"]:
                raise ValueError("CLI projections differ from the independent examples.")
            result[kind]["extraExamples"] = examples[:3]
    return result
