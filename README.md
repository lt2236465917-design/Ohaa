<p align="center">
  <img src="assets/icon.svg" width="112" height="112" alt="Ohaa 图标" />
</p>

<h1 align="center">Ohaa · 开源免费的 AI 语音输入法</h1>

<p align="center">
  <b>按一下快捷键说话，整理好的文字直接出现在光标处。</b><br>
  语音输入 · 语音翻译 · 划词翻译 ｜ macOS + Windows ｜ 可完全离线 ｜ 自带密钥，无订阅
</p>

<p align="center">
  <a href="https://github.com/lt2236465917-design/Ohaa/releases/latest"><img src="https://img.shields.io/github/v/release/lt2236465917-design/Ohaa?label=最新版本&color=b45309" alt="最新版本" /></a>
  <img src="https://img.shields.io/badge/macOS-13%2B%20·%20Apple%20芯片%20%2B%20Intel-111?logo=apple&logoColor=white" alt="macOS 13 及以上" />
  <img src="https://img.shields.io/badge/Windows-10%20%2F%2011-0078d4?logo=windows&logoColor=white" alt="Windows 10 / 11" />
  <img src="https://img.shields.io/badge/离线识别-Metal%20·%20Vulkan%20·%20CPU-5b5bd6" alt="本机模型支持 Metal、Vulkan、CPU" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/许可-MIT-3fb950" alt="MIT 许可" /></a>
</p>

<p align="center">
  <b>简体中文</b> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/lt2236465917-design/Ohaa/releases/latest/download/Ohaa-arm64.dmg"><img src="https://img.shields.io/badge/下载-Mac%20·%20Apple%20芯片-111?style=for-the-badge&logo=apple&logoColor=white" alt="下载 Mac 版（Apple 芯片）" /></a>
  <a href="https://github.com/lt2236465917-design/Ohaa/releases/latest/download/Ohaa-x64.dmg"><img src="https://img.shields.io/badge/下载-Mac%20·%20Intel-555?style=for-the-badge&logo=apple&logoColor=white" alt="下载 Mac 版（Intel）" /></a>
  <a href="https://github.com/lt2236465917-design/Ohaa/releases/latest/download/Ohaa-Setup-x64.exe"><img src="https://img.shields.io/badge/下载-Windows-0078d4?style=for-the-badge&logo=windows&logoColor=white" alt="下载 Windows 版" /></a>
</p>

<p align="center">
  <img src="docs/screenshots/home.jpg" width="820" alt="Ohaa 1.0.5 首页，显示听写状态、快捷键、听写概览和每日使用热力图" />
</p>

---

## Ohaa 是什么？

**Ohaa 是一款开源、免费的桌面 AI 语音输入工具**（AI dictation / voice typing / speech-to-text），可作为 **Wispr Flow、Typeless 等订阅制 AI 听写软件的开源替代品**。

在任何应用里——微信、飞书、Slack、浏览器、Word、VS Code、Cursor、终端、ChatGPT / Claude 对话框——按一下快捷键开口说话，Ohaa 会：

1. 把语音转成文字（云端大模型，或完全在本机运行的 **Qwen3-ASR / SenseVoice**）；
2. 用大模型**自动去掉“嗯、啊、那个”、重复和改口**，补好标点、分段分条；
3. 把整理好的文字**直接写入光标位置**，不用复制粘贴。

再加上**语音翻译**（说中文、直接打出英文）和**划词翻译**（选中任意文字一键翻译），一个小工具替代「语音输入法 + 翻译软件」两件套。

> 🎯 **一句话总结**：说话速度约是打字的 4 倍。Ohaa 让你在 Mac 和 Windows 上用嘴写字，而且模型自选、数据自管、软件免费。

## ⌨️ 30 秒上手：三个快捷键

| 功能 | 做什么 | macOS | Windows |
| --- | --- | --- | --- |
| 🎙️ **语音输入** | 说话 → 整理成通顺的文字 → 写入光标处 | `右 ⌥` | `右 Alt` |
| 🌐 **语音翻译** | 说一种语言，直接写出另一种（中→英、中→日…） | `右 ⌥` + `空格` | `右 Alt` + `空格` |
| 📖 **划词翻译** | 选中任意文字，译文卡片显示在选区下方 | `右 ⌥` + `回车` | `右 Alt` + `回车` |

