# 两份结果都是 6 对，哪份可信？

[先在浏览器里选一次](https://zfen0061-lang.github.io/csv-keycheck/six/?lang=zh) · [English](README.md) · [回到 CSV KeyCheck](../README.zh-CN.md)

假设 AI 帮你合了两张表，交付的总条数恰好符合预期。怎样确认每一条都配对了？

这道题里，订单号 `01` 和 `1` 代表两笔订单。地区代码 `01` 和 `1` 却代表同一地区。左表还有两条 `X-07`，两条都应该保留。请核对每一对匹配的**左表行号、右表行号**。

| 配对方法 | 交付 | 配对正确 | 多配 | 漏配 |
| --- | ---: | ---: | ---: | ---: |
| 忽略类别，只按编号原文 | 6 | 4 | 2 | 2 |
| 分类别，全部比较原文 | 4 | 4 | 0 | 2 |
| 分类别，所有纯数字编号去掉前导零 | 8 | 6 | 2 | 0 |
| 分类别，按各自业务规则处理 | 6 | 6 | 0 | 0 |

第一种做法把订单 A2 配给了地区 B3，又把地区 A3 配给了订单 B2，同时漏了 A3–B3 和 A4–B4。多配两对、漏配两对，正好互相抵消。

## 自己跑一轮

使用当前 main 分支的可信源码。这套练习是在 v0.1.0 发布后增加的。从仓库根目录运行下列命令。需要 Python 3.10 及以上版本，仅用标准库。可选的 `probe` 命令和复验含该步骤的记录还需要 Node.js 20 或以上版本。程序本身无需联网。

~~~sh
python lab/pairs.py demo
python lab/pairs.py new local/round-1
python lab/pairs.py show local/round-1
python lab/pairs.py probe local/round-1
~~~

`demo` 重现表格里的前三种做法。`show` 打印题面与两张表。`probe` 按类别调用 [KeyCheck 命令行](../docs/cli.md)，比较原文和 Excel 模型，再独立枚举行对，打印新增匹配示例。两类记录分别多出 2 对，只有地区的两对应该保留。`show` 与 `probe` 均可加 `--json` 读取结构化数据。

两人组队时，可用新目录和新种子，只把 `TASK.md`、`left.csv` 和 `right.csv` 给做题的人。让对方交回 `answer.csv`，放回该目录即可，评分时不需要运行对方的程序。想先走通流程，可用 `python lab/reference.py local/round-1` 生成一份参考答案。它把同一编号对应的所有行号都保存在列表中。

~~~sh
python lab/pairs.py submit local/round-1
python lab/pairs.py replay local/round-1 --export local/result-1.json
python lab/pairs.py verify local/result-1.json
~~~

答案只含 `left,right` 两列。每对正确行号必须恰好出现一次，顺序不限。重复写同一对会扣掉通过资格。只有表头算作漏掉全部匹配。未知行号、非法列或无法解析的 CSV 会被拒绝。退出码 `0` 表示成功，`1` 表示输入或用法有误，`2` 表示成功评分但答案有错。回放能重现一次错误提交时，同样返回 `2`。

## 换题复验

- `python lab/pairs.py new local/variant --seed 527` 会生成包含长数字、带引号和逗号的编号、重复、空值、大小写与空白差异的新题。种子范围为 0 至 999999。带相同参数新建另一个目录，即可从头复现，不覆盖原记录。
- `python lab/pairs.py new local/codes --census /path/to/state.txt` 仅接受[指定版本的地区代码表](../docs/public-codes.md#中文复验)。从中提取 57 个地区代码，去掉一份副本中的前导零，再加入虚构订单。应配出 57 对地区和 4 对订单。混合表是受控实验，原机构仅提供了公开代码。
- `python -m unittest discover -s lab` 可核对评分器、参考算法、互动题、命令行和导出复验。系统没有 Node.js 时会跳过需要它的测试。

## 怎样看一份实验记录

[这份记录](example-run.json)来自一次内部编程助手试做，种子为 `83267`。助手通过 `show` 读取题面和输入，用 `probe` 查看编号转换的影响，再提交答案。首次提交 19 对全部正确。运行 `python lab/pairs.py verify lab/example-run.json` 可独立重算三个步骤。这次实验只能说明这道题能做通，无法推断模型整体能力，也不代表已有外部用户。

每次成功的 `show`、`probe` 和格式正确的 `submit` 都会写出一条编号事件。每个目录最多 64 步，最后一个位置留给提交。最后一步用 `submit`。发现错误可只修改 `answer.csv`，再提交。每次评分最多展示 3 对多配和 3 对漏配的例子，因此要把 `first_passed`（第一次是否通过）、`submissions`（尝试次数）与 `passed`（最后一次是否通过）分开看。

`replay` 重新生成题目，逐字节核对原始文件，检查当前答案并重新计算各步结果。导出时使用新文件名。在另一台机器上，使用可信源码和导出的 JSON 即可 `verify`。导出文件只含受控题目、行号和工具结果。它不记录终端历史、提示词、解题代码和本机路径，也不会执行记录中的任意指令。

记录一致无法证明是谁做的、看过哪些额外资料或是否省略了尝试。生成器、评分器和参考实现都是公开的。严肃比较时，应单独保管评测题和评分器，独立记录首次提交。
