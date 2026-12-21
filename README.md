**English** · [简体中文](README.zh-CN.md)

# Proficiency Studio

Build things with AI on your desktop. Make a playable game, turn a stack of invoices into a spreadsheet, or fill a web form in the background. Open the result in the conversation and ask for another pass.

**[Download for Windows x64](https://github.com/jinanzhi/proficiency-studio/releases/download/v1.2.0/Proficiency-Studio-Setup-1.2.0-x64.exe)** · [Setup and model downloads](docs/setup.md) · [Release notes](CHANGELOG.md)

**First launch?** Choose **Add Model Provider** and enter your API base URL, key and model ID. For offline use, [install a local engine and model](docs/setup.md).

## Start with a game

Choose a model that supports tool calls, switch to **Execute**, and try this prompt.

> Build a single-file HTML game about a pelican delivering fish by bicycle. Press Space to jump over puddles. Make the fish bounce in the basket on landing. Playtest the jump and score counter.

Open the game in the chat. Too easy? Ask for a downhill stretch where the faster you ride, the higher the fish bounce.

## Try another project

| Goal | Prompt | What you need |
| --- | --- | --- |
| Reconcile expenses | Combine these invoices into an Excel workbook with monthly totals. Flag likely duplicates. | [Office libraries](docs/setup.md#recommended-extras) |
| Compare sources | Find where these three PDFs define the same metric differently. Quote the relevant passages. | Drop the PDFs into chat |
| Automate a form | Fill out this test form in the background and show me a screenshot. | [Browser automation](docs/setup.md#recommended-extras) |
| Illustrate a scene | Draw a secondhand bookstore on a rainy night. Give the window a warmer glow. | [Local image engine and weights](docs/setup.md#recommended-extras) |

## Working on a laptop

- **Switch between chat and images.** When memory runs low, the app can unload the language model for image generation and restore it afterwards. Compatible single-slot engines can also restore the conversation cache.
- **Keep your mouse free.** Web tasks use a dedicated browser. Desktop tasks start with background controls and load foreground input separately. Execute mode can upload session files directly. Choose Read-only when exploring unfamiliar content.
- **Tune the writing style.** Rewrite the same set of answers in different directions, compare results and adjust the strength. [Control vector guide](docs/control-vectors.md)

Uploads are deduplicated and managed separately. Generated files stay with the conversation. Use **Save As** to keep a copy outside it.

[Run from source](docs/development.md) · [MIT license](LICENSE) · [Lucide icon license](desktop/LICENSE-Lucide.txt)
