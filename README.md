# CSV KeyCheck

**Why did 8 matching rows turn into 14?** Find the IDs that collapse into the same number before you join two CSVs.

[**Try the example**](https://zfen0061-lang.github.io/csv-keycheck/?lang=en&demo=join) · [Download the offline HTML](https://github.com/zfen0061-lang/csv-keycheck/releases/latest/download/csv-keycheck.html) · [中文](README.zh-CN.md) · [CLI](docs/cli.md) · [How it works](docs/verification.md)

[![CSV KeyCheck showing six additional matches, including 00123 and 123, and the original source lines](docs/demo-en.png)](https://zfen0061-lang.github.io/csv-keycheck/?lang=en&demo=join)

**No data handy?** [Which of two six-pair results would you trust?](https://zfen0061-lang.github.io/csv-keycheck/six/?lang=en) Pick one and see every wrong and missing pair. Or [try matching two fictional club lists](https://zfen0061-lang.github.io/csv-keycheck/try/?lang=en) in the tool.

## Follow one order

[Orders, line 2](samples/orders.csv#L2) has ID `00123`. [Shipments, line 2](samples/shipments.csv#L2) references `123`. The order actually belongs with shipment S2 on line 3. Drop the leading zeros and both shipments now match both orders.

In the [live example](https://zfen0061-lang.github.io/csv-keycheck/?lang=en&demo=join), select **See extra pairs**. The first line pairs order `00123` with shipment `123`. Find all six new matches, then switch to **JS Number** and see which five appear there. **Share example** copies a question and a link to the public sample.

| Join the same 11 orders and 8 shipments by | Matching row pairs | Extra pairs |
| --- | ---: | ---: |
| Exact original text | 8 | 0 |
| [Excel-style 15 significant digits](https://support.microsoft.com/en-us/excel/data-import-and-analysis-options-in-excel) | 14 | 6 |
| [JavaScript Number](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/MAX_SAFE_INTEGER) | 13 | 5 |

The two rows with ID `X-07` were already present in the orders. Their matches count toward the original eight. KeyCheck separates these repeats from **different** IDs merged by conversion.

In a [desktop Excel check](docs/verification.md#optional-compatibility-checks), opening these CSVs on Excel 16.0 build 20625 produced 14 pairs. All 13 values in a separate exported workbook stayed text, including `00123` and `=1+1`. Your import settings may differ.

**Can extra pairs be correct?** In a [reproducible check of 57 public geographic codes](docs/public-codes.md), seven state codes lost a leading zero. No two distinct codes merged. When we joined the original to a copy with those zeros removed, the seven extra pairs recovered the correct matches.

### What if each store reuses the same order numbers?

[Try the two stores](https://zfen0061-lang.github.io/csv-keycheck/?lang=en&demo=stores). North and South both issued order `001`. If your system joins on store **and** order ID, select **Match within groups**. Choose the store column in both files. Only the ID is converted. You can search for a group or an ID.

| Same three orders and two shipments | Exact text pairs | Excel model | Extra |
| --- | ---: | ---: | ---: |
| ID alone | 3 | 6 | 3 |
| Exact store and ID | 1 | 3 | 2 |

Choose the rule your actual join uses. Adding a group can hide a problem if the downstream join ignores that group. Empty groups are skipped. Spaces, case and leading zeros in the group are significant. [Reproduce both totals](docs/verification.md#matching-within-a-group)

### Check an AI-generated join

A script that matches on the text of the key alone can return all **six** requested rows while getting **two** of them wrong. In the [optional Python exercise](lab/README.md), give a person or a coding assistant two small exports and the matching rules. Grade their row pairs, compare three shortcuts and replay a saved result. The main app works independently of this exercise.

## Check your files

1. Drop one or two tables on the page, or choose **Import or paste**. You can also double-click the [downloaded HTML](https://github.com/zfen0061-lang/csv-keycheck/releases/latest/download/csv-keycheck.html) with the network off.
2. Pick the ID column in each file. Confirm the preview, headers, delimiter and encoding. CSV, TSV, semicolon and pipe are supported. Choose a legacy encoding such as GB18030 explicitly.
3. Inspect the collision groups and their original physical line numbers. Search uses the full text. Click a group to see the counts, arithmetic and source lines.
4. Decide which IDs should stay distinct in your own system. Import identifiers as text, or save one of these outputs.

| Output | What it includes |
| --- | --- |
| **Export XLSX** | Every original cell in one sheet per input. All values are written as text, including formula-like strings. |
| **See extra pairs → All extra pairs · XLSX** | Both source lines, both original IDs, projected value and optional group. Up to 20,000 extra pairs. For larger joins, jump to any page or use the per-row review. |
| **Review XLSX** | Flagged rows with original IDs, lines, projected values, reasons and extra matches. When grouping, a seventh column contains the original group. Sum **A** alone to avoid counting a pair twice. |
| **Counts report** | Model, grouping mode and totals. No file names, headers, group values, raw IDs or row locations. Preview the Markdown before sharing. |

Keep workbooks private. Every cell is read back and checked against the intended text before download. A review of a clean file has a header only. [How the inspector reaches the ten-billionth match](docs/verification.md#finding-an-individual-pair)

## In a terminal

Use Node.js 20+ from a checkout. There are no runtime dependencies, build tools to install, or accounts to create.

~~~sh
node bin/keycheck.mjs samples/orders.csv --key order_id --against samples/shipments.csv --right-key reference --model excel --json
~~~

Add `--fail-on-collision` to exit with code **2** on collisions. Errors exit with **1**. Choose `--pairs matches.xlsx` for individual pairs, `--review review.xlsx` for flagged records, or `--xlsx original.xlsx` for all source cells. [Full options and examples](docs/cli.md)

## What the numbers mean

The tool compares nonempty keys by exact text. It models unsigned ASCII integers with up to 308 significant digits. The Excel model drops leading zeros and zeroes digits after the first 15. The JS model shows the exact integer stored in binary64. Whitespace, signs, decimals, scientific notation and longer integers stay as written for manual review. Dates, formulas, locale rules and specific spreadsheet settings are outside this simulation.

**Use the original CSV.** If another tool has already discarded digits, KeyCheck cannot reconstruct them. Extra pairs are measured relative to text equality. In a system that deliberately treats `00123` and `123` as equivalent, those pairs may be intended.

The browser processes inputs in a local worker. No uploads, external runtime assets, telemetry or saved history. GitHub serves the page and the links you choose to open. Use the standalone file for a fully offline run.

**Limits** · 8 MiB per file and its decoded UTF-8 text, 100,001 records including a header, 256 columns and 400,000 cells per input. A workbook can contain 400,000 cells across its sheets and be up to 64 MiB. A review fits 66,665 flagged rows, or 57,141 with groups.

## Reproduce the checks

~~~sh
node --test
node tools/build.mjs --check
node tools/benchmark.mjs
~~~

The tests include 500 ungrouped and 300 grouped pairs of generated tables checked under both models against a separate, exhaustive join. A stress case counts ten billion extra pairs without building that join. [Algorithm, workbook checks, Excel and browser tests](docs/verification.md)

**Found an unexpected result?** [Send a small invented example](https://github.com/zfen0061-lang/csv-keycheck/issues/new?template=feedback.md). The most useful detail is the pair you expected to match and what happened instead. Please keep your real files and identifiers private.

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
