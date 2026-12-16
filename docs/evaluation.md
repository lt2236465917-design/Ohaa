# Ohaa 听写评测

本机评测覆盖录音重放、逐次术语校对、真实使用抽样、交付证据、个人纠错实验和固定回归。在仓库根目录用 Node 22.13+ 运行。评测工具不会请求云端、修改 App 配置或写入历史库。

## 从已有评测集开始

默认目录为 `.ohaa-eval/v1/`。已经存在 `dataset.json` 时直接使用这批样本。用浏览器打开其中的 `review.html`，保留同级的 audio 文件夹。继续使用同一浏览器和同一页面路径可以保留已有进度。

1. 先听原声，按实际说出的内容填标准答案。保留有意义的重复、否定和英文词。各版本结果默认收起，切换录音后会重新收起。不确定的样本先跳过。
2. 只有确实没有需要输入的内容才勾选无内容。听不清、截断或无法判断的录音不要标成静音。可以修正初筛分组。
3. 对有明确拼写的专名，在答案中逐处选词并添加，选择目标词或保护词，并标记本句术语是否标全。旧版重点术语字段继续供原规则使用。点「确认并留在本条」后可查看各版输出和裁决。
4. 未确认的文字、术语和当前录音会自动保存到当前浏览器。导出的 JSON 只包含已确认答案。可从页面顶部导入同一评测集的备份，现有草稿会保留。请保护好导出的文件。

当前 v1 工作台默认安排 23 条需要人工核对的录音，003、009、010、016、025 排在最前。可以切换到全部录音。重新生成这版工作台时使用：

```sh
npm run eval -- review baseline plan-retry-4 --reference no-vocab --first 003,009,010,016,025
```

命令按编号排列指定样本，其后加入同阶段的文本差异、空白及失败样本。历史快照仅供展开查看。省略运行名称时生成只带历史快照的页面。

工作台使用 `preview-audio/` 中从原始录音本地生成的 WAV。WAV 保留源采样率和电平，评测和原始 WebM 保持原样。macOS 上可开启系统播放版，点页内「播放录音」直接听。切换样本或关闭该页会停止播放：

```sh
npm run eval -- workbench baseline plan-retry-4 --reference no-vocab --first 003,009,010,016,025
```

打开命令输出的本机地址。进度写入评测目录的 `workbench-progress.json`，重启后仍能恢复。首次启动如需承接旧浏览器草稿，可加 `--restore 路径` 导入已备份的进度。运行期间保留命令进程。所有播放和存储都在本机，原始文件与答题导出格式沿用。

已有的两组结果可用同一批人工答案反复评分，不必重跑模型。下面假设答案在下载目录。

```sh
npm run eval -- report baseline --labels ~/Downloads/ohaa-answers.json
npm run eval -- compare baseline no-vocab --labels ~/Downloads/ohaa-answers.json
```

未标注也可省略 --labels 查看空白、耗时、失败和差异样本。打开命令打印的 HTML 看明细，同名 JSON 可供自动化读取。带答案的报告名含答案摘要，便于保留不同批次。

## 迭代前后怎样验证

- 固定录音、参考答案、词典和设备。在修改前运行 baseline，修改后换一个运行名。已有 baseline 时跳过第一条。每次运行都拒绝覆盖同名原始结果。
- 一次只改一个因素。使用 --no-vocab 可对照空词典，--model 可选择已安装的模型 ID。运行使用 CPU 和 4 线程，记录版本、后端、词典摘要和时间。对未提交的改动请在运行名或开发记录中注明。
- 先看失败与逐条退步，再看中英混说、短句和术语，最后看整体和时延。持续用这批样本调参后，另建未参与调参的留出集检查泛化。

```sh
npm run eval -- run baseline
npm run eval -- run candidate
npm run eval -- compare baseline candidate --labels ~/Downloads/ohaa-answers.json --gate
```

