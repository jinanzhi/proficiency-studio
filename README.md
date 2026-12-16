<div align="center">

**English** | [简体中文](./README.zh-CN.md)

# Proficiency Studio

[Download the Windows x64 installer](https://github.com/jinanzhi/proficiency-studio/releases/download/v1.1.0/Proficiency-Studio-Setup-1.1.0-x64.exe)

**Run 35B MoE local LLMs, SDXL image generation, Office document kits, hybrid RAG, and browser automation in one zero-bundler Electron workbench—engineered for consumer laptops.**

*Zero-Bundler Electron · Multi-Engine `llama.cpp` + `stable-diffusion.cpp` · Local-First & OpenAI-Compatible · Bilingual UI*

</div>

---

## Why Proficiency Studio?

Most local AI apps force a trade-off: either a thin chat wrapper that can't produce real work, or a heavyweight stack built for multi-GPU servers that chokes on everyday laptops.

**Proficiency Studio** is engineered from the ground up for **consumer hardware (e.g., 16–32 GB unified-memory laptops)**:
- **Zero-Bundler Architecture**: Pure Electron + Node.js + SQLite—no Webpack/Vite build maze, fast startup, and effortless debugging or customization.
- **Squeeze Maximum Value from Local Hardware**: Multi-shard GGUF header inspection, lazy CPU offloading for massive PLE embedding tables, adaptive speculative decoding, and automatic VRAM handoff between LLM chat and SDXL image generation.
- **Instant Start, Modular Power**: Zero giant binaries bundled. Connect any OpenAI-compatible API in 30 seconds, or drop in local engines and models to progressively unlock offline capabilities.

---

## Optional control-vector projection

The [Vulkan engine patch and build guide](https://github.com/jinanzhi/igpu-moe-speculative-opt#vulkan-orthogonal-projection) adds `--cvec-mode project`. Build the patched engine, then place the **entire matching binary set** in `apps/llama/`. Reapply the patches and rebuild after upgrading llama.cpp. Stock engines can continue using additive mode.

Open **Model management → Control vectors**. Import compatible GGUF vectors into `control_vectors/` or create a paired corpus by entering one rewrite direction. On first use, select a local model under **Create corpus** and click **Generate replies**. Each bundled question gets a fresh conversation without style instructions. You can pause and resume. The resulting `data/answers.json` is reused across styles and never overwritten by this step. Only vector extraction requires vector-forge. Alternatively, select a JSON file or save it as `data/answers.json` for preset sampling. Example input: `{"samples":[{"question":"What is rain?","answer":"Rain is water falling from clouds."}]}`. The model rewrites each original reply. A single extraction compares the rewrite against the original. Save the sliders and reload the model. Zero disables a direction. Projection needs the patched engine above. Vision starts off and can be enabled per model.

For optional extraction, compile [forge.cpp](tools/vector-forge/forge.cpp) as C++17 with matching llama.cpp headers (`include` and `ggml/include`) and link llama, ggml and ggml-base. Install the executable as `apps/tools/vector-forge/vector-forge.exe` on Windows or `apps/tools/vector-forge/vector-forge` on macOS. Keep matching runtime libraries alongside it or on the library search path. No model weights, personal corpora or settings are included. macOS is community-tested.

## 5 Highlights Worth Trying First

### 1. Consumer-Grade Local LLM Orchestration (`llama.cpp`)
- **Multi-Shard Lazy Loading**: Automatically scans GGUF headers across split shards and enables CPU lazy loading (`per_layer_token_embd` / `ple_ngram_embd`) so 35B MoE + 20B n-gram table models run cleanly without exhausting RAM.
- **Adaptive Speculative Decoding**: Detects built-in MTP weights or companion drafters (`models/drafters/` for MTP / DSpark / DFlash2) and remembers draft depth per model.
- **Per-Model LoRA & Control Vectors**: Import `.gguf` LoRAs or control vectors (`-2.0` to `2.0` strength) with per-model persistence—switch models without reconfiguring flags.
- **Precision Context & Sampling**: Exact local tokenization, segmented incremental compaction, transparent sampling controls (no hidden penalty overrides), and instant English / Chinese UI switching.

### 2. VRAM-Aware Local SDXL Image Generation
When generating images via `stable-diffusion.cpp`, Proficiency Studio automatically pauses the local LLM to free VRAM and restores it afterward—no manual server juggling, no OOM crashes.
- Supports text-to-image, iterative refinement from the last output (`source_latest`), 1.5x hires upscale, and LoRA stacking (Illustrious-XL / WAI / NoobAI + optional 4-step DMD2 speed LoRA).

### 3. Deliver Real Artifacts, Not Just Chat Text
Includes a sandboxed Python 3 runtime with bundled kits (`office_kit`, `svg_kit`, `audio_kit`, `creative_kit`, `blender_bridge`):
- **Office & Media Output**: Generate formatted Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`), charts, and audio files—automatically surfaced as file cards in chat.
- **Live SVG & Interactive HTML Previews**: Render static SVGs and interactive HTML dashboards/reports inline with fullscreen, source view, and export.
- **Lossless Long-Document Reader**: Instead of lossy summaries, the model searches and reads exact paginated chunks from long attachments and inspects inline `.docx` images on demand.

### 4. Zero-Setup Hybrid RAG + Zero-Bloat Tool Context
- **Graceful Local RAG**: Works immediately with pure BM25 keyword retrieval; drop a CPU GGUF embedding/reranker model into `models/embedding/` and `models/reranker/` to upgrade to **72% semantic + 28% BM25** hybrid retrieval with 2nd-stage reranking (CPU-only, zero VRAM overhead) across local knowledge bases, long attachments, and web search results.
- **Progressive Tool Guides (`get_tool_guide`)**: 8 toggleable tool modules whose domain cheat sheets (Office, charts, 3D, typesetting, Godot, SD painting) load only when needed—keeping your system prompt lean.

### 5. Guarded Shell, Files & Browser/Desktop Automation
- **Risk-Tiered Guardrails**: Read-only shell commands run automatically; write/delete actions require explicit user approval; file deletions route to a recoverable trash folder (`data/agent_trash/`).
- **Browser & Desktop Control**: Drives your installed Edge/Chrome via Playwright in a dedicated persistent profile (no Chromium download needed) for DOM snapshots, clicks, forms, uploads, and tabs—plus native UI-tree and keyboard/mouse automation on Windows.

---

## One-click Windows setup

[Download the Windows x64 installer](https://github.com/jinanzhi/proficiency-studio/releases/download/v1.1.0/Proficiency-Studio-Setup-1.1.0-x64.exe) · [Release and SHA-256](https://github.com/jinanzhi/proficiency-studio/releases/latest) · [macOS and source setup](#source-setup)

Run the installer for your Windows account and launch 熟练度系统 from the desktop. This build is unsigned. Compare `Get-FileHash .\Proficiency-Studio-Setup-1.1.0-x64.exe` with the release checksum. Electron and SQLite are bundled. No Node.js or compiler installation is needed. macOS is currently community-tested.

### Required

The app opens without extra downloads. Choose one chat backend.

- **Cloud** — Add an OpenAI-compatible API URL, key and model ID under Model Providers, then select the model.
- **Local** — Under Model Management, select **Open resource folder** in the local library. All paths below are relative to that folder. Pick one engine and one model.

| Resource | Suggested download | Destination |
| --- | --- | --- |
| llama.cpp | [Windows CPU](https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-cpu-x64.zip), [Windows Vulkan for integrated graphics](https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-vulkan-x64.zip) or [other platforms](https://github.com/ggml-org/llama.cpp/releases) | Extract the executable and its matching libraries together. The path must be `apps/llama/llama-server.exe` without an extra nested folder. |
| GGUF chat model | [Qwen3 0.6B Q8_0 direct download](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf) · [Model card](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF) | `models/Qwen3-0.6B-Q8_0.gguf` or use Import GGUF. Keep all shards together. |

Reopen Model Management, select the model, save and apply. Set GPU acceleration to zero for CPU builds. Send “Hello” to check connectivity. For complex office work choose a stronger tool-calling model.

### Recommended extras

- **Word, Excel, PowerPoint and PDF** — Install [Python 3.12](https://www.python.org/downloads/windows/) and run `py -3.12 -m pip install python-docx openpyxl python-pptx matplotlib pillow reportlab pypdf`. Install packages into that environment. For multiple interpreters, point the user environment variable `PROFICIENCY_PYTHON` at the executable and restart. A portable interpreter can also live at `apps/python/tools/python.exe`. Enable Python in execution mode and ask for a sales spreadsheet with a SUM formula. Automatic checks cover up to eight Office outputs under 32 MiB each per run. Recalculate formulas in Excel or [LibreOffice](https://www.libreoffice.org/download/download-libreoffice/).
- **Image generation** — Extract [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp/releases) with its libraries into `apps/sd/` alongside `sd-cli.exe`. Put [SDXL weights](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/tree/main) in `models/sd/` and style adapters in `models/sd_loras/`.
- **Knowledge base** — Put an [embedding GGUF](https://huggingface.co/ggml-org/embeddinggemma-300M-GGUF) in `models/embedding/`. Optional for chat.

## Source setup

### Prerequisites
- **Node.js 22.13+** (required for built-in `node:sqlite` in tests) & `npm`
- **Python 3** (real Python installation or venv; on Windows, avoid the Microsoft Store stub alias)
- For native module rebuilds: Visual Studio C++ Build Tools (Windows) or Xcode Command Line Tools (macOS)

### Step 1: Launch from Source

```bash
git clone https://github.com/jinanzhi/proficiency-studio.git
cd proficiency-studio/desktop
npm ci
npm run rebuild
npm start
```

> **Recommended: Use a Dedicated Portable Data Root**
> ```powershell
> # Windows PowerShell (run in the same terminal before npm start)
> $env:PROFICIENCY_ROOT = Join-Path $env:LOCALAPPDATA 'ProficiencyStudio'
> New-Item -ItemType Directory -Force $env:PROFICIENCY_ROOT | Out-Null
> $env:PROFICIENCY_PYTHON = (Get-Command python.exe).Source
> ```
> ```bash
> # macOS
> export PROFICIENCY_ROOT="$HOME/Library/Application Support/ProficiencyStudio"
> mkdir -p "$PROFICIENCY_ROOT"
> export PROFICIENCY_PYTHON="$(command -v python3)"
> ```
> If `PROFICIENCY_ROOT` is unset, Electron's default `userData` directory is used.

### Step 2: 3 Ways to Experience the Best Features

| Path | What to Set Up | Try Asking |
| :--- | :--- | :--- |
| **1. Zero-Friction Start (1 min)** | Add any OpenAI-compatible API in Settings (automatically respects system proxy) + `pip install python-docx openpyxl python-pptx matplotlib pillow reportlab pypdf` | *"Build an interactive HTML quarterly dashboard"* or *"Turn this long report into a formatted Excel workbook with formulas"* |
| **2. Consumer Local LLM (Recommended)** | Drop `llama-server` into `apps/llama/` and a `.gguf` model into `models/` (for split shards, put all shards together and pick shard 1); optionally add drafters (`models/drafters/`) and control vectors (`control_vectors/`) | Experience lazy-loaded 35B MoE + speculative decoding + per-model Control Vector toggling |
| **3. Full Creative Workbench** | Add `sd-cli` (`apps/sd/`) + SDXL checkpoint (`models/sd/`); add a CPU embedding model (`models/embedding/`); install `pip install playwright` | *"Paint a rainy cyberpunk street, then warm up the lighting from the last image and upscale 1.5x"* or *"Search my local KB and draft a summary"* |

---

## Architecture & Engineering Highlights

```mermaid
flowchart LR
  UI["Electron Renderer<br/>Zero-Bundler · Bilingual UI"] <--> IPC["Main Process Orchestrator<br/>SQLite WAL · safeStorage"]
  IPC --> LLM["llama.cpp Runtime<br/>Lazy PLE · MTP/DSpark · LoRA/CVec"]
  IPC --> SD["stable-diffusion.cpp<br/>VRAM Handoff · SDXL + LoRA"]
  IPC --> RAG["CPU Hybrid RAG<br/>BM25 + Embedding + Reranker"]
  IPC --> API["External OpenAI APIs<br/>Electron net.fetch (System Proxy)"]
  IPC --> AGENT["Guarded Agent Toolchain<br/>Python Kits · Shell · Playwright · GUI"]
```

- **Binary GGUF Header Probing**: Inspects the first 12 MiB of every model shard to auto-detect lazy embedding tables, native MTP weights, and vision projectors—no manual CLI flag tuning.
- **VRAM Lifecycle Arbitration**: Cleanly coordinates teardown, live progress parsing, and reload between `llama.cpp` inference and `stable-diffusion.cpp` generation.
- **Exact Token Budgeting & Segmented Compaction**: Pairs local `/tokenize` and `/apply-template` probing with incremental summary segments and on-demand original recall to keep KV cache hit rates high.
- **Progressive Tool Disclosure**: Advertises only active modules and loads specialized guides lazily via `get_tool_guide`, avoiding system-prompt bloat.
- **Proxy-Aware Networking & Encrypted Credentials**: External API requests use Electron `net.fetch` (respecting OS proxy rules) while loopback `127.0.0.1` stays direct; provider keys are encrypted via OS `safeStorage` inside `data/workspace.sqlite`.

---

## Portable Directory Layout

All runtime data lives under `<PROFICIENCY_ROOT>/` (**never commit this directory or personal keys to Git**):

```text
<PROFICIENCY_ROOT>/
├── apps/
│   ├── llama/          # llama-server(.exe) & companion libs (ports: 1234 chat, 1235 embed, 1236 rerank)
│   ├── sd/             # stable-diffusion.cpp sd-cli(.exe)
│   └── tools/          # Optional: d2, typst, godot, forma/
├── models/
│   ├── *.gguf          # Local LLM weights (keep numbered shards together) & mmproj files
│   ├── drafters/       # Optional: companion MTP / DSpark / DFlash2 drafter GGUFs
│   ├── embedding/      # Optional: CPU GGUF embedding (EmbeddingGemma 2 > Qwen3-Embedding / BGE-M3)
│   ├── reranker/       # Optional: CPU GGUF reranker (Qwen3-Reranker / BGE-Reranker)
│   ├── sd/             # Optional: SDXL checkpoints (.safetensors)
│   ├── sd_loras/       # Optional: SD LoRAs (e.g., 4-step DMD2)
│   └── sd_vae/         # Optional: TAESD fast decoder
├── loras/              # Optional: LLM GGUF LoRA adapters
├── control_vectors/    # Optional: LLM GGUF control vectors (remembered per model)
└── data/
    ├── workspace.sqlite # Chats, projects, preferences & encrypted provider credentials
    ├── runtime.json     # Local inference settings
    └── agent_trash/     # Recoverable trash for file-management tools
```

---

## Built-in Tools & Optional Modules

Missing optional engines or packages automatically hide the corresponding tool or fall back gracefully—never blocking startup or chat:

| Module | Exposed Tools | How to Unlock (All Optional) |
| :--- | :--- | :--- |
| **Local Image Gen** | `sd_paint_png` | `apps/sd/sd-cli` + `models/sd/*.safetensors` (optional `models/sd_loras/`) |
| **Web Research** | `web_search`, `fetch_webpage` | Ready out of the box (concurrent search + RAG denoising & deep reading) |
| **Python & Office Kits** | `run_python` | `<python> -m pip install python-docx openpyxl python-pptx matplotlib pillow reportlab pypdf` |
| **SVG / HTML Preview** | Inline interactive cards + `show_file` | Ready out of the box |
| **Long Attachment Reader** | `list_attachments`, `search_attachment`, `read_attachment_chunks`, `inspect_attachment_image` | Ready out of the box (lossless session-scoped chunk reading) |
| **Shell & File Guardrails** | `run_powershell` / `run_shell`, `read_file`, `edit_file`, `search_files`, `manage_files`, `update_multistep_todo` | Ready out of the box (read-only auto-allowed, write/delete approval, trash) |
| **Unified RAG & Local KB** | `search_knowledge_base` | Add KB folders in Settings; drop `models/embedding/` for hybrid retrieval |
| **Browser & Desktop Control** | `browser_control`, `desktop_gui` (Windows) | `pip install playwright` (reuses Edge/Chrome); Windows GUI adds `pywinauto pyautogui mss pillow pyperclip` |
| **3D / Design / Game Kits** | Loaded on demand via `get_tool_guide` | Blender (auto-detected or `BLENDER_BIN`), `forma-3d`, D2, Typst, `vtracer`, Godot 4 |

> **Roleplay Workspace** — Supports standard character card import and multi-tier intensity presets (built-in templates include adult-oriented tiers; personal character cards are not distributed).

---

## Testing, Packaging & Platform Status

```bash
# Run test suite (inside desktop/)
npm test

# Build distributable packages on the target OS (outputs to dist/ at repo root)
npm run build:win
npm run build:mac
```

- **Platform Support**: Primarily developed and battle-tested on **Windows**; **macOS** support (native title bar, `run_shell`, Windows-only GUI tools excluded) is implemented and open for community testing and PRs.
- **Bilingual UI**: Built-in **English (`en`)** and **简体中文 (`zh-CN`)** with instant switching in Settings.

## License

Released under the **MIT License**. Bundled Lucide icon license is preserved in `desktop/LICENSE-Lucide.txt`.
