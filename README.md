# DSH 访问网关

[![Web 测试](https://img.shields.io/badge/Web-Windows%20%7C%20macOS%20%7C%20Linux-4078a0)](docs/dev/compatibility.md)
[![Git 预览](https://img.shields.io/badge/Git-预览通道-5865a3)](https://github.com/over04/plugin-index)

在 DSH「插件 → DSH 访问网关」打开共享，设置独立监听端口。Web 和 Desktop 使用同一套配对流程。

| 功能 | 说明 |
| --- | --- |
| 设备配对 | 在访问地址旁生成配对链接。设备首次配对后，在同一浏览器与地址下无需重复输入；可撤销单台设备。 |
| 会话与通知 | 已配对设备可选择会话、发送消息、添加到主屏幕并开启通知。 |
| 监听与重启 | 共享端口与 DSH 原生端口分开。手动重启时等待新 DSH 接手；普通退出或强杀时释放共享端口。 |

## Git 安装

在 DSH「插件 → 发现」中选择「DSH 访问网关」的预览版。[插件索引](https://github.com/over04/plugin-index)

[共享设置](docs/dev/web-operation.md) · [兼容性报告](docs/dev/compatibility.md) · [开发文档](docs/dev/README.md)

## 致谢

设备配对、主屏幕入口和通知的交互设计参考 [DSH Mobile](https://github.com/saya-ch/dsh-mobile)。
