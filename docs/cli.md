# CSV KeyCheck on the command line

Use Node.js 20 or later from the repository root. No package installation, network connection or spreadsheet app is required.

## Try the included files

~~~sh
node bin/keycheck.mjs samples/orders.csv --key order_id --against samples/shipments.csv --right-key reference --model excel --json --fail-on-collision --xlsx out.xlsx
~~~

On the first run this writes a verified workbook, prints one JSON object and exits with **2**. The sample contains four collision groups. Two different IDs such as `00123` and `123` can become the same number. Across the samples, the projected join grows from 8 matching row pairs to 14, adding 6 matches.

~~~json
{
  "model": "excel",
  "files": 2,
  "rows": 19,
  "blankRows": 0,
  "distinct": 11,
  "projectedDistinct": 7,
  "changedRows": 11,
  "unsupportedRows": 0,
  "duplicateRows": 1,
  "collisionGroups": 4,
  "lostKeys": 4,
  "affectedRows": 13,
  "exactPairs": 8,
  "projectedPairs": 14,
  "extraPairs": 6
}
~~~

Use a fresh output name each time. Omit `--xlsx out.xlsx` to audit without creating a file. Omit `--fail-on-collision` for an informational check.

## Choose inputs and columns

~~~sh
node bin/keycheck.mjs samples/orders.csv --key order_id --model js
node bin/keycheck.mjs samples/orders.csv --key 1 --against samples/shipments.csv --json
node bin/keycheck.mjs data.tsv --no-header --key 2 --delimiter tab --fail-on-collision
node bin/keycheck.mjs orders.csv --key id --encoding gb18030 --against shipments.csv --right-key ref --right-encoding utf-8 --right-delimiter semicolon
~~~

| Option | Effect |
| --- | --- |
| `--key COLUMN` | Required. Use the exact, case-sensitive original header or a 1-based column number. |
| `--against FILE` | Add a second file for the join check. The same column selector applies to both files by default. |
| `--right-key COLUMN` | Select a different key in the second file. |
| `--scope COLUMN` | Check IDs within an exact text group, such as a store, tenant or region. Use a different column from the ID. |
| `--right-scope COLUMN` | Override the group selector in the second file. Requires both `--scope` and `--against`. |
| `--no-header` | Keep the first row of each file as data. Select columns by number. |
| `--delimiter FORMAT` | Choose `auto` (default), `comma`, `tab`, `semicolon` or `pipe`. |
| `--encoding NAME` | Choose `auto` (default), `utf-8`, `gb18030`, `utf-16le`, `utf-16be` or `windows-1252`. |
| `--right-delimiter FORMAT`, `--right-encoding NAME` | Override the shared settings for the second file. |
| `--model MODEL` | Choose `excel` (default) or `js`. |
| `--json` | Write a single aggregate JSON object to standard output. |
| `--fail-on-collision` | Exit with 2 when at least one collision group exists. |
| `--xlsx FILE.xlsx` | Write all original cells to a new text-formatted workbook after in-memory verification. |
| `--review FILE.xlsx` | Write flagged IDs, source locations, extra match counts and any selected group values. Use one export option per run. |
| `--pairs FILE.xlsx` | With `--against`, write the complete list of extra matches. Maximum 20,000 pairs. |
| `--review-lang LANG` | Choose English (`en`, default) or Chinese (`zh`) labels for `--review` or `--pairs`. |
| `-h`, `--help` | Show built-in help. |

Select a duplicate or blank header by position. With numeric headers, use `--key name:1` for the header literally named `1` and `--key index:1` for the first column. Use `name:` before a header that itself starts with `name:` or `index:`. For example, `--key name:index:2` selects the literal header `index:2`. Quote paths and headers containing spaces.

Automatic decoding removes a UTF-8 or UTF-16 byte order mark once. A second leading U+FEFF belongs to the first field. Without a mark, automatic decoding requires valid UTF-8. For a legacy file, choose its encoding explicitly.

