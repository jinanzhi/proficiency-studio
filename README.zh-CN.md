<div align="center">

[English](./README.md) | **简体中文**

# Proficiency Studio（熟练度系统）

[下载 Windows x64 安装包](https://github.com/jinanzhi/proficiency-studio/releases/download/v1.1.0/Proficiency-Studio-Setup-1.1.0-x64.exe)

**把 35B MoE 本地大模型、SDXL 生图、Office 办公套件、混合 RAG 与浏览器自动化，塞进一台消费级轻薄本的零打包 AI 工作台。**

*Zero-bundler Electron · Multi-Engine `llama.cpp` + `stable-diffusion.cpp` · Local-First & OpenAI-Compatible · 中英双语*

</div>

---

## 为什么做这个项目？

市面上的本地 AI 工具大多二选一：要么只是个套壳聊天框，除了对话什么都干不了；要么重度依赖云端 API 与多卡服务器，普通轻薄本根本带不动。

**Proficiency Studio** 为**消费级单机（如 16–32 GB 统一内存笔记本）**重新设计了本地 AI 工作流：
- **零打包器架构**：纯 Electron + Node.js + SQLite，无 Webpack/Vite 构建黑盒，源码即运行，二次开发和排错极快。
- **把有限硬件榨出极限**：跨分片 GGUF 自动扫描 + PLE 词表 CPU 懒加载 + 原生 MTP/DSpark/DFlash2 投机解码 + 生图时自动腾挪显存，让 32 GB 轻薄本也能同时驾驭 35B MoE 与 SDXL。
- **开箱即用，按需叠满**：仓库本身不绑任何大体积权重，连上外部 API 30 秒就能用；每放入一个本地引擎或组件，对应能力自动点亮。

---

## 可选的控制向量正交投影

[引擎补丁与编译说明](https://github.com/jinanzhi/igpu-moe-speculative-opt/blob/main/README.zh-CN.md) 提供 `--cvec-mode project`。编译后，把配套的可执行文件和动态库一起放入 `apps/llama/`。升级 llama.cpp 后需要重新核对补丁并编译。普通引擎仍可使用加法模式。

在**模型管理 → 控制向量**里调节。可将兼容的 GGUF 放入 `control_vectors/`，或填写一个改写方向制作配对语料。首次使用时，在「制作语料」选择本地模型，点击「生成底稿」。程序为每题单独建立上下文，不注入风格要求，支持暂停续跑。生成的 `data/answers.json` 可供不同方向反复使用，不会覆盖已有底稿。只有提取向量时才需要 vector-forge。也可自选 JSON 文件，或将默认抽样底稿放在 `data/answers.json`。格式示例为 `{"samples":[{"question":"什么是雨？","answer":"雨是从云中落下的水滴。"}]}`。模型逐题改写原回复，再用改写版与原回复的差异提取一轮向量。滑块归零即可停用该方向，保存后重新挂载模型生效。投影需要上面的补丁引擎。视觉默认关闭，可按模型开启。

如需炼制向量，请使用 C++17 编译 [forge.cpp](tools/vector-forge/forge.cpp)，使用对应版本 llama.cpp 的 `include` 和 `ggml/include` 头文件，链接 llama、ggml、ggml-base。Windows 将程序放到 `apps/tools/vector-forge/vector-forge.exe`，macOS 放到 `apps/tools/vector-forge/vector-forge`。配套动态库放在程序旁或系统动态库搜索路径中。仓库不附带模型权重、个人语料和配置。macOS 目前为社区验证态。

## 最值得体验的 5 个核心能力

### 1. 消费级硬件满血跑本地大模型（`llama.cpp` 深度托管）
- **多片 GGUF 懒加载**：自动扫描分片文件头，检测到 `per_layer_token_embd` / `ple_ngram_embd`（如 Qwen4 的 20B 级词表）时自动启用 CPU 按需懒加载，不爆内存。
- **自适应投机解码**：放入配套草稿头（`models/drafters/`）或内置 MTP 权重后自动匹配并启用，按模型独立记忆预测深度。
- **按模型记忆的 LoRA & Control Vector**：在后台导入 `.gguf` 适配器或控制向量（支持 `-2.0` 至 `2.0` 强度微调），切换模型时自动挂载各自配置，无需每次重配。
- **精细化上下文与采样控制**：本地精准 Token 计数、增量分段摘要压缩、不暗中强塞惩罚参数，支持中英双语实时切换。

### 2. 显存自动腾挪的本地 SDXL 生图
调用 `stable-diffusion.cpp` 时，系统自动暂停本地 LLM 释放显存，出图后再按需恢复——不用手动关服务、不怕 OOM。
- 支持文生图、基于上一张 `source_latest` 迭代精修、1.5x 高清重绘与多 LoRA 叠加（兼容 Illustrious-XL / WAI / NoobAI 与 DMD2 4 步加速）。

### 3. 不止聊天，直接交付文件与交互式页面
内置沙盒 Python 3 运行时与多套创作工具包（`office_kit`、`svg_kit`、`audio_kit`、`creative_kit`、`blender_bridge`）：
- **办公与可视化**：直接生成带排版的 Word (`.docx`)、Excel (`.xlsx`)、PPT (`.pptx`)、数据图表与音频，落盘文件自动在对话中生成文件卡片。
- **对话内交互预览**：直接渲染静态 SVG 与交互式 HTML 报告/看板，支持全屏、源码查看与一键导出。
- **超长文档无损翻阅**：拒绝粗糙摘要丢信息，模型按需检索并分页读取当前会话的原始片段，支持直接查看 `.docx` 内嵌图片。

### 4. 零配置混合 RAG + 上下文零浪费的工具架构
- **优雅升级的本地检索**：零模型时自带纯 BM25 检索；放入本地 CPU GGUF Embedding / Reranker 模型后，自动升级为 **72% 向量语义 + 28% BM25** 混合检索 + 二次精排（纯 CPU 运行，零显存占用），同时服务于本地知识库、长附件和联网网页去噪。
- **按需加载工具说明书（`get_tool_guide`）**：8 大工具模块均可独立开关，细分领域指令（Office / 图表 / 3D / 排版 / 游戏引擎 / 生图）仅在模型用到时按需翻阅，平时不占宝贵的系统提示词上下文。

### 5. 受控终端与浏览器/桌面自动化
- **分级安全护栏**：只读终端命令自动放行，写入与删除操作强制弹窗审批；文件删除默认进入可恢复回收站（`data/agent_trash/`）。
- **免下 Chromium 的浏览器操控**：通过 Playwright 复用本机已安装的 Edge/Chrome（使用独立持久化配置目录，需单独登录），支持控件树抓取、点击、填表、上传文件与标签切换；Windows 另支持桌面软件控件树与键鼠接管。

---

## Windows 一键安装

[下载 Windows x64 安装包](https://github.com/jinanzhi/proficiency-studio/releases/download/v1.1.0/Proficiency-Studio-Setup-1.1.0-x64.exe) · [版本与 SHA-256](https://github.com/jinanzhi/proficiency-studio/releases/latest) · [macOS 与源码启动](#源码启动)

双击安装到当前账户，从桌面打开「熟练度系统」。安装包未签名，可在 PowerShell 中用 `Get-FileHash .\Proficiency-Studio-Setup-1.1.0-x64.exe` 对照发布页。安装版已含 Electron 和本地数据库，无需另装 Node.js 或编译器。macOS 目前为社区验证态。

### 必须准备

打开工作台无需其他下载。聊天任选一种方式。

- **云端**　在模型服务中填写兼容 OpenAI 的 API 地址、密钥和模型 ID，选择该模型即可。
- **本地**　打开「模型管理 → 本地模型库 → 打开资源目录」。以下路径都从这个目录开始。引擎和模型各选一个。

| 资源 | 推荐下载 | 放置位置 |
| --- | --- | --- |
| llama.cpp 引擎 | [Windows CPU 通用版](https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-cpu-x64.zip) 或 [Vulkan 核显版](https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-vulkan-x64.zip)，[其他平台](https://github.com/ggml-org/llama.cpp/releases) | 将同一压缩包里的程序和动态库一起解压到 `apps/llama/`，直接看到 `apps/llama/llama-server.exe`，不要多套一层目录 |
| GGUF 聊天模型 | [Qwen3 0.6B Q8_0 直下](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf) · [模型说明](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF) | `models/Qwen3-0.6B-Q8_0.gguf`，也可用「导入 GGUF」。分片模型放齐所有分片 |

重新进入模型管理，选择模型并保存应用。CPU 版把 GPU 加速比例调到 0。先发“你好”检查连接。小模型适合试运行，复杂办公建议使用工具调用能力更好的模型。

### 建议按需下载

- **Word、Excel、PPT、PDF**　安装 [Python 3.12](https://www.python.org/downloads/windows/)，在终端执行 `py -3.12 -m pip install python-docx openpyxl python-pptx matplotlib pillow reportlab pypdf`。库装进 Python 环境即可。多个 Python 并存时把用户环境变量 `PROFICIENCY_PYTHON` 设为该解释器完整路径，重启工作台。便携解释器也可放到 `apps/python/tools/python.exe`。执行模式下启用 Python，试试“生成一份含合计公式的 Excel 销售表”。程序自动检查每次输出中前 8 个小于 32 MiB 的办公文件。检查包含结构、公式和版式提示。Excel 公式值请用 Excel 或 [LibreOffice](https://www.libreoffice.org/download/download-libreoffice/) 重算。
- **本地绘图**　[stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp/releases) 解压到 `apps/sd/`，保留动态库和 `sd-cli.exe`。[SDXL 模型示例](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/tree/main) 放到 `models/sd/`，画风 LoRA 放到 `models/sd_loras/`。
- **知识库**　[嵌入模型示例](https://huggingface.co/ggml-org/embeddinggemma-300M-GGUF) 放到 `models/embedding/`。纯聊天可跳过。

## 源码启动

### 环境要求
- **Node.js 22.13+**（测试套件使用内置 `node:sqlite`）与 `npm`
- **Python 3**（建议使用真实安装版或虚拟环境；Windows 请避开微软商店占位别名）
- 编译原生模块时：Windows 需 Visual Studio C++ Build Tools，macOS 需 Xcode Command Line Tools

### 第一步：启动应用

```bash
git clone https://github.com/jinanzhi/proficiency-studio.git
cd proficiency-studio/desktop
npm ci
npm run rebuild
npm start
```

> **推荐设置独立便携数据目录（避免污染仓库）**
> ```powershell
> # Windows PowerShell（进入 desktop 目录前在同一终端执行）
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
> 未设置 `PROFICIENCY_ROOT` 时，默认使用 Electron 的 `userData` 目录。

### 第二步：3 条推荐体验路线

| 路线 | 准备内容 | 推荐立刻试一句 |
| :--- | :--- | :--- |
| **1. 零门槛体验（1 分钟）** | 在设置里填入任意 OpenAI 兼容 API（自动跟随系统代理），装好 Office 依赖 `pip install python-docx openpyxl python-pptx matplotlib pillow reportlab pypdf` | *「帮我生成一个可交互的季度复盘 HTML 看板」* 或 *「把这份长文档的关键数据整理成带公式的 Excel」* |
| **2. 消费级本机满血（推荐）** | 将 `llama-server` 放入 `apps/llama/`，把 `.gguf` 模型放入 `models/`（分片模型放齐后选第一片）；可选将配套草稿头放入 `models/drafters/`、控制向量放入 `control_vectors/` | 体验本地 35B MoE 懒加载 + 投机解码 + 一键开关 Control Vector |
| **3. 全能创作工作台** | 放入 `sd-cli`（`apps/sd/`）与 SDXL 权重（`models/sd/`）；放入 CPU Embedding 模型（`models/embedding/`）；装 `pip install playwright` | *「画一张赛博雨夜概念图，再基于上一张把光影调暖并高清重绘」*、*「检索我的本地知识库并整理方案」* |

---

## 核心工程架构

```mermaid
flowchart LR
  UI["Electron Renderer<br/>Zero-Bundler · Bilingual UI"] <--> IPC["Main Process Orchestrator<br/>SQLite WAL · safeStorage"]
  IPC --> LLM["llama.cpp Runtime<br/>Lazy PLE · MTP/DSpark · LoRA/CVec"]
  IPC --> SD["stable-diffusion.cpp<br/>VRAM Handoff · SDXL + LoRA"]
  IPC --> RAG["CPU Hybrid RAG<br/>BM25 + Embedding + Reranker"]
  IPC --> API["External OpenAI APIs<br/>Electron net.fetch (System Proxy)"]
  IPC --> AGENT["Guarded Agent Toolchain<br/>Python Kits · Shell · Playwright · GUI"]
```

- **二进制级 GGUF 探测**：扫描多片模型前 12 MiB 文件头，自动识别懒加载词表、内置 MTP 与视觉投影匹配关系，无需手写启动参数。
- **显存状态机仲裁**：在 `llama.cpp` 聊天与 `stable-diffusion.cpp` 生图之间自动完成卸载、生图进度解析与按需恢复。
- **精准上下文预算管理**：结合本地 `/tokenize` 与 `/apply-template` 精确计算预算，采用增量分段摘要与按需原文召回，兼顾长对话连贯性与 KV Cache 命中率。
- **渐进式工具协议（Progressive Disclosure）**：仅暴露已启用模块的工具定义，高阶创作规范通过 `get_tool_guide` 按需读取，避免 Prompt 膨胀。
- **网络与凭据隔离**：外部模型请求走 Electron `net.fetch` 自动兼容系统代理，本地 `127.0.0.1` 保持直连；API Key 经系统 `safeStorage` 加密存储于 `data/workspace.sqlite`。

---

## 便携目录结构

所有运行时资源均位于 `<PROFICIENCY_ROOT>/`（**切勿提交到公开仓库**）：

```text
<PROFICIENCY_ROOT>/
├── apps/
│   ├── llama/          # llama-server(.exe) 及配套动态库（聊天默认 1234，RAG 1235/1236）
│   ├── sd/             # stable-diffusion.cpp 的 sd-cli(.exe)
│   └── tools/          # 可选：d2、typst、godot、forma/ 等便携创作工具
├── models/
│   ├── *.gguf          # 本地 LLM 主模型（多片模型全放此目录）与 mmproj 视觉投影
│   ├── drafters/       # 可选：配套 MTP / DSpark / DFlash2 投机解码草稿头
│   ├── embedding/      # 可选：CPU GGUF Embedding（优先 EmbeddingGemma 2 > Qwen3-Embedding / BGE-M3）
│   ├── reranker/       # 可选：CPU GGUF Reranker（Qwen3-Reranker / BGE-Reranker）
│   ├── sd/             # 可选：SDXL 生图权重 (.safetensors)
│   ├── sd_loras/       # 可选：SD 生图 LoRA（如 DMD2 4 步加速）
│   └── sd_vae/         # 可选：TAESD 快速解码器
├── loras/              # 可选：LLM GGUF LoRA 适配器
├── control_vectors/    # 可选：LLM GGUF 控制向量（按模型独立记忆与开关）
└── data/
    ├── workspace.sqlite # 会话、项目、偏好与加密的服务商凭据
    ├── runtime.json     # 本地推理引擎配置
    └── agent_trash/     # 文件删除可恢复回收站
```

---

## 内置工具与可选模块速查

未安装对应引擎或依赖时，软件自动隐藏该工具或平滑降级，不影响正常启动与对话：

| 模块 | 暴露工具 | 解锁方式（全可选） |
| :--- | :--- | :--- |
| **本地生图** | `sd_paint_png` | `apps/sd/sd-cli` + `models/sd/*.safetensors`（可选 `models/sd_loras/`） |
| **联网查资料** | `web_search`, `fetch_webpage` | 开箱可用（内置多源并发搜索 + RAG 去噪深读） |
| **Python 与办公套件** | `run_python` | `<python> -m pip install python-docx openpyxl python-pptx matplotlib pillow reportlab pypdf` |
| **SVG / HTML 预览** | 内置交互卡片 + `show_file` | 开箱可用 |
| **长附件无损翻阅** | `list_attachments`, `search_attachment`, `read_attachment_chunks`, `inspect_attachment_image` | 开箱可用（仅限当前会话原文分片检索） |
| **终端与文件脚手架** | `run_powershell` / `run_shell`, `read_file`, `edit_file`, `search_files`, `manage_files`, `update_multistep_todo` | 开箱可用（只读放行、写删审批、删除进回收站） |
| **统一 RAG 与知识库** | `search_knowledge_base` | 在应用内添加本地资料目录；放 `models/embedding/` 升级混合检索 |
| **浏览器与桌面自动化** | `browser_control`, `desktop_gui`（仅 Windows） | `pip install playwright`（复用本机 Edge/Chrome）；Windows 桌面控制另装 `pywinauto pyautogui mss pillow pyperclip` |
| **3D / 排版 / 游戏扩展** | 通过 `get_tool_guide` 按需挂载 | Blender（自动探测或 `BLENDER_BIN`）、`forma-3d`、D2、Typst、`vtracer`、Godot 4 |

> **附：角色扮演工作区** — 支持标准角色卡导入、多档风格强度模板（内置规则包含成人向档位，个人角色卡不随仓库分发）。

---

## 测试、打包与平台状态

```bash
# 运行测试套件（在 desktop/ 目录下）
npm test

# 在对应目标系统构建安装包（输出至仓库根目录 dist/）
npm run build:win
npm run build:mac
```

- **平台支持**：主力开发与日常验证平台为 **Windows**；**macOS** 适配（原生标题栏、`run_shell`、自动屏蔽 Windows 专属桌面控件工具）已完成代码接入，欢迎社区实机测试与 PR 反馈。
- **双语支持**：内置 **简体中文 (`zh-CN`)** 与 **English (`en`)**，可在设置中即时切换，无需重启。

## 开源协议

基于 **MIT License** 开源。内置 Lucide 图标协议保留于 `desktop/LICENSE-Lucide.txt`。
