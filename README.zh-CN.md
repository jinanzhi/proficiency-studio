[English](README.md) | [简体中文](README.zh-CN.md)

# 熟练度系统

轻量 Electron 本地多引擎 AI 工作台，包含项目会话、兼容模型与引擎的投机解码、本地 SD 生图，以及文档、SVG、音频与自动化 Python 套件。重型引擎和模型均可选，也可在应用内配置外部模型服务。

**macOS 目前为社区验证态，尚未完成官方实机发布验证。** 界面支持 zh-CN / en，可在外观设置或设置页语言按钮实时切换，偏好自动保存，无需重启。非 Windows 不向模型提供 desktop_gui，Shell 工具使用 run_shell 名称；macOS 使用原生标题栏按钮。

## Windows / macOS 开发启动

安装 Node.js 22.13 或更新兼容版本、npm 和真实 Python 3。原生依赖编译可能需要 Windows Visual Studio C++ Build Tools 或 macOS Xcode Command Line Tools。

```sh
cd desktop
npm ci
npm run rebuild
npm start
```

两平台启动命令相同。分别在目标平台运行 npm run build:win 或 npm run build:mac，输出为 dist。签名、公证证书不随项目提供。原生模块需匹配 Electron ABI 和目标 CPU。

全部测试运行 `npm test`。测试使用 Node 内置 SQLite；Python 必须是真实解释器，不能是 Windows Store 占位程序。必要时通过 PROFICIENCY_PYTHON 指定解释器。受限环境可将 TEMP、TMP 指向源码目录外可写的临时目录。

## 数据目录

默认使用 Electron 的 userData，即当前用户操作系统应用数据位置中的应用专属目录。通过 PROFICIENCY_ROOT 可指定可写数据根目录。模型位于其 models 子目录，适配器位于 loras，引擎位于 apps，运行配置位于 data/runtime.json。密钥在应用内配置，不提交到仓库。个人角色卡、聊天、产物与用户配置不随源码分发。文件工具的可恢复回收目录为 data/agent_trash。

## 可选重型组件

- [llama.cpp 官方发布](https://github.com/ggml-org/llama.cpp/releases)：选择匹配系统、CPU 和后端的版本。将 llama-server.exe（Windows）或 llama-server（macOS）及配套库放入数据根目录 apps/llama，也可通过 LLAMA_BIN 指定。支持的 Mac 使用 Metal，Windows 根据硬件选择 CPU/GPU 版本。特殊模型可能需要专用引擎。
- [stable-diffusion.cpp 官方发布](https://github.com/leejet/stable-diffusion.cpp/releases)：将 sd-cli.exe 或 sd-cli 及配套库放入 apps/sd，权重放入 models/sd。文本编码器、VAE 按上游模型说明配置，下载前核对硬件兼容性。
- [Qwen 官方 GGUF 示例](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF)：完整下载 GGUF 放入 models，在应用中选择。其他模型从原作者获取并遵守许可。视觉投影器、草稿模型和 LoRA 必须匹配基座。投机解码可选，取决于引擎实际支持，不保证加速。
- [Python 官方下载](https://www.python.org/downloads/)：轻量脚本随仓库提供，第三方 Python 包按需安装。[Blender 官方下载](https://www.blender.org/download/)为可选组件，可通过 BLENDER_BIN 指定程序。

## 许可证

项目代码采用 MIT。第三方组件保留原许可，Lucide 声明见 desktop/LICENSE-Lucide.txt。引擎、模型及 Python 依赖不随源码打包，也不因本项目改变许可。

## 模型启动

冷启动最多等待 300 秒。嵌入表检测扫描各可用 GGUF 分片的前 12 MiB，包括后续分片，再为兼容引擎启用懒加载参数。分片仍由引擎共同打开，并非用到哪片才加载哪片。大模型仍可能超过等待上限。
