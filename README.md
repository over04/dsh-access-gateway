# DSH 访问网关

[![Web 测试](https://img.shields.io/badge/Web-Windows%20%7C%20macOS%20%7C%20Linux-4078a0)](docs/dev/compatibility.md)
[![Git 预览](https://img.shields.io/badge/Git-预览通道-5865a3)](https://github.com/over04/plugin-index)

在 DSH「插件 → DSH 访问网关」设置共享。Web 保留启动地址，浏览器在本机直接打开 `127.0.0.1` 无需手动验证。Desktop 可单独设置共享端口。

| 功能 | 说明与实拍 |
| --- | --- |
| **Web 重启** | 冷启动时接管入口；运行中安装或切换插件不会重启。手动确认后在原地址查看进度与启动日志。刷新后可继续查看，启动完成自动回到原页面。<br><a href="docs/screenshots/web-restart.webp"><img src="docs/screenshots/web-restart.webp" alt="DSH Web 左下角重启菜单与确认弹窗" width="440"></a> |
| **手机共享** | 配对到指定会话，发送消息，添加到主屏幕并开启会话通知。 |
| **访问控制** | 可配置多个域名、IPv4 和 IPv6，撤销已配对设备。 |
| **Desktop 重启** | 确认后直接强制结束当前桌面应用和它的 Host，再启动原应用。 |

## Git 安装

在 DSH「插件 → 发现」选择「DSH 访问网关」的预览版。也可通过 Git 安装：

```text
git+https://github.com/over04/dsh-access-gateway.git#e9b4eadddcf427e3ec05f11c8265e8e189c1b68e
```

从旧重启插件切换时，先禁用或卸载旧插件。

## Web 启动与恢复

临时让 DSH 自己监听端口，在启动命令前加 `DSH_ACCESS_GATEWAY_SKIP_TAKEOVER=1`。已运行的网关需先停止。见 [Web 启动选项与故障恢复](docs/dev/web-operation.md)。

[兼容性报告](docs/dev/compatibility.md) · [开发文档](docs/dev/README.md)

## 致谢

手机配对、主屏幕入口和通知的交互设计参考 [DSH Mobile（saya-ch/dsh-mobile）](https://github.com/saya-ch/dsh-mobile)。