严格检查是可选项。退出码 1 表示输入错误、答案不全或重放出错。对比时退出码 2 表示候选运行失败，或发现原本正确的句子变错、新增有声空白、字符编辑数增加、新漏术语等逐条退步。退出码 0 仅说明通过这些检查，不能证明整体显著提升。时延不参与拦截。常规单元测试用合成样本运行，不要求 CI 持有个人录音。

## 指标与限制

| 指标 | 计算方式 |
| --- | --- |
| 空白输出、失败 | 全部样本分别计数。失败不会重复记为空白 |
| 字符错误率 | 有内容样本的字符增删改总数除以参考字符总数。失败按空串计算。可能超过 100% |
| 整句匹配率 | 全部已确认样本中，规范化后各词相同且运行成功的比例。无内容样本须输出空白 |
| 术语召回率 | 每条人工指定的不同术语各算一次，按连续完整词匹配。不会用 Code 命中 Codex |
| 有声漏识别率 | 已确认有内容的样本中，成功运行但输出空白的比例 |
| 无内容误输出率 | 确认无内容的样本中，成功运行却输出非空文字的比例 |
| P50、P95 | 成功样本耗时的第 50 和 95 百分位。重放含 WebM 解码和本机转写，不含模型加载、云端整理与粘贴 |

文本按 NFKC 规范化，忽略大小写和标点。字符错误率忽略空格，整句和术语保留英文单词边界。格式、大小写和 C++ 等符号敏感的专名需另行复核。分母为空时不出分。分层样本有意多选异常记录，不能据此推算真实用户的日常出错率。

## 新建评测集与导入其他流程

```sh
npm run eval -- init --dir .ohaa-eval/v2
npm run eval -- run baseline --dir .ohaa-eval/v2
npm run eval -- review --dir .ohaa-eval/v2
```

每条命令都应使用同一目录。init 只读访问 ~/.ohaa，可用 --home 指定其他 Ohaa 数据根目录。选取最近的原始听写，限制 45 秒，按内容哈希去重、检查解码，最多 100 条。依次抽异常、英文、长句、中英混说、短句和中文，余量按可用记录补足。仅复制录音、初筛信息、历史输出和词典。评测副本独立于 App 的历史清理，保留在被 Git 忽略的 .ohaa-eval 下。不要提交或分享私人数据。更换样本时新建目录，避免混用版本。

自动重放仅覆盖本机转写。要测完整润色链路，可将两版现成输出分别导入，然后用针对最终成品的参考答案比较。history 仅是历史快照，不能和干净的模型运行混比。

```sh
npm run eval -- import old-final /path/to/old.json
npm run eval -- import new-final /path/to/new.json
npm run eval -- compare old-final new-final --labels /path/to/final-answers.json
```

导入格式示意如下。dataset 取自 dataset.json，rows 必须覆盖所有编号且不重复，ms 可省略。stage 可选 asr 或 final，只能同阶段比较。运行文件中不要放密钥或其他敏感元数据。

```json
{"dataset":"样本集摘要","stage":"final","rows":[{"id":"001","text":"打开 Codex","error":false,"ms":810}]}
```

## 试验策略与录音诊断

### 独立留出集与盲听

新建留出集时用 `--holdout-from` 指定已用样本目录，可重复传入。程序按原文件和解码音频的摘要排除已用录音与重复录音，从其余记录按时间和时长选样。第一个目录提供冻结词表。选样过程不读取识别文字或个人别名。

```sh
npm run eval -- init --dir .ohaa-eval/holdout-retry-v1 --holdout-from .ohaa-eval/v1 --holdout-from .ohaa-eval/preflight
npm run eval -- run baseline --dir .ohaa-eval/holdout-retry-v1
npm run eval -- run retry-only --retry --dir .ohaa-eval/holdout-retry-v1
npm run eval -- workbench --blind --dir .ohaa-eval/holdout-retry-v1
```

盲听页按冻结时的编号显示所有录音，不载入历史输出或候选文本。按原声确认参考转写和重点英文术语。只有听明白且确实没有可输入内容时才勾选无内容。答案齐备后用同一份导出答案比较两次重放，届时可加 `--gate`。

### 策略开关与录音诊断

