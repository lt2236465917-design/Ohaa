<p align="center">
  <img src="assets/icon.svg" width="112" height="112" alt="Ohaa icon" />
</p>

<h1 align="center">Ohaa · Free, Open-Source AI Dictation for Mac & Windows</h1>

<p align="center">
  <b>Press a hotkey, speak, and clean, punctuated text appears at your cursor, in any app.</b><br>
  Voice typing · Voice translation · Select-to-translate ｜ macOS + Windows ｜ Fully offline option ｜ Bring your own key, no subscription
</p>

<p align="center">
  <a href="https://github.com/lt2236465917-design/Ohaa/releases/latest"><img src="https://img.shields.io/github/v/release/lt2236465917-design/Ohaa?label=release&color=b45309" alt="Latest release" /></a>
  <img src="https://img.shields.io/badge/macOS-13%2B%20·%20Apple%20silicon%20%2B%20Intel-111?logo=apple&logoColor=white" alt="macOS 13+" />
  <img src="https://img.shields.io/badge/Windows-10%20%2F%2011-0078d4?logo=windows&logoColor=white" alt="Windows 10 / 11" />
  <img src="https://img.shields.io/badge/on--device-Metal%20·%20Vulkan%20·%20CPU-5b5bd6" alt="On-device models on Metal, Vulkan or CPU" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3fb950" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="README.md">简体中文</a> · <b>English</b>
</p>

<p align="center">
  <a href="https://github.com/lt2236465917-design/Ohaa/releases/latest/download/Ohaa-arm64.dmg"><img src="https://img.shields.io/badge/Download-Mac%20·%20Apple%20silicon-111?style=for-the-badge&logo=apple&logoColor=white" alt="Download for Mac (Apple silicon)" /></a>
  <a href="https://github.com/lt2236465917-design/Ohaa/releases/latest/download/Ohaa-x64.dmg"><img src="https://img.shields.io/badge/Download-Mac%20·%20Intel-555?style=for-the-badge&logo=apple&logoColor=white" alt="Download for Mac (Intel)" /></a>
  <a href="https://github.com/lt2236465917-design/Ohaa/releases/latest/download/Ohaa-Setup-x64.exe"><img src="https://img.shields.io/badge/Download-Windows-0078d4?style=for-the-badge&logo=windows&logoColor=white" alt="Download for Windows" /></a>
</p>

<p align="center">
  <img src="docs/screenshots/home.jpg" width="820" alt="Ohaa 1.0.5 home showing dictation status, shortcuts, usage statistics and daily activity" />
</p>

<p align="center"><sub>Screenshots show the Chinese UI. The app also ships in English and Traditional Chinese.</sub></p>

---

## What is Ohaa?

**Ohaa is a free, open-source desktop AI dictation app** (voice typing / speech-to-text) for macOS and Windows. Think of it as an **open-source alternative to Wispr Flow, Typeless and other subscription AI dictation tools**.

In any app (Slack, Gmail, Notion, VS Code, Cursor, a terminal, ChatGPT or Claude), press a hotkey and talk. Ohaa then:

1. transcribes your voice, with a cloud model or **fully on-device with Qwen3-ASR / SenseVoice**;
2. uses an LLM to **remove filler words ("um", "like"), repetitions and self-corrections**, adding punctuation, paragraphs and lists;
3. **types the result straight into the focused text field**, so there's no copy and paste.

It also does **voice translation** (speak Chinese, get English) and **select-to-translate** (highlight any text for an instant translation card). One small tool replaces a dictation app and a translator.

> 🎯 **TL;DR**: Speaking is about 4× faster than typing. Ohaa lets you write by voice on Mac and Windows. You choose the models, your data stays yours, and the app is free.

## ⌨️ Get started in 30 seconds: three hotkeys

| Feature | What it does | macOS | Windows |
| --- | --- | --- | --- |
| 🎙️ **Voice input** | Speak, get polished text written at the cursor | `Right ⌥` | `Right Alt` |
| 🌐 **Voice translation** | Speak one language, type another | `Right ⌥` + `Space` | `Right Alt` + `Space` |
| 📖 **Select-to-translate** | Select any text, see the translation in a card below it | `Right ⌥` + `Return` | `Right Alt` + `Return` |