- **按一下开始，再按一下结束**，不需要一直按住；`esc` 取消。
- 快捷键可自由更换，例如改成 `fn`，每项功能最多绑 4 个组合。
- Ohaa 常驻菜单栏 / 任务栏，**任何应用中都能用**，不用打开主窗口。

## 🏆 为什么选 Ohaa？和同类产品对比

| | **Ohaa** | 闭源订阅制 AI 听写<br><sub>如 Wispr Flow、Typeless</sub> | 系统自带听写<br><sub>macOS / Windows</sub> | 本地 Whisper 类工具 |
| --- | :---: | :---: | :---: | :---: |
| 开源 | ✅ MIT | ❌ | ❌ | 部分 |
| 软件费用 | ✅ **免费** | 按月订阅 | 免费 | 多为付费 |
| macOS + Windows | ✅ 两端 | 视产品而定 | 各自系统 | 多为单平台 |
| 完全离线、不上传 | ✅ 本地识别 | ❌ 仅云端 | 部分支持 | ✅ |
| AI 去口头禅、改口、补标点 | ✅ | ✅ | ❌ | 有限 |
| 语音翻译（说中文出英文） | ✅ | 部分 | ❌ | 有限 |
| 划词翻译 | ✅ | ❌ | ❌ | ❌ |
| 自选模型 / 自带 API Key | ✅ **29 个语音模型 + OpenAI 兼容接口** | ❌ 绑定厂商 | ❌ | 部分 |
| 中文 / 中英混说优化 | ✅ 97 条真实口述实测 | 视产品而定 | 一般 | 一般 |
| 看屏听写（参考屏幕上的人名术语） | ✅ | 部分 | ❌ | ❌ |
| 自定义词典 | ✅ | ✅ | ❌ | 部分 |
| 花费可视化（精确到每次调用） | ✅ | ❌ | — | — |
| 命令行 / JSON 输出 | ✅ `ohaa` CLI | ❌ | ❌ | 少见 |
| 数据只存本机、无账号 | ✅ | ❌ 需注册 | ✅ | ✅ |

<sub>同类产品功能随版本变化，表格仅为常见情况的概括，以各产品官方说明为准。</sub>

**典型月成本**（每天 100 次口述）：纯本机 **¥0**；本机识别 + DeepSeek 整理约 **¥2.6**；全云端约 ¥20–35。没有订阅费，钱按实际用量直接付给模型厂商。

---

## ✨ 功能一览（附界面截图）

### 📊 首页：你的语音输入数据一目了然

<p align="center">
  <img src="docs/screenshots/home.jpg" width="760" alt="Ohaa 首页，按今天、近 7 天或累计查看听写统计" />
</p>

- 在**今天、近 7 天、累计**之间切换，查看字数、节省时间、语速和听写时长。
- **活跃热力图**：类似 GitHub 贡献图，记录每天用了多少，统计连续天数和最长连续天数。
- **花费走势**：按今天 / 本月 / 累计查看，精确到每个模型的花费与占比，三项功能一并计入。
- 顶部显示当前引擎、录音去向和三组快捷键。点击「试说一句」即可体验听写。

### 🧠 引擎：三种识别方式，29 个模型任选

<p align="center">
  <img src="docs/screenshots/engine.jpg" width="760" alt="混合识别示例，SenseVoice Small 在本机转写，DeepSeek 整理文字" />
</p>

| 识别方式 | 流程 | 上传内容 | 需要密钥 | 适合谁 |
| --- | --- | --- | :---: | --- |
| ☁️ **云端识别** | 录音 → 音频大模型直接出字 | 录音 | 是 | 追求最快最准 |
| 🛡️ **本地识别** | 录音 → 本机模型 → 文字 | **什么都不传** | 否 | 注重隐私、断网可用、零成本 |
| 🪄 **混合识别**（推荐） | 本机转文字 → 云端大模型改顺 | 仅文字 | 是 | 隐私、质量、成本兼顾 |

