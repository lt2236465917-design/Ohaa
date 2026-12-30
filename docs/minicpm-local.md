# 在 Ohaa 使用本机 MiniCPM

Ohaa 负责连接模型。请先下载权重并启动本机服务，保持服务运行。两种渠道均免 API Key，按 ¥0 记账。首次使用混合识别，还要在引擎页下载 Qwen3-ASR 0.6B Q8。换成云端转文字时，该环节仍需对应密钥并可能产生费用。

## MiniCPM5 整理与翻译

按 [OpenBMB 的部署指南](https://github.com/OpenBMB/MiniCPM) 准备带 MiniCPM5 支持的 llama-server 和 GGUF 文件。以下命令二选一，按实际情况替换权重路径。15B 是 MoE，每次激活 2.5B 参数，建议 32 GB 以上内存。16 GB 电脑可先试 2B。

```sh
llama-server -m /models/MiniCPM5-15B-A2.5B-Q4_K_M.gguf -a minicpm5-15b-a2.5b --host 127.0.0.1 --port 11434 -c 8192 --jinja --min-p 0
llama-server -m /models/MiniCPM5-2B-Q4_K_M.gguf -a minicpm5-2b --host 127.0.0.1 --port 11434 -c 8192 --jinja --min-p 0
```

用 `curl http://127.0.0.1:11434/v1/models` 核对模型别名。单模型服务换型号时要同步更换加载的权重。在「引擎」的推荐方案选对应的 MiniCPM5，即可用于语音输入整理和语音翻译。划词翻译独立选择「OpenBMB MiniCPM」下的同一型号。CLI 也可直接切换。

```sh
ohaa mode local --transcriber qwen3-asr-0.6b-q8 --polish minicpm/minicpm5-15b-a2.5b
ohaa mode local --transcriber qwen3-asr-0.6b-q8 --polish minicpm/minicpm5-2b
ohaa config set lookup.model minicpm/minicpm5-2b
```

## MiniCPM-o 4.5 音频直出

这条路线直接把 WAV 和提示词交给模型，无需 Qwen3-ASR。Ohaa 需要监听在本机 11435 的 OpenAI 兼容音频服务，支持 `POST /v1/chat/completions`、模型别名 `minicpm-o-4.5`、`input_audio`（WAV base64）及文本回复。

**注意接口版本。** [OpenBMB 官方 llama.cpp-omni](https://github.com/OpenBMB/llama.cpp-omni) 的 [server-omni.cpp](https://github.com/OpenBMB/llama.cpp-omni/blob/main/tools/server/server-omni.cpp) 使用 `/v1/stream/*`。仅更换端口无法让该版本接收 Chat Completions。使用此后端时，在源码目录构建并启动模型进程，另需支持该协议转换的本机网关。下面只启动后端，给网关留出 11435。

```sh
cmake -S . -B build
cmake --build build --target llama-omni-server -j
./build/bin/llama-omni-server --host 127.0.0.1 --port 9060 --model /models/MiniCPM-o-4_5-Q4_K_M.gguf -ngl 99 --ctx-size 8192
curl http://127.0.0.1:9060/health
```

网关需要负责初始化、音频预填充和解码，将结果返回到 `choices[0].message.content`。Ohaa 不附带网关。如果使用原生支持上述 OpenAI 音频接口的服务，可直接让它监听 11435。在「引擎」选择「本机 · MiniCPM-o 4.5」并测试，或运行以下命令。

```sh
ohaa mode native --model minicpm-o/minicpm-o-4.5
ohaa model check minicpm-o
```

## 修改地址

在启动 Ohaa 后台进程的环境中设置 `OHAA_MINICPM_URL`（默认 `http://127.0.0.1:11434/v1`）或 `OHAA_MINICPM_O_URL`（默认 `http://127.0.0.1:11435/v1`），再重启后台。可填完整的 Chat Completions 地址。仅接受 HTTP 或 HTTPS 的 127.0.0.1、localhost、[::1]，禁止重定向。请确保本机服务本身也在本地推理。
