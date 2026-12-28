# 来源与分工

PairScope 的时间解析、候选生成、匹配、反向容量查询、覆盖证书、CLI、界面、测试及合成样例均为本项目编写。项目使用 AI 编程助手进行选题比较、算法设计、代码生成、文档整理、回归检查和问题修正。具体证据以源代码、Git 历史和可复现的测试为准。未使用私有设备日志。

| 外部项目 | 许可及使用范围 |
|---|---|
| [MoonBit Core](https://github.com/moonbitlang/core) | 标准库随工具链提供。生成的 JS 和单文件演示包含编译后的标准库代码。保留 [许可原文](../licenses/MoonBit-Core-LICENSE) 和 [NOTICE](../licenses/MoonBit-Core-NOTICE)。项目自身代码采用 MIT。 |
| [moonbit-robot-vision-formats 0.3.1](https://mooncakes.io/docs/ppyj663/moonbit-robot-vision-formats) | Apache-2.0。[独立客户端](../integrations/moonbit/README.md)在临时目录中链接该库并核验读写结果。仓库和离线包均未收录该库，引擎无此依赖。 |
| [Zenodo 11283627](https://doi.org/10.5281/zenodo.11283627) | Utku Unal，2024，v3。GADA.BH 的三条 P 波到时换算为相对毫秒，见[来源与处理](../bench/events/README.md)。网页、离线包和样本 CSV 中的摘录保留 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 署名，不适用项目代码的 MIT 许可。 |
| [TCPD](https://github.com/alan-turing-institute/TCPD) | MIT。独立读取固定版本的人类标注，分发[汇总和复核程序](../bench/changes/README.md)。网页中的变化点示例为合成数据。 |
| [挥杆检测评测需求](https://github.com/mccurrymitchell3/garmin-driving-range-lite/issues/5) | 参考公开讨论所述的评测问题。独立编写合成测试，无设备数据、上游源码或合作关系。 |
| [pandas.merge_asof](https://pandas.pydata.org/docs/reference/api/pandas.merge_asof.html) | BSD-3-Clause。仅在可选的轨迹基准中调用 nearest 模式，逐行核对命中结果。 |
| [SciPy](https://github.com/scipy/scipy) | BSD-3-Clause。可选基准分别用稀疏指派和二分图最大匹配复算目标值及窗口边界。MoonBit 引擎、CLI 与网页均不依赖 Python。 |
| [evo 测试目录](https://github.com/MichaelGrupp/evo/tree/d50976ebc62cbcc8c962b1137ac02fb7e903b914/test/data) | evo 项目采用 GPL-3.0，样本来自 TUM RGB-D 场景的估计与参考轨迹，原件权利归各自发布方。只比较四份文件的时间列，不调用 evo，不复制外部源码或分发原数据。[复现指南](../bench/field/README.md)列出来源、固定修订与适用范围。 |
| [ORB-SLAM2](https://github.com/raulmur/ORB_SLAM2) | 项目按 GPLv3 发布。仅使用外部关联表中的两列时间戳做复核。仓库不含源码、图片或原表，复现者自行从原地址获取。固定修订和文件摘要见 [实验说明](../bench/README.md)。 |
| [MoonBit 工具链](https://www.moonbitlang.com/download) 和 [setup-moonbit](https://github.com/moonbit-community/setup-moonbit) | 使用官方工程模板采用的 CI 安装步骤。工具链与安装器均不随仓库分发。 |

SVG 图标和时间轴直接由代码绘制。截图使用项目自带的合成示例，未加载网络图片或在线字体。复核页的六微秒案例仅用两个相对时间差重现 fr1_xyz 中的近似平局。[TUM 示例](../integrations/tum/README.md)从用户指定的本地文件保留整行位姿，仓库不随附这些原始轨迹。引擎的匹配规则由本项目独立定义，尤其应注意窗口包含两端，且平局使用稳定的行次序。

逐对禁用和最有利情形的已有研究、项目特定的递推与保守边界见[方法说明](margins.md)。测试设计参考 [floating](https://github.com/Luna-Flow/floating/blob/main/justfile) 将随机差分、重放和反例缩小结合的做法。未复制其实现。

