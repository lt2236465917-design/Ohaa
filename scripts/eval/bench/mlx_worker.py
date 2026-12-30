"""One offline, persistent MLX model. Only protocol replies go to fd 3."""

import base64
import json
import os
import sys
from importlib import import_module
from importlib.metadata import version
from pathlib import Path
from time import perf_counter


class SetupError(Exception):
    """Messages here contain only fixed diagnostics, never samples or file paths."""


def deny_network(event, _args):
    if event in {"socket.connect", "socket.bind", "socket.getaddrinfo", "socket.sendto", "socket.sendmsg"}:
        raise SetupError("MLX 离线评测禁止网络访问")


def load_runtime(runtime, probe):
    global mx, np
    import mlx.core as mx
    import numpy as np

    if not mx.metal.is_available() or mx.default_device().type != mx.gpu:
        raise SetupError("MLX 未使用 Metal GPU")
    if runtime == "mlx-audio":
        # A cold-start measurement must not load unrelated ASR families.
        if probe:
            for family in ("qwen3_asr", "sensevoice", "fun_asr_nano", "fireredasr2"):
                import_module(f"mlx_audio.stt.models.{family}")
            import_module("sentencepiece")
            getattr(import_module("transformers"), "WhisperFeatureExtractor")
        return import_module("mlx_audio.stt.utils")
    if runtime == "mlx-audio-plus":
        # This class is imported lazily by Fun-ASR only when loading a checkpoint.
        getattr(import_module("transformers"), "AutoTokenizer")
        return import_module("mlx_audio.stt.models.funasr")
    if runtime == "mlx-qwen3-asr":
        return import_module("mlx_qwen3_asr")
    if runtime == "mlx-vlm":
        import_module("mlx_vlm.models.minicpm5_moe")
        return import_module("mlx_vlm")
    if runtime == "mlx-lm":
        return import_module("mlx_lm")
    raise SetupError("未知 MLX 运行库")


def local_tokenizer_only(directory):
    # The Qwen and Fun-ASR adapters pass trust_remote_code=True internally.
    # Override it in this single-checkpoint process, including nested tokenizers.
    from transformers import AutoTokenizer
    original = AutoTokenizer.from_pretrained

    def load(name, *args, **kwargs):
        path = Path(name).resolve(strict=True)
        if not path.is_relative_to(directory):
            raise SetupError("分词器路径超出模型目录")
        kwargs.update(local_files_only=True, trust_remote_code=False)
        return original(str(path), *args, **kwargs)

    AutoTokenizer.from_pretrained = staticmethod(load)


def complete(result, reached_limit=False):
    # The two Fun-ASR runtimes exclude EOS from their counts. Maxkuo flags
    # length stops explicitly. Never score a cut-off transcript as complete.
    if reached_limit or getattr(result, "truncated", False):
        raise SetupError("语音识别达到 token 上限，转写不完整")
    return result


def speech(backend, runtime, path, family):
    if runtime == "mlx-qwen3-asr" and family == "qwen3_asr":
        session = backend.Session(model=path, tokenizer_model=path)
        return lambda pcm, terms: complete(session.transcribe(pcm, context=", ".join(terms)))
    if runtime == "mlx-audio-plus" and family == "funasr":
        model = backend.Model.from_pretrained(path)
        mx.eval(model.parameters())

        def plus(pcm, terms):
            result = model.generate(pcm, temperature=0.0, initial_prompt=", ".join(terms) or None)
            return complete(result, len(result.tokens) >= model.config.max_tokens)

        return plus
    if runtime != "mlx-audio" or family not in {"qwen3_asr", "fun_asr_nano", "sensevoice", "fireredasr2"}:
        raise SetupError("语音模型与 MLX 运行库不兼容")
    if family == "fireredasr2":
        # Its beam search creates many different buffer sizes. Bound only
        # the reusable allocator cache in this dedicated evaluation process.
        mx.set_cache_limit(256 * 1024 * 1024)
    model = backend.load_model(path, strict=True)
    if family in {"qwen3_asr", "fun_asr_nano"}:
        def prompted(pcm, terms):
            result = model.generate(pcm, temperature=0.0, hotwords=terms or None)
            exhausted = family == "fun_asr_nano" and result.generation_tokens >= model.config.default_max_tokens
            return complete(result, exhausted)

        return prompted

    def plain(pcm, terms):
        if terms:
            raise SetupError("此语音模型不支持热词")
        return model.generate(mx.array(pcm))

    return plain


def elapsed(start):
    return round((perf_counter() - start) * 1000, 3)


