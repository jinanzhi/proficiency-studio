[English](README.md) | [简体中文](README.zh-CN.md)

# 熟练度系统 · Proficiency Studio

[[https://img.shields.io/badge/License-MIT-blue.svg]](LICENSE)
[[https://img.shields.io/badge/Node.js-22.13%2B-339933.svg]](https://nodejs.org/)
[[https://img.shields.io/badge/Electron-%E9%9B%B6%E6%89%93%E5%8C%85%E6%9E%B6%E6%9E%84-47848F.svg]](https://www.electronjs.org/)
[[https://img.shields.io/badge/UI-%E4%B8%AD%E6%96%87%20%7C%20English-orange.svg]](#)

**为消费级硬件（尤其是 Windows 核显 / 32 GB 统一内存轻薄本）打磨的轻量级本地全栈 AI Agent 工作台。**

市面上的开源客户端大多停留在“云端 API 套壳 + 简单 RAG”。**熟练度系统**面向真正在本地折腾新一代 MoE 模型与创作流的玩家：零前端打包链、Electron + SQLite 直启，把多引擎投机解码调度、显存协同本地生图、混合检索与 Python 办公/创作套件整合在同一个工作台里。

> **平台与维护说明**
> 本项目主力在 **Windows + Vulkan 核显（32 GB 统一内存）** 环境下长期实战打磨。**macOS 兼容**（原生标题栏、跨平台引擎查找、`npm run build:mac`）已完成代码适配，欢迎社区实机验证与提交 PR。重型推理引擎和模型权重均为可选——只配云端 OpenAI 兼容 API 也能直接用。

---

## 核心特性

- **面向新一代模型的多引擎与投机解码调度**
  - 按模型家族自动适配引擎与投机解码策略：**内置 MTP**（Qwen3.6 / Qwen4）、**外挂 MTP Drafter**（Gemma 4）、**DSpark**（Inkling / MiniMax）、**DFlash2**（Raon）。
  - 自动扫描全部分片 GGUF（`00001..N`）探测懒加载嵌入表（`per_layer_token_embd` / `ple_ngram_embd`），自动注入 `--load-mode none --lazy-mode on` 与 CPU 分流参数，避免消费级内存冷启动爆掉。
  - 按底座模型独立记忆草稿深度、软接受 `gamma`、LoRA 适配器与视觉外挂（`mmproj`），支持一键后台挂载/卸载释放内存。

- **本地全栈创作闭环**
  - **本地 Stable Diffusion（`stable-diffusion.cpp`）**：生图前自动卸载大语言模型让出显存/内存，支持 DMD2 / Hyper-SD 加速 LoRA、TAESDXL 轻量解码、`--diffusion-fa` 与 1.5× 高清精修，成图附带完整参数回溯。
  - **联网检索与本地知识库**：内置免费联网搜索（可选 Tavily / 博查），CPU Embedding + BM25 混合去噪与可选本地重排，超长附件支持按需分页直读原文不做有损压缩。
  - **内置 Python 创作与办公套件**：直接生成并内置预览 **Word（`.docx`）、Excel（`.xlsx`）、PPT（`.pptx`）、PDF、SVG 矢量图、交互式 HTML、WAV/MIDI 音频**，以及可选 Blender 与桌面自动化工具。

- **轻量、可维护、经过测试的工程底座**
  - 零 Webpack/Vite 打包负担，原生 JS + SQLite，启动快、改源码门槛低。
  - 完整 **中文 / English** 界面实时切换（免重启），8 套明暗配色预设，支持 SillyTavern V2/V3 角色卡、对话交接摘要与可恢复回收仓。
  - 内置 **100+ 项 Node 自动化单元测试**，覆盖运行时调度、工具协议、上下文压缩、生成参数与双语防漏译检测。

---

## 快速开始（Windows / macOS）

### 环境要求
- **Node.js 22.13+**（测试依赖内置 `node:sqlite`）
- **Python 3**（办公与创作工具需要；Windows 请安装正式版 Python，勿使用商店占位别名）
- 编译原生依赖需安装：Visual Studio C++ Build Tools（Windows）或 Xcode Command Line Tools（macOS）

```sh
git clone [https://github.com/jinanzhi/proficiency-studio.git](https://github.com/jinanzhi/proficiency-studio.git)
cd proficiency-studio/desktop
npm ci
npm run rebuild
npm start
```

### 测试与打包

```sh
# 运行全部单元测试（如需指定 Python 路径可设置 PROFICIENCY_PYTHON）
npm test

# 按当前系统打包（产物输出在 desktop/dist）
npm run build:win   # Windows
npm run build:mac   # macOS
```

> 界面默认支持中英双语，可在 **外观 → 界面语言** 或 **设置页右上角 `EN / 中文`** 按钮实时切换。

---

## 数据与模型目录结构

默认所有运行数据存放在操作系统的 Electron `userData` 目录；设置环境变量 `PROFICIENCY_ROOT` 可指定自定义便携目录。

```text
<PROFICIENCY_ROOT>/
├── apps/
│   ├── llama/          # llama-server(.exe) 及配套动态库（也可用 LLAMA_BIN 指定）
│   └── sd/             # sd-cli(.exe) 及配套库（可选，用于本地生图）
├── models/
│   ├── *.gguf          # 本地大模型权重与配套 mmproj 视觉文件
│   ├── drafters/       # 可选 MTP / DSpark / DFlash2 草稿模型
│   ├── sd/             # 可选 Stable Diffusion 底模
│   ├── sd_loras/       # 可选生图加速 / 画风 LoRA（支持同名 .txt 触发词说明）
│   └── sd_vae/         # 可选 TAESDXL / VAE 文件
├── loras/              # 可选大语言模型 GGUF LoRA 适配器
└── data/               # SQLite 对话库、runtime.json、附件与回收区（切勿提交到仓库）
```

---

## 可选重型依赖获取

本仓库仅包含源码与轻量脚本，不捆绑任何推理引擎或模型权重。按需下载放入上方对应目录即可；若只用云端模型，可直接跳过并在应用内配置。

| 组件 | 用途 | 获取地址 |
| :--- | :--- | :--- |
| **llama.cpp** | 本地 GGUF 推理（Vulkan / CUDA / Metal / CPU） | [ggml-org/llama.cpp releases](https://github.com/ggml-org/llama.cpp/releases) |
| **stable-diffusion.cpp** | 本地生图引擎（`sd-cli`） | [leejet/stable-diffusion.cpp releases](https://github.com/leejet/stable-diffusion.cpp/releases) |
| **GGUF 模型权重** | 本地大语言模型（可先用小模型验证） | 如 [Qwen3-0.6B-GGUF](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF) 或各模型官方发布页 |
| **Python 3 / Blender** | 办公/图表/音频套件与可选 3D 桥接（`BLENDER_BIN`） | [python.org](https://www.python.org/downloads/) · [blender.org](https://www.blender.org/download/) |

> **提示**：视觉投影（`mmproj`）、草稿头（Drafter）与 LoRA 必须与底座模型严格匹配；投机解码实际提速取决于具体引擎版本与硬件平台。

---

## 参与贡献与协议

- 欢迎提交 PR，尤其欢迎 **macOS / Linux 实机测试**、CUDA / ROCm / Metal 后端调优以及新模型家族适配。
- **开源协议**：项目源码采用 [MIT](LICENSE) 协议；Lucide 图标声明见 `desktop/LICENSE-Lucide.txt`。外部推理引擎、模型权重与第三方 Python 依赖各自遵循原许可协议，不由本仓库分发。