Automatic delimiter detection samples up to 32 nonempty records. If several separators still give consistent column counts, it keeps checking later records for evidence. The command returns `AMBIGUOUS_DELIMITER` if multiple candidates remain. For example, a headerless file with `001;3,14` and `1;1,15` could contain decimal commas. Use `--no-header --key 1 --delimiter semicolon` to check the first field as an ID. For a tab-separated file, use `--delimiter tab`. A literal tab and the two characters `\t` are also accepted.

If a file opens with an Excel directive such as `sep=;`, the check stops with `SEP_DIRECTIVE`. Remove that line from a copy, then choose the separator explicitly. Use `--right-delimiter` when only the second file needs a different separator.

## Check IDs within a group

If order numbers are unique only within each region, the same number in two regions can refer to different orders. Compare the included orders with and without a region requirement.

~~~sh
node bin/keycheck.mjs samples/orders.csv --key order_id --json
node bin/keycheck.mjs samples/orders.csv --key order_id --scope region --json
~~~

The first command reports 3 collision groups. The second reports 0 because `00123` belongs to North and `123` belongs to South, and the other collisions also cross regions. Both runs still report 7 changed rows. Choose a group only when the real join requires it. If the downstream system joins by ID alone, run the first check.

For two files with different group headers, select each one explicitly.

~~~sh
node bin/keycheck.mjs samples/store-orders.csv --key order_id --scope store --against samples/store-shipments.csv --right-key reference --right-scope branch --review grouped.xlsx
~~~

