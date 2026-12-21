[English](../README.md) · [简体中文](../README.zh-CN.md)

# Run from source · 从源码运行

Use Node.js 22 LTS and npm. Native builds may need Python and Visual Studio C++ Build Tools on Windows or Xcode Command Line Tools on macOS.

```sh
git clone https://github.com/jinanzhi/proficiency-studio.git
cd proficiency-studio/desktop
npm ci
npm run rebuild
npm start
```

For an isolated development profile, create a directory and set `PROFICIENCY_ROOT` to its absolute path before starting. Set `PROFICIENCY_SKIP_AUTOSTART=1` to keep the local model offline during startup. Set `PROFICIENCY_PYTHON` to a Python executable for optional tools.

开发时可创建独立目录并把绝对路径设为 `PROFICIENCY_ROOT`。设置 `PROFICIENCY_SKIP_AUTOSTART=1` 可跳过模型自启动。用 `PROFICIENCY_PYTHON` 指定工具使用的解释器。

## Code map · 代码导航

| Module | Responsibility |
| --- | --- |
| [bootstrap.cjs](../desktop/bootstrap.cjs) | App entry and resource root · 启动入口和资源目录 |
| [workspace-main.cjs](../desktop/workspace-main.cjs) | Electron IPC and approvals · 会话和审批 |
| [runtime.cjs](../desktop/runtime.cjs) | llama.cpp lifecycle · 模型加载与卸载 |
| [agent-session.cjs](../desktop/agent-session.cjs) | Tool calls and responses · 多轮执行 |
| [tool-registry.cjs](../desktop/lib/tool-registry.cjs) | Dynamic tool definitions · 按需加载 |
| [skills](../desktop/skills/) | Tool guides · 工具指南 |

## Test and package · 测试与打包

Run from `desktop/`. Build on the target OS. Windows x64 is the tested release target. Packages go to `dist/` at the repository root.

```sh
npm test
npm run build:win
```

macOS 构建使用 `npm run build:mac`。本次发布仅在 Windows x64 验证。
