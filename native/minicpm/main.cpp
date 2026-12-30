// Ohaa's private pipe to the bundled GGUF runtime. No sockets, files or transcript logging.
#include "llama.h"
#include "omni-impl.h"
#include <algorithm>
#include <array>
#include <iostream>
#include <stdexcept>
#ifdef __APPLE__
#include <dispatch/dispatch.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#elif defined(_WIN32)
#include <fcntl.h>
#include <io.h>
#endif

omni_logger_state g_logger_state{GGML_LOG_LEVEL_ERROR, omni_log_callback_default, nullptr};

namespace {
constexpr size_t sampleRate = 16000;
constexpr size_t contextSize = 12288;
constexpr size_t batchSize = 512;
using Request = std::array<uint32_t, 5>;
using Response = std::array<uint32_t, 4>;

void require(bool ok) {
    if (!ok) throw std::runtime_error("inference failed");
}

#ifdef __APPLE__
// Overlap cold disk reads with Metal and tokenizer setup. Small advisory
// ranges let the loader read the header while the OS fetches later pages.
// Keep large MoE models demand-paged. A rejected hint never blocks inference.
bool prepareSmallModel(const char *path) {
    constexpr off_t maxSize = 2LL * 1024 * 1024 * 1024;
    constexpr off_t chunk = 64 * 1024 * 1024;
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return false;
    struct stat st{};
    if (fstat(fd, &st) != 0 || !S_ISREG(st.st_mode) || st.st_size > maxSize) {
        close(fd);
        return false;
    }
    const off_t size = st.st_size;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        for (off_t off = 0; off < size; off += chunk) {
            struct radvisory range{off, static_cast<int>(std::min(chunk, size - off))};
            if (fcntl(fd, F_RDADVISE, &range) == -1) break;
        }
        close(fd);
    });
    return true;
}
#endif

struct Engine {
    llama_context *ctx;
    const llama_vocab *vocab;
    llama_batch_ext *batch;
    audition_ctx *encoder;
    bool batchPrompt;
    llama_pos pos = 0;
    int audioTokens = 0;
    using Tokens = std::vector<llama_token>;
    Tokens cachedInstructions;

    void feed(const llama_token *ids, const float *embeddings, int count, size_t width = 0, bool logits = true) {
        require(pos + count <= contextSize);
        for (int offset = 0; offset < count;) {
            llama_batch_ext_clear(batch);
            int n = std::min<int>(batchSize, count - offset);
            for (int i = 0; i < n; ++i, ++offset) {
                int idx = ids ? llama_batch_ext_add_token(batch, 0, ids[offset])
                              : llama_batch_ext_add_embd(batch, 0, {embeddings + offset * width, 1, width});
                require(idx >= 0);
                llama_batch_ext_set_pos(batch, idx, &pos);
                ++pos;
            }
            llama_batch_ext_set_output_logits(batch, n - 1, logits && offset == count);
            require(llama_process(ctx, LLAMA_PROCESS_TYPE_DECODE, batch) == 0);
        }
    }

    void append(Tokens &tokens, const std::string &s, bool special = true) {
        if (s.empty()) return;
        const size_t start = tokens.size();
        tokens.resize(contextSize);
        int n = llama_tokenize(vocab, s.data(), s.size(), tokens.data() + start, contextSize - start, false, special);
        require(n >= 0);
        tokens.resize(start + n);
    }

    // Compare token IDs, not bytes: a different suffix can change the final BPE
    // token. Never reuse positions occupied by a recording, user text or reply.
    void instructions(const std::string &system) {
        Tokens head;
        if (!system.empty()) {
            append(head, "<|im_start|>system\n");
            append(head, system, false);
            append(head, "<|im_end|>\n");
        }
        append(head, "<|im_start|>user\n");
        append(head, "<|audio_start|>");
        auto memory = llama_get_memory(ctx);
        auto common = std::mismatch(head.begin(), head.end(), cachedInstructions.begin(), cachedInstructions.end());
        auto keep = static_cast<llama_pos>(common.first - head.begin());
        if (!keep || !llama_memory_seq_rm(memory, 0, keep, -1)) {
            llama_memory_clear(memory, true);
            keep = 0;
        }
        pos = keep;
        feed(head.data() + keep, nullptr, head.size() - keep, 0, false);
        cachedInstructions = std::move(head);
    }

    void audio(std::vector<float> &pcm) {
        // The audio projector pools ten 10 ms frames into one token. Each
        // independent encoder window must fit the 30-second position table.
        const size_t unit = sampleRate / 10;
        pcm.resize(((pcm.size() + unit - 1) / unit) * unit, 0);
        auto filters = audition_get_mel_filters(encoder);
        const size_t width = audition_n_mmproj_embd(encoder);
        require(width == llama_model_n_embd_inp(llama_get_model(ctx)));
        for (size_t offset = 0; offset < pcm.size();) {
            size_t length = std::min(pcm.size() - offset, 30 * sampleRate);
            std::vector<whisper_preprocessor::whisper_mel> mel;
            require(whisper_preprocessor::preprocess_audio(pcm.data()+offset, length, filters, mel));
            require(mel.size() == 1);
            audition_audio_f32 spec{mel[0].n_len, mel[0].n_mel, std::move(mel[0].data)};
            int n = audition_n_output_tokens(encoder, &spec);
            require(n > 0 && n <= 300);
            std::vector<float> buffer(width * n);
            audition_whisper_clear_kv_cache(encoder);
            require(audition_audio_encode(encoder, 4, &spec, buffer.data()));
            feed(nullptr, buffer.data(), n, width, false);
            audioTokens += n;
            offset += length;
        }
    }

