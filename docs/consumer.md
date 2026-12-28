# 下游接入示例 · 只导出所有最优解都包含的帧对

假设一个 RGB-D 数据集要把彩色图和深度图写成关联表。时间接近的两张深度图可能同样合适。为了避免把任意一种选择当作真值，下游程序只自动保留各个最优解都一致的帧对，其余位置交给人工回看。

## 在独立模块中运行

在项目根目录使用已安装的 MoonBit 工具链和 Python 3 执行以下命令。

```sh
moon package --frozen
python3 qa/consumer.py
```

Windows 上可用 `python qa/consumer.py`。脚本只使用 Python 标准库。每次修改库后先重新打包，让这项检查针对最新的归档内容。

[消费端源码及复核脚本](../qa/consumer.py) 将对应版本的本地 ZIP 解压至临时目录，在旁边建立独立模块 `example/rgbd_join`。消费端在 `moon.mod` 中声明版本依赖，在 `moon.pkg` 中导入 `"Creamy-Cakey/pairscope" @sync`。随后在临时目录执行以下两步。

```sh
moon work init pairscope consumer
moon run --frozen --deny-warn --target wasm-gc consumer
```

脚本逐行核对输出，退出时清理临时工作区。检查覆盖本地归档、跨模块导入和公开 API 的实际调用。它没有向 Mooncakes 发布包，也没有测试从注册表下载安装。

## 如何处理等优配对

合成样例使用同一个纳秒纪元。下表展示相对于起点的毫秒值。使用 `streams.align(1000000L, -2000000L)` 将深度轨校正 −2 ms，并允许 1 ms 的残差。

| 文件编号 | 彩色帧时间 | 深度帧时间 | 深度校正后 |
|---|---:|---:|---:|
| 0 | 0 | 2 | 0 |
| 1 | 10 | 11 | 9 |
| 2 | 20 | 13 | 11 |
| 3 | 30 | 23 | 21 |

输出中的 `rank` 从 1 开始，表示保序结果中的位置。文件编号来自 `pair.a` 和 `pair.b`，两个数组下标都从 0 开始。

```csv
action,rank,rgb,depth,delta_ns,choices
keep,1,c0.png,d0.png,0,1
review,2,,,,2
keep,3,c2.png,d3.png,1000000,1
```

第二对中，10 ms 的彩色帧可以配 9 ms 或 11 ms 的深度帧。两种解都能保留三对，总绝对偏差都为 2 ms。程序用 `result.stability.choices[rank]` 判断这个位置有几种等优配对。若大于 1，就让文件名与残差留空，避免误写某一种选择。30 ms 的彩色帧没有候选，因此不会出现在关联表中。

这里的“必选”以给定时间戳、偏移、容差和优化目标为前提。实际采集时，时钟偏移和传感器曝光时刻仍需独立校验。
