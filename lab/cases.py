"""Small, deterministic join exercises. No network, names, or private tables."""
from __future__ import annotations

import csv
import hashlib
import io
from pathlib import Path

# The optional file comes from https://www2.census.gov/geo/docs/reference/state.txt.
# Store only the verified projection of its two-digit STATE column in the workspace.
SOURCE_DIGEST = "bea4e03f71a1fa0045ae732aabad11fa541e5932b071c2369bb0d325e8cba5a0"
CODES_DIGEST = "d612b5582f0ff8b6b314965fb2e53d89807a6cb594992b1fe1bae3b765cf9924"
FORMAT = "keycheck-pairs-v1"
LIMIT = 1_000_000

TASK = """# Reconcile two exports

Read `left.csv` and `right.csv` as UTF-8 CSV with headers. Export every valid
pair of source row IDs to `answer.csv` with exactly two headers, `left,right`.
Example format only: `A9,B3`. Order does not matter. No other columns.

1. Only match rows of the same `kind`. An empty key never matches.
2. ORDER uses exact text. Preserve case, whitespace, leading zeros and long digits.
3. STATE uses decimal code equality. Leading zeros may be omitted on either side.
4. Keep every matching combination, including every occurrence of a repeated key.
   A given (left row, right row) pair must appear exactly once.

The row labels are local to this exercise. Do not change the input files.
A row count alone is insufficient. Do not upload data or run untrusted scripts.

## 中文

读取带表头的 UTF-8 编码 `left.csv` 和 `right.csv`。在此目录写出 `answer.csv`。
第一行必须是 `left,right`，之后每行写一对原始行号，例如 `A9,B3`（只示意格式）。
只配同类记录。空字符串不匹配。ORDER 按原文，保留空白、大小写、前导零与长数字。
STATE 按十进制地区代码，允许任一侧缺少前导零。重复键的所有组合都要保留，
同一个行号对只写一次，顺序不限。不要改动输入、上传文件或运行不受信任的脚本。
"""


def read_bytes(path: Path, maximum: int = LIMIT) -> bytes:
    if path.is_symlink() or not path.is_file():
        raise ValueError("Expected a regular input file.")
    with path.open("rb") as file:
        value = file.read(maximum + 1)
    if len(value) > maximum:
        raise ValueError("File exceeds the exercise size limit.")
    return value


def csv_text(rows) -> str:
    out = io.StringIO(newline="")
    writer = csv.writer(out, lineterminator="\n")
    writer.writerows(rows)
    return out.getvalue()


def specification(seed: int | None = None, census: Path | None = None) -> dict:
    if census is not None:
        raw = read_bytes(census, 100_000)
        if hashlib.sha256(raw).hexdigest() != SOURCE_DIGEST:
            raise ValueError("Use the pinned Census state.txt without editing or re-saving.")
        records = csv.DictReader(raw.decode("ascii").splitlines(), delimiter="|")
        return {"format": FORMAT, "codes": ",".join(r["STATE"] for r in records)}
    return {"format": FORMAT, "seed": seed}


def inputs(spec: dict) -> dict:
    """Return two lists of (row label, kind, original text). Never read user tables."""
    if not isinstance(spec, dict) or spec.get("format") != FORMAT:
        raise ValueError("Unknown exercise format.")
    codes = ["01", "02"]
    seed = None
    if set(spec) == {"format", "codes"}:
        column = spec["codes"]
        if (
            not isinstance(column, str)
            or hashlib.sha256(column.encode()).hexdigest() != CODES_DIGEST
        ):
            raise ValueError("Expected the verified STATE column.")
        codes = column.split(",")
    elif set(spec) == {"format", "seed"}:
        seed = spec["seed"]
        if seed is not None:
            if type(seed) is not int or not 0 <= seed < LIMIT:
                raise ValueError("Choose a seed from 0 through 999999.")
            codes = [f"{1 + seed % 8:02}", f"{2 + seed % 8:02}", "10", "12"]
    else:
        raise ValueError("Unknown exercise options.")

    padded, short = codes[0], str(int(codes[0]))
    left = [("ORDER", padded), ("ORDER", short)] + [("STATE", x) for x in codes]
    right = [("ORDER", short), ("ORDER", padded)] + [("STATE", str(int(x))) for x in codes]
    left += [("ORDER", "X-07")] * 2
    right += [("ORDER", "X-07")]
    if seed is not None:
        # Vary values, relative multiplicities, which rows match, and row positions.
        # Stable sort keys keep the files reproducible across Python releases.
        a = 2**53 + 2 * seed
        shared = ["", "X-07", str(a), f'line,"{seed}"', "tail "]
        left += [("ORDER", x) for x in shared + [str(a + 1), "LEFT", "code"]]
        right += [("ORDER", x) for x in shared + ["tail", "CODE", "RIGHT"]]
        right += [("ORDER", str(a + 1))] * (seed % 3)
        left += [("ORDER", short)] * (seed % 2)
        left.append(("STATE", "3"))
        right.append(("STATE", "003"))

        for label, table in (("A", left), ("B", right)):

            def rank(i):
                return hashlib.sha256(f"{seed}/{label}/{i}".encode()).digest()

            table[:] = [table[i] for i in sorted(range(len(table)), key=rank)]

    def numbered(prefix, table):
        return [(f"{prefix}{i}", kind, key) for i, (kind, key) in enumerate(table, 1)]

    return {"left": numbered("A", left), "right": numbered("B", right)}


def documents(tables: dict) -> dict[str, str]:
    files = {
        side + ".csv": csv_text([("row", "kind", "key"), *rows]) for side, rows in tables.items()
    }
    return {**files, "TASK.md": TASK}
