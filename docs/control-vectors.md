[Home](../README.md) · [简体中文](control-vectors.zh-CN.md)

# Try two writing styles on one model

Compare “summarize in one sentence” with “lead with the conclusion, then explain.” Both experiments can reuse the same baseline answers.

1. Open control vectors under Models. Select a local model and generate baseline answers. You can pause and resume this step. The answers live in `data/answers.json`.
2. Enter a direction and generate paired rewrites. Review repeated words and overall length shifts before choosing samples.
3. Extract a vector and attach it to a compatible model. Ask the same question at different strengths. Set the slider to zero to disable it.

Already have a compatible GGUF vector? Put it in `control_vectors/` and go straight to loading it. For custom baselines, use this format.

```json
{"samples":[{"question":"What is rain?","answer":"Rain is water falling from clouds in drops."}]}
```

## Extraction tool

Only extraction needs [vector-forge](../tools/vector-forge/forge.cpp). Compile as C++17 with the matching llama.cpp `include` and `ggml/include` headers. Link llama, ggml and ggml-base. Place the executable and matching libraries in `apps/tools/vector-forge/`. Name it `vector-forge.exe` on Windows.

Standard engines support additive vectors. Orthogonal projection requires a [patched engine](https://github.com/jinanzhi/igpu-moe-speculative-opt) with `--cvec-mode project`. Hot switching depends on engine support. Changes to active weights can require context recomputation.