    void run(const std::string &system, const std::string &user, const std::string &prefix,
             std::vector<float> &pcm, uint32_t limit) {
        pos = audioTokens = 0;
        const char *reply = "<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n";
        if (encoder) {
            instructions(system);
            audio(pcm);
            // Keep the original tokenization boundaries, but run only one
            // decode for the whole tail and request logits only at its end.
            Tokens tail;
            append(tail, "<|audio_end|>");
            append(tail, user, false);
            append(tail, reply);
            append(tail, prefix, false);
            feed(tail.data(), nullptr, tail.size());
        } else {
            llama_memory_clear(llama_get_memory(ctx), true);
            // Tokenize fields separately. Batch the 2B prompt, but preserve
            // the original decode boundaries for the batch-sensitive 15B MoE.
            Tokens prompt;
            auto text = [&](const std::string &s, bool special = true) {
                append(prompt, s, special);
                if (!batchPrompt) {
                    feed(prompt.data(), nullptr, prompt.size());
                    prompt.clear();
                }
            };
            if (!system.empty()) {
                text("<|im_start|>system\n");
                text(system, false);
                text("<|im_end|>\n");
            }
            text("<|im_start|>user\n");
            text(user, false);
            text(reply);
            text(prefix, false);
            if (batchPrompt) feed(prompt.data(), nullptr, prompt.size());
        }
        uint32_t input = pos;
        std::string result;
        std::unique_ptr<llama_sampler, decltype(&llama_sampler_free)> sampler(llama_sampler_init_greedy(), llama_sampler_free);
        uint32_t count = 0;
        for (;;) {
            llama_token t = llama_sampler_sample(sampler.get(), ctx, -1);
            if (llama_vocab_is_eog(vocab, t)) break;
            // Never return an unfinished sentence as a completed result.
            require(++count <= limit);
            char piece[1024];
            int size = llama_token_to_piece(vocab, t, piece, sizeof(piece), 0, false);
            require(size >= 0);
            result.append(piece, size);
            if (limit == 1) break;
            feed(&t, nullptr, 1);
        }
        Response h{uint32_t(result.size()), input, count, uint32_t(audioTokens)};
        std::cout.write(reinterpret_cast<char *>(h.data()), sizeof(h));
        std::cout.write(result.data(), result.size()).flush();
    }
};
}

int main(int argc, char **argv) {
    if (argc != 2 && argc != 3) return 1;
    bool batchPrompt = false;
#ifdef __APPLE__
    if (argc == 2) batchPrompt = prepareSmallModel(argv[1]);
#elif defined(_WIN32)
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    llama_backend_init();
    auto mp = llama_model_default_params();
    mp.n_gpu_layers = 99;
    auto *model = llama_model_load_from_file(argv[1], mp);
    if (!model) return 2;
    auto cp = llama_context_default_params();
    cp.n_ctx = contextSize;
    cp.n_batch = batchSize;
    auto *ctx = llama_init_from_model(model, cp);
    if (!ctx) return 3;
    auto *encoder = argc == 3 ? audition_init(argv[2], {true, GGML_LOG_LEVEL_ERROR}) : nullptr;
    if (argc == 3 && !encoder) return 4;
    auto *batch = llama_batch_ext_init(ctx);
    Engine engine{ctx, llama_model_get_vocab(model), batch, encoder, batchPrompt};
    Request h{};
    try {
        while (std::cin.read(reinterpret_cast<char *>(h.data()), sizeof(h))) {
            require(h[0] <= 1024*1024 && h[1] <= 1024*1024 && h[2] <= 600*sampleRate && h[3] <= contextSize && h[4] <= 256);
            require((encoder != nullptr) == (h[2] != 0));
            std::string system(h[0], ' '), user(h[1], ' '), prefix(h[4], ' ');
            std::vector<float> audio(h[2]);
            std::cin.read(system.data(), system.size()).read(user.data(), user.size()).read(prefix.data(), prefix.size());
            if (!audio.empty()) std::cin.read(reinterpret_cast<char *>(audio.data()), audio.size()*sizeof(float));
            require(std::cin.good());
            engine.run(system, user, prefix, audio, h[3]);
        }
    } catch (...) {
        return 5;
    }
    llama_batch_ext_free(batch);
    if (encoder) audition_free(encoder);
    llama_free(ctx);
    llama_model_free(model);
    llama_backend_free();
}
