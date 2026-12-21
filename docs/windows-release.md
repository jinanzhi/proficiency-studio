# Windows x64 · v1.2.1

[Download the installer and SHA256SUMS.txt](https://github.com/jinanzhi/proficiency-studio/releases/tag/v1.2.1). Run Get-FileHash on the EXE and compare the result below. The installer is unsigned. Install it, then [connect a provider or load a GGUF](setup.md).

[下载安装包和校验文件](https://github.com/jinanzhi/proficiency-studio/releases/tag/v1.2.1)，用 PowerShell 核对下方哈希值。此版安装包未签名。安装后按[配置指南](setup.zh-CN.md)连接服务或加载 GGUF。

    Get-FileHash .\Proficiency-Studio-Setup-1.2.1-x64.exe

SHA-256 `e83f9fc428b4830acb84dc5de15faea141cd826c0caf57040c8060dba351438c`

## Release checklist / 发布检查

- Check the tag against desktop/package.json. 核对标签与版本号。
- Run Windows tests, rebuild native modules and package x64. 测试、重建原生模块并打包。
- Test installation and first launch with a clean profile. 用空配置验证安装和首次启动。
- Publish the EXE and SHA256SUMS.txt together and verify both downloads. 发布后回下载并校验。
