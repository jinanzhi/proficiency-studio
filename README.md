[English](README.md) | [简体中文](README.zh-CN.md)

# Proficiency Studio

A lightweight, zero-bundler Electron AI workbench built for consumer hardware. Run local LLMs via `llama.cpp` (with speculative decoding, multi-shard lazy loading, and Vulkan/Metal GPU acceleration), hand off VRAM automatically to local `stable-diffusion.cpp` image generation, and pair your models with a full suite of local Python, Office, 3D, RAG, and browser/desktop automation tools.

All heavy inference engines, model weights, and creative binaries are **strictly optional**—nothing large is bundled in this repository and nothing is auto-downloaded behind your back. You can also connect any OpenAI-compatible external API provider directly in the app.

> **Platform Status**: Developed on **Windows**. Backend compatibility depends on the installed engine and hardware; CUDA/Metal support is not certified by this repository. **macOS** support is implemented (native title-bar buttons, `run_shell`, Windows-only GUI tools excluded) and is currently awaiting community verification.
>
> **Bilingual UI**: Supports **English (`en`)** and **简体中文 (`zh-CN`)** with instant live switching in **Settings** or **Appearance** (no restart required).

---

## Highlights

- **Local Multi-Engine LLM Runtime**: Built-in `llama.cpp` lifecycle management with automatic multi-shard GGUF scanning (detects `per_layer_token_embd` / `ple_ngram_embd` across all shards for lazy CPU offloading), speculative decoding (draft models / native MTP), and LoRA loading.
- **VRAM-Aware Local Image Generation**: Automatically pauses the local LLM to free VRAM when generating images with `stable-diffusion.cpp` (Illustrious-XL / WAI / NoobAI SDXL checkpoints + optional 4-step DMD2 LoRA), then restores cleanly.
- **Built-in Agent & Office Workbench**: Local Python 3 execution with bundled kits for Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`), charts, audio, SVG, and interactive HTML previews.
- **Hybrid Local RAG (Zero-Setup Fallback)**: Works out of the box with pure BM25 keyword retrieval; drop in a local GGUF embedding model (CPU-only, zero VRAM overhead) to attempt to upgrade to 72% vector + 28% BM25 hybrid retrieval, plus optional second-stage reranking.
- **Safe File & Shell Guardrails**: Read-only shell commands run automatically; write/delete commands prompt for confirmation; file deletion uses a recoverable trash directory (`data/agent_trash`).

---

## Quick Start (Windows & macOS)

### Prerequisites
- **Node.js 22.13+** (required for built-in `node:sqlite` in tests) & **npm**
- **Python 3** (real Python installation; on Windows, avoid Microsoft Store stub aliases—set `PROFICIENCY_PYTHON` if needed)
- Native build toolchain if rebuilding native modules: **Visual Studio C++ Build Tools** (Windows) or **Xcode Command Line Tools** (macOS)

### Run from Source

```sh
cd desktop
npm ci
npm run rebuild
npm start
```

### Run Tests

```sh
cd desktop
npm test
```

> In restricted environments, point `TEMP` and `TMP` to a writable scratch directory outside this repository.

### Build Distributable Packages

Build on the target OS (signing/notarization credentials are not included):

```sh
# Windows
npm run build:win

# macOS
npm run build:mac
```

Outputs are written to `dist/`.

---

## Directory Layout & Configuration

By default, runtime data is stored under Electron's OS `userData` folder. Set the `PROFICIENCY_ROOT` environment variable to use any portable directory:

```text
<PROFICIENCY_ROOT>/
├── apps/
│   ├── llama/          # Optional: llama-server(.exe) for local LLMs & CPU RAG
│   ├── sd/             # Optional: sd-cli(.exe) from stable-diffusion.cpp
│   └── tools/          # Optional: d2, typst, godot, forma/ (portable creative tools)
├── models/
│   ├── *.gguf          # Optional: Local LLM weights & mmproj files
│   ├── embedding/      # Optional: CPU GGUF embedding model for hybrid RAG
│   ├── reranker/       # Optional: CPU GGUF reranker model for 2nd-stage reranking
│   └── sd/             # Optional: SDXL checkpoints (.safetensors) & VAE
├── loras/              # Optional: LLM GGUF LoRA adapters only
└── data/
    ├── runtime.json    # Local inference configuration (providers/preferences: data/workspace.sqlite)
    └── agent_trash/    # Recoverable trash for file-management tools
