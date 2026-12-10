[English](README.md) | [简体中文](README.zh-CN.md)

# Proficiency Studio

[[https://img.shields.io/badge/License-MIT-blue.svg]](LICENSE)
[[https://img.shields.io/badge/Node.js-22.13%2B-339933.svg]](https://nodejs.org/)
[[https://img.shields.io/badge/Electron-Zero%20Bundler-47848F.svg]](https://www.electronjs.org/)
[[https://img.shields.io/badge/UI-English%20%7C%20%E4%B8%AD%E6%96%87-orange.svg]](#)

**A lightweight, zero-bundler local AI Agent workbench built and battle-tested on consumer hardware (Windows iGPU / 32 GB unified-memory laptops).**

Most desktop AI clients are thin API wrappers with basic RAG. **Proficiency Studio** is built for people who actually run modern MoE models locally and want a single, fast workspace that handles multi-engine speculative decoding, VRAM-aware local image generation, hybrid search, and Python document/creative automation—without Docker, heavy frontend build chains, or cloud lock-in.

> **Platform & Maintenance Note**
> Primary development and daily testing happen on **Windows + Vulkan iGPU (32 GB unified memory)**. Cross-platform support for **macOS** (native titlebar, Metal-ready `llama-server` discovery, `npm run build:mac`) is implemented and awaits community testing and PRs. Heavy engines and weights are optional—you can also run purely with OpenAI-compatible cloud APIs.

---

## Why Proficiency Studio?

- **Model-Aware Multi-Engine & Speculative Decoding**
  - Automatically adapts engine routing and speculative decoding per model family: **Native MTP** (e.g., Qwen3.6 / Qwen4), **External MTP Drafters** (Gemma 4), **DSpark** (Inkling / MiniMax), and **DFlash2** (Raon).
  - Scans all split GGUF shards (`00001..N`) to detect lazy embedding tables (`per_layer_token_embd` / `ple_ngram_embd`) and automatically applies `--load-mode none --lazy-mode on` + CPU offload to prevent OOM on consumer RAM.
  - Remembers draft depth, soft-accept `gamma`, LoRA adapters, and vision projectors (`mmproj`) **per base model**, with one-click mount/unload to reclaim RAM instantly.

- **Local Full-Stack Creation Loop**
  - **Local Stable Diffusion (`stable-diffusion.cpp`)**: Automatically unloads large LLMs to free VRAM/RAM before painting, supports DMD2 / Hyper-SD speed LoRAs, TAESDXL, Flash Attention, and 1.5× Hi-Res Fix with full metadata inspection.
  - **Hybrid Web Search + Local RAG**: Built-in web search (plus optional Tavily / Bocha), CPU Embedding + BM25 hybrid retrieval, optional local reranker, and verbatim paginated reading for long attachments.
  - **Built-in Python Toolkits**: Generate and preview **Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`), PDF, SVG, interactive HTML apps, WAV/MIDI audio**, and optional Blender / desktop automation—all rendered directly in chat.

- **Engineering Discipline, Not a Weekend Demo**
  - Zero-bundler Electron + Vanilla JS + SQLite architecture—instant startup, easy to read and hack.
  - Live **English / 简体中文** UI switching (no restart required), 8 curated light/dark themes, SillyTavern V2/V3 character card support, conversation handoff summaries, and a recoverable Recycle Bin.
  - Backed by **100+ automated Node unit tests** covering runtime scheduling, tool protocols, context compaction, generation options, and i18n.

---

## Quick Start (Windows & macOS)

### Prerequisites
- **Node.js 22.13+** (required for built-in `node:sqlite` and tests)
- **Python 3** (for document/creative kits; on Windows, use a real Python installation rather than the Microsoft Store stub)
- Native build tools for `npm run rebuild`: Visual Studio C++ Build Tools (Windows) or Xcode Command Line Tools (macOS)

```sh
git clone [https://github.com/jinanzhi/proficiency-studio.git](https://github.com/jinanzhi/proficiency-studio.git)
cd proficiency-studio/desktop
npm ci
npm run rebuild
npm start
```

### Building & Testing

```sh
# Run unit tests (set PROFICIENCY_PYTHON if you use a custom Python path)
npm test

# Package for your current OS (output goes to desktop/dist)
npm run build:win   # Windows
npm run build:mac   # macOS
```

> Switch between **English** and **中文** anytime via **Settings → Appearance → Interface Language** or the `EN / 中文` button in the top-right corner of Settings.

---

## Data Root Directory Layout

By default, runtime data is stored in Electron's OS `userData` directory. Set `PROFICIENCY_ROOT` to use a custom portable folder.

```text
<PROFICIENCY_ROOT>/
├── apps/
│   ├── llama/          # llama-server(.exe) + companion DLLs/dylibs (or set LLAMA_BIN)
│   └── sd/             # sd-cli(.exe) + companion libraries (optional, for local SD)
├── models/
│   ├── *.gguf          # Local LLM weights & matching mmproj files
│   ├── drafters/       # Optional MTP / DSpark / DFlash2 draft models
│   ├── sd/             # Optional Stable Diffusion checkpoints
│   ├── sd_loras/       # Optional SD speed/style LoRAs (+ optional .txt trigger notes)
│   └── sd_vae/         # Optional TAESDXL / VAE files
├── loras/              # Optional LLM GGUF LoRA adapters
└── data/               # SQLite DB, runtime.json, attachments, agent_trash (never commit)
```

---

## Optional Heavy Dependencies

None of these are bundled in the repository. Add only what you need, or skip them and configure any OpenAI-compatible API inside **Settings → Models**.

| Component | Purpose | Where to Get |
| :--- | :--- | :--- |
| **llama.cpp** | Local GGUF inference (Vulkan / CUDA / Metal / CPU) | [ggml-org/llama.cpp releases](https://github.com/ggml-org/llama.cpp/releases) |
| **stable-diffusion.cpp** | Local image generation (`sd-cli`) | [leejet/stable-diffusion.cpp releases](https://github.com/leejet/stable-diffusion.cpp/releases) |
| **GGUF Models** | Local LLMs (start small or bring 30B+ MoE) | e.g. [Qwen3-0.6B-GGUF](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF) or original publishers |
| **Python 3 / Blender** | Office/SVG/Audio kits & optional 3D bridge (`BLENDER_BIN`) | [python.org](https://www.python.org/downloads/) · [blender.org](https://www.blender.org/download/) |

> **Notes**: Vision projectors (`mmproj`), draft models, and LoRAs must match the exact base model architecture. Speculative decoding speedups depend on your engine build and hardware.

---

## Contributing & License

- **PRs welcome**, especially for macOS / Linux verification, CUDA / ROCm / Metal backend tuning, and new model family profiles.
- **License**: Project source code is licensed under [MIT](LICENSE). Lucide icon license is in `desktop/LICENSE-Lucide.txt`. External engines, model weights, and third-party Python packages retain their own licenses and are not bundled.
## Model startup

Cold startup waits up to 300 seconds. Embedding-table detection scans the first 12 MiB of each available GGUF shard, including later shards, before enabling compatible-engine lazy-load options. This is not sequential on-demand loading of whole shards; the engine opens the complete model. Large models may still take longer than the timeout.
