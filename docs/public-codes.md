# When 57 codes change and none collide

[中文](#中文复验) · [Try the order example](https://zfen0061-lang.github.io/csv-keycheck/?lang=en&demo=join) · [Reproduction script](../tools/check_public_codes.py)

A change to an identifier is a reason to check the data. It does not prove that two rows became indistinguishable. To test that distinction, I ran the CLI against the U.S. Census Bureau’s [state code file](https://www2.census.gov/geo/docs/reference/state.txt). The file is a small public reference table of geographic codes, not individual census records. See the bureau’s [geographic code reference](https://www.census.gov/library/reference/code-lists/ansi.html).

## Unmodified source

The input is a pipe-delimited file with 57 data rows. The following counts were the same under both numeric models.

| Selected field | Distinct before | Changed rows | Distinct after | Collision groups |
| --- | ---: | ---: | ---: | ---: |
| `STATE` | 57 | 7 | 57 | 0 |
| `STATENS` | 57 | 57 | 57 | 0 |
| `STUSAB` | 57 | 0 | 57 | 0 |

The two-character code `01` would become `1`, but there is no separate original `1` in that column. The width changes. No two states become indistinguishable within that file. The alphabetic abbreviations are an unchanged control.

## A deliberately altered copy

What if a colleague already converted their copy of the same codes to numbers? The script creates a temporary one-column derivative with leading zeros removed and no other change. It joins that copy to the untouched original.

| Field | Exact text pairs | Converted pairs | Extra |
| --- | ---: | ---: | ---: |
| `STATE` | 50 | 57 | 7 |
| `STATENS` | 0 | 57 | 57 |
| `STUSAB` | 57 | 57 | 0 |

**Here the extra pairs are expected.** We know exactly how we made the second file. If the two systems use different rules, that conclusion requires domain evidence. Compare with the [order example](verification.md) where `00123` and `123` denote two distinct orders. A numeric conversion cannot tell you which interpretation is appropriate.

## Reproduce

Download the [original file](https://www2.census.gov/geo/docs/reference/state.txt) into a temporary folder without opening and saving it in a spreadsheet. From a checkout of the repository, run the following with Python 3.10+ and Node.js 20+. The script reads only the pinned public input. It neither fetches files nor modifies the original.

~~~sh
python tools/check_public_codes.py /path/to/state.txt
~~~

The input SHA-256 is `bea4e03f71a1fa0045ae732aabad11fa541e5932b071c2369bb0d325e8cba5a0`. The script rejects a changed source instead of silently applying old expectations to a new table. It independently parses the original with Python’s CSV reader and enumerates pairs for comparison with twelve CLI calls. To inspect just the first result, use `node bin/keycheck.mjs /path/to/state.txt --key STATE --json`.

This is an interoperability check on a reference file. It says nothing about whether the publisher uses or endorses this project.

## 中文复验

同一份[美国人口普查局公开地区代码表](https://www2.census.gov/geo/docs/reference/state.txt)包含 57 行。直接检查原表时，`STATE` 有 7 行会改变，`STATENS` 有 57 行会改变，`STUSAB` 保持不变。三个字段都没有发生不同编号合并。例如，`01` 会变成 `1`，但原列里并没有另一个 `1`。

再人为做一份只去掉前导零的副本。把它与原表的 `STATE` 列配对，按文本得到 50 对，按数值得到 57 对。因为副本由原表逐行生成，这里多出的 7 对恰好是同一地区的两种写法。在[订单案例](https://zfen0061-lang.github.io/csv-keycheck/?lang=zh&demo=join)中，`00123` 与 `123` 却代表两笔不同的订单。

这解释了为什么工具只报告「额外匹配」。判断这些行该不该配在一起，需要核对编号的业务规则。以上使用的是公开数据与受控副本，不代表该机构在使用本工具。
