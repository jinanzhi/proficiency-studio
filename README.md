**English** · [简体中文](README.zh-CN.md)

# Proficiency Studio

**Run local models and desktop tools on one laptop.** Proficiency Studio manages conversations and artifacts with Electron, Node.js and SQLite. It frees memory for image generation and restores the inference cache when the configuration matches. Connect llama.cpp or an OpenAI-compatible service.

[Windows x64 installer](https://github.com/jinanzhi/proficiency-studio/releases/download/v1.2.1/Proficiency-Studio-Setup-1.2.1-x64.exe) · [Setup and model downloads](docs/setup.md) · [Run from source](docs/development.md) · [Release notes](CHANGELOG.md)

[![Windows CI](https://github.com/jinanzhi/proficiency-studio/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/jinanzhi/proficiency-studio/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![Model settings in Proficiency Studio](docs/studio.png)

[Check the Windows download](docs/windows-release.md) · [Build the Vulkan engine](https://github.com/jinanzhi/igpu-moe-speculative-opt/blob/main/patches/STUDIO.md) for live control vectors and early KV checkpoints during tool calls.

## Engineering highlights

| Problem | Implementation | Code |
| --- | --- | --- |
| Chat and image generation compete for memory | Check available memory before heavy tools and unload the language model when needed. Compatible single-slot engines can save KV state and restore it after configuration checks. One restart reused 5,694 tokens and processed 14 new ones. | [Scheduling](desktop/tools.cjs) · [KV restore](desktop/lib/kv-transfer.cjs) |
| Large embedding tables in later shards | Scan GGUF shards for per-layer embedding tensors and enable lazy loading on compatible engines. | [Runtime](desktop/runtime.cjs) |
| Automation interrupts desktop work | Use a dedicated browser, Windows controls and a virtual pointer tied to a window capture. Load foreground input separately. | [Browser](desktop/browser_kit.py) · [Desktop](desktop/desktop_kit.py) |
| Style changes introduce repetitive wording | Reuse baseline replies, generate paired rewrites and compare word frequency and length against the originals before extracting a control vector. | [Corpus review](desktop/corpus-review.cjs) · [Extraction](tools/vector-forge/forge.cpp) |
| Duplicate uploads and scattered outputs | Deduplicate uploads by content and manage them independently. Keep generated files with their conversation, with cards for launching games and previewing web pages and 3D models. | [Attachments](desktop/attachments.cjs) · [Game launcher](desktop/lib/session-games.cjs) |
| Repeated context processing | Keep common tools in a stable order and load specialist tools on demand. One four-turn replay took 31.67 seconds, down from 67.80. | [Tool registry](desktop/lib/tool-registry.cjs) |

## Run your first task

1. Run the installer. With an API key, choose **Add Model Provider** and enter the base URL, key and model ID. For offline use, get the two downloads below. Ask “What is a cache in one sentence?” to check the connection.
2. Pick a tool-capable model, switch to **Execute** and try this prompt. Open the game card in the conversation to play.

> Build a single-file HTML game about a pelican delivering fish by bicycle. Press Space to jump over puddles. Make the fish bounce in the basket on landing. Show the score.

Press Space to test jumping and check the score. With [browser automation](docs/setup.md#python-tool-setup) installed, the model can run the check too.

Choose **Read-only** for research. Execute mode allows direct uploads of session files. Use **Save As** to keep work after deleting the conversation.

## Required downloads

The installer includes Electron and SQLite. An API connection needs only the provider settings. **Local chat needs both items below.** All paths start at **Models → Local Model Library → Open resource folder**.

| Feature | Download | Location | What depends on it |
|---|---|---|---|
| Inference engine | [llama.cpp CPU](https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-cpu-x64.zip) · [Vulkan](https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-vulkan-x64.zip) | `apps/llama/llama-server.exe` | The local server needs the executable and matching DLLs. |
| Chat model | [Qwen3 0.6B Q8_0](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf) | `models/Qwen3-0.6B-Q8_0.gguf` | The local library needs at least one chat model. |

Pick CPU or Vulkan. Extract the server with its DLLs. Choose **Import GGUF**, select the model and click **Save & Apply**. The 0.6B model is a chat smoke test. Use a stronger tool-calling model for projects.

**When should I build from source?** Start with the official package. Follow the [Vulkan build guide](https://github.com/jinanzhi/igpu-moe-speculative-opt/blob/main/patches/STUDIO.md) for control-vector switching without reloading weights, projection mixed with style vectors, or an early KV checkpoint for tool loops. Changing vectors still requires context recomputation.

## Optional downloads

Start with one feature. The [setup guide](docs/setup.md) includes Python commands, directories and troubleshooting.

<details>
<summary>Office, desktop and Gemini</summary>

| Feature | Download | Location | What depends on it |
|---|---|---|---|
| Office and charts | [Python 3.12](https://www.python.org/downloads/windows/) · [pip](https://pip.pypa.io/en/stable/) | `apps/python/tools/python.exe` | Missing libraries disable their respective document formats. |
| Web and desktop | [Edge](https://www.microsoft.com/edge) · [Chrome](https://www.google.com/chrome/) · [setup](desktop/setup-desktop-agent.ps1) | `PATH` + Python | Playwright drives the browser. Windows controls need additional Python packages. |
| Gemini Web | [Chrome](https://www.google.com/chrome/) · [Gemini](https://gemini.google.com/) | `data/gemini-web-extension/` | The extension connects temporary Gemini chats to the workbench. |

</details>

<details>
<summary>Vision and retrieval</summary>

| Feature | Download | Location | What depends on it |
|---|---|---|---|
| Vision | [Qwen2.5-VL + mmproj](https://huggingface.co/ggml-org/Qwen2.5-VL-3B-Instruct-GGUF/tree/main) | `models/` | Pair the vision model with its projector. Without it the model runs in text mode. |
| Semantic search | [EmbeddingGemma GGUF](https://huggingface.co/ggml-org/embeddinggemma-300M-GGUF) | `models/embedding/` | Falls back to BM25 keyword search. |
| Reranking | [Qwen3 Reranker GGUF](https://huggingface.co/mradermacher/Qwen3-Reranker-0.6B-GGUF) | `models/reranker/` | Keeps the first-pass ranking. |

</details>

<details>
<summary>Image generation and inference</summary>

| Feature | Download | Location | What depends on it |
|---|---|---|---|
| Image generation | [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp/releases) · [SDXL](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/tree/main) | `apps/sd/sd-cli.exe` + `models/sd/` | Both are required for local images. Put style LoRAs in `models/sd_loras/`. |
| LLM adapters | [GGUF LoRA](https://huggingface.co/models?search=LoRA%20GGUF) · [vector-forge](tools/vector-forge/forge.cpp) | `loras/` · `control_vectors/` | The base model works alone. Extraction requires a compiled helper. |
| Speculative decoding | [llama.cpp](https://github.com/ggml-org/llama.cpp/releases) | `models/drafters/` | External drafts need a compatible model and engine. Standard decoding works without one. |

</details>

<details>
<summary>Animation, 3D, games and design</summary>

| Feature | Download | Location | What depends on it |
|---|---|---|---|
| Layered animation | [Pillow](https://pypi.org/project/pillow/) · [NumPy](https://pypi.org/project/numpy/) · [psd-tools](https://pypi.org/project/psd-tools/) | Python | The first two power animation. PSD import also requires psd-tools. |
| 3D and assembly | [Blender](https://www.blender.org/download/) · [Forma](https://www.npmjs.com/package/forma-3d) | `BLENDER_BIN` + `apps/tools/forma/` | Blender works alone. The assembly tool needs both. |
| Game engine | [Godot 4](https://godotengine.org/download/windows/) | `apps/tools/godot.exe` | HTML games still work without the Godot runtime. |
| Design tools | [D2](https://github.com/terrastruct/d2/releases) · [Typst](https://github.com/typst/typst/releases) · [VTracer](https://github.com/visioncortex/vtracer/releases) | `apps/tools/` | Each EXE enables one feature, respectively diagrams, PDF typesetting and raster-to-SVG conversion. |

</details>

Hunyuan image-to-3D, AI layer separation and inpainting need additional workers and weights outside the installer. See [external runtimes](docs/setup.md#external-runtimes).

## How much context does the model read again after a tool call?

Opening a page, inspecting it and reading a file each trigger another inference request. Changing the tool catalog near the start of the prompt can invalidate the cached prefix.

Proficiency Studio keeps common tool definitions in a stable order and loads specialized tools on demand. Repeated reads still access the source. When both the arguments and the complete result match, the prompt can refer back to the earlier result.

A laptop with Intel Arc 130T graphics and 32 GB of shared memory replayed the same tool messages with Qwen4 35B A3B, IQ3_M and a 32K context window.

| Request | Before | After |
| --- | ---: | ---: |
| Initial prompt | 22.78 s | 28.13 s |
| After opening a page | 23.79 s | 1.21 s |
| After inspecting the page | 20.16 s | 1.23 s |
| After reading a file | 1.08 s | 1.11 s |
| **Total** | **67.80 s** | **31.67 s** |

The first request processed 946 extra tokens and took about 5.4 seconds longer. Prefix reuse on the two browser turns reduced total request time by **53%**. This single controlled replay generated one token per request. It excludes page loads and tool execution. [Implementation](desktop/lib/tool-registry.cjs) · [Cache regression tests](desktop/kv-reuse.test.cjs)

**v1.2.0 validation** — 409 automated tests passed on Windows x64. The extracted installer payload started with an isolated data directory and passed SQLite integrity checks.

## Source and architecture

```text
Electron UI → workspace-main.cjs → agent-session.cjs
                                  ├─ runtime.cjs → llama.cpp
                                  ├─ lib/tool-registry.cjs → tools.cjs
                                  └─ workspace-store.cjs → SQLite
```

```sh
git clone https://github.com/jinanzhi/proficiency-studio.git
cd proficiency-studio/desktop
npm ci
npm run rebuild
npm start
```

[Office, images, search and automation](docs/setup.md#recommended-extras) · [Control vectors](docs/control-vectors.md) · [MIT license](LICENSE) · [Icon license](desktop/LICENSE-Lucide.txt)