`run` 默认使用原策略。重放与产品共用最终候选选择，识别模型和设备设置仍按重放口径固定。每组使用不同的运行名，可分别比较复听、短录音热词筛选及组合。

```sh
npm run eval -- run retry-v1 --retry
npm run eval -- run echo-only-v1 --retry-echo-only
npm run eval -- run shortlist-v1 --dynamic-vocab
npm run eval -- run both-v1 --retry --dynamic-vocab
npm run eval -- compare baseline retry-v1
npm run eval -- capture capture-v1
```

`--retry` 最多用同一份已解码音频再跑一次本机模型，候选报告显示触发原因、选择和额外耗时。`--dynamic-vocab` 对不超过 2 秒的录音只带词典中排在最前的四个可用热词。两个开关可以分别验证。桌面产品对应的独立开关为 `OHAA_ASR_RETRY=1` 和 `OHAA_ASR_DYNAMIC_VOCAB=1`，均默认关闭，调整后需重新启动本次测试进程。

`--retry-echo-only` 保留原开关名，检查高度有序且速度异常的词表复述，估算语速时排除开头和末尾的长等待，保留中间停顿和两侧余量。也核对极少数连读的英文合成词拆分。后者只在复听时略去连续平稳的尾部底噪，须由无词表复听独立确认相同字母，仅合并间隔并大写首字母，保留原句号。单纯空白或短时间内的高密度文本走首轮结果。它与 `--retry` 二选一，桌面测试进程对应 `OHAA_ASR_RETRY=echo-only`。打包的 beta 固定使用该策略，普通版本仍默认关闭复听。桌面端本机转写即使关闭复听，也不会预览、交付或继续整理和翻译高度疑似复述词表的结果。可在悬浮条上手动复制被拦下的听写原文。独立 CLI 和评测未开启复听时保留首轮输出，方便原始对照。

`--aliases <文件>` 可选，只接受单独准备好的 JSON 数组，如 `[{"from":"Cloud Code","to":"Claude Code","enabled":true}]`。评测从该文件读已确认的别名，在本机转文字结果上应用。只用独立的开发录音或事先确认的关系生成映射，避免从留出集或答案文件构造别名。混合识别的最终结果须另外按 `final` 口径比较，因为产品在整理完成后才应用映射。

`capture` 生成样本编号、解码时长、首个活跃帧及末尾低电平时长。20 毫秒电平帧只描述已有波形。产品侧可临时设 `OHAA_CAPTURE_DIAGNOSTICS=1`，日志按相对按键时间记录麦克风就绪、首个非零电平、首末录音分片、请求停止、完成交付。录音分片事件受 MediaRecorder 的分片周期影响。诊断结束后去掉开关。

## 严格术语规则 `terms-v2.0.0`

1. 对原话中的每一处英文分别标注。同一句说两次 Codex 就添加两处。引用范围用 JavaScript 字符串的 UTF-16 半开区间 `[start, end)`。术语有标准拼写、角色、已批准的别名和「草稿／已确认」状态。旧词只有在能唯一定位且未碰到重复或符号歧义时才会预填草稿。
2. 选择「此句术语已标全」「只标重点词」或「听不清」。先冻结原话，再看输出。已冻结答案修改时输入原因，导出包含旧答案摘要，报告记录本轮整份答案的 SHA-256。只有成品和原话不同的场景，在「希望输入的成品」单独填成品答案并显式关联需跨环节追踪的术语位置。
3. 如果两处参考可能对应同一个输出，选择术语位置，然后在版本结果框选中实际片段，或裁决为漏识别。片段不能重复使用。输出中连续多个额外英文词的分界不明时，可以裁决为一个术语、逐词计数或无需计为术语。导出裁决后用 `--judgments` 重算。裁决绑定运行摘要、样本号和相关参考文本。
4. 评分只做全角 ASCII 转半角、NFC 和水平空白归一。大小写、英文词间边界和词内符号保留。句末标点不属于术语，紧贴汉字没有影响。GitHub → github 属于拼写变体，Node.js → Node js 只有显式批准时才计为别名。C、C++、C# 互不命中。
5. 用顺序和邻近文字对齐，同一片段仅参与一次。标准拼写、批准别名、拼写变体、识错、漏识别互斥。成功空串在已确认的有声目标上计遗漏。运行失败、答案未知、位置不确定分别保留，零分母显示「暂无可评样本」。

