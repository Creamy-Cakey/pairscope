# 一个 P 波标注，两次检测能得几分？

2020 年 5 月 14 日，GADA.BH 台站通道的一次人工标注时刻是 02:18:01.130。公开的 PhaseNet 结果表里有两条 P 波检测，分别晚了 899 和 1,709 毫秒。把容差故意放宽到 ±2 秒，两个时间都在窗口内，只有一条能计入命中。

## 直接试三行数据

从仓库根目录运行。第一步需要 MoonBit 工具链和 Node.js。已构建 `web/engine.js` 时可跳过。

```sh
node tools/build.mjs
node bin/events.mjs bench/events/sample/reference.csv bench/events/sample/detections.csv --unit ms --tolerance 2000 --format text
python3 -B bench/events/check.py
```

[A · 人工标注](sample/reference.csv) 第 5 行对应原表第 15 行。[B · 算法检测](sample/detections.csv) 第 5、6 行对应原表第 31、32 行。两份摘录减去同一时刻，单位均为毫秒。设为 2,000 ms 时，选择 899 ms 的那一条，总计一次命中、一次窗口内竞争、零次漏检。换成 500 ms 后，两次检测都落在窗口外，人工标注未命中。

## 把台站混在一起会发生什么

完整样本含 13 个事件目录，50 种台站与通道组合，130 条手工标记的 P 波到时。PhaseNet 表保留全部 153 条 P 波检测，排除 137 条 S 波检测。

- **错误对照**　忽略台站身份，将所有时间混成两列。在 ±500 ms 下算出 98 对，回查原始记录时，所选方案中有 30 对跨了台站或通道。
- **逐通道评分**　每种台站与通道组合独立计算，得到 91 对。再用目录里的事件标识检查，每一对都来自相同事件。标识仅用于核对，求解器只收到时间列。
- **检查阈值取舍**　仍用 500 ms，只保留 PhaseNet 得分至少为 0.5 的检测。精确率从 59.5% 升到 82.5%，召回率从 70.0% 降到 61.5%。有 8 个通道因此完全没有检测，评分中仍保留这些通道的人工标注。

## 复现七组结果

需要 Python 3.10 或更新版本，仅用标准库。首次下载三份 CSV 共约 75 KB，先校验 SHA-256，再写入仓库外的缓存。离线重跑可省略 `--download`。Windows 可用 `python` 替代 `python3`。

```sh
python3 -B bench/events/check.py ../events-data --download
python3 -B bench/events/check.py ../events-data --json
```

| 检测表 | 容差 ms | 检测数 | 命中 TP | 未配检测 FP | 漏检 FN | 精确率 | 召回率 | F1 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| AR | 100 | 130 | 28 | 102 | 102 | 0.2154 | 0.2154 | 0.2154 |
| AR | 500 | 130 | 71 | 59 | 59 | 0.5462 | 0.5462 | 0.5462 |
| AR | 2,000 | 130 | 85 | 45 | 45 | 0.6538 | 0.6538 | 0.6538 |
| PhaseNet | 100 | 153 | 37 | 116 | 93 | 0.2418 | 0.2846 | 0.2615 |
| PhaseNet | 500 | 153 | 91 | 62 | 39 | 0.5948 | 0.7000 | 0.6431 |
| PhaseNet | 2,000 | 153 | 106 | 47 | 24 | 0.6928 | 0.8154 | 0.7491 |
| PhaseNet 得分 ≥ 0.5 | 500 | 97 | 80 | 17 | 50 | 0.8247 | 0.6154 | 0.7048 |

[脚本](check.py)按相同日历将源时间转换为整数纳秒，按台站和通道分组、排序，零偏移，容差包含两端。通过 `node bin/events.mjs --batch` 提交每组独立输入。先累加计数，再计算总体精确率、召回率和 F1。默认和[结果快照](results.json)比较，`--json` 可查看实际输出。

独立复算利用这批记录的特殊结构。每个事件目录的每个台站通道只有一条人工 P 波标注。脚本检查同一通道内任意一次检测在所选窗口中至多接近一条标注，并核对事件目录。对每条标注直接选出同事件中绝对时差最小的合格检测，检查全部命中行、带符号时差、未配行、竞争行、必选数量和分数。2,000 ms 下有 108 条 PhaseNet 检测落入窗口，其中两条争用已有标注，独占计分后只剩 106 对。

三个窗口用于敏感性分析，尤其是 2,000 ms 用来展示竞争。这里没有训练模型或重新运行拾取器。FP 只表示给定样本和计分规则下没有配上的检测，不能据此判定物理信号不存在。此实验不评价完整数据集上的拾取能力，也不代表数据发布者使用或推荐了 PairScope。

## 数据与许可

Utku Unal，2024，*Detection of P and S Wave Phases by Machine Learning using Nortwestern Türkiye Local Seismic Network Data*，v3，[Zenodo 11283627](https://doi.org/10.5281/zenodo.11283627)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。

[人工标注](https://zenodo.org/records/11283627/files/hand_P_picks_sample.csv?download=1) · [AR 拾取](https://zenodo.org/records/11283627/files/arpick_P_picks_sample.csv?download=1) · [PhaseNet 拾取](https://zenodo.org/records/11283627/files/phasenet_picks_sample.csv?download=1)

`sample/` 中的两份派生 CSV 仅摘取上述一次事件的三条时间，转换为相对毫秒，另附原始行号。这些摘录按 CC BY 4.0 署名提供，仓库根目录的 MIT 许可不适用于这些数据。
