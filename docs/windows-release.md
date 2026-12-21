# Windows x64 · v1.2.1

[Download the installer and SHA256SUMS.txt](https://github.com/jinanzhi/proficiency-studio/releases/tag/v1.2.1). Run Get-FileHash on the EXE and compare the result below. The installer is unsigned. Install it, then [connect a provider or load a GGUF](setup.md).

[下载安装包和校验文件](https://github.com/jinanzhi/proficiency-studio/releases/tag/v1.2.1)，用 PowerShell 核对下方哈希值。此版安装包未签名。安装后按[配置指南](setup.zh-CN.md)连接服务或加载 GGUF。

```powershell
Get-FileHash .\Proficiency-Studio-Setup-1.2.1-x64.exe
```

SHA-256 `e83f9fc428b4830acb84dc5de15faea141cd826c0caf57040c8060dba351438c`
