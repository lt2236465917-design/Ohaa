# Ohaa 本地 ASR 候选模型与量化版本

适用设备为 Apple M3 Max、36 GB 统一内存。当前基线为 Qwen3-ASR 0.6B Q8_0，使用 transcribe.cpp 和 Metal。下表按测试优先级排列，文件大小为约数，不能直接当作运行内存。候选版本在这台 Mac 上的兼容性、速度和准确率仍需实测。

## 首轮 · 7 组，含现用基线

| 编号 | 模型 | GGUF 量化 | 文件大小 | 主要验证问题 |
|---|---|---|---:|---|
| A | [Qwen3-ASR 0.6B][q06] | Q8_0 | 850 MB | 复用现有模型，给其他组提供同批录音的对照 |
| B | [Qwen3-ASR 1.7B][q17] | Q8_0 | 2.19 GB | 同量化下扩大模型，观察中英混说和专名识别能提升多少 |
| C | [Qwen3-ASR 1.7B][q17] | Q6_K | 1.69 GB | 对照 B，检查减小体积后准确率和延迟的变化 |
| D | [Qwen3-ASR 1.7B][q17] | Q5_K_M | 1.52 GB | 继续降低体积，重点看英文短语和型号有无退化 |
| E | [Maxkuo/Qwen3-ASR-0.6B-zh-TW][tw06] | Q8_0 | 850 MB | 对照 A，检查微调后的中英切换与繁体字输出 |
| F | [Maxkuo/Qwen3-ASR-1.7B-zh-TW][tw17] | Q8_0 | 2.19 GB | 对照 B，检查专名收益与普通话识别是否退化 |
| G | [Fun-ASR-Nano-2512][fun] | Q8_0 | 891 MB | 和 A 比较相近体积下的中文、混说和热词表现 |

已有 A 时，B 至 G 合计约 9.33 GB，未计下载缓存和运行依赖。时间有限可先跑 A、B、C，分别判断扩大模型和降低量化精度的收益。

## 第二轮 · 6 组备选

| 编号 | 模型 | GGUF 量化 | 文件大小 | 适合追加测试的情况 |
|---|---|---|---:|---|
| H | [Qwen3-ASR 1.7B][q17] | Q4_K_M | 1.32 GB | D 的准确率仍可接受，想进一步压缩体积 |
| I | [Maxkuo/Qwen3-ASR-1.7B-zh-TW][tw17] | Q5_K_M | 1.52 GB | F 的中英混说有优势，想与 D 同量化比较 |
| J | [Maxkuo/Qwen3-ASR-0.6B-zh-TW][tw06] | Q6_K | 690 MB | E 有优势，想验证轻量版本 |
| K | [Qwen3-ASR 0.6B][q06] | Q6_K | 690 MB | 与 A、J 对照，评估低内存设备的取舍 |
| L | [Fun-ASR-Nano-2512][fun] | Q6_K | 691 MB | G 表现好，想与 K 做相近体积比较 |
| M | SenseVoiceSmall | Q8_0 | 253 MB | 作为小体积对照，测短句延迟和英文专名损失 |

另保留两条扩展调研线索。FireRedASR2-AED 可关注 INT8 版本，[TEA-ASR-1.1-mini](https://huggingface.co/JacobLinCool/TEA-ASR-1.1-mini) 可用来参考中英混说评测。后者的本机量化版本待核实，两者均未计入上述 13 组。

## 建议测试方法

1. 复用同一批真实录音和人工核对的答案，按[项目听写评测说明](evaluation.md)处理不确定样本。全程关闭屏幕参考和后续文字整理，单独保存 ASR 原文。
2. 先关闭个人词典，再用同一份模拟词典复测。保留 Ohaa、排除 Orca，检查未收录词是否被替换。分别记录 Orca、Ohaa、两词同句以及 Antigravity、agent harness 等有明确原声依据的样本。模型不支持热词时单列说明。
3. 单列中文、中英混说、专名和数字型号。对 zh-TW 版本同时报告原始简繁输出和统一简繁后的错误率，避免把字形差异算成听错。
4. 固定设备、音频预处理和可比的解码参数，记录推理后端。冷启动单列，预热后记录停止录音到 ASR 出字的 P50、P95、峰值内存、空输出和失败次数。

建议权重仅供本次选型参考，项目现行评测规则见[评测文档](evaluation.md)。中文字符错误率 CER 占 25%，中英混合错误率 MER 占 25%，术语准确率占 20%，速度占 15%，资源占用占 10%，稳定性占 5%。各项先展示原始指标，统一评分尺度后再加权。

[q06]: https://github.com/handy-computer/transcribe.cpp/blob/main/docs/models/qwen3-asr-0.6b.md
[q17]: https://github.com/handy-computer/transcribe.cpp/blob/main/docs/models/qwen3-asr-1.7b.md
[tw06]: https://huggingface.co/Maxkuo/Qwen3-ASR-0.6B-zh-TW-GGUF
[tw17]: https://huggingface.co/Maxkuo/Qwen3-ASR-1.7B-zh-TW-GGUF
[fun]: https://github.com/handy-computer/transcribe.cpp/blob/main/docs/models/fun-asr-nano-2512.md