def editor(backend, runtime, path, family):
    if family != {"mlx-lm": "llama", "mlx-vlm": "minicpm5_moe"}[runtime]:
        raise SetupError("文本模型与 MLX 运行库不兼容")
    # mlx-lm forwards only tokenizer_config to AutoTokenizer. mlx-vlm forwards
    # the same options directly to AutoProcessor.
    offline = {"trust_remote_code": False, "local_files_only": True}
    if runtime == "mlx-lm":
        model, processor = backend.load(path, trust_remote_code=False, tokenizer_config=offline)
    else:
        model, processor = backend.load(path, **offline)
    tokenizer = getattr(processor, "tokenizer", processor)

    def generate(request):
        start = perf_counter()
        # Use the local chat template once. Greedy decoding matches Ohaa's GGUF helper.
        ids = tokenizer.apply_chat_template(
            request["messages"], tokenize=True, add_generation_prompt=True,
            return_dict=False, enable_thinking=False,
        )
        if runtime == "mlx-vlm":
            chunks = backend.stream_generate(
                model, processor, prompt="", input_ids=mx.array([ids]), temperature=0.0,
                enable_thinking=False, max_tokens=request["maxTokens"],
            )
        else:
            chunks = backend.stream_generate(model, processor, prompt=ids, max_tokens=request["maxTokens"])
        parts = []
        first_token = first_text = last = None
        for chunk in chunks:
            if first_token is None and chunk.generation_tokens:
                first_token = elapsed(start)
            if first_text is None and chunk.text:
                first_text = elapsed(start)
            parts.append(chunk.text)
            last = chunk
        if last is None or last.finish_reason not in {"stop", "length"}:
            raise SetupError("文字整理未正常结束")
        return {
            "text": "".join(parts).strip(), "tokens": int(last.generation_tokens),
            "promptTokens": int(last.prompt_tokens), "ttftMs": first_token, "firstTextMs": first_text,
            "truncated": last.finish_reason == "length",
        }

    return generate


def load_local(backend, runtime, request):
    directory = Path(request["dir"]).resolve(strict=True)
    if not directory.is_dir() or not any(directory.glob("*.safetensors")):
        raise SetupError("缺少本地 MLX 权重")
    config = json.loads((directory / "config.json").read_text(encoding="utf-8"))
    family = config["model_type"]
    if config.get("model_file") or config.get("auto_map"):
        raise SetupError("评测不允许执行模型仓库的自定义代码")
    if runtime in {"mlx-lm", "mlx-vlm"}:
        return editor(backend, runtime, str(directory), family)
    if runtime != "mlx-qwen3-asr" and family in {"qwen3_asr", "funasr", "fun_asr_nano"}:
        local_tokenizer_only(directory)
    transcribe = speech(backend, runtime, str(directory), family)

    def recognize(request):
        samples = np.frombuffer(base64.b64decode(request["audio"], validate=True), dtype="<f4")
        if not np.isfinite(samples).all():
            raise SetupError("PCM 包含非有限数值")
        result = transcribe(samples, request["vocabulary"])
        text = result.text.strip()
        # The Plus decoder exposes Fun-ASR's silence token. Its native
        # mlx-audio counterpart removes it before joining segments. Only
        # suppress the standalone control token, never part of a phrase.
        if family == "funasr" and text == "/sil":
            text = ""
        return {"text": text}

    return recognize


def memory():
    return {
        "activeBytes": mx.get_active_memory(), "peakBytes": mx.get_peak_memory(),
        "cacheBytes": mx.get_cache_memory(),
    }


def diagnostic(error, phase):
    if isinstance(error, SetupError):
        return str(error)
    if isinstance(error, ModuleNotFoundError):
        return f"MLX 缺少依赖 {error.name}"
    if isinstance(error, ImportError) and "Metal device" in str(error):
        return "无法访问 Metal，请在支持 GPU 的 Apple Silicon 环境运行"
    return f"MLX {phase}失败（{type(error).__name__}）"


def main(runtime, reply):
    first = json.loads(sys.stdin.buffer.readline())
    phase = "运行库初始化"
    try:
        backend = load_runtime(runtime, first.get("probe", False))
        info = {"version": version(runtime), "mlxVersion": mx.__version__, "backend": "mlx-metal"}
        if first.get("probe"):
            # Check Metal execution independently of any network, weights or recording.
            mx.eval(mx.array([1]) + 1)
            reply(info)
            return
        phase = "本机模型加载"
        mx.reset_peak_memory()
        run = load_local(backend, runtime, first)
        mx.synchronize()
        reply({**info, **memory()})
    except Exception as error:
        reply({"error": diagnostic(error, phase)})
        return
    for line in sys.stdin.buffer:
        try:
            request = json.loads(line)
            mx.reset_peak_memory()
            start = perf_counter()
            result = run(request)
            mx.synchronize()
            reply({**result, "generationMs": elapsed(start), **memory()})
        except Exception as error:
            reply({"error": diagnostic(error, "推理")})


if __name__ == "__main__":
    os.environ.update(
        HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_IMPLICIT_TOKEN="1",
        HF_HUB_DISABLE_TELEMETRY="1", HF_TOKEN_PATH=os.devnull, TOKENIZERS_PARALLELISM="false",
    )
    sys.addaudithook(deny_network)
    with os.fdopen(3, "w", encoding="utf-8") as channel:
        main(sys.argv[1], lambda data: print(json.dumps(data, ensure_ascii=False), file=channel, flush=True))