- **Press once to start, press again to finish.** You don't need to hold the key. `esc` cancels.
- Every hotkey can be rebound (to `fn`, for example), with up to 4 combos per feature.
- Ohaa lives in the menu bar / system tray and **works in every app** without opening a window.

## 🏆 Why Ohaa? Comparison with similar tools

| | **Ohaa** | Closed-source subscription dictation<br><sub>e.g. Wispr Flow, Typeless</sub> | Built-in OS dictation<br><sub>macOS / Windows</sub> | Local Whisper-based apps |
| --- | :---: | :---: | :---: | :---: |
| Open source | ✅ MIT | ❌ | ❌ | Some |
| Price | ✅ **Free** | Monthly subscription | Free | Mostly paid |
| macOS + Windows | ✅ Both | Varies | Own OS only | Often one platform |
| Fully offline, nothing uploaded | ✅ Local mode | ❌ Cloud only | Partial | ✅ |
| AI cleanup (fillers, self-corrections, punctuation) | ✅ | ✅ | ❌ | Limited |
| Voice translation | ✅ | Some | ❌ | Limited |
| Select-to-translate | ✅ | ❌ | ❌ | ❌ |
| Choose your model / bring your own API key | ✅ **29 speech models + any OpenAI-compatible API** | ❌ Locked in | ❌ | Some |
| Chinese & mixed Chinese-English quality | ✅ Benchmarked on 97 real recordings | Varies | Fair | Fair |
| Screen-aware spelling (names and terms on screen) | ✅ | Some | ❌ | ❌ |
| Custom dictionary | ✅ | ✅ | ❌ | Some |
| Per-call cost tracking | ✅ | ❌ | — | — |
| CLI with JSON output | ✅ `ohaa` | ❌ | ❌ | Rare |
| Local data only, no account | ✅ | ❌ Sign-up required | ✅ | ✅ |

<sub>Features of other products change over time. The table summarizes common cases; check each product's official docs.</sub>

**Typical monthly cost** (100 dictations a day): fully local **\$0**; on-device transcription + DeepSeek cleanup about **\$0.39**; full cloud about \$3–5. There's no subscription. You pay model providers directly for what you use.

---

## ✨ Features (with screenshots)

### 📊 Home: your dictation stats at a glance

<p align="center">
  <img src="docs/screenshots/home.jpg" width="760" alt="Dictation totals for today, the past seven days or all time" />
</p>

- Switch between **Today, Last 7 days and All time** to see word count, time saved, speaking speed and dictation time.
- **Activity heatmap**, like GitHub's contribution graph, with current and longest streaks.
- **Cost tracking** by today / this month / all time, broken down per model across all three features.
- The top panel shows the active engine, where audio goes and all three shortcuts. Try a short dictation directly from Home.

### 🧠 Engine: three recognition modes, 29 models

<p align="center">
  <img src="docs/screenshots/engine.jpg" width="760" alt="Hybrid recognition with SenseVoice Small transcribing locally and DeepSeek editing the text" />
</p>

| Mode | Pipeline | What's uploaded | API key | Best for |
| --- | --- | --- | :---: | --- |
| ☁️ **Cloud** | Audio → audio LLM → text | Audio | Yes | Fastest, most accurate |
| 🛡️ **Local** | Audio → on-device model → text | **Nothing** | No | Privacy, offline use, zero cost |
| 🪄 **Hybrid** (recommended) | On-device transcription → cloud LLM cleanup | Text only | Yes | Balance of privacy, quality and cost |

- **29 speech models**: 7 direct audio models (Gemini, OpenAI, Qwen…), 10 transcription models (4 on-device + 6 cloud) and 12 cleanup models (DeepSeek, Qwen, Kimi, Zhipu GLM, MiniMax…).
- **On-device models**: Qwen3-ASR 0.6B (GPU-accelerated, about 1 s per minute of audio) and SenseVoice Small (tiny and fast even on CPU).
- **Every model shows benchmark data**: Chinese accuracy, mixed-language accuracy, latency, memory, download size and official pricing.
- **One-click presets**, with missing keys and models filled in on the spot. Test before you enable.
- **API keys managed per platform**: one Alibaba Cloud Bailian key unlocks 14 models. Official DeepSeek, Kimi, Zhipu, MiniMax, Gemini and OpenAI keys all work.
- **Any OpenAI-compatible endpoint**: Ollama, LM Studio, vLLM or your own gateway. Just enter a URL and key.
- Select-to-translate uses its own text model, independent of the speech setup.