```sh
npm run eval -- workbench baseline beta-102-final --dir .ohaa-eval/v1
npm run eval -- report beta-102-final --strict --labels /path/to/answers.json
npm run eval -- compare baseline beta-102-final --strict --labels /path/to/answers.json \
  --judgments /path/to/adjudications.json --report-dir .ohaa-eval/new-reports
```

`--strict` 将规则版本、答案摘要以及可选的裁决摘要置于文件名。旧命令及 JSON 结果保留原口径。严格对比一条里可以同时报告修复和退步。开启 `--gate` 后，比较要求样本术语标全，确认目标和保护位置并裁决会影响分数的歧义。覆盖缺失返回 1，已确认回归或候选运行失败返回 2。只看最终输出时，术语退步按版本间变化报告。环节误改率仅使用该环节输入正确、同条前后有证据且能判断的保护机会。新增插词单列。

## 日常随机样本与问题样本

```sh
npm run eval -- sample --dir .ohaa-eval/recent-review \
  --from '2026-12-08T00:00:00-05:00' --to '2026-12-09T21:00:00-05:00' \
  --seed ohaa-eval-20261209 --holdout-from .ohaa-eval/v1 \
  --holdout-from .ohaa-eval/preflight \
  --holdout-from .ohaa-eval/holdout-retry-v1 \
  --holdout-from .ohaa-eval/retry-trigger-review-v1
npm run eval -- review --dir .ohaa-eval/recent-review --blind
npm run eval -- report history --strict --dir .ohaa-eval/recent-review
```

时间窗左闭右开。默认每组最多 10 条，可用 `--limit` 调整。随机池由可解码的原始听写组成，空白、失败、中文输出均可入池。问题池优先用全量历史的成功空白和失败，也可用 `--events` 导入按听写 ID 记录的补充事件数组。可选字段是 `retried`、`wrongWord`、`confirmedCorrection`、`stopToDeliveryMs`，阈值用 `--slow-ms` 设置。未知事件保留为空。历史预览文字不能用作完整答案。

冻结结果保留数据快照摘要、录音和解码摘要、时间窗、种子、原始条数、不可用及排除数。与传入的训练、调参和留出集按原文件及解码音频摘要去重。随机与问题组可重合，分别报告。使用相同快照和种子时，样本清单和冻结编号可复现。

## 分阶段交付证据

同一运行的 `rows[].evidence` 可包含 `texts.asr`、`texts.polisherRaw`、`texts.polished`、`texts.delivered`、`texts.pasted`。每项用 `{text,error,source}`。来源可用 `observed`、`historical`、`replay`、`simulated` 或 `user`。最终阶段只能用独立的 `answers[id].intended` 评分。想跨阶段追踪时，用 `intended.v2.occurrences[].spokenStart` 关联原话中的同一术语。

```json
{
  "texts": {
    "asr": {"text":"检查 Cloud 服务","error":false,"source":"simulated"},
    "polished": {"text":"检查 Claude 服务","error":false,"source":"simulated"},
    "delivered": {"text":"检查 Claude 服务","error":false,"source":"simulated"},
    "pasted": {"text":"检查 Claude 服务","error":false,"source":"simulated"}
  },
  "delivery":"pasted",
  "verifiedBy":"test-field",
  "pasteCount":1,
  "latency":{"stopToDelivery":810,"shortcutEstimate":830,"serverProcessing":410}
}
```

交付状态用 `pasted`、`copied`、`cancelled`、`failed` 或 `unknown`。实际粘贴文本只能由受控测试框回读或用户确认。没有读回时实际内容为未知，即使已发送粘贴动作。模糊或缺前序文本时报告首个已观察偏差，确证相邻阶段才定位到环节。运行根节点 `useReview` 按样本 ID 保存人工判断，`status` 可为 `usable`、`needs-edit` 或 `unknown`，`negation`、`numbers`、`meaning` 可为 `preserved`、`changed`、`unknown` 或 `not-applicable`。三种计时各报 P50、P95 和有效样本数。本机模拟仅覆盖受控链路。

