# DSH 访问网关

[![Web 测试](https://img.shields.io/badge/Web-Windows%20%7C%20macOS%20%7C%20Linux-4078a0)](docs/dev/compatibility.md)
[![Git 预览](https://img.shields.io/badge/Git-预览通道-5865a3)](https://github.com/over04/plugin-index)

在 DSH「插件 → DSH 访问网关」设置共享。Web 沿用原入口，Desktop 可单独设置端口。

| 功能 | 说明与实拍 |
| --- | --- |
| **Web 重启** | 冷启动时接管入口；运行中安装或切换插件不会重启。手动确认后在原地址查看进度与启动日志。刷新后可继续查看，启动完成自动回到原页面。<br><a href="docs/screenshots/web-restart.webp"><img src="docs/screenshots/web-restart.webp" alt="DSH Web 左下角重启菜单与确认弹窗" width="440"></a> |
| **手机共享** | 配对到指定会话，发送消息，添加到主屏幕并开启会话通知。 |
| **访问控制** | 可配置多个域名、IPv4 和 IPv6，撤销已配对设备。 |
| **Desktop 重启** | 确认后直接强制结束当前桌面应用和它的 Host，再启动原应用。 |

## Git 安装

在 DSH「插件 → 发现」中选择「DSH 跨平台重启」的预览版。通过 Git 安装 `0.1.0-dev.4`：

```text
git+https://github.com/over04/dsh-universal-restart.git#9b287a7f29145833d60976d479df8433aa712f08
```

[兼容性报告](docs/dev/compatibility.md) · [开发文档](docs/dev/README.md)

## 致谢

手机配对、主屏幕入口和通知的交互设计参考 [DSH Mobile（saya-ch/dsh-mobile）](https://github.com/saya-ch/dsh-mobile)。