### 🕘 History: replay, copy or re-run every utterance

<p align="center">
  <img src="docs/screenshots/history.jpg" width="760" alt="History filtered to entries with text, with search, date filters and export controls" />
</p>

- Filter by **type, date and outcome**. Search the result, source text or error message, or select a day on the heatmap to see its history.
- Click the text to copy it. If you keep recordings, you can **replay them or try another model**. Translations include the original text.
- **Export to Markdown / JSON / CSV.**
- Everything stays on your machine.

### 📖 Dictionary for names and technical terms

<p align="center">
  <img src="docs/screenshots/dictionary.jpg" width="760" alt="Search the dictionary, filter learned and manually added terms, or import a list" />
</p>

- Automatic learning is on by default. Ohaa tries to remember names that appear in three separate dictations. On Mac, correcting Cloud Code to Claude Code in a supported text field can also teach the spelling. Filter by source, remove terms or turn learning off.
- Add names, products and jargon (Claude, Cursor, subagent…). Voice input and voice translation will use your spelling.
- **Bulk import** from a single-column CSV or a one-word-per-line text file.
- Stored locally and sent to the recognition model with each request. In Local mode it never leaves your machine.

### ⚙️ Settings: screen-aware spelling, live preview, 12 themes

<p align="center">
  <img src="docs/screenshots/settings.jpg" width="760" alt="General settings for previews, recording retention, screen context, number formatting, Chinese script and themes" />
</p>

- **Screen context** helps Ohaa spell names and technical terms. When you use a cloud model, parts of the on-screen text may be sent with the request.
- **Live preview** shows the text on the floating bar as you speak.
- **Arabic numerals** are optional and off by default. When enabled, Ohaa converts clear Chinese numbers in the final dictation, such as 零点八 to 0.8. Previews, original text and translations stay unchanged.
- **Output script**: Simplified Chinese, Traditional (Hong Kong) or Traditional (Taiwan).
- **12 color themes**: Ink, Cinnabar, Amber, Jade, Teal, Azure, Indigo, Iris, Rose, Titanium, Desert, Slate.
- **UI languages**: English, Simplified and Traditional Chinese. Also launch at login, custom hotkeys and multiple translation targets.

---

## ⚡ Benchmarks

**On-device transcription speed** (median per utterance over 97 real recordings):

| Device | Acceleration | Model | Latency |
| --- | --- | --- | --- |
| Apple silicon Mac | Metal | Qwen3-ASR 0.6B | **231 ms** |
| Windows + RTX 4060 Ti | Vulkan | Qwen3-ASR 0.6B | **240 ms** |
| Apple silicon Mac | CPU | SenseVoice Small | 145 ms |
| Windows (i5-13400F) | CPU | SenseVoice Small | 463 ms |

- **End to end**: in Hybrid mode, **1.2–1.75 s** from pressing stop to text on screen.
- **Quality**: 97 real recordings (42.5 minutes of Chinese, mixed Chinese-English and English) were scored 0–5 on one rubric. Qwen3-ASR scored 4.32 on Chinese and 4.02 on mixed speech.
- **Select-to-translate**: DeepSeek V4.1 Flash got the target language right in 36/36 tests, with a median of 0.87 s.
- GPUs are used automatically (Metal / Vulkan on NVIDIA, AMD and Intel), with automatic CPU fallback.

<details>
<summary><b>On-device model details</b></summary>

| Model | Score | Size | Mac | Windows |
| --- | --- | --- | --- | --- |
| `qwen3-asr-0.6b-q8` (default) | 4.14–4.16 | 850 MB | Metal 231 ms | Vulkan 240 ms |
| `sensevoice-small-q8` | 3.94 | 253 MB | Metal 73 ms | Vulkan 107 ms |
| `qwen3-asr-0.6b-int8` | 4.02–4.06 | 987 MB | CPU 1081 ms | CPU 3388 ms |
| `sensevoice-small-int8` | 3.75–3.78 | 237 MB | CPU 145 ms | CPU 463 ms |

