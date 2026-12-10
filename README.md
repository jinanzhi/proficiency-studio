[English](README.md) | [简体中文](README.zh-CN.md)

# Proficiency Studio

A lightweight Electron local multi-engine AI workbench with project chats, speculative decoding for compatible models/engines, local Stable Diffusion and a Python toolkit for documents, SVG, audio and automation. Heavy engines and weights are optional; external AI providers can be configured in the app.

**macOS is currently community-validated / awaiting community verification, not officially release-tested.** The interface supports zh-CN and en. Switch languages in Appearance or with the language button in Settings; the preference is saved without restarting. Non-Windows model tool lists exclude Windows desktop automation and expose shell commands as run_shell. macOS uses native title-bar buttons.

## Development (Windows and macOS)

Install Node.js 22.13+ (needed by tests), npm and Python 3. Native module builds may require Visual Studio C++ Build Tools on Windows or Xcode Command Line Tools on macOS.

```sh
cd desktop
npm ci
npm run rebuild
npm start
```

Run the same commands on both platforms. Build on the target OS with npm run build:win or npm run build:mac. Output is dist. Signing/notarization credentials are not included. Native dependencies must match the target CPU and Electron ABI.

Run all tests with `npm test`. A real Python 3 interpreter must be available; Windows Store aliases are insufficient. Select one using PROFICIENCY_PYTHON if needed. For restricted environments, point TEMP and TMP to a writable scratch directory outside this source tree. Tests require Node's built-in SQLite.

## Data and configuration

By default all runtime data lives under Electron's OS userData directory (the application-specific folder in the user's application-data location). Set PROFICIENCY_ROOT to choose a writable directory. Models go into its models subdirectory; adapters into loras; optional engines into apps. Runtime configuration is data/runtime.json under that root. Configure external provider credentials in the app. Do not commit your data root, credentials, generated documents or character cards. No personal cards are bundled. File-tool trash is recoverable under data/agent_trash.

## Optional heavy dependencies

- [llama.cpp releases](https://github.com/ggml-org/llama.cpp/releases): use a binary matching your OS/CPU/backend. Put llama-server.exe (Windows) or llama-server (macOS) and companion libraries under apps/llama in the data root, or set LLAMA_BIN. Use Metal on supported Macs; select a supported Windows CPU/GPU build. Specialized models may require their own engine builds.
- [stable-diffusion.cpp releases](https://github.com/leejet/stable-diffusion.cpp/releases): put sd-cli.exe or sd-cli and required libraries under apps/sd. Put weights under models/sd; follow upstream model-specific VAE/text encoder instructions. Check upstream hardware compatibility before downloading.
- [Official Qwen GGUF example](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF): place a complete GGUF under models and select it in the app. Obtain other weights from their original publishers and follow their licenses. Vision projectors, draft models and LoRAs must match the base model. Speculative decoding is optional and depends on actual engine support; no speedup is guaranteed.
- [Python](https://www.python.org/downloads/) and optional Python packages: lightweight scripts are included, third-party packages are installed separately. [Blender](https://www.blender.org/download/) is optional; BLENDER_BIN selects its executable.

## License

Project code is MIT; third-party components retain their licenses. Lucide notice is in desktop/LICENSE-Lucide.txt. Engines, model weights and Python dependencies are not relicensed or bundled by this repository.

## Model startup

Cold startup waits up to 300 seconds. Embedding-table detection scans the first 12 MiB of each available GGUF shard, including later shards, before enabling compatible-engine lazy-load options. This is not sequential on-demand loading of whole shards; the engine opens the complete model. Large models may still take longer than the timeout.