- **语音模型 29 个**：直出 7 个（Gemini、OpenAI、通义千问等）、转文字 10 个（本机 4 个 + 云端 6 个）、整理 12 个（DeepSeek、通义千问、Kimi、智谱、MiniMax…）。
- **本机模型**：Qwen3-ASR 0.6B（显卡加速，1 分钟录音约 1 秒转完）、SenseVoice Small（体积小，CPU 也快）。
- **每个模型都标注实测数据**：中文准确度、中英混合准确度、耗时、内存、下载大小和官方价格。
- **推荐方案一键启用**，缺的密钥和模型可当场补齐，支持先「测试」再启用。
- **API 密钥按平台统一管理**：一把阿里云百炼密钥可调用 14 个模型；DeepSeek、Kimi、智谱、MiniMax、Gemini、OpenAI 官方密钥直接可用。
- **接入任意 OpenAI 兼容服务**：Ollama、LM Studio、vLLM、自建网关均可，填地址和密钥即可。
- 划词翻译单独选择文字模型，与语音配置互不影响。

### 🕘 历史：每一句话都可回放、复制、重跑

<p align="center">
  <img src="docs/screenshots/history.jpg" width="760" alt="历史记录按类型、日期和结果筛选，图中仅显示有文字的记录" />
</p>

- 按**类型、日期和结果**筛选记录。输入关键词可搜索正文、原文或失败原因，点击热力图中的日期也能查看当天记录。
- 点击正文即可复制。保留录音后，还能**回放或换模型重新识别**。翻译记录可查看原文。
- 一键**导出 Markdown / JSON / CSV**，方便整理会议灵感、写作素材。
- 所有记录只存在本机。

### 📖 词典里的常用名称和术语

<p align="center">
  <img src="docs/screenshots/dictionary.jpg" width="760" alt="个人词典，按自动学习和手动添加筛选词汇，支持搜索和批量导入" />
</p>

- 默认开启自动学习。同一名称在三次听写中出现后，Ohaa 会尝试记住它。在 Mac 支持的输入框中，把 Cloud Code 改成 Claude Code 也能帮助 Ohaa 学习。可按来源筛选、删除词条，或关闭学习。
- 把常说的人名、产品名、术语（如 Claude、Cursor、subagent、飞书多维表格）加进词典，语音输入和语音翻译按你的写法输出。
- 支持**批量导入**单列 CSV 或每行一词的文本。
- 词典仅存本机，听写时随请求发给识别模型；本地识别方式下完全不出本机。

### ⚙️ 设置：看屏听写、实时预览、12 套主题

<p align="center">
  <img src="docs/screenshots/settings.jpg" width="760" alt="通用设置，包含实时预览、保留录音、参考屏幕文字、数字格式、输出字形和主题色" />
</p>

- 开启**参考屏幕文字**，帮助识别人名、产品名和术语。使用云端模型时，部分屏幕文字会随请求发送。
- 开启**实时预览**，边说边看悬浮条上的识别结果。
- **使用阿拉伯数字**默认关闭。开启后，听写完成时会把「两道题」写成「2道题」，把「零点八」写成「0.8」。预览、原文和翻译保持不变。
- **输出字形**：简体、繁体（香港）、繁体（台湾）。
- **12 套主题色**：墨、朱砂、琥珀、翡翠、青瓷、天青、靛青、鸢尾、蔷薇、原钛、沙金、钛蓝。
- **界面语言**：简体中文、繁体中文、English；支持开机启动、自定义快捷键、多目标翻译语言。

---

## ⚡ 性能实测

**本机转文字速度**（97 条真实口述的单条耗时中位数）：

| 设备 | 加速 | 模型 | 单条耗时 |
| --- | --- | --- | --- |
| Apple 芯片 Mac | Metal | Qwen3-ASR 0.6B | **231 毫秒** |
| Windows + RTX 4060 Ti | Vulkan | Qwen3-ASR 0.6B | **240 毫秒** |
| Apple 芯片 Mac | CPU | SenseVoice Small | 145 毫秒 |
| Windows（i5-13400F） | CPU | SenseVoice Small | 463 毫秒 |

