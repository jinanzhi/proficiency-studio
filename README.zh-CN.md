[English](README.md) | [简体中文](README.zh-CN.md)

# Proficiency Studio（熟练度系统）

一款面向消费级硬件打造的轻量、无打包器（zero-bundler）Electron 本地多引擎 AI 工作台。内置 `llama.cpp` 本地推理管理（支持投机解码、多片 GGUF 懒加载与 Vulkan/Metal 加速）、自动腾挪显存的本地 `stable-diffusion.cpp` 生图，以及覆盖 Office 文档、SVG/HTML 交互预览、本地 RAG、3D 创作与浏览器/桌面自动化的完整工具链。

所有重型推理引擎、模型权重与外部创作工具均**完全可选**——仓库本身不打包任何大文件，也不会在后台静默下载模型。你也可以直接在设置里接入任意 OpenAI 兼容的外部 API 服务。

> **平台支持**：主力开发平台为 **Windows**；后端兼容性取决于引擎与硬件，本仓库未认证所有 CUDA/Metal 配置。**macOS** 适配已完成（原生标题栏按钮、Shell 工具自动映射为 `run_shell`、自动屏蔽 Windows 专属桌面控件工具），目前等待社区实机验证。
>
> **中英双语界面**：内置 **简体中文 (`zh-CN`)** 与 **English (`en`)**，可在 **设置** 或 **外观** 中即时切换并持久化保存，无需重启。

---

## 核心特性

- **本地多引擎推理管理**：完整托管 `llama.cpp` 生命周期；自动扫描多片 GGUF 的全部文件头（跨分片识别 `per_layer_token_embd` / `ple_ngram_embd` 并按需开启 CPU 懒加载），支持草稿模型/原生 MTP 投机解码与 LoRA 挂载。
- **显存感知本地生图**：调用 `stable-diffusion.cpp` 生图（支持 Illustrious-XL / WAI / NoobAI 等 SDXL 权重与 DMD2 4 步加速 LoRA）时，自动暂停本地大语言模型释放显存，出图后按需恢复。
- **内置 Agent 与 Office 产出套件**：本地执行 Python 3 脚本，内置 Word (`.docx`)、Excel (`.xlsx`)、PPT (`.pptx`)、图表、音频、SVG 与交互式 HTML 报告/看板渲染能力。
- **统一本地 RAG（零配置优雅降级）**：不放任何 Embedding 模型也能直接用纯 BM25 检索；放入本地 GGUF Embedding 模型后（纯 CPU 运行，零显存占用）自动升级为 72% 向量语义 + 28% BM25 混合检索，并支持叠加第二阶段 Reranker 精排。
- **受控终端与文件安全护栏**：只读命令自动放行，写入/删除命令弹窗审批；文件删除默认进入可恢复回收站（`data/agent_trash`）。

---

## 快速开始（Windows / macOS）

### 环境要求
- **Node.js 22.13+**（测试套件依赖 Node 内置 `node:sqlite`）与 **npm**
- **Python 3**（需真实 Python 解释器；Windows 请避免使用微软商店占位别名，必要时可通过 `PROFICIENCY_PYTHON` 指定路径）
- 如需编译原生依赖：Windows 安装 **Visual Studio C++ Build Tools**，macOS 安装 **Xcode Command Line Tools**

### 源码启动

```sh
cd desktop
npm ci
npm run rebuild
npm start
```

### 运行测试

```sh
cd desktop
npm test
```

> 在权限受限环境下，可将 `TEMP` 与 `TMP` 指向仓库目录外的可写临时目录。

### 打包安装包

请在对应目标操作系统上执行打包（仓库不包含代码签名/公证凭据）：

```sh
# Windows
npm run build:win

# macOS
npm run build:mac
```

构建产物输出至 `dist/`。

---

## 数据目录与配置

默认情况下，运行时数据存放在 Electron 对应操作系统的 `userData` 目录中。你也可以通过环境变量 `PROFICIENCY_ROOT` 指定任意可写目录作为便携根目录：

