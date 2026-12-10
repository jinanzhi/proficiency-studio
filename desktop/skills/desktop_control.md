# 本地全能操作与浏览器/桌面自动化指南

## 1. 三层工具优先级（严禁舍近求远）
1. **文件整理 / 清理 / 批处理 → 优先 `manage_files` / `run_powershell` / `run_python`**
   - 统计目录体积先调 `manage_files(action="stat")`。
   - 批量移动/重命名/归类用 `manage_files(action="move", items=[...])`，一次确认即可完成多项。
   - **清理垃圾/旧文件一律用 `manage_files(action="trash")`** 移入 Windows 回收站（可恢复），避免直接 `Remove-Item -Force` 物理删除。
2. **网页后台交互（如番茄小说存稿、网盘、OA）→ 用 `browser_control`**
   - 先调 `browser_control(action="status")`，若未连接调试浏览器则调 `action="launch"` 启动持久化 Edge/Chrome（自动保存登录态，**严禁向用户索要密码**）。
   - 打开页面后通过 `snapshot` 获取精简编号控件树（`b1`、`b2`…），直接按编号 `click` / `fill`。
   - **长文本（如小说章节）直接传 `file_path` 给 `fill`**，由底层脚本直接从硬盘注入编辑器，绝不在工具参数里重吐几千字正文。
   - 遇到登录扫码、验证码暂停提醒用户手动完成；涉及“正式发布/删除/支付”按钮时，工作台会自动弹出高危确认卡。
   - 超过 5 个重复页面操作时，先探路确认控件结构，再写成单次 Python Playwright 循环脚本批量跑。
3. **纯 Windows 桌面软件（无命令行、无网页版）→ 用 `desktop_gui`**
   - 先 `list_windows` → `inspect_window` 走 UI Automation 控件树精准操作（`click_control` / `type_control`），同样支持 `file_path` 剪贴板粘贴中文。
   - 仅当软件无标准控件树时，再用 `screenshot` + `click_xy` / `drag_xy` 兜底。
