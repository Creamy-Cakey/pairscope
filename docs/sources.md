# 来源与分工

PairScope 的时间解析、候选生成、匹配、反向容量查询、覆盖证书、CLI、界面、测试及合成样例均为本项目编写。项目使用 AI 编程助手进行选题比较、算法设计、代码生成、文档整理、回归检查和问题修正。具体证据以源代码、Git 历史和可复现的测试为准。未使用私有设备日志。

| 外部项目 | 许可及使用范围 |
|---|---|
| [MoonBit Core](https://github.com/moonbitlang/core) | 标准库随工具链提供。生成的 JS 和单文件演示包含编译后的标准库代码。保留 [许可原文](../licenses/MoonBit-Core-LICENSE) 和 [NOTICE](../licenses/MoonBit-Core-NOTICE)。项目自身代码采用 MIT。 |
| [moonbit-robot-vision-formats 0.3.1](https://mooncakes.io/docs/ppyj663/moonbit-robot-vision-formats) | Apache-2.0。仅用作生态调研和独立最近邻行为对照，未移植、链接或复制其实现。 |
| [pandas.merge_asof](https://pandas.pydata.org/docs/reference/api/pandas.merge_asof.html) | BSD-3-Clause。仅在可选的轨迹基准中调用 nearest 模式，逐行核对命中结果。 |
| [SciPy](https://github.com/scipy/scipy) | BSD-3-Clause。可选基准分别用稀疏指派和二分图最大匹配复算目标值及窗口边界。MoonBit 引擎、CLI 与网页均不依赖 Python。 |
| [evo 测试目录](https://github.com/MichaelGrupp/evo/tree/d50976ebc62cbcc8c962b1137ac02fb7e903b914/test/data) | evo 项目采用 GPL-3.0，样本来自 TUM RGB-D 场景的估计与参考轨迹，原件权利归各自发布方。只比较四份文件的时间列，不调用 evo，不复制外部源码或分发原数据。[复现指南](../bench/field/README.md)列出来源、固定修订与适用范围。 |
| [ORB-SLAM2](https://github.com/raulmur/ORB_SLAM2) | 项目按 GPLv3 发布。仅使用外部关联表中的两列时间戳做复核。仓库不含源码、图片或原表，复现者自行从原地址获取。固定修订和文件摘要见 [实验说明](../bench/README.md)。 |
| [MoonBit 工具链](https://www.moonbitlang.com/download) 和 [setup-moonbit](https://github.com/moonbit-community/setup-moonbit) | 使用官方工程模板采用的 CI 安装步骤。工具链与安装器均不随仓库分发。 |

SVG 图标和时间轴直接由代码绘制。截图使用项目自带的合成示例，未加载网络图片或在线字体。引擎的匹配规则由本项目独立定义，尤其应注意窗口包含两端，且平局使用稳定的行次序。

