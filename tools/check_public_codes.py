"""Check the released CLI on a local copy of the Census Bureau state code table.

Download the public file yourself. This script makes no network requests and
keeps its derived comparison files in a temporary directory.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "https://www2.census.gov/geo/docs/reference/state.txt"
EXPECTED = "bea4e03f71a1fa0045ae732aabad11fa541e5932b071c2369bb0d325e8cba5a0"
FIELDS = ["STATE", "STATENS", "STUSAB"]


def counts(path: Path, key: str, model: str, against: Path | None = None) -> dict:
    args = ["node", "bin/keycheck.mjs", str(path.resolve()), "--key", key, "--model", model, "--json"]
    if against is not None:
        args += ["--against", str(against.resolve())]
    return json.loads(subprocess.check_output(args, cwd=ROOT, timeout=20))


def require_equal(actual, expected, label):
    if actual != expected:
        raise ValueError(f"Unexpected {label}. Expected {expected}, observed {actual}.")


def check_table(path: Path):
    if not path.is_file() or path.stat().st_size > 100_000:
        raise ValueError("Expected a local copy of the small Census state.txt table.")
    source = path.read_bytes()
    digest = hashlib.sha256(source).hexdigest()
    if digest != EXPECTED:
        raise ValueError("Unexpected source checksum. Use the original state.txt without re-saving it.")
    table = list(csv.DictReader(io.StringIO(source.decode("ascii")), delimiter="|"))
    require_equal(len(table), 57, "number of rows")
    print("Source", SOURCE)
    print("SHA-256", digest)
    with TemporaryDirectory(prefix="keycheck-codes-") as folder:
        for key, changed in zip(FIELDS, (7, 57, 0)):
            ids = [row[key] for row in table]
            # This fixture has only short digit strings and two-letter abbreviations.
            projected = [str(int(i)) if i.isdigit() else i for i in ids]
            require_equal(len(set(ids)), 57, "distinct originals")
            require_equal(len(set(projected)), 57, "distinct projected codes")
            require_equal(sum(x != y for x, y in zip(ids, projected)), changed, "changed rows")
            # A controlled variation of the same records, never a second data source.
            variation = Path(folder) / (key + ".csv")
            with variation.open("w", encoding="ascii", newline="") as file:
                out = csv.writer(file)
                out.writerow([key])
                out.writerows([v] for v in projected)
            exact_pairs = sum(x == y for x in ids for y in projected)
            converted_pairs = sum(x == y for x in projected for y in projected)
            for model in ("excel", "js"):
                original = counts(path, key, model)
                actual = [
                    original[k]
                    for k in ("rows", "distinct", "changedRows", "collisionGroups", "lostKeys")
                ]
                require_equal(actual, [57, 57, changed, 0, 0], f"{key}/{model} original table")
                joined = counts(path, key, model, variation)
                pairs = [joined[k] for k in ("exactPairs", "projectedPairs", "extraPairs")]
                require_equal(pairs, [exact_pairs, converted_pairs, changed], f"{key}/{model} join")
                print(
                    f"{key:7} {model:5} | original changed {changed:2}, collisions 0 | "
                    f"versus derived copy {exact_pairs:2} -> {converted_pairs:2}, extra {changed:2}"
                )
    print("PASS 12 CLI runs compared with independent Python counts.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path, help=f"Unmodified file downloaded from {SOURCE}")
    check_table(parser.parse_args().path)
