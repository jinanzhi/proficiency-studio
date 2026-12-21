[Home](../README.md) · [简体中文](setup.zh-CN.md)

# Setup and optional tools

Run the [Windows x64 installer](https://github.com/jinanzhi/proficiency-studio/releases/download/v1.2.0/Proficiency-Studio-Setup-1.2.0-x64.exe) and open 熟练度系统 from the desktop. Close the old version before upgrading and keep your resource folder. This build is unsigned. Compare PowerShell's `Get-FileHash` output with the [checksum](https://github.com/jinanzhi/proficiency-studio/releases/download/v1.2.0/SHA256SUMS.txt).

## Choose one chat backend

The app opens without extra downloads. Choose one chat backend.

- **Cloud** — Add an OpenAI-compatible API URL, key and model ID under Model Providers, then select the model.
- **Local** — Under Model Management, select **Open resource folder** in the local library. All paths below are relative to that folder. Pick one engine and one model.

| Resource | Suggested download | Destination |
| --- | --- | --- |
| llama.cpp | [Windows CPU](https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-cpu-x64.zip), [Windows Vulkan for integrated graphics](https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-vulkan-x64.zip) or [other platforms](https://github.com/ggml-org/llama.cpp/releases) | Extract the executable and its matching libraries together. The path must be `apps/llama/llama-server.exe` without an extra nested folder. |
| GGUF chat model | [Qwen3 0.6B Q8_0 direct download](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf) · [Model card](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF) | `models/Qwen3-0.6B-Q8_0.gguf` or use Import GGUF. Keep all shards together. |

Reopen Model Management, select the model, save and apply. Set GPU acceleration to zero for CPU builds. Send “Hello” to check connectivity. For complex office work choose a stronger tool-calling model.

## Recommended extras

- **Forma assemblies** — Install Node.js and Blender, then run `npm install --prefix apps/tools/forma forma-3d@0.4.6` in the resource folder.

- **Word, Excel, PowerPoint and PDF** — Install [Python 3.12](https://www.python.org/downloads/windows/) and run `py -3.12 -m pip install python-docx openpyxl python-pptx matplotlib pillow reportlab pypdf`. Install packages into that environment. For multiple interpreters, point the user environment variable `PROFICIENCY_PYTHON` at the executable and restart. A portable interpreter can also live at `apps/python/tools/python.exe`. Enable Python in execution mode and ask for a sales spreadsheet with a SUM formula. Automatic checks cover up to eight Office outputs under 32 MiB each per run. Recalculate formulas in Excel or [LibreOffice](https://www.libreoffice.org/download/download-libreoffice/).
- **Image generation** — Extract [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp/releases) with its libraries into `apps/sd/` alongside `sd-cli.exe`. Put [SDXL weights](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/tree/main) in `models/sd/` and style adapters in `models/sd_loras/`.
- **Browser and desktop** — Install [Edge](https://www.microsoft.com/edge) or [Chrome](https://www.google.com/chrome/). Install `playwright pywinauto pyautogui mss pillow pyperclip` into the selected Windows Python environment or use the [setup script](../desktop/setup-desktop-agent.ps1). Desktop control requires Windows.
- **Gemini Web** — Sign in to Chrome and Gemini. After enabling the integration, use Chrome's developer mode to load the unpacked extension from `data/gemini-web-extension/` in the resource folder. Availability depends on the account and web interface.
- **Creative tools** — Install [Blender](https://www.blender.org/download/) (optional `BLENDER_BIN`) and [Godot](https://godotengine.org/download/windows/) (`apps/tools/godot.exe`). Hunyuan image-to-3D and AI layer separation require additional workers, environments and weights under `apps/hyshape/`, `apps/spar3d/env/` or `apps/parts2d/`. These runtimes are not distributed with this build. Weights alone are insufficient.

- **Knowledge base** — Put an [embedding GGUF](https://huggingface.co/ggml-org/embeddinggemma-300M-GGUF) in `models/embedding/`. Optional for chat.

## Troubleshooting

- **Missing model** — Check that all shards are together under `models/` in the resource folder. Keep the engine separate.
- **Only getting code** — Select Execute and a tool-capable model. Try a single HTML file before a Python task.
- **Missing output** — Check file cards in the chat and the runtime log under Models. Save a separate copy of work you want to keep.
- **Control vectors** — See [baseline generation, extraction and loading](control-vectors.md).
