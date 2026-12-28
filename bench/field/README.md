# 同一帧能给两条轨迹记录打分吗？

给每条 SLAM 位姿找最近的动作捕捉记录时，前后两条位姿有时会指向同一行。如果评测要求每条参考记录最多使用一次，直接数命中会高估有效样本，简单去重又可能低估。**在 fr2_desk 的 ±50 ms 窗口下，最近邻命中 2,295 行，去重剩 2,251 行，重新分配能保留 2,281 对。**

## 两组分别记录的轨迹

取自 [Michael Grupp 的 evo 测试目录](https://github.com/MichaelGrupp/evo/tree/d50976ebc62cbcc8c962b1137ac02fb7e903b914/test/data)，对应 [TUM RGB-D Benchmark](https://cvg.cit.tum.de/data/datasets/rgbd-dataset/download) 的两个序列。下表链接指向所用版本的原件，四个文件合计约 2 MB。

| 序列 | A · 估计轨迹 | B · 参考轨迹 |
| --- | --- | --- |
| fr1_xyz | [RGB-D SLAM，788 行](https://raw.githubusercontent.com/MichaelGrupp/evo/d50976ebc62cbcc8c962b1137ac02fb7e903b914/test/data/freiburg1_xyz-rgbdslam.txt) | [3,000 行](https://raw.githubusercontent.com/MichaelGrupp/evo/d50976ebc62cbcc8c962b1137ac02fb7e903b914/test/data/freiburg1_xyz-groundtruth.txt) |
| fr2_desk | [ORB，2,893 行](https://raw.githubusercontent.com/MichaelGrupp/evo/d50976ebc62cbcc8c962b1137ac02fb7e903b914/test/data/fr2_desk_ORB.txt) | [20,957 行](https://raw.githubusercontent.com/MichaelGrupp/evo/d50976ebc62cbcc8c962b1137ac02fb7e903b914/test/data/fr2_desk_groundtruth.txt) |

两边单独读取首列十进制秒，跳过注释，保留全部数据行、相同时间戳和采样间断。假设每组已经处于可比较的时基，零偏移，无插值，无人为删帧。A 是算法输出，不能当作相机原始帧全集。这里考察时间匹配，不评价空间定位精度，也不把缺口归因于任何设备。原件归原发布方，仓库只收录脚本与汇总。

## 找到 fr1_xyz 中少掉的那一对

看 ±50 ms 下的四行。编号从 1 开始，按提取的 CSV 计数。回到原始文本时 A 加 1、B 加 3，跳过文件头。括号里是 B 减 A 的毫秒数。

| A 行 | 逐行最近邻选 B | 误差优先贪心选 B | 保序一对一选 B |
| ---: | ---: | ---: | ---: |
| 193 | 1018 (+0.537) | 1018 (+0.537) | 1017 (−9.463) |
| 194 | 1018 (−31.834) | 1017 (−41.834) | 1018 (−31.834) |
| 195 | 1019 (+42.260) | 无 | 1019 (+42.260) |
| 196 | 1019 (+10.684) | 1019 (+10.684) | 1020 (+20.684) |

B1018 与 B1019 相隔 110.1 ms。A195 只有 B1019 在窗口内。贪心先把它给更近的 A196，这样就漏掉了 A195。改把 A196 分给 B1020，时差增加 10 ms，A195 就能留下。前两行还展示了贪心可能打乱顺序。**把窗口收紧至 42.260 ms 仍能保留全部 788 对，再少 1 ns 就只剩 787 对。** 若业务上无法接受 42.260 ms 的时差，应保留更窄的窗口。

## 同一闭区间下的结果

[pandas.merge_asof](https://pandas.pydata.org/docs/reference/api/pandas.merge_asof.html) 采用 nearest 方向，允许精确命中和复用。不同 B 按原始行号计数。贪心按绝对时差、A 行号、B 行号排序，两侧都空闲才接受。PairScope 的最优策略严格保序，先最大化对数，再最小化绝对时差之和。

| 序列 | 容差 ms | pandas 命中 | 不同 B | 贪心对数 | 最优对数 |
| --- | ---: | ---: | ---: | ---: | ---: |
| fr1_xyz | 1 | 155 | 155 | 155 | 155 |
| | 2 | 319 | 319 | 319 | 319 |
| | 5 | 783 | 783 | 783 | 783 |
| | 10 | 785 | 785 | 785 | 785 |
| | 20 | 786 | 786 | 786 | 786 |
| | 30 | 786 | 786 | 786 | 786 |
| | 50 | 788 | 786 | 787 | 788 |
| | 100 | 788 | 786 | 788 | 788 |
| fr2_desk | 1 | 1,204 | 1,204 | 1,204 | 1,204 |
| | 2 | 2,052 | 2,052 | 2,052 | 2,052 |
| | 5 | 2,107 | 2,107 | 2,107 | 2,107 |
| | 10 | 2,174 | 2,174 | 2,174 | 2,174 |
| | 20 | 2,225 | 2,223 | 2,223 | 2,223 |
| | 30 | 2,259 | 2,246 | 2,247 | 2,249 |
| | 50 | 2,295 | 2,251 | 2,275 | 2,281 |
| | 100 | 2,347 | 2,252 | 2,296 | 2,306 |

两组在 10 ms 内的四档窗口对数都相同。fr2_desk 在 50 ms 下比贪心多 6 对，绝对时差总和也从 4,702.727 ms 升至 5,040.330 ms。若比较相同数量，fr1_xyz 在 100 ms 下都保留 788 对，最优的总时差比贪心少 1.074 ms。不同任务的复用规则和误差预算各异，这两组观察不能外推成通用胜率。

## 复现与独立核验

从仓库根目录执行。测试环境为 Node.js 24.13、Python 3.12、pandas 3.0.1 和 SciPy 1.17.1。后两项仅供这组外部实验使用。

仓库维护者也可以在 GitHub Actions 手动运行 PairScope checks 并勾选 `field`。日常推送不请求外部轨迹服务，以免把外部数据站点的可用性变成构建条件。

```sh
node tools/build.mjs
python -m pip install pandas==3.0.1 scipy==1.17.1
python -B bench/field/check.py ../field-data --download
```

下载只写入指定的仓库外目录，校验 SHA-256 后生成同名时间戳 CSV。也可以按上表手动放入四份原始 txt，无需改名或调整换行，再省略 `--download` 离线运行。默认对比 [results.json](results.json)，差异会让程序报错退出。追加 `--json` 可输出本次实测汇总，含三种策略的绝对时差总和（ns）、保留对数的最小容差和再降 1 ns 时的对数。要查看逐行结果，可用离线工作台导入两份 CSV 并选秒，或运行

```sh
node bin/pairscope.mjs ../field-data/freiburg1_xyz-rgbdslam.csv ../field-data/freiburg1_xyz-groundtruth.csv --unit s --tolerance 50 --format csv
```

脚本独立用十进制解析原始秒数并以整数纳秒计算。用 pandas 实际输出与 PairScope 最近邻逐对核对，二者在这批样本上行号一致，重复键的平局规则未必普遍一致。脚本还单独检查了上文四行的分配、A195 的唯一候选，并把每份原始输出交给相应的独立核验器。另用二分查找枚举每行候选、复算贪心，并做两项图匹配验证。

1. [SciPy 稀疏指派](https://docs.scipy.org/doc/scipy/reference/generated/scipy.sparse.csgraph.min_weight_full_bipartite_matching.html)使用完整候选集。每条实边权重为绝对时差加 1，各行的专用空配列代价为 A 行数乘以（容差加 1）再加 1。少一次空配的收益超过全部实边代价，故先最大化配对数，再最小化总时差。这个参照放宽了顺序限制，若 PairScope 的有序解达到同样的数量与代价，就验证了这两项目标。多解时只比较目标值，同时核对备用解的边界、顺序和代价。
2. [SciPy 最大二分图匹配](https://docs.scipy.org/doc/scipy/reference/generated/scipy.sparse.csgraph.maximum_bipartite_matching.html)分别检验最小容差及小 1 ns 的数量。两边按时间排序，交叉的两条边交换右端点后仍在同一容差内，最大对数可由保序匹配达到。

**另做两次容量测试。** 刻意放宽 fr2_desk 容差以触发明细上限，这两个数值不作为定位评测建议。410 ms 下 `--exact` 将 503,480 个候选裁到 499,212 个，得到 2,365 对，绝对时差总和 43,465,196,000 ns，与未裁剪的 SciPy 指派一致。500 ms 下 `--auto-summary` 对 613,757 个候选给出 2,380 对。收紧至 495.788 ms 仍有 608,611 个候选，再少 1 ns 会降至 2,379 对。
