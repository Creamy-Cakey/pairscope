# PairScope · 时差再变多少，配对就会改变？

**[打开复核工具](https://creamy-cakey.github.io/pairscope/review.html) · [下载离线包](https://creamy-cakey.github.io/pairscope/PairScope-kit.zip) · [事件评估](https://creamy-cakey.github.io/pairscope/#zh) · [双流配对](https://creamy-cakey.github.io/pairscope/PairScope.html) · [English](docs/quickstart.md)**

**[运行完整源码 0.5.0](#先跑一次)** 可复现下文的稳定性实验。**[Mooncakes 0.1.0](https://mooncakes.io/docs/Creamy-Cakey/pairscope)** 提供基础配对、计数和最小容差查询，可单独运行[已发布版本示例](examples/registry.mbtx)。[两种接入方式](docs/consumer.md) · [持续集成](https://github.com/Creamy-Cakey/pairscope/actions/workflows/check.yml)

一条轨迹记录可以配到早 4.997 ms 的参考帧，也可以配到晚 5.003 ms 的下一帧。前者是唯一最优解。可当两条时差各允许变化 3 微秒，结果就能打平。

这是[公开的 fr1_xyz 轨迹](bench/margins/README.md)里的实际时间差。按 ±20 ms 配到的 786 对在原始时间下全都唯一。再给每个时差 ±0.5 ms 的不确定范围，只有 704 对能在所有允许的情形下保持必选。

PairScope 用 MoonBit 处理两列有序时间戳。每行最多用一次，先配到最多，再让总绝对时差最小。对每一对，程序同时回答两个问题。

- **如果这对不能用，连带改配要多付多少代价？** 一次双向计算求出全部替换代价。选一对即可还原避开它的完整最优方案。
- **计时有误差时，哪几对还能放心留下？** 考虑候选进入和离开窗口，给出稳定证明、可重放的变化反例，或标记待定。复核页的稳定配对导出和命令行 `--format accepted` 只保留已证明稳定的配对。`bin/margins.mjs --format csv` 列出全部配对供复核。

### 30 秒复现实验

打开[连锁改配](https://creamy-cakey.github.io/pairscope/review.html)，看橙线 A2 → B2。禁用它后，紫色虚线显示 **4 对一起改配，总误差只增加 0.1 ms**。把相对误差从 0.05 调到 0.01 ms，稳定配对从 3 对变为 7 对。再选“错位一帧”，观察为什么稳定仍然可能认错对象。

![合成触发序列中的连锁改配，禁止第二对导致连续四个位置变化](docs/review.png)

### 怎么验证

| 检查 | 本次结果 |
|---|---|
| [替换代价与反例](docs/margins.md) | 利用最大链中的唯一名次归并禁边结果。两列相差一行且能保证配满短侧时，[两次线性扫描](docs/one-skip.md)可精确判定误差下哪些对仍必选。 |
| [逐对重算对照](bench/replacement/README.md) | 2,048 对的交织序列，本机中位数一次报告 3.99 ms，逐对禁用重算 157.40 ms。128 对时重算基线略快。 |
| [公开轨迹与模拟](bench/margins/README.md) | 17 份输入的 42,164 对逐一禁用重算。模拟强抖动时，同样保留 11,351 对，按替换代价筛选留下 548 对错配，按时差大小筛选留下 903 对。 |
| [多行缺失](docs/validation.md) | 另一批压力样本的 144,020 对中，23,894 对被证实稳定，117,209 对有变化反例，2,917 对待定。 |

**先校时，再做关联。** 在已知身份的错时模拟里，B 整体晚 33 ms，所有 2,820 个匹配都稳定且都认错了对象。时差的一致性无法验证事件身份、时钟漂移或内容。

### 接到自己的数据上

三种页面都在浏览器本地计算，不用注册。CSV 命令行可批量运行，以下示例另含按任务整理的复算与接入方法。

| 要解决的问题 | 可复查的结果 | 证据来源 |
|---|---|---|
| [两份 TUM 轨迹怎样逐行对齐？](integrations/tum/README.md) | 直接读取原始位姿，导出两份同序记录、源行清单和摘要。fr1_xyz 用稳定性与 2 ms 代价门槛筛选后保留 618 对 | 公开轨迹读写回测 |
| [挥杆漏检还是抢错了标注？](integrations/swings/README.md) | 先选最近的一对会漏掉一次。分场次、分有效观测段比较两套检测结果 | 合成回归样例，含 Python 接口 |
| [同一次 P 波到时能得两分吗？](bench/events/README.md) | ±500 ms 时混合台站得到 98 对，30 对跨台站或通道。分组重算得到 91 对 | 公开标注和拾取结果 |
| [标注员是否认出了同一次变化？](bench/changes/README.md) | 容差为 5 个采样点时，37 条实际序列的 370 组比较中有 11 组存在等优配法 | TCPD 人工标注，另列 5 条质控序列 |
| [哪些 RGB-D 帧可以自动导出？](integrations/moonbit/README.md) | 通过 MoonBit 视觉格式库读写 CSV。4 对中有 3 对必选，剩下 1 对留给人工复核 | 已发布第三方库与合成输入联调 |

以上实验由项目维护方运行。欢迎[反馈实际使用中遇到的问题](https://github.com/Creamy-Cakey/pairscope/issues/new?template=field-test.yml)，请勿附原始文件。反馈是公开的。

[事件计分与批量输入](docs/events.md) · [真实轨迹复核](bench/field/README.md) · [下游项目接入](docs/consumer.md) · [算法推导](docs/algorithm.md) · [验证记录](docs/validation.md)

### 一个真实问题

评估 SLAM 轨迹时，给每一行估计位姿找最近的参考记录，可能两次用到同一行。如果评测协议要求每条参考记录只用一次，直接去重又会丢掉可用数据。

在 [evo 的 fr2_desk 轨迹](bench/field/README.md)上，±50 ms 窗口内最近邻命中 **2,295** 行，只用到 **2,251** 条不同的参考记录。按绝对时差从小到大抢先分配能留下 **2,275** 对。PairScope 保序重排得到 **2,281** 对，比直接去重多 30 对，比抢先分配多 6 对。多配的代价是总时差上升。窗口缩至 10 ms，三者均为 2,174 对。

### 一分钟体验

**配对复核**　离线包解压后打开 `review.html`，选择示例 02。把相对误差由 0.003 ms 减少 1 ns，观察“可变”变为“稳定”。[MoonBit 接口与导出格式](docs/margins.md)包含相同案例。

**事件评估**　打开[挥杆示例](https://creamy-cakey.github.io/pairscope/#zh)。把容差从 1,400 ms 改成 1,200 ms，命中从 3 次降到 2 次。再换成地震到时，收紧容差，看原来争用一条标注的两次检测如何同时落到窗口外。

**双流配对**　进入[工作台](https://creamy-cakey.github.io/pairscope/PairScope.html)，或解压离线包后打开 `PairScope.html`。离线事件评估入口为 `index.html`。

1. **示例 05 · 两个最优解**　第二次触发发生在 10 ms。9 ms 和 11 ms 的图都能配，且不影响首尾两帧。切换紫色按钮，观察中间连线改向，总时差保持 1 ms。
2. **示例 04 · 高频采样**　保持 3 ms 的原容差，恢复全部 10,000 对。返回摘要，再用最小容差比较三种策略。
3. **示例 01 · 重复配对**　看两条线如何落到同一帧上，再切换到贪心和保序最优。

![同一份记录的两种配法。中间可换，首尾必选](docs/choices.png)

## 四个数字就能复现

相机 A 在 0、4 ms 曝光。深度流 B 在 3、7 ms 采样。容差取 ±4 ms。你想给每张图分配一个独立的深度帧。

| 方法 | A 的第 1 帧 | A 的第 2 帧 | 不同的 B 帧 |
|---|---|---|---:|
| 每行独立找最近的帧 | 0 → 3 | 4 → 3 | 1 |
| 全局误差从小到大，使用过的帧退出 | 无 | 4 → 3 | 1 |
| 保序一对一，先最多再最小总偏差 | 0 → 3 | 4 → 7 | 2 |

第一行显示命中率 100%。第二行误差很低，却丢了一个本来能配上的样本。第三行能配齐，代价是平均偏差上升到 3 ms。将容差收紧到 3 ms 仍保留两对，再少 1 ns 就只剩一对。**能不能接受 3 ms 由应用决定。**

<details>
<summary>查看两次曝光如何指向同一张图</summary>

![最近邻复用](docs/workbench.png)

</details>

## 候选太多时，怎样保留配对

打开**示例 04 · 高频采样**。两轨每隔 100 μs 各采样一次，B 轨晚 1 到 12 μs。容差设为 3 ms 时，同一个 A 帧可能有几十个可选的 B 帧。网页先做精确计数，超过 500,000 个候选时自动显示摘要。

| 时间容差 | 候选组合 | 最多可配 | 结果 |
|---|---:|---:|---|
| 3 ms | 599,100 | 10,000 对 | 先显示摘要。精确裁剪留下 10,000 个候选，恢复保序明细 |
| 0.012 ms | 10,000 | 10,000 对 | 可查看三种策略和逐行配对 |
| 0.011999 ms | 9,167 | 9,167 对 | 再少 1 ns 就会少 833 对 |

点击**保持当前容差，求保序最优**，再定位 A 轨源文件第 9999 行。时间线和表格会同时高亮该帧。返回摘要后，也可以选择**应用最小容差，对比三种策略**。调小容差只保证数量，具体配对可能改变。

![高频采样的原窗口求解与最小容差](docs/dense.png)

两轨各 50,000 条同一时刻的记录，即使容差为零，也有 **25 亿个候选组合**。严格保序且全部配齐时，第 i 行只能配第 i 行。用最早和最晚两条最大配对链限定每个位置的可选范围，就能直接恢复全部 50,000 对。右轨少 10 条时，同样的裁剪仍留下 549,890 个候选，超出预算，精确入口会拒绝，仍可导出不含原始时间戳的摘要。详见[算法说明](docs/algorithm.md)与[边界实验](docs/validation.md)。

## 先跑一次

安装 [MoonBit 官方工具链](https://www.moonbitlang.com/download)。以下步骤用 `moonc v1.0.0-rc3+59b6157b9` 验证过。库和示例只依赖 MoonBit 标准库。

```sh
git clone https://github.com/Creamy-Cakey/pairscope.git
cd pairscope
moonc -v
moon run cmd/example --target wasm-gc
```

[完整预期输出](cmd/example/expected.txt)中，最近邻两次选中右侧索引 0，保序配对分别选中 0 和 1。最小容差是 3000000 ns。最后一组实验的替换代价为 6000 ns，相对误差从 2999 ns 增至 3000 ns 时，稳定配对从 1 对减到 0 对。

**试用 Mooncakes 0.1.0（可选）**　[单文件程序](examples/registry.mbtx)从注册表导入已发布版本，复现上面的基础配对。首次使用需联网更新索引。摘要、精确裁剪、等优分析、事件计分和配对复核需要当前源码或离线包。

```sh
moon update
moon run examples/registry.mbtx --target wasm-gc
```

**检查库并生成离线工具**　以下命令均在仓库根目录运行。最后两步另需 Node.js 20+，无需安装 npm 包。

```sh
moon check --target js,wasm-gc,wasm --deny-warn
moon build --target js,wasm-gc,wasm
moon test --target js,wasm-gc,wasm
node tools/build.mjs
node tools/offline.mjs
```

双击 `dist/review.html` 复核配对，`dist/PairScope.html` 比较策略，`dist/index.html` 评估事件。三页均可离线使用，页面不向服务器传输文件。

- 先选“独立最近邻”，看两条橙线汇合。切换“保序最优”，点击最小容差按钮，再向左降低容差。
- 选“固定时差”，把 B 轨偏移设为 −3 ms。示例中 B 晚到的 3 ms 被抵消，两路重新匹配。
- 导入自己的两份文件后，可按原始行号查看匹配、无候选和候选冲突，导出当前策略 CSV 或完整 JSON。源时间戳在报告中仍可见，转发前请检查。

## 从 MoonBit 使用

核心计算在 MoonBit 库内完成。从[时间戳解析](input.mbt)进入[有序配对](matching.mbt)和[精确裁剪](alignment.mbt)，再计算[替换代价](margins.mbt)、[扰动情景](scenarios.mbt)及[事件得分](events.mbt)。浏览器与命令行共用[同一组 MoonBit 导出函数](bridge/export.mbt)。独立对照算法只用于核验。

当前源码的本地模块标识为 `Creamy-Cakey/pairscope`。在同一模块的其他包里按 [示例清单](cmd/example/moon.pkg) 导入根包并起别名 `@align`。下列调用置于可以处理 `AuditError` 的函数内，完整的错误处理见 [可运行示例](cmd/example/main.mbt)。

```moonbit
let stream = @align.Series::from_ns([0L, 4000000L], [3000000L, 7000000L])
let count = stream.count_within(4000000L, 0L) // 2
let window = stream.tolerance_for(2, 0L) // Some(3000000L)
let stats = stream.summary(4000000L, 0L) // candidates, count, tight_ns, tight_edges, below_count
let solution = stream.align(4000000L, 0L) // solution.stability.forced_count == 2
let report = stream.compare(4000000L, 0L)
let first = report.optimal[0] // a = 0, b = 0, residual = 3000000L
```

| 任务 | 入口 | 结果 |
|---|---|---|
| 只算能配多少对 | `Series::count_within` | 一次顺序扫描，常量额外空间 |
| 给定目标对数反求最小容差 | `Series::tolerance_for` | 精确到纳秒，超过一天仍不可达返回 `None` |
| 只要准确统计，无需明细 | `Series::summary` | 任意密度均返回强类型 `Summary`，不展开候选图 |
| 保留原容差，只求最优方案 | `Series::align`、`analyze_exact` | 返回 `Alignment` 或 exact-1.0 JSON，裁剪后仍超限则报错 |
| 判断计时误差能否改变配对 | `Series::margins`、`Margins::stable_pairs` | 给出逐对替换代价，可单独取出已证明稳定的配对 |
| 评估事件检测 | `evaluate_events` | 给出命中、误报、漏报及时间偏差，允许空记录 |
| 查看三种配对、曲线和数量证明 | `Series::compare` | 强类型 `Report` 含配对、误差、最小容差和证书 |
| 从首列文本读取 | `audit(a, b, unit, tolerance_ms, offset_ms)` | 保留真实文件行号，失败抛出 `AuditError` |
| 跨语言传输 | `analyze` | JSON 字符串。失败时包含 `error` |
| 按候选数自动选择输出 | `analyze_auto` | 50 万以内保留完整 JSON，超过时返回 `mode="summary"`，输入错误仍返回 `error` |

**除文本入口外所有时间参数与残差均为 Int64 纳秒。** 在内存入口，样本位置从 0 开始，行号从 1 开始。重复时间戳保留为不同样本。公开类型和方法见 [接口清单](pkg.generated.mbti)。

## 批处理与离线核验

```sh
node bin/pairscope.mjs examples/rgb.csv examples/depth.csv
node bin/pairscope.mjs examples/rgb.csv examples/depth.csv --unit ms --tolerance 4 --offset 0 --format csv
node bin/pairscope.mjs examples/rgb.csv examples/depth.csv --format json | node qa/verify.mjs -
node bin/pairscope.mjs examples/trigger.csv examples/camera.csv --tolerance 1 --exact --format json | node qa/verify.mjs --strict -
```

- `--fail-on-reuse` 在最近邻发生复用时返回 1。`--fail-on-ambiguity` 在保序最优解不唯一时返回 1。两者都会照常输出。输入错误或所要求的检查无法执行时返回 2。
- 默认 CSV 列出三种策略。`--exact` 只计算保序最优，CSV 增加从 1 开始的名次 `rank` 和该名次的可选配对数 `choices`。筛选 `choices=1` 可取得所有最优解都包含的配对。导入表格时请把 `a_ns` 和 `b_ns` 指定为文本以保存全部数字。
- `--exact` 与 `--auto-summary`、`--fail-on-reuse` 互斥。若希望先拿到数量再尝试原容差的逐行配对，可先执行自动摘要，再单独执行精确模式。

默认 CLI 仍要求完整报告。处理密集数据时，显式启用 `--auto-summary`。以下命令适用于两份以纳秒为单位的有序文件。若第二条命令输出的 JSON 含 `mode="summary"`，可用第三条命令从原始文件独立重算。

```sh
node bin/pairscope.mjs A.csv B.csv --unit ns --tolerance 3 --auto-summary
node bin/pairscope.mjs A.csv B.csv --unit ns --tolerance 3 --auto-summary --format json > result.json
node qa/verify-summary.mjs result.json A.csv B.csv --unit ns
```

摘要缺少逐行配对和复用统计，超限时如同时请求 CSV、`--fail-on-reuse` 或 `--fail-on-ambiguity`，CLI 会明确返回 2。摘要核验器只需 Node 和两份原始输入，支持从标准输入读取摘要。完整报告使用下面的核验器。

`node qa/verify.mjs report.json` **无需编译器和配对引擎**。它检查完整报告中的合法配对与等大的顶点覆盖，证明最大对数。加上 `--strict` 后，独立实现还会复算最小总绝对时差及每个名次的可选数量，检查备选解。精确模式的报告用 `--strict` 核验。它只针对报告里给定的时间戳和参数，无法鉴定日志来源。详见[算法和证据边界](docs/algorithm.md)。

## 输入约定和边界

- UTF-8，两路各一份。命令行每份输入文件上限 16 MiB。支持 LF、CRLF、CR 和混合换行，行号包含空行、表头与注释。可以是每行一个数，或逗号分隔文本的首列。可选首行字段名 `timestamp`、`t`、`time` 或 `stamp`。忽略空行及 `#` 注释行。只读取首列，支持首列简单双引号，不支持跨行 CSV 字段或科学记数法。
- 两路使用共同单位 `s`、`ms`、`us` 或 `ns`。文本接口和界面的容差与偏移统一用十进制毫秒。每个原始时间戳在 0 到 9×10¹⁸ ns 之间。最多精确到整纳秒，拒绝倒序。回拨前后应分段处理。
- 候选条件为 `abs(B + offset − A) ≤ tolerance`，包含边界。容差及偏移绝对值均不超过一天，容差非负。每路最多 50,000 条。完整报告最多 500,000 个候选。大输入优先使用本地 Web Worker，改变参数会取消过期计算。大文件只预览开头，计算读取全文。
- 适用于双相机采样、带独立触发的测试台记录，以及去除重传后两端同类事件的离线复核。先按设备、会话、事件类型分组。允许复用的低频观测可能更适合独立最近邻。时间接近无法证明内容相同、因果关系或真实同步，不估计未知漂移。

## 独立复现

从刚克隆的仓库根目录直接运行下列命令。环境为 MoonBit、Node.js 20+ 和 Python 3.12，Python 脚本仅用标准库。Windows 下可将 `python3` 换成 `python`。无需先生成引擎或从 Mooncakes 下载包。

```sh
moon fmt --check
moon check --target js,wasm-gc,wasm --deny-warn
moon build --target js,wasm-gc,wasm
moon test --target js,wasm-gc,wasm --deny-warn
moon test --target js,wasm-gc,wasm --release --deny-warn
moon coverage analyze -p Creamy-Cakey/pairscope
moon run cmd/example --target wasm-gc
node tools/build.mjs
node tools/offline.mjs
node qa/oracle.mjs --cases 5000 --seed 0xab1234
node qa/verify.mjs --self-test
node qa/verify-summary.mjs --self-test
node qa/summary.mjs
node qa/cli.mjs
node qa/events.mjs
node qa/margins.mjs --stress
node qa/multi.cjs
node bench/replacement/run.mjs --quick
python3 -B integrations/tum/test_join.py
python3 -B integrations/swings/test_score.py
python3 -B bench/events/check.py
python3 -B tools/trial.py
node bench/scale.mjs
node bench/dense.mjs
node bench/exact.mjs
moon package --frozen
python3 qa/consumer.py
```

[纯 MoonBit 穷举](exhaustive_test.mbt) 直接枚举小样本中所有合法递增方案。JS 侧使用独立的稠密动态规划、暴力枚举、边界测试和证书篡改测试。持续集成配置见 [check.yml](.github/workflows/check.yml)。[开发与回归记录](docs/validation.md) 说明每轮发现的问题以及如何复现。

在 [公开的 792 行 RGB-D 关联表](bench/README.md) 上，20 ms 窗口下最近邻命中 792 行，只用到 789 个不同的深度帧。贪心和保序最优均得到 792 对。**额外人为将深度时间提前 2 ms** 后，分别得到 781 和 792 对。这份表已经预关联，只适合比较给定时间序列上的算法行为。

## 定位、来源和许可

[moonbit-robot-vision-formats 0.3.1](https://mooncakes.io/docs/ppyj663/moonbit-robot-vision-formats) 为机器人视觉提供多种格式桥接，其[注释同步逻辑](https://assets.mooncakes.io/assets/ppyj663/moonbit-robot-vision-formats%400.3.1/annotation_sync.mbt.html) 可逐个锚点查最近帧。PairScope 聚焦跨格式的全局独占分配，支持反查达到指定数量的最小容差、解释缺失原因和独立验证最大数量。两者可串联使用。

原创实现，采用 [MIT](LICENSE)。AI 编程工具参与方案设计、实现、测试、界面与文档。参考范围、外部数据和编译产物许可见 [来源说明](docs/sources.md)。