```text
<PROFICIENCY_ROOT>/
├── apps/
│   ├── llama/          # 可选：llama-server(.exe)，用于本地大语言模型与 CPU RAG
│   ├── sd/             # 可选：stable-diffusion.cpp 的 sd-cli(.exe)
│   └── tools/          # 可选：d2、typst、godot、forma/ 等便携式创作工具
├── models/
│   ├── *.gguf          # 可选：本地 LLM 主模型与 mmproj 多模态投影文件
│   ├── embedding/      # 可选：本地 CPU GGUF Embedding 模型（开启混合 RAG）
│   ├── reranker/       # 可选：本地 CPU GGUF Reranker 模型（开启二次精排）
│   └── sd/             # 可选：SDXL 生图权重 (.safetensors) 与 VAE
├── loras/              # 可选：LLM 或 SD 的 LoRA 适配器
└── data/
    ├── runtime.json    # 运行时与外部 API 配置
    └── agent_trash/    # 文件工具的可恢复回收站
```

> 请勿将你的 `PROFICIENCY_ROOT`、`data/`、`models/`、`loras/`、`apps/`、API 密钥或个人角色卡提交到公开仓库。

---

## 内置工具与操作指令一览

工具按 **8 大可开关模块** 组织，并配合按需查阅的 `get_tool_guide`（模型用到哪项能力才翻对应速查卡，平时不占系统提示词上下文）：

| 工具模块 | 实际暴露给模型的工具名 | 核心能力说明 |
| :--- | :--- | :--- |
| **本地生图** (`generate_image`) | `sd_paint_png` | 调用 `stable-diffusion.cpp` 文生图、基于上一张 `source_latest` 精修、1.5x 高清重绘与 LoRA 叠加。未检测到引擎或权重时自动隐藏。 |
| **联网查资料** (`web_search`) | `web_search`、`fetch_webpage` | 支持多关键词并发搜索 + 自动 RAG 去噪精排，按需深读最多 3 篇网页完整正文。 |
| **Python 与办公套件** (`run_python`) | `run_python` | 运行 Python 3 脚本及内置套件（`office_kit`、`svg_kit`、`audio_kit`、`creative_kit`、`blender_bridge`），落盘产物自动在对话中生成文件卡片。 |
| **SVG / HTML 交互预览** (`render_svg`) | 前端交互卡片 + `show_file` | 在对话中直接渲染静态 SVG 矢量图与交互式 HTML 报告/看板，支持预览、查看源码、全屏与导出。 |
| **长附件按需翻阅** (`attachment_reader`) | `list_attachments`、`search_attachment`、`read_attachment_chunks`、`inspect_attachment_image` | 对超长文档不做有损摘要，由模型按需检索并分页读取原文片段，支持查看 `.docx` 内嵌图片（仅限当前会话）。 |
| **本地终端与文件脚手架** (`local_agent`) | `run_powershell` / `run_readonly_powershell`（macOS/Linux 为 `run_shell`）、`read_file`、`edit_file`、`search_files`、`show_file`、`manage_files`、`update_multistep_todo` | 受控终端（只读自动放行、写删弹窗确认）、分页读文件、局部改文件、目录搜索与可恢复回收站 `trash`。 |
| **统一 RAG 与本地知识库** (`local_kb`) | `search_knowledge_base` | 检索用户指定的本地资料目录，并自动为长网页和长附件做相关性去噪；未配置知识库目录时自动隐藏。 |
| **浏览器与桌面自动化** (`desktop_automation`) | `browser_control`、`desktop_gui` *（仅 Windows）* | 使用本机 Edge/Chrome 的独立持久化资料目录（需单独登录）（抓控件树、点击、填表、上传文件、切标签，无需下 Chromium）；Windows 另支持桌面软件控件树与键鼠接管。 |
| **按需工具速查** | `get_tool_guide` | 模型按需读取细分领域速查卡（`office` / `chart` / `audio` / `design` / `blender` / `cad_3d` / `godot` / `web_animation` / `sd_paint` / `local_skills` / `plugins`）。 |

---

## 可选外部依赖、推荐组件与缺失降级说明

克隆仓库或启动应用时**不会打包、也不会自动下载**任何大体积模型或外部程序。源码内置动态探测（`lib/tool-capabilities.cjs`、`tools.cjs`、`rag-engine.cjs`）：**缺哪项依赖就自动隐藏或平滑降级，不会影响软件启动与正常对话**。

