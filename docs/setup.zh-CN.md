[返回首页](../README.zh-CN.md) · [English](setup.md)

# 安装和选配

双击 [Windows x64 安装包](https://github.com/jinanzhi/proficiency-studio/releases/download/v1.2.0/Proficiency-Studio-Setup-1.2.0-x64.exe)，从桌面打开「熟练度系统」。升级前退出旧版，沿用原资源目录。安装包未签名，可用 PowerShell 的 `Get-FileHash` 与[校验文件](https://github.com/jinanzhi/proficiency-studio/releases/download/v1.2.0/SHA256SUMS.txt)比对。

## 聊天只需选一种方式

打开工作台无需其他下载。聊天任选一种方式。

- **云端**　在模型服务中填写兼容 OpenAI 的 API 地址、密钥和模型 ID，选择该模型即可。
- **本地**　打开「模型管理 → 本地模型库 → 打开资源目录」。以下路径都从这个目录开始。引擎和模型各选一个。

| 资源 | 推荐下载 | 放置位置 |
| --- | --- | --- |
| llama.cpp 引擎 | [Windows CPU 通用版](https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-cpu-x64.zip) 或 [Vulkan 核显版](https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-vulkan-x64.zip)，[其他平台](https://github.com/ggml-org/llama.cpp/releases) | 将同一压缩包里的程序和动态库一起解压到 `apps/llama/`，直接看到 `apps/llama/llama-server.exe`，不要多套一层目录 |
| GGUF 聊天模型 | [Qwen3 0.6B Q8_0 直下](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf) · [模型说明](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF) | `models/Qwen3-0.6B-Q8_0.gguf`，也可用「导入 GGUF」。分片模型放齐所有分片 |

重新进入模型管理，选择模型并保存应用。CPU 版把 GPU 加速比例调到 0。先发“你好”检查连接。小模型适合试运行，复杂办公建议使用工具调用能力更好的模型。

## 建议按需下载

- **Forma 参数化建模**　在资源目录执行 `npm install --prefix apps/tools/forma forma-3d@0.4.6`，需 Node.js 与 Blender。

- **Word、Excel、PPT、PDF**　安装 [Python 3.12](https://www.python.org/downloads/windows/)，在终端执行 `py -3.12 -m pip install python-docx openpyxl python-pptx matplotlib pillow reportlab pypdf`。库装进 Python 环境即可。多个 Python 并存时把用户环境变量 `PROFICIENCY_PYTHON` 设为该解释器完整路径，重启工作台。便携解释器也可放到 `apps/python/tools/python.exe`。执行模式下启用 Python，试试“生成一份含合计公式的 Excel 销售表”。程序自动检查每次输出中前 8 个小于 32 MiB 的办公文件。检查包含结构、公式和版式提示。Excel 公式值请用 Excel 或 [LibreOffice](https://www.libreoffice.org/download/download-libreoffice/) 重算。
- **本地绘图**　[stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp/releases) 解压到 `apps/sd/`，保留动态库和 `sd-cli.exe`。[SDXL 模型示例](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/tree/main) 放到 `models/sd/`，画风 LoRA 放到 `models/sd_loras/`。
- **浏览器与桌面**　安装 [Edge](https://www.microsoft.com/edge) 或 [Chrome](https://www.google.com/chrome/)，在工作台使用的 Python 中安装 `playwright pywinauto pyautogui mss pillow pyperclip`。源码用户也可运行 [安装脚本](../desktop/setup-desktop-agent.ps1)。桌面控制仅支持 Windows。
- **Gemini 网页版**　需自己的 Chrome 登录环境。启用后在 Chrome 扩展程序中开启开发者模式，加载资源目录下的 `data/gemini-web-extension/`。网页版功能受页面和账户可用性影响。
- **创作工具**　推荐 [Blender](https://www.blender.org/download/)（可设置 `BLENDER_BIN`）及 [Godot](https://godotengine.org/download/windows/)（`apps/tools/godot.exe`）。安装包包含工作台和工具接口。混元图生 3D 与 AI 自动拆件依赖额外的 `apps/hyshape/`、`apps/spar3d/env/` 或 `apps/parts2d/` 环境和权重，本版未分发这些环境，单独下载权重也不足以启用。

- **知识库**　[嵌入模型示例](https://huggingface.co/ggml-org/embeddinggemma-300M-GGUF) 放到 `models/embedding/`。纯聊天可跳过。

## 常见问题

- **找不到模型**　确认模型放在资源目录下的 `models/`。引擎和模型分开放，分片放在一起。
- **模型会聊天，但只给代码**　切换到「执行」，选用支持工具调用的模型。先试单文件 HTML，再试需要 Python 的任务。
- **看不到刚生成的文件**　检查会话中的文件卡片和「模型管理 → 运行日志」。希望长期保留的作品请先另存为。
- **控制向量**　参见[制作底稿、提取与挂载](control-vectors.zh-CN.md)。
