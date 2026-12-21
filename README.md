**English** · [简体中文](README.zh-CN.md)

# Proficiency Studio

A local AI workbench built with Electron, Node.js and SQLite. It connects model inference, tool execution and file delivery in one conversation. It **reuses context across tool calls and shares limited memory between language and image models**.

[Windows x64 installer](https://github.com/jinanzhi/proficiency-studio/releases/download/v1.2.0/Proficiency-Studio-Setup-1.2.0-x64.exe) · [Setup and model downloads](docs/setup.md) · [Run from source](docs/development.md) · [Release notes](CHANGELOG.md)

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

## Other engineering decisions

| Problem | Implementation | Code |
| --- | --- | --- |
| Chat and image generation compete for memory | Check available memory before heavy tools and unload the language model when needed. Compatible single-slot engines can save KV state and restore it after configuration checks. One restart reused 5,694 tokens and processed 14 new ones. | [Scheduling](desktop/tools.cjs) · [KV restore](desktop/lib/kv-transfer.cjs) |
| Automation interrupts desktop work | Use a dedicated browser, Windows controls and a virtual pointer tied to a window capture. Load foreground input separately. | [Browser](desktop/browser_kit.py) · [Desktop](desktop/desktop_kit.py) |
| Style changes introduce repetitive wording | Reuse baseline replies, generate paired rewrites and compare word frequency and length against the originals before extracting a control vector. | [Corpus review](desktop/corpus-review.cjs) · [Extraction](tools/vector-forge/forge.cpp) |
| Duplicate uploads and scattered outputs | Deduplicate uploads by content and manage them independently. Keep generated files with their conversation, with cards for launching games and previewing web pages and 3D models. | [Attachments](desktop/attachments.cjs) · [Game launcher](desktop/lib/session-games.cjs) |

**v1.2.0 validation** — 409 automated tests passed on Windows x64. The extracted installer payload started with an isolated data directory and passed SQLite integrity checks.

## First run

1. Install the app. Choose **Add Model Provider** and enter an OpenAI-compatible base URL, key and model ID. For local inference, [download llama.cpp and a GGUF model](docs/setup.md).
2. Select a tool-capable model, switch to **Execute** and try the prompt below.
3. Open the result in chat, press Space and ask the model to adjust the jump.

> Build a single-file HTML game about a pelican delivering fish by bicycle. Press Space to jump over puddles. Make the fish bounce in the basket on landing. Open the page and check jumping and scoring.

Execute mode can upload files from the current conversation. Choose Read-only for research. Use **Save As** to keep work outside the conversation.

[Office, images, search and automation](docs/setup.md#recommended-extras) · [Control vectors](docs/control-vectors.md) · [MIT license](LICENSE) · [Icon license](desktop/LICENSE-Lucide.txt)