The [two-store example](https://zfen0061-lang.github.io/csv-keycheck/?lang=en&demo=stores) goes from 1 exact pair to 3 projected pairs within stores. Omitting both group options gives 3 exact pairs and 6 projected pairs across stores.

Both group selectors follow the same rules as `--key`. With `--scope store` alone, the CLI finds the header `store` independently in each file. With `--scope 2` it uses column 2 in both. Use `--right-scope` if the group has a different name or position in B. With `--no-header`, select both ID and group by number.

- The group must match exactly before two IDs can match. Neither numeric model changes group text. For example, groups `01` and `1` remain distinct, as do `North`, `north` and `North ` with a trailing space.
- Each combination of group and ID counts as a distinct key. Collisions and repeats are counted only within a group. A repeated key in A still contributes all its matching row pairs in the same group in B.
- An empty ID or empty group excludes the row from matching and projection. The JSON summary adds only `scoped: true` and `blankScopeRows`. The latter counts empty groups with nonempty IDs. If both values are empty, only `blankRows` increases. A group consisting of spaces is a literal value.

Without `--scope` the JSON fields and six-column review layout are unchanged.

## Read the results

- Both models project ASCII digit strings after dropping leading zeros. The `excel` model keeps the first 15 significant digits and replaces later digits with zeros. The `js` model compares the integers represented by JavaScript `Number`. These are projections. Actual spreadsheet imports depend on settings and column types.
- `rows` excludes headers and includes empty keys. Only an empty string is a blank key. Empty keys are excluded from the distinct-key counts, collisions and join. Physically empty lines are skipped outside quotes. Spaces are preserved.
- `distinct` and `projectedDistinct` count unique keys across both files before and after projection. Their difference is `lostKeys`. A `collisionGroups` count of one means that multiple original keys map to one projected value. `affectedRows` counts every row in those groups.
- `changedRows` counts rows whose projected key differs from its original text. `duplicateRows` counts repeated occurrences of the same original key within each file, beyond the first. A change or an exact duplicate alone does not trigger the collision gate.
- `unsupportedRows` flags cases such as surrounding whitespace, signed or decimal numbers, scientific notation and more than 308 significant digits. These keys retain their original text. Review unsupported values even when no collisions are reported.
- `exactPairs` and `projectedPairs` count matching A × B row pairs, including duplicate multiplicities. `extraPairs` is the difference. All three fields are `null` in single-file mode.

## Trace an extra match to its original row

~~~sh
node bin/keycheck.mjs samples/orders.csv --key order_id --against samples/shipments.csv --right-key reference --review review.xlsx
~~~

Open the **Review** sheet and filter **File** to **A**. In the sample, line 2 contains `00123`. Its projected value is `123`. It already matched the original `00123` in B, but now it also matches `123` in B. The row therefore has **1** extra match.

The sample flags 16 rows in total. Each extra pair appears on both sides, once for its A row and once for its B row. **Sum only the A rows** to recover `extraPairs`. The sample gives 6 on A and 6 on B. All cells, including counts, are text. Convert just the counts to numbers for arithmetic. In Excel, `=SUMPRODUCT((A2:A17="A")*IFERROR(VALUE(F2:F17),0))` gives 6 for this sample.

The sheet lists A first, then B, in original record order. **Source line** is the physical starting line in the file, including any header and skipped lines in the numbering. A quoted field with several lines still belongs to one record.

- **Reason** can combine a collision, a changed ID, a duplicate in that file or an ID kept as written for manual review. Each affected row appears once. Blank IDs also appear.
- Duplicates include the first occurrence in the affected file. An ID appearing once in each file is an ordinary match. A repeat in A does not by itself flag a unique occurrence in B.
- **Extra matches** counts rows on the opposite side with the same projected ID and a different original ID. Empty keys never match, so their count is zero. The column stays empty in single-file mode.
- In grouped mode, **Group** is the seventh column and contains the original group text. Only matches in that group contribute to the count. A missing group with a nonempty ID appears as **Blank group** with an empty projected ID and zero extra matches in a two-file check. A row missing both values appears once as **Blank ID**.

A clean audit creates a header-only review sheet. For Chinese headers and reasons, add `--review-lang zh`. Use `--review` and `--xlsx` in separate runs with different output names.

## Trace the extra matches

~~~sh
node bin/keycheck.mjs samples/orders.csv --key order_id --against samples/shipments.csv --right-key reference --pairs matches.xlsx --json
~~~

The Excel model writes six data rows. The first contains `2`, `00123`, `2`, `123` and `123`. Those are the starting line and original key on each side, followed by the value they now share. A group adds a final column. Original text matches are excluded. With no extras, the sheet has just a header.

Choose one export per run. Above 20,000 pairs, `--pairs` returns `PAIR_LIMIT` and creates no file. Use `--review` for per-row totals or the browser inspector for individual matches. The normal workbook limits still apply.

## Exit codes and privacy

| Exit | Meaning |
| --- | --- |
| `0` | Completed, with no triggered collision gate. |
| `1` | Invalid arguments, unreadable input, malformed CSV, or export failure. Standard output stays empty. Diagnostics go to standard error as text or, with `--json`, a JSON object containing `error.code` and `error.message`. |
| `2` | The collision gate fired. The summary and any requested workbook were produced successfully. |

For CI, run the audit with `--json --fail-on-collision` and let the job use its exit code. The text and JSON summaries omit IDs, group values, original headers and file paths. Shell command history and CI command logs may still contain the arguments. Use numeric selectors if header names are sensitive.

**Keep workbooks private.** Both `--review` and `--pairs` include original IDs, lines and any selected group values. A `--xlsx` file contains every original column, including unselected data, with a separate sheet per input. Headerless inputs retain the first row as ordinary data. Every cell is written as text, including formula-like strings. The writer verifies each generated cell before exclusively creating the output. It refuses to overwrite existing files.

Each regular input file and its decoded UTF-8 representation are limited to 8 MiB. Each file may contain up to 100,001 records including the header, 256 columns and 400,000 cells. Workbook export additionally limits the combined sheets to 400,000 cells and 64 MiB, with up to 32,767 UTF-16 code units and 253 line feeds per cell. The review sheet fits up to 66,665 flagged records with six columns or 57,141 with seven columns when grouped, plus its header. Larger reviews fail before writing a file. If only export fails, omit the export options to get the audit summary.