- **端到端**：混合识别方式下，从按下结束键到文字上屏 **1.2–1.75 秒**。
- **语音输入质量**：97 条真实口述（42.5 分钟，覆盖中文、中英混合、英文）按统一标准 0–5 分评测，Qwen3-ASR 中文 4.32、中英混合 4.02。
- **划词翻译**：DeepSeek V4.1 Flash 在 36 次测试中目标语言全部正确，单次约 0.87 秒。
- 有显卡时自动用显卡（Metal / Vulkan，支持 NVIDIA、AMD、Intel），没有时自动回退 CPU。

<details>
<summary><b>本机模型详细对比</b></summary>

| 模型 | 得分 | 体积 | Mac | Windows |
| --- | --- | --- | --- | --- |
| `qwen3-asr-0.6b-q8`（默认） | 4.14–4.16 | 850 MB | Metal 231 毫秒 | Vulkan 240 毫秒 |
| `sensevoice-small-q8` | 3.94 | 253 MB | Metal 73 毫秒 | Vulkan 107 毫秒 |
| `qwen3-asr-0.6b-int8` | 4.02–4.06 | 987 MB | CPU 1081 毫秒 | CPU 3388 毫秒 |
| `sensevoice-small-int8` | 3.75–3.78 | 237 MB | CPU 145 毫秒 | CPU 463 毫秒 |

完整评测方法见 [evaluation.md](docs/evaluation.md) 与 [speech-recognition-results.md](docs/speech-recognition-results.md)。

</details>

## 💸 推荐方案与成本

| 方案 | 方式 | 路线 | 月成本* |
| --- | --- | --- | --- |
| 纯本机 | 本地识别 | Qwen3-ASR 0.6B（本机） | **¥0** |
| 本机 + DeepSeek（推荐） | 混合识别 | Qwen3-ASR 0.6B（本机）→ DeepSeek V4.1 Flash | **¥2.63** |
| 百炼全云端 | 混合识别 | Qwen3 ASR Flash → DeepSeek V4.1 Flash | ¥20.24 |
| Gemini | 云端识别 | Gemini 3.6 Flash | ¥35.49 |

<sub>* 按每日 100 次、每次 26 秒（97 条真实口述平均值）、每月 30 天，按各厂商官方价格估算，美元按 6.71 折算。Intel Mac 用 CPU 版 SenseVoice Small。语音翻译约 ¥1.6/月，划词翻译约 ¥2.4/月。</sub>

## 🔒 隐私与安全

- **可完全离线**：本地识别方式下语音只在本机处理，不上传任何数据，不需要密钥。
- **无账号、无中转服务器、不采集统计**：录音或文字用你自己的密钥直接发给你选的厂商。
- **密钥加密存储**：macOS 用钥匙串，Windows 用 DPAPI。
- **数据只在本机**：历史、录音、词典、设置统一放在一个文件夹（默认 `~/.ohaa`），可迁移到其他磁盘；`ohaa uninstall` 一键清干净。
- **日志不记录内容**：只记长度、耗时、用量，不记口述内容和密钥。
- **签名公证**：Mac 版经 Developer ID 签名并通过 Apple 公证；所有安装包提供 SHA-256 校验。
- **模型下载**：默认走魔搭（ModelScope）国内源，不可用时自动切 Hugging Face，断点续传并校验 SHA-256。

## 🚀 安装

**下载安装包（推荐）**

