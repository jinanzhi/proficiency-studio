# Proficiency Studio

## [1.2.1](https://github.com/jinanzhi/proficiency-studio/releases/tag/v1.2.1)

- 专用浏览器可直接测试本会话生成的页面。外部网站的脚本许可按会话、浏览器实例和网站来源复用。
- 多轮工具调用优先沿用实测输入量和已有摘要，减少重复处理截图与历史结果。
- Managed previews run session scripts directly. External script consent is scoped to one browser instance, conversation and origin.
- Local tool loops reuse measured prompt sizes and stable summaries to avoid premature compaction.

## [1.2.0](https://github.com/jinanzhi/proficiency-studio/releases/tag/v1.2.0)

### 本次更新

- **后台自动化**　浏览器使用独立配置。桌面优先通过控件和窗口内虚拟鼠标操作，前台键鼠单独加载。开启执行模式后，会话文件可以直接上传到当前网站。
- **多轮任务**　保留常用工具定义，减少重复读取。兼容的单并发本地引擎可在临时卸载前保存 KV 缓存，重新挂载后尝试恢复。实际改变向量或 LoRA 权重仍可能触发重算。
- **创作与交付**　新增游戏启动卡片、3D 预览、2D 分层动画工具和图片搜索引用。请先检查可选依赖。
- **文件管理**　会话产物随会话管理。上传的附件独立保留，按内容去重，可在附件管理中清理。

[安装包与校验文件](https://github.com/jinanzhi/proficiency-studio/releases/tag/v1.2.0)

### Release notes

- **Background automation** uses a dedicated browser profile, window controls and a virtual pointer. Foreground controls load separately. Execution mode allows session files to be uploaded to the current site.
- **Multi-step tasks** reuse common tool definitions and compact repeated reads. Compatible single-slot engines can save and restore KV state across temporary unloads. Changes to active vector or LoRA weights may require recomputation.
- **Creative tools** include game launch cards, 3D previews, layered animation tools and image search references. Check optional dependencies below.
- **Files** created by a session follow its lifecycle. Uploaded attachments are deduplicated by content and managed separately.

Windows x64, per-user NSIS installer. Unsigned. No model weights, user data or external engines included.

[Compare with 1.1.0](https://github.com/jinanzhi/proficiency-studio/compare/v1.1.0...v1.2.0)