## 个人纠错的后录盲测

```sh
npm run eval -- aliases-study before-correction --dir .ohaa-eval/later \
  --trained-from .ohaa-eval/earlier --aliases /path/to/frozen-learning.json \
  --labels /path/to/later-answers.json
```

学习清单保存 `learnedAt`、`trainingDataset`、`vocabularyHash`、`training` 和 `mappings`。每个早期样本带 `id`、`recordedAt`、`digest`。映射带 `from`、`to`、`confirmed:true`、`learnedFrom:["001"]` 和可选的 `enabled:false`。后录样本从抽样或留出清单读取时间，也可指定 `--recorded-times` 导入同结构的时间表。录音须晚于冻结点，解码音频不可与学习录音重合。ASR 使用未应用别名的重放结果，成品使用已捕获的纠错前 `texts.polished`。报告按相同输入列改善、退步、两版均错、两版均对，以及歧义、停用和待核。

## 从单条反馈归档到候选包复测

在内测工作台选择录音，展开「标记识别错误」并填写原话，选填错词、现象和问题编号，再导出本机反馈。后续补充同一问题时使用同一编号。同一录音的多个问题分别编号。

```sh
npm run eval -- feedback /path/to/feedback.json --dir .ohaa-eval/v1 --original-run history
npm run eval -- incident-diagnose case-ID old-run --dir .ohaa-eval/v1 --labels /path/to/answers.json
npm run eval -- incident-archive case-ID /path/to/assertion.json --dir .ohaa-eval/v1 \
  --labels /path/to/answers.json --failure old-run --fix fixed-run \
  --failure-build old-id --fix-build fixed-id --config-change strategy
```

反馈按原听写 ID 和录音 SHA-256 关联历史，已冻结的历史快照和后来的重放分别保存。诊断 JSON 给出分阶段片段、可查的本地录音、配置、可确认环节和缺失证据。`--provenance historical` 用于只有当次成品的记录。`--provenance observed` 用于当次真实、配对且明确采集的阶段证据。无法定位时仍可保留待查反馈。若发现录音疑似少尾词，可核对波形和事件，并补受控重新采集。

断言示例为 `{"phase":"asr","method":"replay","type":"terms-exact","positions":[0]}`。省略 `positions` 会检查该答案冻结的所有位置。还支持精确文本、受控粘贴次数与受控采集尾词断言。归档要求同一录音在原版本失败、修复版通过，并冻结配置及可还原的词表。配置快照可用 `--snapshot` 指定。本地 SQLite 存储独立的录音副本和多个问题的版本，重复归档同一版本无副作用。修改期望须用 `--reason` 解释并追加版本。

```sh
npm run eval -- build-id --app /path/to/Ohaa.app
npm run eval -- regress --app /path/to/Ohaa.app --expected-build SHA256
npm run eval -- incident-list
npm run eval -- incident-audio case-ID /path/to/local.webm
npm run eval -- incident-retire case-ID --reason '移出固定回归集'
```

本机 `npm run dist` 与 `npm run dist:beta` 完成打包后自动运行固定回归。程序校验实际包文件摘要，用包内识别代码和冻结配置复测 ASR。私有集默认位于 `.ohaa-eval/regression`，可用 `--private-dir` 或打包环境的 `OHAA_EVAL_PRIVATE_DIR` 指定。受控交付或采集证据可用 `--evidence` 导入，打包流程读取 `OHAA_EVAL_DELIVERY_EVIDENCE`。证据必须绑定实际构建摘要、案例、音频摘要和冻结配置，其中 `cases[case-ID]` 包含 `build`、`audioHash`、`config`、`stage` 及该样本 `row`。缺集、构建不符、录音损坏或覆盖不到断言阶段的验收返回 1。断言复发返回 2，全部通过返回 0。明确删除个人案例用 `incident-delete case-ID --confirm-delete case-ID`，其他共享该录音的案例仍可复测。

