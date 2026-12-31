# CSV KeyCheck

**原来能配上 8 对记录，为什么合表后变成了 14 对？** 选一列订单号、学号或商品编码，找出哪些编号在转成数字后会失去区别。

[**直接试用**](https://zfen0061-lang.github.io/csv-keycheck/?lang=zh&demo=join) · [下载离线单页](https://github.com/zfen0061-lang/csv-keycheck/releases/latest/download/csv-keycheck.html) · [English](README.md) · [命令行选项](docs/cli.md) · [复现实验](docs/verification.md)

[![订单号 00123 和 123 被转成同一个数字，两张表示例共多出 6 对匹配](docs/demo-zh.png)](https://zfen0061-lang.github.io/csv-keycheck/?lang=zh&demo=join)

**手头没表也能试。** [两份结果都是 6 对，哪份可信？](https://zfen0061-lang.github.io/csv-keycheck/six/?lang=zh) 选一次就能看到多配和漏配的具体行。也可以[拿两份虚构的社团名单核对签到](https://zfen0061-lang.github.io/csv-keycheck/try/?lang=zh)。

## 从一条错配的发货记录开始

[订单表第 2 行](samples/orders.csv#L2)的编号是 `00123`，[发货表第 2 行](samples/shipments.csv#L2)的 S1 引用的是 `123`。按原始文本，订单 `00123` 只与发货表第 3 行的 S2 匹配。去掉前导零，两笔订单就都能配上两次发货。

点[在线演示](https://zfen0061-lang.github.io/csv-keycheck/?lang=zh&demo=join)里的「逐对查看」，第一条就是上面这笔订单。核对多出来的 6 对，再切到「JS Number」，看看这次多出的 5 对有什么不同。点「分享示例」可以把问题和公开样例链接发给同事。

| 同一批 11 行订单与 8 行发货记录 | 匹配行对 | 比原始文本多出 |
| --- | ---: | ---: |
| 原始文本完全相同 | 8 | 0 |
| [Excel 的 15 位有效数字模型](https://support.microsoft.com/zh-cn/excel/keeping-leading-zeros-and-large-numbers) | 14 | 6 |
| [JavaScript Number](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/MAX_SAFE_INTEGER) | 13 | 5 |

订单表里本来就有两行 `X-07`。它们各自匹配到的发货记录都计入原来的 8 对，工具会把「源文件内已有重复」和「转换后不同编号被合并」分开显示。

在[桌面 Excel 实测](docs/verification.md#optional-compatibility-checks)中，Excel 16.0 版本 20625 打开这两份 CSV 后得到了 14 对。另一个导出工作簿里的 13 个测试值都按文本保留，包括 `00123` 和 `=1+1`。不同机器的导入设置可能改变结果。

**多配的行也可能是对的。** 在[公开地区代码复验](docs/public-codes.md#中文复验)中，57 个 `STATE` 编号里有 7 个会丢掉前导零，仍然没有两个不同编号合并。把原表与去掉前导零的副本配对，多出的 7 对恰好对应同一地区。

### 不同门店能用同一个订单号，怎么核对？

[试试两家门店](https://zfen0061-lang.github.io/csv-keycheck/?lang=zh&demo=stores)。北店和南店都有订单 `001`。如果系统同时用门店和订单号匹配，勾选「按分组核对」，在两份文件中分别选中门店列。工具只模拟编号转换，分组按原文比较。可以直接搜索分组名或编号。

| 同一批 3 行订单与 2 行发货 | 原文匹配 | Excel 模型 | 多配 |
| --- | ---: | ---: | ---: |
| 仅编号 | 3 | 6 | 3 |
| 同一门店内的编号 | 1 | 3 | 2 |

选项要和实际合表规则一致。如果生产系统只按编号匹配，额外分组反而可能掩盖问题。空分组跳过，分组中的大小写、空格和前导零都保留。[命令行复验](docs/verification.md#matching-within-a-group)

### 怎么验收 AI 写的合表脚本

直接按编号原文合表，可能交出 6 对记录，其中 2 对却配错了。可以把[这道 Python 练习](lab/README.zh-CN.md)交给自己或编程助手，逐对检查答案，比较三种常见做法，再单独回放结果。日常使用网页工具无需安装 Python。

## 核对自己的数据

1. 把一张或两张表拖进页面，或点「导入或粘贴」。也能先[下载 HTML](https://github.com/zfen0061-lang/csv-keycheck/releases/latest/download/csv-keycheck.html)，关掉网络后双击使用。
2. 每个文件分别选编号列。先看预览，确认列名、首行和分隔符识别正确。支持逗号、制表符、分号和竖线。旧版中文文件可手选 GB18030。
3. 查看编号合并、值有变化、原本重复和需人工核对的组。点某一组能看到原始行号、重复次数及多配行对的算式。
4. 根据业务决定哪些编号需要区分。导入时将编号列指定为文本，或下载下列文件。

| 操作 | 下载内容 |
| --- | --- |
| 导出 XLSX | 每个输入文件一张表，所有原始单元格都按文本写入，包括看上去像公式的字符串。 |
| 逐对查看 → 导出全部多配行对 XLSX | 每行列出 A、B 两张表的行号、原始编号、转换值以及可选的分组。最多导出 2 万对。超过上限仍能跳到任意页，或使用核对清单。 |
| 核对清单 XLSX | 仅列需要检查的记录，包含文件、行号、原编号、转换值、原因和多配次数。启用分组时，第七列保留分组原文。双表时只加总 A 表即可，B 表从另一侧列出了同一批行对。 |
| 统计报告 | 只保留转换模型、分组模式和汇总数字，省略文件名、列名、编号、分组原文与原始行号。可以预览后复制或保存成 Markdown。 |

工作簿含原始数据，请妥善保管。下载前程序会逐格回读核对。没有需要检查的行时，核对清单只有表头。[如何直接找到第 100 亿对匹配](docs/verification.md#finding-an-individual-pair)

## 在项目中使用

安装 Node.js 20 或以上版本后，从源码目录运行下面一条命令，无需安装项目依赖。

~~~sh
node bin/keycheck.mjs samples/orders.csv --key order_id --against samples/shipments.csv --right-key reference --model excel --json
~~~

加 `--fail-on-collision` 时，发现不同编号合并会返回退出码 `2`。输入或操作错误返回 `1`。导出明细用 `--pairs matches.xlsx --review-lang zh`，核对清单用 `--review review.xlsx`，原文用 `--xlsx originals.xlsx`。已有文件不会被覆盖。

## 哪些情况要自己判断

- 仅模拟最多 308 位有效数字、由 ASCII 数字组成的非负整数编号。Excel 模型去掉前导零，第 15 位有效数字之后补零。JS 模型显示双精度浮点数实际存储的整数。带正负号、小数、科学计数法、首尾空白等情况保留原文并提示检查。日期、地区和软件设置也可能改变导入结果。
- 只要不是空字符串，原始编号都会按文本精确比较。若业务规定 `00123` 与 `123` 本就代表同一对象，额外匹配可能符合预期。**已经丢失的数字无法恢复，请从最初的 CSV 开始。**
- 页面在本地浏览器中处理文件，不会上传文件、请求远程脚本、统计使用行为或保存历史。访问在线页面或主动打开外部链接时，浏览器仍需连接对应网站。
- 每份输入文件及其解码后 UTF-8 文本最多 8 MiB，含表头最多 100,001 条记录、256 列、40 万格。每个工作簿合计最多 40 万格、64 MiB。核对清单最多包含 66,665 条待查记录，启用分组后最多 57,141 条。

## 复验与反馈

~~~sh
node --test
node tools/build.mjs --check
node tools/benchmark.mjs
~~~

测试用 500 组普通小表和 300 组带分组的小表核对两种模型，另用两份各 10 万行的输入验证 100 亿个额外行对的计数。详见[验证步骤](docs/verification.md)。

[提交一个小例子](https://github.com/zfen0061-lang/csv-keycheck/issues/new?template=feedback.md)时，最有帮助的信息是两行虚构数据，你希望它们怎么配，实际工具又显示了什么。请不要上传真实编号、文件或包含隐私的截图。

[贡献指南](CONTRIBUTING.md) · [MIT 许可](LICENSE)