| 系统 | 下载 | 说明 |
| --- | --- | --- |
| macOS 13+（Apple 芯片） | [Ohaa-arm64.dmg](https://github.com/lt2236465917-design/Ohaa/releases/latest/download/Ohaa-arm64.dmg) | 打开后拖入「应用程序」 |
| macOS 13+（Intel） | [Ohaa-x64.dmg](https://github.com/lt2236465917-design/Ohaa/releases/latest/download/Ohaa-x64.dmg) | 同上 |
| Windows 10（1809+）/ 11，64 位 | [Ohaa-Setup-x64.exe](https://github.com/lt2236465917-design/Ohaa/releases/latest/download/Ohaa-Setup-x64.exe) | 无需管理员权限；如遇 SmartScreen，点「更多信息 → 仍要运行」 |

**终端安装**（附带 `ohaa` 命令行）

```bash
# macOS
curl -fsSL https://github.com/lt2236465917-design/Ohaa/releases/latest/download/install.sh | bash
```

```powershell
# Windows（PowerShell）
irm https://github.com/lt2236465917-design/Ohaa/releases/latest/download/install.ps1 | iex
```

首次启动会有引导：演示三项功能 → 检查快捷键 → 开启系统权限（仅 Mac）→ 到引擎页一键启用推荐方案。全程可跳过、可回退。

<details>
<summary><b>安装包与终端安装的区别 / 存储位置</b></summary>

- 安装包为独立应用：macOS 权限授予 Ohaa 本身，支持开机自启。终端安装在 macOS 上由终端启动，权限授予所用终端。
- Windows 下两种方式安装内容相同，均位于 `%USERPROFILE%\.ohaa`，并添加开始菜单项。
- 两种方式共用设置、历史与 `ohaa` 命令，同一时间运行其一即可。
- 首次安装可另选存储位置；之后可在「设置 › 高级 › 存储位置」或用 `ohaa move <文件夹>` 迁移。磁盘需为 APFS、Mac OS 扩展或 NTFS（不支持 exFAT、FAT32）。
- 下载链接末尾加 `.sha256` 可获取校验值。

</details>

## ❓ 常见问题

<details>
<summary><b>有没有免费开源的 Wispr Flow / Typeless 替代品？</b></summary>

有，Ohaa 就是。它是 MIT 许可的开源软件，同样提供「说话 → AI 整理 → 写入光标」的体验，另外支持离线识别、语音翻译、划词翻译和自选模型，而且没有订阅费。

</details>

<details>
<summary><b>Mac / Windows 上有什么好用的中文语音输入法？</b></summary>

Ohaa 针对中文和中英混说做了专门优化与实测，能自动去口头禅、补标点、按词典写对专有名词，并支持简繁输出，适合写文档、回消息、给 AI 写提示词。

</details>

<details>
<summary><b>能完全离线、不联网使用吗？</b></summary>

可以。选择「本地识别」，语音由本机的 Qwen3-ASR 或 SenseVoice 模型转文字，不上传任何数据，也不需要 API Key。语音翻译和 AI 整理需要调用大模型，因此需要联网（也可接入本机的 Ollama / LM Studio）。

</details>

<details>
<summary><b>需要什么配置？没有独立显卡能用吗？</b></summary>

macOS 13+（Apple 芯片或 Intel）或 Windows 10/11 64 位即可。有显卡时自动用 Metal / Vulkan 加速，没有时回退 CPU；SenseVoice Small 在普通 CPU 上单条也只需几百毫秒。

</details>

<details>
<summary><b>和 Whisper 有什么区别？</b></summary>

Whisper 是一个语音识别模型，Ohaa 是一个完整的语音输入应用：全局快捷键、悬浮条、AI 整理、写入光标、词典、历史、花费统计、翻译一应俱全。Ohaa 的本机识别使用对中文更友好的 Qwen3-ASR 和 SenseVoice。

</details>

## 🧑‍💻 开发者

- **命令行与 App 功能对等**：切换方式与模型、管理密钥、下载模型、查询历史与花费；`status`、`history`、`usage` 支持 `--json`，方便接入脚本和 AI Agent。
- **插件化架构**：各厂商以策略模式实现统一接口；三项功能相互独立，只共用密钥、检测等底层机制。
- **质量门禁**：1500+ 单元测试、54 个安装测试、Biome 代码检查、界面规范检查，`npm run check` 一次跑完。

```bash
git clone https://github.com/lt2236465917-design/Ohaa.git && cd Ohaa
npm install
npm start          # 等同于 ohaa 命令
npm run check      # 代码检查与全部测试
```

```mermaid
flowchart LR
  A["⌨️ 快捷键"] --> B["🎙️ 录音"]
  B -- 云端识别 --> D["🤖 音频大模型<br/>识别、整理或翻译"]
  B -- 混合识别 --> L["💻 本机或云端转文字"]
  L --> P["🤖 大模型整理或翻译"]
  B -- 本地识别 --> Q["💻 本机模型"]
  D --> E["📋 写入光标位置"]
  P --> E
  Q --> E
  A --> S["📖 选中的文字"]
  S --> T["🤖 文字模型翻译"]
  T --> K["🪟 选区下方的卡片"]
```

更多见 [开发说明](docs/development.md)、[实现笔记](docs/implementation-notes.md)。

## 📚 参考手册

<details>
<summary><b>⌨️ 命令</b></summary>

| 命令 | 说明 |
| --- | --- |
| `ohaa` | 启动；已运行时显示状态 |
| `ohaa stop` / `restart` | 停止 / 重启 |
| `ohaa status [--json]` | 运行状态、密钥、权限与用量 |
| `ohaa update` | 升级至最新版本 |
| `ohaa history [-n 条数] [--json]` | 历史记录（含语音翻译与划词翻译），按时间倒序 |
| `ohaa usage [--json]` | 花费、token 与响应耗时，按模型分列 |
| `ohaa dict [--json]` | 查看词典 |
| `ohaa dict add` / `remove <词>…` | 添加 / 删除词 |
| `ohaa dict import <文件>` | 从单列 CSV 或每行一词的文本导入，已有的词跳过 |
| `ohaa mode [native\|local\|private]` | 查看或切换识别方式（云端 / 混合 / 本地） |
| `ohaa model [<厂商>[/<模型>]]` | 查看或切换直出模型 |
| `ohaa transcriber [<模型>]` | 查看或切换转文字模型 |
| `ohaa transcriber download` / `cancel` / `delete <模型>` | 下载 / 取消下载 / 删除本机模型 |
| `ohaa polish [<厂商>/<模型>]` | 查看或切换整理模型 |
| `ohaa model check` / `transcriber check` / `polish check` | 检测对应模型 |
| `ohaa key [<厂商>]` | 更换密钥，支持管道输入（`pbpaste \| ohaa key`） |
| `ohaa key --forget [<厂商>]` | 删除已保存的密钥 |
| `ohaa config` / `config set` / `config unset` | 查看设置 / 修改单项 / 恢复默认值 |
| `ohaa theme [名称]` | 查看或切换主题 |
| `ohaa settings` | 打开设置 |
| `ohaa logs [-n 行数] [-f]` | 查看日志 |
| `ohaa move [<文件夹>]` | 迁移全部文件；不带参数时显示当前位置 |
| `ohaa uninstall [--keep-data]` | 卸载（执行前确认） |

- 直出厂商：`gemini` / `openai` / `bailian`。整理厂商：`deepseek` / `bailian` / `moonshot` / `zhipu` / `minimax` / `custom`；自定义服务另需 `--url <地址>`，可选 `--params '<JSON>'`。
- 语音翻译目标语言：`config set translate.to`；划词翻译：`config set lookup.model`、`config set lookup.to`。

</details>

<details>
<summary><b>⚙️ 设置项与快捷键写法</b></summary>

| 名称 | 默认值 | 说明 |
| --- | --- | --- |
| `hotkey.dictate` | `["AltRight"]` | 语音输入的快捷键 |
| `hotkey.translate` | `["AltRight+Space"]` | 语音翻译的快捷键 |
| `hotkey.lookup` | `["AltRight+Enter"]` | 划词翻译的快捷键，可清空 |
| `hotkey.cancel` | `["Escape"]` | 取消口述、收起划词卡片 |
| `mode` | `native` | `native`（云端识别）/ `local`（混合识别）/ `private`（本地识别） |
| `model` | `gemini/gemini-3.6-flash` | 直出模型，`厂商/模型` |
| `thinking` | `MINIMAL` | Gemini 思考档位：`MINIMAL` / `LOW` / `MEDIUM` / `HIGH` |
| `transcriber` | `qwen3-asr-0.6b-q8` | 混合识别的转文字模型 |
| `privateTranscriber` | `qwen3-asr-0.6b-q8` | 本地识别的本机模型 |
| `polish` | `deepseek/deepseek-flash` | 整理模型，`厂商/模型` |
| `customUrl` / `customParams` | 空 | 整理所用 OpenAI 兼容服务的地址 / 额外请求参数（JSON） |
| `translate.to` | `["en"]` | 语音翻译目标语言，可多个，第一种为默认 |
| `lookup.to` | `zh-CN` | 划词翻译目标语言 |
| `lookup.model` | `deepseek/deepseek-flash` | 划词翻译的文字模型 |
| `lookup.customUrl` / `lookup.customParams` | 空 | 划词翻译所用自定义服务 |
| `modelSource` | `cn` | 下载源：`cn` / `original` |
| `acceleration` | `auto` | 加速：`auto` / `cpu` |
| `localModelMemory` | `resident` | 本机模型内存：`resident` / `1m` / `5m` / `10m` / `30m`（空闲后释放） |
| `barHint` | `on` | 悬浮条按键提示 |
| `livePreview` | `on` | 实时预览识别中的文字 |
| `dockIcon` | `on` | Mac 程序坞中显示 Ohaa |
| `outputScript` | `simplified` | `simplified` / `traditional-hk` / `traditional-tw` |
| `theme` | `ink` | `ink` / `cinnabar` / `amber` / `jade` / `teal` / `azure` / `indigo` / `iris` / `rose` / `titanium` / `desert` / `slate` |
| `language` | `system` | `system` / `en` / `zh-CN` / `zh-TW` |

- 设置保存于 `~/.ohaa/settings.json`。
- **快捷键写法**：值为组合列表，键名采用 [`KeyboardEvent.code`](https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_code_values)（如 `AltRight`、`MetaRight`、`ControlRight`、`Fn`、`Space`、`Enter`、`KeyK`、`F13`），两键以 `+` 相连。单个组合：`ohaa config set hotkey.dictate ControlRight+F9`；多个组合写 JSON 数组：`'["AltRight","Fn"]'`。
- 组合至多两键；取消只接受单个非修饰键。与系统或常用快捷键冲突的组合不可绑定（如 ⌘、⌃ 加字母，Windows 键，Windows 的左 Alt + 空格、左 Alt + 回车），只含左侧修饰键的组合、单独的 Shift 与 CapsLock 亦不可。
- 目标语言写语言代码，如 `en`、`ja`、`zh-CN`；可写多个：`ohaa config set translate.to en,ja`。
- 自建服务写作 `custom/<模型>`，地址示例 `http://127.0.0.1:11434/v1`。额外参数如 `{"reasoning_effort": "minimal"}`；Ollama 可用 `{"keep_alive": "5m"}`，LM Studio 可用 `{"ttl": 300}` 空闲释放。Windows PowerShell 中双引号前需加反斜杠。
- 环境变量可临时覆盖：`OHAA_HOTKEY_DICTATE`、`OHAA_MODE`、`OHAA_MODEL`、`OHAA_TRANSLATE_TO`、`OHAA_LOOKUP_MODEL` 等；密钥环境变量优先于已保存的密钥：`GEMINI_API_KEY`、`OPENAI_API_KEY`、`DEEPSEEK_API_KEY`、`BAILIAN_API_KEY`、`MOONSHOT_API_KEY`、`ZHIPU_API_KEY`、`MINIMAX_API_KEY`、`OHAA_CUSTOM_API_KEY`、`OHAA_LOOKUP_CUSTOM_API_KEY`。

</details>

<details>
<summary><b>🔐 系统权限</b></summary>

| macOS 权限 | 用途 |
| --- | --- |
| 麦克风 | 录音（语音输入、语音翻译） |
| 输入监控 | 监听快捷键，仅响应所设按键 |
| 辅助功能 | 模拟 ⌘V 写入文字；读取选中的文字（划词翻译）；拦下 `esc` 与组合快捷键 |

Windows 仅需麦克风权限。终端安装时，权限授予运行 Ohaa 的终端。

</details>

<details>
<summary><b>🗂️ 文件位置</b></summary>

| 文件 | 说明 |
| --- | --- |
| `settings.json` | 设置 |
| `vocabulary.json` | 词典 |
| `<厂商>-key.bin` | 加密后的密钥 |
| `data/history.db` | 历史记录与花费记录 |
| `data/Recordings/` | 录音 |
| `logs/main.log` | 日志（不含口述内容） |
| `models/` | 本机模型 |

全部位于存储位置（默认 `~/.ohaa/`，Windows 为 `%USERPROFILE%\.ohaa\`），仅当前用户可读；密钥文件复制到他处无法解密。

</details>

<details>
<summary><b>🩺 故障排查</b></summary>

| 现象 | 处理方法 |
| --- | --- |
| 按快捷键无响应 | `ohaa status` 查看缺失项，`ohaa restart` 重启 |
| 密钥显示「未验证」 | 联网后执行 `ohaa status` |
| 检测未通过，密钥无误 | `ohaa model check` 查看返回内容；`ohaa config unset model` 恢复默认 |
| 提示「本地识别方式不支持语音翻译」 | 在引擎页改用云端或混合识别 |
| 划词卡片「没取到选中的文字」 | 确认已选中后重按；macOS 需开启辅助功能权限 |
| macOS 上部分快捷键暂时无效 | 有应用开着安全输入（密码框、终端安全键盘输入），关闭后恢复 |
| Windows 上个别窗口无效 | 该窗口以管理员身份运行，系统不转发按键 |
| 菜单栏中无图标 | 刘海屏会隐藏多余图标，按住 ⌘ 拖出部分图标，或执行 `ohaa settings` |
| 提示找不到 Ohaa 的目录 | 存储位置在移动硬盘上时，先连接该磁盘 |

</details>

<details>
<summary><b>🔄 升级与卸载</b></summary>

- **升级**：「设置 › 高级 › 软件更新」或 `ohaa update`，后台下载校验后替换；设置、密钥、历史、录音与词典全部保留。
- **0.10.1 及更早版本**需重新安装一次。降级至 0.11.0 及更早版本前，先执行 `ohaa move ~`。
- **卸载**：`ohaa uninstall` 删除整个目录、命令、定位文件及钥匙串条目；加 `--keep-data` 保留数据。仅装了 App 时，退出后移到废纸篓即可。

</details>

## 🤝 参与贡献

欢迎提交 [Issue](https://github.com/lt2236465917-design/Ohaa/issues) 和 Pull Request。如果 Ohaa 帮你省下了打字时间，请点一个 ⭐ Star，让更多人找到它。

## 许可与致谢

- [MIT](LICENSE)。
- 基于 Zephyr Huang 的 [SpeakMore](https://github.com/zephyr4123/speakmore)（MIT）开发。
- 首次引导演示里的三张头像（`src/renderer/onboarding/avatars/`）是免费商用的图库照片：[Pexels 7705905](https://www.pexels.com/photo/7705905/)（ShotPot）、[Pexels 3936894](https://www.pexels.com/photo/3936894/)（Татьяна Танатова）、[Unsplash 0-LBoX_pAiA](https://unsplash.com/photos/0-LBoX_pAiA)（Adi Probo），分别适用 Pexels 和 Unsplash 的许可。
- 文中提及的第三方产品与模型名称归各自权利人所有，仅用于说明兼容性与对比。

<sub>关键词：AI 语音输入法、语音输入、语音转文字、听写、离线语音识别、本地语音识别、语音翻译、划词翻译、Mac 语音输入、Windows 语音输入、Qwen3-ASR、SenseVoice、DeepSeek、Gemini、Wispr Flow 替代、Typeless 替代、开源听写软件 · AI dictation, voice typing, speech to text, offline dictation, open-source Wispr Flow alternative.</sub>
