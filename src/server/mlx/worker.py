"""One on-device MLX model. Only protocol frames go to the private pipe."""

import base64
import json
import os
import sys
from pathlib import Path


def offline(event, _args):
    if event in {"socket.connect", "socket.bind", "socket.getaddrinfo", "socket.sendto", "socket.sendmsg"}:
        raise PermissionError("MLX worker is offline")


def recognizer(directory):
    import numpy as np
    from mlx_qwen3_asr import Session

    session = Session(model=directory, tokenizer_model=directory)

    def transcribe(request):
        samples = np.frombuffer(base64.b64decode(request["audio"], validate=True), dtype="<f4")
        if not samples.size or not np.isfinite(samples).all():
            raise ValueError("Invalid PCM")
        result = session.transcribe(samples, context=", ".join(request["vocabulary"]))
        if getattr(result, "truncated", False):
            raise ValueError("Incomplete transcript")
        return {"text": result.text.strip()}

    return transcribe


def editor(runtime, directory, mx):
    local = {"local_files_only": True, "trust_remote_code": False}
    if runtime == "mlx-vlm":
        import mlx_vlm as backend

        model, processor = backend.load(directory, **local)
    else:
        import mlx_lm as backend

        model, processor = backend.load(directory, trust_remote_code=False, tokenizer_config=local)
    tokenizer = getattr(processor, "tokenizer", processor)

    def complete(request):
        # Format exactly once. MiniCPM5-MoE takes token IDs via input_ids,
        # whereas the 2B text-only backend accepts the ID sequence as prompt.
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
        last = None
        for chunk in chunks:
            parts.append(chunk.text)
            last = chunk
        if last is None or last.finish_reason not in {"stop", "length"}:
            raise ValueError("Incomplete response")
        return {
            "text": "".join(parts).strip(),
            "finish": last.finish_reason,
            "input": int(last.prompt_tokens),
            "output": int(last.generation_tokens),
        }

    return complete


def load(runtime, options):
    directory = Path(options["dir"]).resolve(strict=True)
    family = {"mlx-qwen3-asr": "qwen3_asr", "mlx-lm": "llama", "mlx-vlm": "minicpm5_moe"}[runtime]
    config = json.loads((directory / "config.json").read_text(encoding="utf-8"))
    if config.get("model_type") != family or not any(directory.glob("*.safetensors")):
        raise ValueError("Incompatible checkpoint")
    if config.get("auto_map") or config.get("model_file"):
        raise ValueError("Custom model code is disabled")

    import mlx.core as mx

    # The library backends create their generation streams on import.
    if options["cpu"]:
        mx.set_default_device(mx.cpu)
    elif not mx.metal.is_available() or mx.default_device().type != mx.gpu:
        raise RuntimeError("Metal unavailable")
    process = recognizer(str(directory)) if runtime == "mlx-qwen3-asr" else editor(runtime, str(directory), mx)
    mx.synchronize()
    return process, mx


def main(runtime, pipe):
    def reply(data):
        print(json.dumps(data, ensure_ascii=False), file=pipe, flush=True)

    phase = "load"
    try:
        process, mx = load(runtime, json.loads(sys.stdin.buffer.readline()))
        reply({"loaded": True})
        phase = "inference"
        for line in sys.stdin.buffer:
            result = process(json.loads(line))
            mx.synchronize()
            reply(result)
    except Exception as error:
        # Exceptions from the model, tokenizer and JSON parser can contain
        # private dictation. Limit diagnostics to the phase and exception type.
        reason = type(error).__name__
        if phase == "load" and isinstance(error, ModuleNotFoundError) and error.name and error.name.isidentifier():
            reason += f": {error.name}"
        reply({"error": f"MLX {phase} failed ({reason})"})


if __name__ == "__main__":
    os.environ.update(
        HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_IMPLICIT_TOKEN="1",
        HF_HUB_DISABLE_TELEMETRY="1", HF_TOKEN_PATH=os.devnull, TOKENIZERS_PARALLELISM="false",
    )
    sys.addaudithook(offline)
    # -I -S omits implicit .pth scripts, user packages, sitecustomize and the
    # current directory. Use only the selected app bundle or development venv.
    library = f"python{sys.version_info.major}.{sys.version_info.minor}"
    sys.path.append(str(Path(sys.executable).parents[1] / "lib" / library / "site-packages"))
    with os.fdopen(3, "w", encoding="utf-8") as channel:
        main(sys.argv[1], channel)