| 能力项 | 推荐组件与放置位置 | 没有时会怎么样 |
| :--- | :--- | :--- |
| **本地大语言模型引擎** | [`llama.cpp` Releases](https://github.com/ggml-org/llama.cpp/releases)（放入 `apps/llama/`）+ 任意 `.gguf` 权重（放入 `models/`），如 [Qwen4-35B-A3B-Uncensored-Heretic-v2](https://huggingface.co/OS-Software/Qwen4-35B-A3B-Uncensored-Heretic-v2-GGUF)、[Gemma4-26B-A4B-MTP](https://huggingface.co/HauhauCS/Gemma4-26B-A4B-QAT-Uncensored-HauhauCS-Balanced-MTP)，或用 [Qwen3-0.6B](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF) 作小型独立聊天模型（不是通用草稿模型） | 仅无法启动本地模型；软件照常打开，可直接在设置中配置外部 OpenAI 兼容 API 使用。 |
| **统一 RAG（Embedding / Reranker）** | 将 GGUF 格式 Embedding 模型放入 `models/embedding/`（代码优先识别：`EmbeddingGemma 2` > `EmbeddingGemma` > `Qwen3-Embedding` / `BGE-M3`）；可选将 `Qwen3-Reranker` / `BGE-Reranker` GGUF 放入 `models/reranker/`。通过 `llama-server --embedding` 纯 CPU 运行，不占显存。 | **不会报错。** 长网页去噪、长附件切片与本地知识库会自动降级为纯 **BM25 关键词检索**，开箱即可用。 |
| **本地生图** | [`stable-diffusion.cpp` Releases](https://github.com/leejet/stable-diffusion.cpp/releases)（放入 `apps/sd/sd-cli`）+ SDXL 权重放入 `models/sd/`（推荐 [Illustrious-XL v1.1](https://huggingface.co/OnomaAIResearch/Illustrious-XL-v1.1)、WAI 或 NoobAI 系列；可选 DMD2 4 步加速 LoRA 放入 `models/sd_loras/`） | `sd_paint_png` 工具会自动隐藏，模型看不到也不会瞎调用，其余功能完全不受影响。 |
| **3D 创作（Blender / Forma）** | [Blender](https://www.blender.org/download/)（自动扫描系统安装目录或 `PATH`，也可用 `BLENDER_BIN` 指定）负责角色/材质/写实渲染；`forma-3d`（`npm install --prefix apps/tools/forma forma-3d`）负责轻量参数化硬表面建模 | 对应的 `blender` / `cad_3d` 能力与分工提示自动隐藏；基础 `run_python` 照常可用。 |
| **设计、排版与游戏引擎** | [D2](https://github.com/terrastruct/d2/releases)（架构图）、[Typst](https://github.com/typst/typst/releases)（PDF 排版）、`vtracer`（`pip install vtracer`，位图转矢量）、[Godot 4](https://github.com/godotengine/godot/releases)（2D/3D 游戏）——放入 `apps/tools/` 或系统 `PATH` | 缺失项对应的 `design` / `godot` 说明书主题自动隐藏，不影响启动与对话。 |
| **Office 文档生成** | [Python 3](https://www.python.org/downloads/) + `pip install python-docx openpyxl python-pptx` | 软件照常运行；仅当让模型实际生成 Word / Excel / PPT 时，才会提示缺少对应 pip 包。 |
| **浏览器与桌面自动化** | `pip install playwright`（复用本机 Edge/Chrome，无需下载 Chromium 内核）；Windows 如需桌面软件操控，另装 `pywinauto pyautogui mss pillow pyperclip` | 软件照常运行；仅在实际开启并调用 `browser_control` / `desktop_gui` 时提示缺包（macOS 已自动禁用 `desktop_gui`）。 |

---

## 开源协议

MIT License。内置 Lucide 图标协议保留在 `desktop/LICENSE-Lucide.txt`。

## 配置补充与已知限制（按源码核查）

以上 apps/、models/、loras/ 都相对**运行数据根目录**，不是 Git 源码目录。先创建独立、可写的数据目录，再从同一终端启动：

```powershell
# Windows PowerShell
$env:PROFICIENCY_ROOT = Join-Path $env:LOCALAPPDATA 'ProficiencyStudio'
New-Item -ItemType Directory -Force $env:PROFICIENCY_ROOT
$env:PROFICIENCY_PYTHON = (Get-Command python.exe).Source
# 进入源码 desktop 目录后执行
npm start
```

```sh
# macOS
export PROFICIENCY_ROOT="$HOME/Library/Application Support/ProficiencyStudio"
mkdir -p "$PROFICIENCY_ROOT"
export PROFICIENCY_PYTHON="$(command -v python3)"
# 进入源码 desktop 目录后执行
npm start
```

环境变量只影响当前终端及其子进程，桌面启动器需另行传入。不指定根目录时使用 Electron userData。npm ci 会下载 Electron 和 npm 依赖，打包也可能下载构建工具；执行 Python 工具时可能询问是否安装缺失包，不代表所有组件均离线可用。

- **外部服务**：在设置中填写服务地址、API Key、准确模型 ID，并为会话选定该服务。服务商和偏好保存在 data/workspace.sqlite；data/runtime.json 只保存本地推理设置。
- **推理引擎**：完整解压与系统/CPU/GPU 匹配的发布包，保留配套动态库。LLAMA_BIN 只覆盖聊天引擎，RAG 仍从 apps/llama 查找。默认端口：聊天 1234、向量 1235、重排 1236，需避免占用。
- **GGUF**：所有编号分片一起放入 models，选择第一片；视觉投影器必须匹配基座。冷启动等待 300 秒，检测扫描每片前 12 MiB，不是逐片按需加载。懒加载与投机参数依赖兼容引擎，任意上游版本不保证支持所有特殊参数。
- **投机解码**：配套 assistant/MTP/DSpark/DFlash GGUF 放入 models/drafters，按 runtime.cjs 的 findDrafter 规则识别模型家族和文件名。向模型发布者获取匹配文件，不能将 Qwen3-0.6B 当成通用草稿模型。不匹配时关闭投机，不保证加速。
- **SD**：主权重放 models/sd；**SD LoRA 放 models/sd_loras**，loras 只用于 LLM GGUF 适配器。可选 TAESD 解码器放 models/sd_vae。并非任意 VAE 或新生图架构都受支持，按对应上游模型和后端说明配置。
- **Python**：必须给 PROFICIENCY_PYTHON 指定的同一个解释器装包，用 `<python> -m pip install python-docx openpyxl python-pptx matplotlib pillow`。浏览器可选 playwright，矢量化可选 vtracer；Windows 桌面控制额外安装 pywinauto pyautogui mss pyperclip。建议使用虚拟环境，将变量指向其中的解释器。内置 helper 模块不需要另装同名包。
- **浏览器**：另装 Edge/Chrome 和 Python playwright。工具启动独立持久化资料目录，需要在那里单独登录，不直接接管日常浏览器登录态。macOS 当前需在 PATH 提供受支持的浏览器命令，或连接已启动的 CDP 调试端口（默认 9222），只安装 .app 不保证自动发现。调试端口不要暴露到外网。
- **创作工具**：Forma 安装命令要在数据根目录执行，或将 npm --prefix 改为该根目录中的绝对目标路径。D2/Typst/Godot 放入 apps/tools 或 PATH 并使用可识别的程序名。Blender 桥接支持 BLENDER_BIN，macOS 即使安装了 Blender.app 也可能需设置此变量才能显示能力。
- **RAG**：在应用内设置知识库目录。放入向量/重排模型不代表一定兼容，引擎启动失败会退回关键词检索；直接索引仅覆盖源码支持的文本扩展名。
- **角色扮演**：包含角色卡导入和通用角色模板。六档内置强度规则已包含，并在语气参考后注入；规则含成人向内容。个人角色卡不随仓库分发。

上面的模型链接仅为发布者示例，未逐一验证下载与兼容性；按原作者许可使用，根据内存/显存选择体积与量化。安装包输出在仓库根目录 dist/。macOS 仍为社区验证态。

## 控制向量

可选的兼容 GGUF 控制向量放在运行数据根目录的 control_vectors/，在模型管理中选择、启用并设置强度（-2 至 2），设置按模型保存。引擎需支持控制向量参数；文件名兼容判断仅为初筛，请使用针对准确基座训练的向量。仓库不携带向量文件。
