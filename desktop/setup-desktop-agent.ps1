# 一键安装「熟练度系统」浏览器与桌面自动化可选 Python 依赖
# 说明：browser_control 直接复用本机已安装的 Edge / Chrome，无需下载数百 MB 的 Chromium 内核。
$ErrorActionPreference = "Stop"

Write-Host "正在安装浏览器自动化与 Windows 桌面操控依赖..." -ForegroundColor Cyan
$py = if (Get-Command py -ErrorAction SilentlyContinue) { "py -3" } elseif (Get-Command python -ErrorAction SilentlyContinue) { "python" } else { throw "未找到 Python 3，请先安装 Python 3。" }

Invoke-Expression "$py -m pip install --upgrade playwright pywinauto pyautogui mss pillow pyperclip"

Write-Host "`n安装完成！重启工作台即可使用 browser_control 与 desktop_gui。" -ForegroundColor Green
