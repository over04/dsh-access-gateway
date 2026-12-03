# DSH 跨平台重启

[![Web 测试](https://img.shields.io/badge/Web-Windows%20%7C%20macOS%20%7C%20Linux-4078a0)](docs/dev/compatibility.md)
[![Git 预览](https://img.shields.io/badge/Git-预览通道-5865a3)](https://github.com/over04/plugin-index)

从 DSH 左下角「更多 → 重启」打开确认弹窗，确认后重启进程。

| 功能 | 说明与实拍 |
| --- | --- |
| **Web 重启** | 确认后重启 `dsh web`，浏览器重新连接原会话。<br><a href="docs/screenshots/web-restart.webp"><img src="docs/screenshots/web-restart.webp" alt="DSH Web 左下角重启菜单与确认弹窗" width="440"></a> |
| **Desktop 重启** | 确认后直接强制结束当前桌面应用和它的 Host，再启动原应用。 |

## Git 安装

在 DSH「插件 → 发现」中选择「DSH 跨平台重启」的预览版。通过 Git 安装时，使用[索引](https://github.com/over04/plugin-index/blob/main/dsh-index.json)记录的预览版提交哈希：

```text
git+https://github.com/over04/dsh-universal-restart.git#<提交哈希>
```

[兼容性报告](docs/dev/compatibility.md) · [开发文档](docs/dev/README.md)
