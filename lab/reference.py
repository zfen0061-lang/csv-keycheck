"""An example solution for the fixed exercise contract. Give solvers just the task folder."""
import csv
from collections import defaultdict
from pathlib import Path
import argparse


def rows(path):
    with path.open(encoding="utf-8", newline="") as stream:
        for row in csv.DictReader(stream):
            kind, key = row["kind"], row["key"]
            if key == "":
                continue
            if kind == "STATE":
                key = key.lstrip("0") or "0"
            yield row["row"], (kind, key)


def solve(folder):
    index = defaultdict(list)
    for label, key in rows(folder / "right.csv"):
        index[key].append(label)
    return [(a, b) for a, key in rows(folder / "left.csv") for b in index.get(key, [])]


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("folder", type=Path)
    destination = cli.parse_args().folder
    answer = solve(destination)
    with (destination / "answer.csv").open("x", encoding="utf-8", newline="") as output:
        writer = csv.writer(output)
        writer.writerow(["left", "right"])
        writer.writerows(answer)
    print(f"Wrote {len(answer)} pairs to answer.csv.")