For the methodology, see [evaluation.md](docs/evaluation.md) and [speech-recognition-results.md](docs/speech-recognition-results.md).

</details>

## 💸 Presets and cost

| Preset | Mode | Route | Monthly cost* |
| --- | --- | --- | --- |
| Fully local | Local | Qwen3-ASR 0.6B (on device) | **\$0** |
| Local + DeepSeek (recommended) | Hybrid | Qwen3-ASR 0.6B (on device) → DeepSeek V4.1 Flash | **≈ \$0.39** |
| Bailian cloud | Hybrid | Qwen3 ASR Flash → DeepSeek V4.1 Flash | ≈ \$3.02 |
| Gemini | Cloud | Gemini 3.6 Flash | ≈ \$5.29 |

<sub>* Estimated at 100 dictations/day, 26 s each (the average of 97 real recordings), 30 days/month, at official provider prices. Intel Macs use the CPU build of SenseVoice Small.</sub>

## 🔒 Privacy and security

- **Fully offline option**: in Local mode, audio is processed only on your device. Nothing is uploaded and no API key is needed.
- **No account, no relay server, no telemetry.** Audio or text goes straight to the provider you choose, with your own key.
- **Encrypted keys**: macOS Keychain on Mac, DPAPI on Windows.
- **Local data only**: history, recordings, dictionary and settings live in one folder (`~/.ohaa` by default), which you can move to another disk. `ohaa uninstall` removes everything.
- **Logs never contain what you said**, only lengths, timings and usage.
- **Signed and notarized**: the Mac build is Developer ID signed and Apple notarized, and every installer has a SHA-256 checksum.
- **Model downloads** are resumable and SHA-256 verified, from ModelScope or Hugging Face.

## 🚀 Install

