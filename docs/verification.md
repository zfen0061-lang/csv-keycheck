# What KeyCheck measures

[Example join](https://zfen0061-lang.github.io/csv-keycheck/?lang=en&demo=join) · [Command line](cli.md) · [中文](../README.zh-CN.md)

## A two-row counterexample

Record A2 is `00123`. Record B2 is `123`. They differ as text. Converting both to integers adds a match between them. Their two matching counterparts already appear in A3 and B3.

| Value in the sample Excel-style conversion | Rows in A | Rows in B | Text pairs | Converted pairs | Extra |
| --- | ---: | ---: | ---: | ---: | ---: |
| `123` | 2 | 2 | 2 | 4 | 2 |
| `1234567890123450` | 2 | 2 | 2 | 4 | 2 |
| `9007199254740990` | 2 | 1 | 1 | 2 | 1 |
| `987` | 1 | 1 | 0 | 1 | 1 |
| `X-07` | 2 | 1 | 2 | 2 | 0 |
| `99999999999999900` | 1 | 0 | 0 | 0 | 0 |
| `100000000000000000` | 1 | 1 | 1 | 1 | 0 |
| **Total** | **11** | **8** | **8** | **14** | **6** |

Inspect the [orders](../samples/orders.csv) and [shipments](../samples/shipments.csv) to reproduce the total.

## Exact counts without enumerating pairs

For each distinct original key `k`, count its occurrences `A(k)` and `B(k)`. Its contribution to the original join is `A(k) × B(k)`. Put all originals that share the same converted value into one group `G`.

~~~text
exact(G)     = sum over k in G of A(k) × B(k)
converted(G) = (sum of A(k)) × (sum of B(k))
extra(G)     = converted(G) − exact(G)
~~~

All exact matches remain matches under a deterministic conversion applied to both files. The difference counts row pairs with **different** original keys. A counterexample needs at most one alternative from either side if the first two encountered keys happen to agree. Counting does not materialize the join.

## Finding an individual pair

The [inspector](../src/pairs.mjs) builds an index on the first request. Within each projected value and exact group, keep the B rows in input order. For each raw ID also keep its sorted positions in that list. Those positions are the original matches to skip. For each A row, add the number of remaining B rows to a running total.

For a zero-based pair offset, binary-search the running totals for its A row. To find eligible B row number `r`, suppose `omit[k]` is the position of the kth excluded B row. Exactly `omit[k] - k` eligible rows precede it. A second binary search counts the exclusions with `omit[k] - k <= r`. Add that count to `r` to obtain the B position. This works even when most B rows are already exact matches.

The index uses space linear in the number of records. The browser requests 20 pairs per page, ordered by A line then B line. [Tests](../test/pairs.test.mjs) compare 320 generated tables with exhaustive joins, seek directly to pair 10,000,000,000 on two synthetic 100,000-row inputs, and check a case with 99,999 excluded B rows. [Browser checks](../tools/check_browser.py) also jump to that last page at 320 px. The ten billion figure refers to possible matches between the two inputs.

The optional pair workbook includes every extra pair up to the 20,000-pair ceiling, subject to workbook size and text limits. Larger joins remain browsable. The sample-share button builds a link only for built-in examples from a fixed public address, language, preset and model. Local imports offer counts and private exports instead.

The counting pass uses maps and expected linear time in the input size. The UI separately sorts the collision groups. Memory holds the parsed inputs and one entry per distinct key and projected group. Each file has at most 100,001 records, so every possible pair count fits within the safe integer range. The limits also bound the number of spreadsheet cells and the length of a single export.

- An exact repeat means another occurrence of the same key **in the same file**. Cross-file agreement is expected.
- A collision means at least two distinct original keys in one projected group, even if they occur in only one file.
- A changed row can have no collision. A unique `007` still becomes `7`.
- Blank keys are exactly empty strings. They are excluded from the join. An unquoted empty physical line outside fields is skipped. Whitespace, Unicode and case are significant.
- The review includes both views of an extra pair. Sum one side only. Empty keys have zero partners.

## Matching within a group

[Three orders](../samples/store-orders.csv) and [two shipments](../samples/store-shipments.csv) tell two different stories depending on which columns the real system compares. Try [the grouped view](https://zfen0061-lang.github.io/csv-keycheck/?lang=en&demo=stores). In a workflow such as [Power Query](https://support.microsoft.com/en-gb/excel/merge-queries-power-query), check which columns are used in the merge. KeyCheck can hold one of them fixed as exact text.

~~~sh
node bin/keycheck.mjs samples/store-orders.csv --key order_id --against samples/store-shipments.csv --right-key reference --json
node bin/keycheck.mjs samples/store-orders.csv --key order_id --scope store --against samples/store-shipments.csv --right-key reference --right-scope branch --json
~~~

| Within each group | A | B | Exact | Excel-style | Extra |
| --- | ---: | ---: | ---: | ---: | ---: |
| North | 1 | 1 | 0 | 1 | 1 |
| South | 2 | 1 | 1 | 2 | 1 |
| Sum within stores | 3 | 2 | 1 | 3 | 2 |
| Compare IDs across all stores | 3 | 2 | 3 | 6 | 3 |

Without grouping, even the exact match count includes two cross-store pairs. The extra count measures the effect of the conversion **within the selected rule**. It does not measure the error of choosing a wrong rule.

The implementation partitions by original group text first, then applies the same counting algorithm inside each partition. A group of `01` stays separate from `1`. No delimiter is inserted between the two fields, so punctuation in either field cannot create a combined-key collision. Clipped UI previews do not determine equality. Empty IDs count as `blankRows`, and remaining rows without a group count as `blankScopeRows`. Both are excluded. The XLSX review retains the original grouping values. The counts report does not.

## Limits of the simulation

This is a many-to-many inner join on one ID column in each table, optionally within one exact-text group column. The only transformed keys are nonempty ASCII digit strings with at most 308 significant digits. Only leading zeros are stripped before counting significant digits.

**Excel model.** Keep the first 15 significant digits. Replace all later digits with zeros. This models one common import outcome. [Excel’s data conversion settings](https://support.microsoft.com/en-us/excel/data-import-and-analysis-options-in-excel) can preserve text instead. Locale, exponent parsing, dates and other type inference are outside this model.

**JavaScript model.** Convert the digit string with `Number` and display the stored integer using `BigInt(number).toString()`. A shortest round-trip decimal can hide which integer was represented. The [JavaScript safe integer range](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/MAX_SAFE_INTEGER) explains why consecutive large integers may coincide. Some integers beyond that range remain exactly representable.

All other keys remain literal strings. The UI flags some of them for manual review, including signs, edge whitespace, decimal notation, scientific notation and longer integer strings. It does not claim to recognize every numeric or date-like format. No tool can reconstruct an unknown original ID once digits have been discarded.

**File parsing.** Use the original files for fidelity. Text pasted through a browser may already have changed line endings. Auto encoding uses a supported BOM or valid UTF-8. Choose legacy encodings explicitly. For Windows-1252, the [WHATWG mapping](https://encoding.spec.whatwg.org/index-windows-1252.txt) is used consistently across Node releases. Auto delimiter checks commas, tabs, semicolons and pipes outside quotes. Multiple consistent separators require a manual choice. Remove a leading Excel `sep=` directive from a copy before import. Check the preview for single-column text with punctuation.

## Reproduce locally

Run from the project root with no package installation.

~~~sh
node --test
node tools/build.mjs --check
node tools/benchmark.mjs
~~~

The test suite compares 500 ordinary and 300 grouped pairs of small generated tables under both models to independent Cartesian enumeration. Other cases cover multiline input, repeated IDs, corrupted export bytes, output file collisions, private fields, invalid delimiters and source line tracing. A stress fixture of 100,000 identical keys on each side produces ten billion extra pairs. A second fixture splits each side evenly over two groups and counts five billion extra pairs. These figures describe generated tests.

The [optional exercise](../lab/README.md) grades source row pairs against explicit business rules. Its tests include a wrong answer that has the right number of rows. For the 0.2.0 release, all 83 Node tests passed on both Node versions below, and all 15 exercise tests passed on Python 3.11 and 3.13 with Node available.

A local run on Windows x64 with Node 24.19.0 used two files of 100,000 consecutive 18-digit IDs starting at `123456789012345000`. Each file had exactly one of each ID. The result was 100,000 original pairs. The Excel-style projection produced 100,000,000 pairs and JS Number produced 1,606,218. The benchmark checks both totals independently and verifies 200,002 original text cells including headers. Runtime and memory figures vary by machine.

## Optional compatibility checks

- `python tools/check_workbook.py` uses openpyxl 3.1+ as an independent reader. It checks three sheets, 3,789 text cells, styles, literal formula-like strings, Unicode, line breaks, blank cells, escaped text, frozen panes and headerless data.
- `python tools/check_browser.py` uses Python Playwright with Chromium and openpyxl. Use `--chrome PATH` for an existing browser, `--html PATH` for a downloaded copy or `--shots docs` to update the two README screenshots. The check runs with browser networking disabled, tests nine widths in two languages, exercises both models, imports a GB18030 file and a pasted TSV, and checks actual workbook and Markdown downloads.
- On Windows with Excel installed, run `pwsh -File tools/check_excel.ps1` from a trusted checkout. It uses a separate hidden Excel instance and opens the fixture and the two included CSVs read-only. It makes no changes to existing workbooks. Excel 16.0 build 20625 read all 13 fixture values as text with zero formulas. Opening the sample files in that installation produced 14 matching row pairs. The CSV observation depends on local import settings.
- The two JavaScript test environments used for the release were Node 20.20.2 and 24.19.0 on Windows x64. Browser checks used Chromium 159 and openpyxl 3.1.5.

The XLSX verifier reads the tool’s own narrow ZIP and XML layout and checks every intended cell. It is not a general-purpose importer for third-party XLSX files. The independent readers above help catch disagreements between that writer and reader.
