"""Independently inspect an in-memory CSV KeyCheck XLSX with openpyxl 3.1+.

Run with python tools/check_workbook.py from a checkout with Node on PATH.
Only generated fixture data enters the reader. No files are uploaded or saved.
"""
import io
import json
from pathlib import Path
import random
import subprocess
import zipfile

import openpyxl
from openpyxl.utils import get_column_letter


def main():
    samples = [
        "",
        " ",
        "  001  ",
        "0000097",
        "98765432100000098765",
        "6.023E+23",
        "订单 & <城市> 🐱",
        "合计",
        "\">'<&",
        "&#13; &#xA; &amp; &lt;",
        "\r",
        "\n",
        "\t",
        "first\n末行",
        "CR\rLF\nCRLF\r\n",
        "e\u0301é",
        "_x0041_",
        "_x005F_",
        "_x005F_x0041_",
        "_x0041__x0042_",
        "_x000D_",
        "_x0000_",
        "x005F_",
        "_XFFFF_",
        "=1+1",
        "+42",
        "-99",
        "@SUM(A:A)",
        "2025-02-01",
        "https://example.test/",
        "NA",
        "1/4",
        "\ufeff001",
    ]
    rng = random.Random(7)
    many = [[rng.choice(samples) + rng.choice(samples) for _ in range(31)] for _ in range(120)]
    sheets = [
        {"name": "File A", "rows": [samples, list(reversed(samples))]},
        {"name": '中文 & "B"', "rows": many, "hasHeader": False},
        {"name": "IDs", "rows": [["0" * 32767, "中" * 32767, "\n" * 253]]},
    ]
    script = """
    import { writeWorkbook, verifyWorkbook } from './src/workbook.mjs';
    import { readFileSync } from 'node:fs';
    const sheets = JSON.parse(readFileSync(0, 'utf8'));
    const bytes = writeWorkbook(sheets);
    verifyWorkbook(bytes, sheets);
    process.stdout.write(bytes);
    """
    payload = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        input=json.dumps(sheets).encode(),
        stdout=subprocess.PIPE,
        check=True,
        cwd=Path(__file__).resolve().parents[1],
    ).stdout
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        assert archive.testzip() is None
        assert len(archive.infolist()) == 5 + len(sheets)
    book = openpyxl.load_workbook(io.BytesIO(payload), data_only=False)
    assert book.sheetnames == [sheet["name"] for sheet in sheets]
    total = 0
    for source, actual in zip(sheets, book.worksheets):
        rows = source["rows"]
        has_header = source.get("hasHeader", True)
        assert actual.freeze_panes == ("A2" if has_header else None)
        assert actual["A1"].font.bold == has_header
        assert (actual.max_row, actual.max_column) == (len(rows), len(rows[0]))
        last = get_column_letter(len(rows[0]))
        assert actual.column_dimensions[last].width >= 11
        expected_filter = f"A1:{last}{len(rows)}" if has_header and len(rows) > 1 else None
        assert actual.auto_filter.ref == expected_filter
        for i, row in enumerate(rows, start=1):
            for j, expected in enumerate(row, start=1):
                cell = actual.cell(i, j)
                assert cell.value == expected, (
                    actual.title,
                    cell.coordinate,
                    repr(cell.value)[:80],
                    repr(expected)[:80],
                )
                assert cell.data_type == "s", cell.coordinate
                assert cell.number_format == "@"
                assert cell.hyperlink is None
                total += 1
    book.close()
    print(f"openpyxl {openpyxl.__version__}: {len(sheets)} sheets, {total} text cells verified.")


if __name__ == "__main__":
    main()
