# 网页交互应用与多文件 2D 前端工程速查（按需加载）

## 1. 选型边界：单文件 HTML vs 多文件工程
- **单文件 ` ```html `（即时预览）**：适合数据看板、计算器、交互演示、轻度 2D 原型。总代码保持紧凑精炼，直接输出代码块即可在聊天框内渲染预览与全屏。
- **多文件工程目录（长期迭代）**：适合 UI 密集型应用、卡牌/抽卡/养成/策略类 2D 游戏、多页面工具。**禁止把数万字逻辑硬塞进单文件**，应先在工作区建项目目录，用 `edit_file` 分模块落盘，最后用 `show_file(path=".../index.html")` 交付预览。

## 2. 多文件网页工程推荐结构
```text
project/
├── index.html          # 精简入口与布局骨架
├── style.css           # 统一样式变量与响应式排版
├── data/               # 纯配置数据（如 items.json / levels.json），便于后续扩展
├── assets/             # 图片（可调 sd_paint_png 生成）与音频（可调 audio_kit 生成）
└── src/                # 按职责拆分的 ES 模块（state.js / logic.js / ui.js / storage.js）
```
- 状态持久化使用 `localStorage`（带版本号键名与重置按钮）。
- 每次迭代仅用 `edit_file` 修改相关模块，避免整文件重写破坏已有功能。

## 3. 视觉与核显性能规范
- **排版**：采用语义化色彩变量、清晰层级留白、统一圆角与字号，交互控件具备明确的 hover/active/disabled 反馈。
- **Canvas / 2D 动画**：使用 `requestAnimationFrame` + `dt` 时间步长限幅（`Math.min(dt, 0.05)`），避免切后台回来物理穿透。
- **WebGL / Three.js（仅当用户明确要求网页 3D 时）**：
  - 重复建筑/植被必须使用 `THREE.InstancedMesh` 合并 Draw Call；
  - 限制 `renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25))`；
  - 关闭全图大范围软阴影，配合雾效控制视距，确保核显稳定 60fps。
