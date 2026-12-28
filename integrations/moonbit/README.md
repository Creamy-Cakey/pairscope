# 从图像索引和深度元数据导出一对一关联表

彩色图像和深度记录都带有 ROS 风格的 `sec,nsec` 两列时间。需要把它们组成独立样本时，同一条深度记录只能用一次。如果有多套同样好的配法，这个示例只自动导出所有最优方案都保留的行。

[MoonBit 客户端](join.mbt) 同时使用两个包。[ppyj663/moonbit-robot-vision-formats 0.3.1](https://mooncakes.io/docs/ppyj663/moonbit-robot-vision-formats) 读取两种 CSV、执行原生 `synchronize` 作对照、写出筛选后的两份表并重读核验。PairScope 用原始整数纳秒运行 `Series::align`，判断哪些对必选。两库通过内存中的类型和行索引交换数据，Python 负责构建、文件和自检。

**这是 PairScope 维护侧的兼容性实验。** 样例为合成数据，没有上游采用或认可的含义。

## 快速复现

在 PairScope 仓库根目录运行。需要 MoonBit 工具链、Node.js 20+ 和 Python 3.10+。本地测试使用 moon 0.1.20261218、Node.js 24.13、Python 3.12。0.3.1 视觉库在此工具链上会提示旧语法弃用，编译和联调通过。

```sh
moon package --frozen
python integrations/moonbit/run.py --download --out ../rgbd-pairs
```

`moon package` 只在本地打包。脚本读取当前版本的本地归档，在临时工作区内编译两个库和一个独立客户端，退出后清理临时目录。`--download` 仅下载视觉库的指定版本，处理用户数据时不上传 CSV。也可预先取得下方 ZIP，将 `--download` 换成 `--vision ../vision.zip`，离线复现。省略 `--out` 只运行检查。有输出时必须指定一个新目录。

## 读懂内置用例

[图像索引](images.csv)和[深度元数据](depth.csv)均从 1,700,000,000 秒起算，容差为 ±4 ms，含边界。下表使用相对毫秒。

| 图像时刻 | 视觉库逐帧最近邻 | PairScope 保序分配 | 导出 |
|---:|---:|---|---|
| 0 | 3 | 3 | 保留 |
| 4 | 3 | 7 | 保留 |
| 20 | 19 | 19 或 21 | 待复核 |
| 40 | 44 | 44 | 保留 |
| 60 | 无 | 无 | 无匹配 |

视觉库命中四次，使用三条不同深度记录。若业务允许复用，这个默认策略可以直接使用。PairScope 要求严格保序和独占，可配四对。第二张图多付出 2 ms 时差，避免占用第一张图唯一能选的记录。第三处的两种配法等优，自动导出时留给人工判定。脚本还验证了收紧 1 ns 后最多只剩三对、零容差时没有配对、重复深度时间戳时拒绝比较。

- `images.csv` 和 `depth.csv` 只包含三对必选记录。**输出的第 i 条图像直接配第 i 条深度元数据。** 不应对这两份表再次运行独立最近邻。即使删除了歧义行，重配仍会让前两张图共用 3 ms 的记录。
- `report.json` 保存逐帧对照及保序首选方案。每个 `rank` 从 1 开始，`image_index` 与 `depth_index` 是输入数据行的零基下标，不计表头。`delta_ns` 是深度时间减图像时间。`keep=false` 时下标仅展示一种可能，`choices` 是该名次在所有等优解中可取的配对数。
- 重读时核对图像路径、帧名、两个时间字段，以及深度图的尺寸、编码、单位和取值范围。这里验证元数据，未加载任何图片或验证物理同步。

## 换成自己的两份小表

```sh
python integrations/moonbit/run.py --vision ../vision.zip --images ../camera.csv --depth ../depth.csv --tolerance-ns 4000000 --out ../joined
```

先按设备和采集时段分组，保证两边时基一致并已校正偏移。沿用样例表头，使用 UTF-8 的简单逗号分隔字段，路径中不要含逗号或引号。时间非降序，秒数取 0 至 2,147,483,647，纳秒字段小于十亿。深度时间戳必须唯一，因为第三方对照按时间戳统计使用情况。PairScope 库本身支持同时间不同行。此示例为限制对照开销，每份文件至多 2,000 行数据、1 MiB，容差为 0 至 2,147,483,647 ns。裁剪后候选仍超过 50 万条时返回错误。

## 版本和许可

上游[代码仓库](https://github.com/ppyj663/moonbit-robot-vision-formats)与[官方发布包](https://download.mooncakes.io/user/ppyj663/moonbit-robot-vision-formats/0.3.1.zip)采用 Apache-2.0。脚本检查下载包 SHA-256 为 `86b6271b704cff42ed3acebeae158d9b2e5149e23931931e7fcff8cbd65f1c2a`。仓库只提供本项目的 MIT 客户端、脚本与合成样本，上游源码及联合构建产物不随仓库分发。