| System | Download | Notes |
| --- | --- | --- |
| macOS 13+ (Apple silicon) | [Ohaa-arm64.dmg](https://github.com/lt2236465917-design/Ohaa/releases/latest/download/Ohaa-arm64.dmg) | Drag into Applications |
| macOS 13+ (Intel) | [Ohaa-x64.dmg](https://github.com/lt2236465917-design/Ohaa/releases/latest/download/Ohaa-x64.dmg) | Same |
| Windows 10 (1809+) / 11, 64-bit | [Ohaa-Setup-x64.exe](https://github.com/lt2236465917-design/Ohaa/releases/latest/download/Ohaa-Setup-x64.exe) | No admin rights needed. If SmartScreen appears, click "More info → Run anyway" |

**Terminal install** (includes the `ohaa` CLI)

```bash
# macOS
curl -fsSL https://github.com/lt2236465917-design/Ohaa/releases/latest/download/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://github.com/lt2236465917-design/Ohaa/releases/latest/download/install.ps1 | iex
```

On first launch, onboarding demos the three features, checks your hotkeys, grants permissions (Mac only) and opens the Engine page, where one click enables a preset. Every step can be skipped.

<details>
<summary><b>App vs terminal install / storage location</b></summary>

- The app is standalone: macOS permissions are granted to Ohaa itself, and it supports launch at login. The terminal install on macOS runs from your terminal, so permissions go to that terminal.
- On Windows both methods install the same files into `%USERPROFILE%\.ohaa` and add a Start menu entry.
- Both share settings, history and the `ohaa` command. Run one at a time.
- You can pick a different storage location at install time, and later change it in Settings › Advanced › Storage location or with `ohaa move <folder>`. The disk must be APFS, Mac OS Extended or NTFS (exFAT and FAT32 aren't supported).
- Append `.sha256` to any download link for its checksum.

</details>

## ❓ FAQ

<details>
<summary><b>Is there a free, open-source alternative to Wispr Flow or Typeless?</b></summary>

Yes, Ohaa. It's MIT-licensed and gives you the same "speak → AI cleanup → typed at cursor" flow, plus offline recognition, voice translation, select-to-translate and your choice of model, with no subscription.

</details>

<details>
<summary><b>Can it run fully offline?</b></summary>

Yes. In Local mode, Qwen3-ASR or SenseVoice runs on your machine, nothing is uploaded, and no API key is needed. AI cleanup and translation need an LLM, which can also be local through Ollama or LM Studio.

</details>

<details>
<summary><b>Do I need a GPU?</b></summary>

No. Ohaa needs macOS 13+ (Apple silicon or Intel) or 64-bit Windows 10/11. It uses Metal / Vulkan when available and falls back to the CPU. SenseVoice Small takes a few hundred milliseconds per utterance on an ordinary CPU.

</details>

<details>
<summary><b>How is this different from Whisper?</b></summary>

Whisper is a speech recognition model. Ohaa is a complete dictation app with global hotkeys, a floating bar, AI cleanup, typing at the cursor, a dictionary, history, cost tracking and translation. For on-device recognition it uses Qwen3-ASR and SenseVoice, which handle Chinese and mixed Chinese-English especially well.

</details>

## 🧑‍💻 For developers

- **The CLI can do everything the app can**: switch modes and models, manage keys, download models, query history and cost. `status`, `history` and `usage` support `--json` for scripts and AI agents.
- **Pluggable architecture**: each provider implements one interface (strategy pattern). The three features are independent and share only low-level pieces such as keys and checks.
- **Quality gates**: 1500+ unit tests, 54 installer tests, Biome linting and UI spec checks, all run by `npm run check`.

```bash
git clone https://github.com/lt2236465917-design/Ohaa.git && cd Ohaa
npm install
npm start          # same as the ohaa command
npm run check      # lint and all tests
```

```mermaid
flowchart LR
  A["⌨️ Hotkey"] --> B["🎙️ Record"]
  B -- Cloud --> D["🤖 Audio LLM<br/>transcribe, clean up or translate"]
  B -- Hybrid --> L["💻 On-device or cloud transcription"]
  L --> P["🤖 LLM cleanup or translation"]
  B -- Local --> Q["💻 On-device model"]
  D --> E["📋 Typed at cursor"]
  P --> E
  Q --> E
  A --> S["📖 Selected text"]
  S --> T["🤖 Text model translation"]
  T --> K["🪟 Card below the selection"]
```

More in [development.md](docs/development.md) and [implementation-notes.md](docs/implementation-notes.md).

## 📚 Reference

<details>
<summary><b>⌨️ Commands</b></summary>

| Command | Description |
| --- | --- |
| `ohaa` | Start; shows status if already running |
| `ohaa stop` / `restart` | Stop / restart |
| `ohaa status [--json]` | Status, keys, permissions and usage |
| `ohaa update` | Update to the latest version |
| `ohaa history [-n count] [--json]` | History (including translations), newest first |
| `ohaa usage [--json]` | Cost, tokens and latency per model |
| `ohaa dict [--json]` | Show the dictionary |
| `ohaa dict add` / `remove <word>…` | Add / remove words |
| `ohaa dict import <file>` | Import from a single-column CSV or one-word-per-line text; existing words are skipped |
| `ohaa mode [native\|local\|private]` | Show or switch mode (Cloud / Hybrid / Local) |
| `ohaa model [<provider>[/<model>]]` | Show or switch the direct audio model |
| `ohaa transcriber [<model>]` | Show or switch the transcription model |
| `ohaa transcriber download` / `cancel` / `delete <model>` | Download / cancel / delete an on-device model |
| `ohaa polish [<provider>/<model>]` | Show or switch the cleanup model |
| `ohaa model check` / `transcriber check` / `polish check` | Test the model |
| `ohaa key [<provider>]` | Set a key; accepts piped input (`pbpaste \| ohaa key`) |
| `ohaa key --forget [<provider>]` | Delete a saved key |
| `ohaa config` / `config set` / `config unset` | Show settings / set one / reset to default |
| `ohaa theme [name]` | Show or switch the theme |
| `ohaa settings` | Open settings |
| `ohaa logs [-n lines] [-f]` | Show logs |
| `ohaa move [<folder>]` | Move all files; without an argument, show the current location |
| `ohaa uninstall [--keep-data]` | Uninstall (asks for confirmation) |

- Direct providers: `gemini` / `openai` / `bailian`. Cleanup providers: `deepseek` / `bailian` / `moonshot` / `zhipu` / `minimax` / `custom`. Custom endpoints also need `--url <address>`, plus optional `--params '<JSON>'`.
- Voice translation target: `config set translate.to`. Select-to-translate: `config set lookup.model`, `config set lookup.to`.

</details>

<details>
<summary><b>⚙️ Settings and hotkey syntax</b></summary>

| Name | Default | Description |
| --- | --- | --- |
| `hotkey.dictate` | `["AltRight"]` | Voice input hotkey |
| `hotkey.translate` | `["AltRight+Space"]` | Voice translation hotkey |
| `hotkey.lookup` | `["AltRight+Enter"]` | Select-to-translate hotkey; can be cleared |
| `hotkey.cancel` | `["Escape"]` | Cancel dictation / close the translation card |
| `mode` | `native` | `native` (Cloud) / `local` (Hybrid) / `private` (Local) |
| `model` | `gemini/gemini-3.6-flash` | Direct audio model, `provider/model` |
| `thinking` | `MINIMAL` | Gemini thinking level: `MINIMAL` / `LOW` / `MEDIUM` / `HIGH` |
| `transcriber` | `qwen3-asr-0.6b-q8` | Hybrid mode transcription model |
| `privateTranscriber` | `qwen3-asr-0.6b-q8` | Local mode on-device model |
| `polish` | `deepseek/deepseek-flash` | Cleanup model, `provider/model` |
| `customUrl` / `customParams` | empty | Address / extra request params (JSON) of a custom OpenAI-compatible cleanup service |
| `translate.to` | `["en"]` | Voice translation targets; the first is the default |
| `lookup.to` | `zh-CN` | Select-to-translate target |
| `lookup.model` | `deepseek/deepseek-flash` | Select-to-translate text model |
| `lookup.customUrl` / `lookup.customParams` | empty | Custom service for select-to-translate |
| `modelSource` | `cn` | Download source: `cn` / `original` |
| `acceleration` | `auto` | `auto` / `cpu` |
| `localModelMemory` | `resident` | `resident` / `1m` / `5m` / `10m` / `30m` (unload when idle) |
| `barHint` | `on` | Key hints on the floating bar |
| `livePreview` | `on` | Live preview of recognized text |
| `dockIcon` | `on` | Show Ohaa in the Mac Dock |
| `outputScript` | `simplified` | `simplified` / `traditional-hk` / `traditional-tw` |
| `theme` | `ink` | `ink` / `cinnabar` / `amber` / `jade` / `teal` / `azure` / `indigo` / `iris` / `rose` / `titanium` / `desert` / `slate` |
| `language` | `system` | `system` / `en` / `zh-CN` / `zh-TW` |

- Settings are saved in `~/.ohaa/settings.json`.
- **Hotkey syntax**: a list of combos using [`KeyboardEvent.code`](https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_code_values) names (`AltRight`, `MetaRight`, `ControlRight`, `Fn`, `Space`, `Enter`, `KeyK`, `F13`…), with two keys joined by `+`. One combo: `ohaa config set hotkey.dictate ControlRight+F9`. Several: `'["AltRight","Fn"]'`.
- A combo has at most two keys, and cancel takes a single non-modifier key. Combos that clash with system or common shortcuts can't be bound (⌘ or ⌃ + letter, the Windows key, Left Alt + Space / Return on Windows), and neither can left-modifier-only combos, Shift alone or CapsLock.
- Language codes look like `en`, `ja`, `zh-CN`. Set several with `ohaa config set translate.to en,ja`.
- Self-hosted models use `custom/<model>` with an address like `http://127.0.0.1:11434/v1`. Extra params go in JSON, e.g. `{"reasoning_effort": "minimal"}`. To unload when idle, use `{"keep_alive": "5m"}` for Ollama or `{"ttl": 300}` for LM Studio.
- Environment variables override settings temporarily: `OHAA_HOTKEY_DICTATE`, `OHAA_MODE`, `OHAA_MODEL`, `OHAA_TRANSLATE_TO`, `OHAA_LOOKUP_MODEL` and so on. Key variables take priority over saved keys: `GEMINI_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `BAILIAN_API_KEY`, `MOONSHOT_API_KEY`, `ZHIPU_API_KEY`, `MINIMAX_API_KEY`, `OHAA_CUSTOM_API_KEY`, `OHAA_LOOKUP_CUSTOM_API_KEY`.

</details>

<details>
<summary><b>🔐 Permissions</b></summary>

| macOS permission | Used for |
| --- | --- |
| Microphone | Recording (voice input, voice translation) |
| Input Monitoring | Listening for your hotkeys only |
| Accessibility | Simulating ⌘V to type text, reading selected text, intercepting `esc` and hotkey combos |

Windows only needs microphone access. With a terminal install, permissions go to the terminal running Ohaa.

</details>

<details>
<summary><b>🗂️ Files</b></summary>

| File | Description |
| --- | --- |
| `settings.json` | Settings |
| `vocabulary.json` | Dictionary |
| `<provider>-key.bin` | Encrypted keys |
| `data/history.db` | History and cost records |
| `data/Recordings/` | Recordings |
| `logs/main.log` | Logs (never what you said) |
| `models/` | On-device models |

Everything lives in the storage location (`~/.ohaa/` by default, `%USERPROFILE%\.ohaa\` on Windows) and is readable only by your user. Key files can't be decrypted if copied elsewhere.

</details>

<details>
<summary><b>🩺 Troubleshooting</b></summary>

| Symptom | Fix |
| --- | --- |
| Hotkey does nothing | Run `ohaa status` to see what's missing, then `ohaa restart` |
| Key shows "unverified" | Get online and run `ohaa status` |
| Check fails though the key is right | `ohaa model check` to see the response; `ohaa config unset model` to reset |
| "Local mode doesn't support voice translation" | Switch to Cloud or Hybrid on the Engine page |
| Translation card says no text was selected | Select the text and press again; on macOS, grant Accessibility |
| Some hotkeys stop working on macOS | An app has Secure Input on (a password field, or Secure Keyboard Entry in a terminal); it recovers once that's off |
| Doesn't work in some Windows windows | That window runs as administrator, so Windows won't forward keys to it |
| No menu bar icon | The notch can hide extra icons. ⌘-drag some out, or run `ohaa settings` |
| Ohaa can't find its folder | If the storage is on an external drive, connect it first |

</details>

<details>
<summary><b>🔄 Update and uninstall</b></summary>

- **Update**: Settings › Advanced › Software update, or `ohaa update`. The update downloads and verifies in the background before replacing anything. Settings, keys, history, recordings and dictionary are kept.
- **0.10.1 and earlier** need one manual reinstall. Before downgrading to 0.11.0 or earlier, run `ohaa move ~`.
- **Uninstall**: `ohaa uninstall` removes the folder, command, locator file and Keychain entries. Add `--keep-data` to keep your data. If you only installed the app, quit it and move it to the Trash.

</details>

## 🤝 Contributing

[Issues](https://github.com/lt2236465917-design/Ohaa/issues) and pull requests are welcome. If Ohaa saves you typing, please give it a ⭐ so more people can find it.

## License and credits

- [MIT](LICENSE).
- Built on [SpeakMore](https://github.com/zephyr4123/speakmore) (MIT) by Zephyr Huang.
- The three avatars in the onboarding demo (`src/renderer/onboarding/avatars/`) are free-to-use stock photos: [Pexels 7705905](https://www.pexels.com/photo/7705905/) (ShotPot), [Pexels 3936894](https://www.pexels.com/photo/3936894/) (Татьяна Танатова), [Unsplash 0-LBoX_pAiA](https://unsplash.com/photos/0-LBoX_pAiA) (Adi Probo), under the Pexels and Unsplash licenses.
- Third-party product and model names belong to their owners and are mentioned only to describe compatibility and comparisons.

<sub>Keywords: AI dictation, voice typing, speech to text, voice input, offline dictation, local speech recognition, on-device ASR, voice translation, select to translate, Mac dictation app, Windows dictation app, Qwen3-ASR, SenseVoice, DeepSeek, Gemini, OpenAI, Ollama, open-source Wispr Flow alternative, Typeless alternative, Superwhisper alternative.</sub>