公共合成验收可直接运行 `node --test test/eval/*.test.mjs`。其中 `test/fixtures/eval/` 提供术语、交付和报错回归的虚构数据。测试覆盖故障初现、冻结通过、下一构建复发和历史证据缺失。

### 看屏听写的开关盲测

先用 `sample` 或 `init` 冻结录音，在同一私有目录建 `plan.json`。`dataset` 填该目录 `dataset.json` 的摘要。`reference` 是听过录音后确认的原意。`windowText` 填专门为实验准备的窗口文字。同一录音可以出现在三个场景中。

```json
{
  "dataset": "填入冻结摘要",
  "rows": [
    {"id":"001","scenario":"正确专名","reference":"打开 Claude。","windowText":"Claude 桌面版"},
    {"id":"001","scenario":"无关文字","reference":"打开 Claude。","windowText":"周五午餐安排"},
    {"id":"001","scenario":"近音误导","reference":"打开 Claude。","windowText":"Cloud 桌面版"}
  ]
}
```

```sh
dir=.ohaa-eval/screen-v1
npm run eval -- screen-pair "$dir/plan.json" --dir "$dir"
open "$dir/screen-study/blind.html"
npm run eval -- screen-score --dir "$dir" --judgments ~/Downloads/screen-judgments.json
```

需要本机 Chrome 和已安装的转写模型。每对两次使用相同音频、模型、词典、字形与策略，通过产品听写和交付代码，把结果粘贴进独立的无头浏览器输入框并回读。开关顺序和展示位置分别随机。该实验验证给定文字对结果的影响，macOS 辅助功能能否取得这些文字需单独实机验收。默认仅在本机转写。要评估混合模式，可明确传入 `--polish-vendor` 和 `--polish-model` 并在环境变量 `OHAA_EVAL_POLISH_KEY` 提供对应凭证。该模式会把转写文字和开启组的预设窗口文字发给所选润色服务。

评审只打开 `blind.html`，两列分别判断准确或有错，导出评分后再揭盲。报告按三类场景和总计列出新增正确、原本正确变错、两次都对、两次都有错。每对均评完才进入这四项，覆盖量见 `reviewed / total`。重复实验用新的 `--report-dir`，生成和计分时指定同一路径。

### 日常听写是否能直接用

对用 `sample` 冻结的样本执行以下命令。界面只载入随机组，同时命中问题组的录音计一次。

```sh
dir=.ohaa-eval/daily-v1
npm run eval -- daily-review --dir "$dir"
open "$dir/daily-review.html"
npm run eval -- daily-score --dir "$dir" --judgments ~/Downloads/daily-judgments.json
```

结合原录音和实际使用经历，原样就能用选「可直接用」，手动修正后使用选「需要改字」，放弃成品重新口述选「需要重说」。无法判断的留空。可直接使用率以已评条数为分母，同时报告抽中总数、待评编号和覆盖率。停说到贴出仅填实测毫秒数，报告给出有测量的条数、中位数和 P95。缺测时为 null。

有原始听写的分阶段观测时，可以通过 `import` 导入 final 运行，在 `daily-review` 和 `daily-score` 后加同一个运行名。有证据的行需保留采样来源的 `audioId` 和文字来源。报告按编号关联转写、润色、交付及粘贴结果，历史成品独立保留。只有确认贴出时才采用记录的交付耗时。

### 正式发版前固定错例回归

`npm run ship` 完成发布资产校验后，从待上传的本机架构 macOS 更新包解出 Ohaa.app，核对版本和包内容指纹，再运行与本地候选包相同的固定错例回归。新打包和复用缓存包都要通过，任一错例复发、证据缺失、空集或执行失败都会在上传之前中止。私有案例库和报告默认在 `.ohaa-eval/regression/`，交付类错例可通过 `OHAA_EVAL_DELIVERY_EVIDENCE` 提供绑定该候选包指纹的受控证据。其他架构和 Windows 的功能验收另行运行。
