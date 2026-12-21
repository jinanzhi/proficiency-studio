[English](README.md) · **简体中文**

# 熟练度系统 · Proficiency Studio

**在一台笔记本上调度本地模型和桌面工具。** 熟练度系统用 Electron、Node.js 和 SQLite 管理会话与作品。语言模型和绘图模型共享内存时，工作台按需腾出空间，并在配置匹配时恢复推理缓存。支持 llama.cpp 和兼容 OpenAI 的服务。

[Windows x64 安装包](https://github.com/jinanzhi/proficiency-studio/releases/download/v1.2.1/Proficiency-Studio-Setup-1.2.1-x64.exe) · [安装与模型下载](docs/setup.zh-CN.md) · [源码运行](docs/development.md) · [更新记录](CHANGELOG.md)

[![Windows CI](https://github.com/jinanzhi/proficiency-studio/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/jinanzhi/proficiency-studio/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![熟练度系统的工作台首页](docs/home.png)

[下载 Windows 安装包](docs/windows-release.md) · 需要热切控制向量或在多轮工具调用中保留早期 KV 检查点，可以[编译配套 Vulkan 引擎](https://github.com/jinanzhi/igpu-moe-speculative-opt/blob/main/patches/STUDIO.md)。

## 核心工程设计

| 问题 | 工作台怎么处理 | 源码 |
| --- | --- | --- |
| 聊天模型和绘图模型争用内存 | 运行重型工具前检查可用内存，必要时卸载语言模型。兼容的单并发引擎可以临时保存 KV，恢复前核对模型和向量配置。一次重启实测复用 5,694 个 token，仅新增计算 14 个。 | [调度](desktop/tools.cjs) · [缓存恢复](desktop/lib/kv-transfer.cjs) |
| 大模型的嵌入表藏在后续分片 | 扫描 GGUF 分片中的张量标记，识别逐层嵌入表，为兼容引擎启用延迟加载。 | [引擎配置](desktop/runtime.cjs) |
| 自动化抢走键鼠 | 网页运行在独立浏览器里。桌面先用 Windows 控件接口，再用基于窗口截图的虚拟鼠标。真实键鼠单独加载。 | [浏览器](desktop/browser_kit.py) · [桌面](desktop/desktop_kit.py) |
| 调整回答风格后，某些词开始频繁出现 | 复用同一批底稿，按指定方向生成配对语料，对比原文和改写后的词频、长度变化，再筛选样本提取控制向量。 | [语料评估](desktop/corpus-review.cjs) · [向量提取](tools/vector-forge/forge.cpp) |
| 同一份附件重复上传，生成的作品又难找 | 上传按内容去重，附件独立管理。生成的文件按会话存放，支持从对话打开游戏、预览网页或查看 3D 模型。 | [附件](desktop/attachments.cjs) · [游戏启动](desktop/lib/session-games.cjs) |
| 多轮任务重复处理上下文 | 固定常用工具的顺序，按需加载专业工具。在一次四轮回放中，总耗时从 67.80 秒降到 31.67 秒。 | [工具注册表](desktop/lib/tool-registry.cjs) |

## 先跑通一个任务

1. 运行安装包。已有 API 密钥时，点「添加模型服务」，填写地址、密钥和模型 ID。想离线用，按下方表格下载两项资源。 发一句「用一句话解释什么是缓存」，收到回答就说明聊天已接通。
2. 选择支持工具调用的模型，切到「执行」。试试下面的任务，做完后点开对话里的游戏卡片。

> 做一个单文件 HTML 小游戏。鹈鹕骑自行车送鱼，按空格跳过水坑，落地时鱼从车筐里弹起来。显示得分。

按空格试跳，看看分数有没有变化。装好[网页自动化](docs/setup.zh-CN.md#python-工具安装)后，也可以让模型打开页面代测。

只看资料时可以选「只读」。执行模式允许模型直接上传当前会话的文件。想在删除会话后保留作品，先点「另存为」。

## 必须下载什么？

安装包自带 Electron 和 SQLite。使用 API 时只需配置服务。**本地聊天需要下列两项**。所有相对路径都从「模型管理 → 本地模型库 → 打开资源目录」开始。

| 能力 | 推荐下载 | 放置位置 | 依赖与缺失影响 |
|---|---|---|---|
| 本地推理引擎 | [llama.cpp CPU](https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-cpu-x64.zip) · [Vulkan](https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-vulkan-x64.zip) | `apps/llama/llama-server.exe` | 缺少引擎或同包 DLL 时，本地服务无法启动。 |
| 聊天模型 | [Qwen3 0.6B Q8_0](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf) | `models/Qwen3-0.6B-Q8_0.gguf` | 未放模型时，本地模型库没有可挂载的底座。 |

CPU 和 Vulkan 版选一个，连同 DLL 一起解压。点「导入 GGUF」后选择模型，保存并应用。用 0.6B 试通聊天，复杂任务再换擅长工具调用的模型。

**什么时候值得自己编译？** 先用官方包跑通聊天。需要在不重载底座的情况下切换控制向量、混合投影与风格，或尝试多轮工具调用的早期 KV 检查点，再按[配套 Vulkan 编译指南](https://github.com/jinanzhi/igpu-moe-speculative-opt/blob/main/patches/STUDIO.md)构建。切向量后仍需重算受影响的上下文。

## 建议按需下载

先挑一个要用的功能。[安装指南](docs/setup.zh-CN.md)提供 Python 命令、目录和排错步骤。

<details>
<summary>办公、桌面和 Gemini</summary>

| 能力 | 推荐下载 | 放置位置 | 依赖与缺失影响 |
|---|---|---|---|
| 办公与图表 | [Python 3.12](https://www.python.org/downloads/windows/) · [pip](https://pip.pypa.io/en/stable/) | `apps/python/tools/python.exe` | 缺少对应库时无法生成相应的 Office 文件或 PDF。 |
| 网页与桌面 | [Edge](https://www.microsoft.com/edge) · [Chrome](https://www.google.com/chrome/) · [setup](desktop/setup-desktop-agent.ps1) | `PATH` + Python | 网页需要 Playwright。Windows 控件与键鼠另装桌面依赖。 |
| Gemini 网页版 | [Chrome](https://www.google.com/chrome/) · [Gemini](https://gemini.google.com/) | `data/gemini-web-extension/` | 未加载扩展时不能通过 Gemini 网页临时对话执行任务。 |

</details>

<details>
<summary>视觉和知识库</summary>

| 能力 | 推荐下载 | 放置位置 | 依赖与缺失影响 |
|---|---|---|---|
| 图片理解 | [Qwen2.5-VL + mmproj](https://huggingface.co/ggml-org/Qwen2.5-VL-3B-Instruct-GGUF/tree/main) | `models/` | 需要配套的视觉底座和投影文件。缺少投影时只能用该模型处理文本。 |
| 语义检索 | [EmbeddingGemma GGUF](https://huggingface.co/ggml-org/embeddinggemma-300M-GGUF) | `models/embedding/` | 未安装时用 BM25 关键词检索。 |
| 检索重排 | [Qwen3 Reranker GGUF](https://huggingface.co/mradermacher/Qwen3-Reranker-0.6B-GGUF) | `models/reranker/` | 跳过二次排序，保留初次检索结果。 |

</details>

<details>
<summary>图像生成与推理加速</summary>

| 能力 | 推荐下载 | 放置位置 | 依赖与缺失影响 |
|---|---|---|---|
| 本地生图 | [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp/releases) · [SDXL](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/tree/main) | `apps/sd/sd-cli.exe` + `models/sd/` | 缺任一项就无法本地生图。画风 LoRA 另放 `models/sd_loras/`。 |
| 语言模型适配 | [GGUF LoRA](https://huggingface.co/models?search=LoRA%20GGUF) · [vector-forge](tools/vector-forge/forge.cpp) | `loras/` · `control_vectors/` | 不加适配器时使用原模型。提取新向量还需编译工具。 |
| 投机解码 | [llama.cpp](https://github.com/ggml-org/llama.cpp/releases) | `models/drafters/` | 外置草稿需与底座和引擎匹配。缺少时可正常解码。 |

</details>

<details>
<summary>动画、建模、游戏与设计</summary>

| 能力 | 推荐下载 | 放置位置 | 依赖与缺失影响 |
|---|---|---|---|
| 分层动画 | [Pillow](https://pypi.org/project/pillow/) · [NumPy](https://pypi.org/project/numpy/) · [psd-tools](https://pypi.org/project/psd-tools/) | Python | 前两项用于分片动画，导入分层 PSD 再装第三项。 |
| 建模与装配 | [Blender](https://www.blender.org/download/) · [Forma](https://www.npmjs.com/package/forma-3d) | `BLENDER_BIN` + `apps/tools/forma/` | 单用 Blender 可建模。缺任一项时参数化装配入口隐藏。 |
| 游戏引擎 | [Godot 4](https://godotengine.org/download/windows/) | `apps/tools/godot.exe` | 跳过 Godot 工程运行，HTML 小游戏仍可用。 |
| 绘图与排版 | [D2](https://github.com/terrastruct/d2/releases) · [Typst](https://github.com/typst/typst/releases) · [VTracer](https://github.com/visioncortex/vtracer/releases) | `apps/tools/` | 按需放入各自的 EXE，分别用于架构图、PDF 排版、位图转 SVG。 |

</details>

混元图生 3D、AI 自动拆件和遮挡补全还依赖独立推理程序。这些程序和权重未随安装包分发，详见[扩展环境](docs/setup.zh-CN.md#扩展环境)。

## 一次工具调用之后，模型还要读多少内容？

模型打开网页、读取页面、再读文件，每一步都会发出新请求。如果工具列表在消息开头反复变化，推理引擎就可能从头处理整段对话。

工作台把常用工具的定义和顺序固定下来，专业工具按需加载。再次读取文件时，先实际读取。如果参数和完整结果都没变，就引用本轮已有内容。

在 Intel Arc 130T、32 GB 共享内存的笔记本上，用 Qwen4 35B A3B（IQ3_M、32K 上下文）回放同一组工具消息，得到以下结果。

| 请求 | 优化前 | 优化后 |
| --- | ---: | ---: |
| 首次处理上下文 | 22.78 秒 | 28.13 秒 |
| 打开网页后 | 23.79 秒 | 1.21 秒 |
| 读取页面快照后 | 20.16 秒 | 1.23 秒 |
| 读取文件后 | 1.08 秒 | 1.11 秒 |
| **合计** | **67.80 秒** | **31.67 秒** |

首轮多处理了 946 个 token，慢了约 5.4 秒。后续两次网页操作复用了已有前缀，四轮合计耗时下降 **53%**。这是一次固定消息回放，每次请求只生成一个 token，耗时不含网页加载和实际工具执行。[实现](desktop/lib/tool-registry.cjs) · [缓存回归测试](desktop/kv-reuse.test.cjs)

**v1.2.0 验证**　Windows x64 公开版通过 409 项自动化测试。安装包解包后使用独立数据目录启动，SQLite 完整性检查通过。

## 源码与架构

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

[办公、生图、知识库和浏览器配置](docs/setup.zh-CN.md#建议按需下载) · [控制向量指南](docs/control-vectors.zh-CN.md) · [MIT 许可](LICENSE) · [图标许可](desktop/LICENSE-Lucide.txt)