```

> Never commit your `PROFICIENCY_ROOT`, `data/`, `models/`, `loras/`, `apps/`, API keys, or personal character cards.

---

## Built-in Tools & Capabilities

Tools are organized into 8 toggleable modules plus an on-demand guide loader (`get_tool_guide`) so unused tool documentation never bloats your context window:

| Module | Exposed Tool Calls | What It Does |
| :--- | :--- | :--- |
| **Local Image Gen** (`generate_image`) | `sd_paint_png` | Text-to-image, iterative refinement (`source_latest`), 1.5x upscale, and LoRA stacking via `stable-diffusion.cpp`. Hidden automatically if no SD binary/model is present. |
| **Web Research** (`web_search`) | `web_search`, `fetch_webpage` | Concurrent web search with automatic RAG denoising/reranking, plus deep full-page reading (up to 3 pages per call). |
| **Python & Office Kits** (`run_python`) | `run_python` | Runs Python 3 scripts with built-in kits (`office_kit`, `svg_kit`, `audio_kit`, `creative_kit`, `blender_bridge`). Output files render automatically as cards in chat. |
| **SVG & HTML Preview** (`render_svg`) | Interactive chat renderer + `show_file` | Renders static SVG vector graphics and interactive HTML reports/dashboards directly in the conversation with fullscreen and export support. |
| **Long Attachment Reader** (`attachment_reader`) | `list_attachments`, `search_attachment`, `read_attachment_chunks`, `inspect_attachment_image` | Lossless, on-demand chunked reading for long documents and inline `.docx` image inspection (session-scoped). |
| **Local Shell & Files** (`local_agent`) | `run_powershell` / `run_readonly_powershell` (`run_shell` on macOS/Linux), `read_file`, `edit_file`, `search_files`, `show_file`, `manage_files`, `update_multistep_todo` | Controlled shell (read-only auto-allowed, write/delete requires confirmation), paginated file reads, targeted edits, directory search, and recoverable `trash`. |
| **Unified RAG & Local KB** (`local_kb`) | `search_knowledge_base` | Searches user-configured local knowledge-base folders and automatically denoises long web pages and attachments. Hidden until KB directories are configured. |
| **Browser & Desktop Automation** (`desktop_automation`) | `browser_control`, `desktop_gui` *(Windows only)* | Controls your dedicated persistent Edge/Chrome profile (sign in separately) (snapshot, click, fill, upload, tabs) without downloading Chromium; Windows adds UI-tree & mouse/keyboard automation. |
| **On-Demand Tool Guides** | `get_tool_guide` | Lets the model pull concise cheat sheets on demand (`office`, `chart`, `audio`, `design`, `blender`, `cad_3d`, `godot`, `web_animation`, `sd_paint`, `local_skills`, `plugins`). |

---

## Optional External Dependencies & Graceful Degradation

No heavy weights or third-party binaries are bundled or auto-downloaded when you clone or start the app. Proficiency Studio dynamically probes installed binaries (`lib/tool-capabilities.cjs`, `tools.cjs`, `rag-engine.cjs`) and gracefully hides or degrades missing capabilities:

| Capability | Recommended Component & Location | What Happens If Missing |
| :--- | :--- | :--- |
| **Local LLM Engine** | [`llama.cpp` releases](https://github.com/ggml-org/llama.cpp/releases) (`apps/llama/`) + any `.gguf` weights (`models/`), e.g. [Qwen4-35B-A3B-Uncensored-Heretic-v2](https://huggingface.co/OS-Software/Qwen4-35B-A3B-Uncensored-Heretic-v2-GGUF), [Gemma4-26B-A4B-MTP](https://huggingface.co/HauhauCS/Gemma4-26B-A4B-QAT-Uncensored-HauhauCS-Balanced-MTP), or [Qwen3-0.6B](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF) as a small standalone chat model (not a universal draft model) | Local inference is unavailable, but the app starts normally and works immediately with any external OpenAI-compatible API provider configured in Settings. |
| **Hybrid RAG (Embedding & Reranker)** | Place a GGUF embedding model in `models/embedding/` (priority: `EmbeddingGemma 2` > `EmbeddingGemma` > `Qwen3-Embedding` / `BGE-M3`). Optionally place a GGUF reranker (`Qwen3-Reranker` / `BGE-Reranker`) in `models/reranker/`. Runs CPU-only via `llama-server --embedding` (zero VRAM impact). | **No error.** Long attachments, web search denoising, and local KB seamlessly fall back to pure **BM25 keyword retrieval**. |
| **Local Image Generation** | [`stable-diffusion.cpp` releases](https://github.com/leejet/stable-diffusion.cpp/releases) (`apps/sd/sd-cli`) + SDXL checkpoint in `models/sd/` (e.g. [Illustrious-XL v1.1](https://huggingface.co/OnomaAIResearch/Illustrious-XL-v1.1), WAI, or NoobAI; optional DMD2 4-step LoRA in `models/sd_loras/`) | `sd_paint_png` is automatically hidden from the model's tool list; chat and all other tools are unaffected. |
| **3D Creation (Blender & Forma)** | [Blender](https://www.blender.org/download/) (auto-detected from system install or `PATH`, or set `BLENDER_BIN`) for characters/materials/animation; `forma-3d` (`npm install --prefix apps/tools/forma forma-3d`) for parametric hard-surface CAD | `blender` and/or `cad_3d` capabilities and prompt rules are automatically hidden; `run_python` still works for normal scripts. |
| **Design, Typesetting & Game Engine** | [D2](https://github.com/terrastruct/d2/releases) (diagrams), [Typst](https://github.com/typst/typst/releases) (PDF typesetting), `vtracer` (`pip install vtracer`, raster-to-SVG), [Godot 4](https://github.com/godotengine/godot/releases) (2D/3D games) — place binaries in `apps/tools/` or `PATH` | Missing `design` / `godot` guides are automatically hidden from `get_tool_guide`; zero impact on startup or chat. |
| **Office Document Generation** | [Python 3](https://www.python.org/downloads/) + `pip install python-docx openpyxl python-pptx` | App starts and chats normally; missing packages are only reported if the model actually executes a Word/Excel/PPT generation script. |
| **Browser & Desktop Automation** | `pip install playwright` (reuses your installed Edge/Chrome; no Chromium download needed). On Windows, add `pywinauto pyautogui mss pillow pyperclip` for `desktop_gui`. | App starts normally; missing packages only surface if you enable and invoke browser or desktop GUI actions (`desktop_gui` is disabled on macOS). |

---

## License

MIT License. Bundled Lucide icon license is preserved in `desktop/LICENSE-Lucide.txt`.

## Setup details and limits (source-verified)

All `apps/`, `models/` and `loras/` paths above are **relative to the runtime data root, not the Git checkout**. Set it before launching from the same terminal:

```powershell
# Windows PowerShell; choose a user-owned directory outside the checkout
$env:PROFICIENCY_ROOT = Join-Path $env:LOCALAPPDATA 'ProficiencyStudio'
$env:PROFICIENCY_PYTHON = (Get-Command python.exe).Source
# In the checkout's desktop directory:
npm start
```

```sh
# macOS; create the directory before starting
export PROFICIENCY_ROOT="$HOME/Library/Application Support/ProficiencyStudio"
mkdir -p "$PROFICIENCY_ROOT"
export PROFICIENCY_PYTHON="$(command -v python3)"
# In the checkout's desktop directory:
npm start
```

Create the selected root on Windows too if needed. Without an override Electron uses its userData location. Environment variables apply to this terminal and its child processes; launchers must receive them separately. `npm ci` downloads Electron and npm dependencies; packaging may download build helpers. Optional Python package installation can be offered during tool execution with approval.

- External API: configure the provider URL, API key and exact model ID in Settings and select it for the conversation. Credentials/preferences are stored in `data/workspace.sqlite`, not `data/runtime.json` (local inference settings only).
- Engines: extract the complete matching release, including companion libraries. `LLAMA_BIN` overrides the chat engine only; RAG currently requires a server in `apps/llama/`. Default local ports are 1234 (chat), 1235 (embedding), 1236 (reranking). Free these ports before using local services.
- GGUF: keep all numbered shards together under `models/` and select the first shard. Match vision projectors to the base model. Startup waits 300 seconds; header detection scans up to 12 MiB per shard. Lazy/speculative flags require compatible engine builds; arbitrary upstream binaries may reject specialized flags. No universal model/drafter pairing or speedup is guaranteed.
- Speculation: supported external assistant/MTP/DSpark/DFlash GGUF files belong in `models/drafters/`. Detection is model-family and filename dependent (`runtime.cjs: findDrafter`). Obtain a matching drafter from the model publisher; do not use Qwen3-0.6B as a generic replacement. Disable speculation if unavailable.
- SD: checkpoints go in `models/sd/`; **SD LoRAs go in `models/sd_loras/`**, whereas `loras/` is for LLM GGUF adapters. Optional TAESD decoder files go in `models/sd_vae/`. Do not assume every VAE or newer diffusion architecture is supported. Use the upstream model's instructions and matching backend.
- Python: install packages into the exact interpreter selected by `PROFICIENCY_PYTHON`, using `<python> -m pip install python-docx openpyxl python-pptx matplotlib pillow`. Optional: `playwright` for browsers, `vtracer` for vectorization; Windows GUI additionally uses `pywinauto pyautogui mss pyperclip`. A virtual environment is recommended; point PROFICIENCY_PYTHON to its executable. Bundled helper modules need no separate pip package.
- Browser: install Edge/Chrome separately and `playwright` into the selected Python environment. The application opens a dedicated profile; log in there. macOS browser discovery currently needs a supported executable on PATH or an already running browser CDP endpoint (default 9222); installing a .app alone does not guarantee discovery. Do not expose the debugging port externally.
- Creative binaries: run the Forma install command from the **data root**, or give npm an absolute prefix into that root. D2/Typst/Godot must be executable on PATH or under apps/tools with recognized names. Blender bridge honors BLENDER_BIN; macOS capability discovery may require that variable even for an installed Blender.app.
- RAG: set knowledge-base folders in the app. Embedding/reranker files alone do not guarantee compatibility; engine startup failure falls back to lexical retrieval. Only the source's supported text extensions are indexed directly.
- Roleplay: card import and generic role templates are included. The six built-in intensity rules are included and inserted after the voice reference. They contain adult-oriented content. Personal character cards are not distributed.

Model links above are publisher examples, not verified downloads or compatibility certifications. Follow the original licenses; choose model size/quantization for available RAM/VRAM. Build output is `dist/` at repository root. macOS remains community-verification status.

## Control vectors

Optional compatible GGUF control vectors belong in `control_vectors/` under the runtime data root. Select a vector in Model Management, enable it and adjust strength (-2 to 2). Selections are remembered per model. The engine must support control-vector flags; filename compatibility checks are only a heuristic, so obtain a vector trained for the exact base model. No vectors are bundled.
