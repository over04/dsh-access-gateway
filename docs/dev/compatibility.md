# 兼容性报告

| 主机 | 客户端 | DSH 版本 | 验收结果 |
| --- | --- | --- | --- |
| Windows Server 2025 x64 | Web（Chromium） | 0.2.2-rc.5、0.2.3-alpha.3 | 通过 |
| macOS 15 ARM64 | Web（Chromium） | 0.2.2-rc.5、0.2.3-alpha.3 | 通过 |
| Ubuntu 24.04 x64 | Web（Chromium） | 0.2.2-rc.5、0.2.3-alpha.3 | 通过 |
| Windows x64 | 官方 Desktop | 0.2.2-rc.5 | [原生验证](https://github.com/over04/dsh-universal-restart/actions/runs/47046356945/job/144046981087)：插件已加载，未提供重启能力 |
| macOS ARM64 | 官方 Desktop | 0.2.2-rc.5 | 安装包未提供插件重启接口；[原生界面验证](https://github.com/over04/dsh-universal-restart/actions/runs/47046826125)进行中 |

[三平台 Web 测试记录](https://github.com/over04/dsh-universal-restart/actions/runs/47044324647)

Web 测试使用隔离的 DSH 配置和本机入口。分别检查未登录请求被拒绝、取消不发送重启请求、确认后旧进程退出、新进程 PID 变化、原会话恢复。服务管理器托管模式需单独验收。

首个预览版 `0.1.0-dev.1` 已按[分发提交](https://github.com/over04/dsh-universal-restart/commit/7a5ab521c78751fd9fa335a5a278e4aecee30e92)安装，并在 Linux Web 上通过重启回归。

首版测试覆盖 DSH 0.2.2-rc.5 和 0.2.3-alpha.3。其他 0.2 版本未实测；早于 0.2.2-rc.5 的版本不在清单声明范围内。

Windows 和 macOS 均核对了官方发布源的 SHA-512 和实际安装包。桌面主进程的重启逻辑未开放为 Host 插件接口。当前预览版不会在没有兼容接口的 Desktop 上显示重启入口。[安装包实测记录](https://github.com/over04/dsh-universal-restart/actions/runs/47045829829)
