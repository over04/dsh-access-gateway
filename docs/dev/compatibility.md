# 兼容性报告

## 0.1.0-dev.11

| 运行方式 | DSH 版本 | 结果 |
| :--- | :--- | :--- |
| Desktop · Windows | 0.2.2-rc.5 | 通过 |
| Desktop · macOS | 0.2.2-rc.5 | 通过 |
| Web · Windows | 0.2.2-rc.5、0.2.3-alpha.3 | 通过 |
| Web · macOS | 0.2.2-rc.5、0.2.3-alpha.3 | 通过 |
| Web · Linux | 0.2.2-rc.5、0.2.3-alpha.3 | 通过 |

[Desktop 验证](https://github.com/over04/dsh-access-gateway/actions/runs/47095481764) · [Web 验证](https://github.com/over04/dsh-access-gateway/actions/runs/47095481657)

Web 验证配对后载入原生页面、配置读写、二次确认与重启恢复。Desktop 验证官方应用及已配对入口的设置读取、确认票据和重启连通。文件、终端和真机网页推送不在本次报告范围内。

## 0.1.0-dev.8

| 运行方式 | DSH 版本 | 结果 |
| :--- | :--- | :--- |
| Desktop · Windows | 0.2.2-rc.5 | 通过 |
| Desktop · macOS | 0.2.2-rc.5 | 通过 |
| Web · Windows | 0.2.2-rc.5、0.2.3-alpha.3 | 通过 |
| Web · macOS | 0.2.2-rc.5、0.2.3-alpha.3 | 通过 |
| Web · Linux | 0.2.2-rc.5、0.2.3-alpha.3 | 通过 |

[Desktop 验证](https://github.com/over04/dsh-access-gateway/actions/runs/47090214156) · [Web 验证](https://github.com/over04/dsh-access-gateway/actions/runs/47090214210)

18 项本地回归通过。局域网使用模拟的私有对端地址验证 HTTP 配对、选择会话与发送；长期授权使用模拟时钟验证旧设备升级、凭证刷新与撤销。


## 本机访问（0.1.0-dev.2）

在未登录的浏览器中直接打开 `127.0.0.1`，验证进入 DSH、设置可用和重启恢复；带反向代理标记的请求仍需要原有验证。

| 运行方式 | 结果 |
| --- | --- |
| Desktop · Windows | 未改动，沿用上一版通过记录 |
| Desktop · macOS | 未改动，沿用上一版通过记录 |
| Web · Windows | RC.5、alpha.3 通过 |
| Web · macOS | RC.5、alpha.3 通过 |
| Web · Linux | RC.5、alpha.3 通过 |

[GitHub Actions](https://github.com/over04/dsh-access-gateway/actions/runs/47070338404)

## DSH 访问网关

| 运行方式 | DSH 版本 | 验证记录 |
| --- | --- | --- |
| Desktop · Windows | 0.2.2-rc.5 | [官方桌面应用](https://github.com/over04/dsh-access-gateway/actions/runs/47067483156/job/144118096776) |
| Desktop · macOS | 0.2.2-rc.5 | [官方桌面应用](https://github.com/over04/dsh-access-gateway/actions/runs/47067483156/job/144118096387) |
| Web · Windows | 0.2.2-rc.5、0.2.3-alpha.3 | [RC.5](https://github.com/over04/dsh-access-gateway/actions/runs/47067482491/job/144118093901) · [alpha.3](https://github.com/over04/dsh-access-gateway/actions/runs/47067482491/job/144118093306) |
| Web · macOS | 0.2.2-rc.5、0.2.3-alpha.3 | [RC.5](https://github.com/over04/dsh-access-gateway/actions/runs/47067482491/job/144118093894) · [alpha.3](https://github.com/over04/dsh-access-gateway/actions/runs/47067482491/job/144118093841) |
| Web · Linux | 0.2.2-rc.5、0.2.3-alpha.3 | [RC.5](https://github.com/over04/dsh-access-gateway/actions/runs/47067482491/job/144118093717) · [alpha.3](https://github.com/over04/dsh-access-gateway/actions/runs/47067482491/job/144118093796) |

验证范围：设备配对、向绑定会话发送消息、重启后复用同一入口及设备凭证；Web 另验证热安装及开关插件不会触发重启。iPhone 真机添加到主屏幕、后台通知与实际 NPM 部署待测。

## 冷启动修复（0.1.0-dev.4）

| 运行方式 | DSH 版本 | 当前结果 |
| --- | --- | --- |
| Desktop · Windows | 0.2.2-rc.5 | 沿用[官方应用强制重启通过记录](https://github.com/over04/dsh-universal-restart/actions/runs/47048942032)，本次未改动 |
| Desktop · macOS | 0.2.2-rc.5 | 沿用[官方应用强制重启通过记录](https://github.com/over04/dsh-universal-restart/actions/runs/47048407678/job/144053849909)，本次未改动 |
| Web · Windows | 0.2.2-rc.5、0.2.3-alpha.3 | 本次热安装、开关插件、冷启动接管、手动重启通过 |
| Web · macOS | 0.2.2-rc.5、0.2.3-alpha.3 | 本次热安装、开关插件、冷启动接管、手动重启通过 |
| Web · Linux | 0.2.2-rc.5、0.2.3-alpha.3 | 本次热安装、开关插件、冷启动接管、手动重启通过（本地） |

[Windows/macOS Web 完整验证记录](https://github.com/over04/dsh-universal-restart/actions/runs/47058563527) · [预览版 `0.1.0-dev.3`](https://github.com/over04/dsh-universal-restart/commit/f103c5a20abab7c9c6b12bfd70eb8c6f915a1b42)

[本次 Windows/macOS 测试和预览发布](https://github.com/over04/dsh-universal-restart/actions/runs/47061094251) · [安装提交](https://github.com/over04/dsh-universal-restart/commit/9b287a7f29145833d60976d479df8433aa712f08)

访问方式单独验证：iPhone 尺寸 WebKit 模拟、带路径前缀的本地反向代理通过。真机 Safari 和真实 NPM 部署待测。

## Web 原重启流程和 Desktop

| 主机 | 客户端 | DSH 版本 | 验收结果 |
| --- | --- | --- | --- |
| Windows Server 2025 x64 | Web（Chromium） | 0.2.2-rc.5、0.2.3-alpha.3 | 通过 |
| macOS 15 ARM64 | Web（Chromium） | 0.2.2-rc.5、0.2.3-alpha.3 | 通过 |
| Ubuntu 24.04 x64 | Web（Chromium） | 0.2.2-rc.5、0.2.3-alpha.3 | 通过 |
| Windows x64 | 官方 Desktop | 0.2.2-rc.5 | [强制重启通过](https://github.com/over04/dsh-universal-restart/actions/runs/47048942032) |
| macOS ARM64 | 官方 Desktop | 0.2.2-rc.5 | [强制重启通过](https://github.com/over04/dsh-universal-restart/actions/runs/47048407678/job/144053849909) |

[三平台 Web 测试记录](https://github.com/over04/dsh-universal-restart/actions/runs/47044324647)

Web 测试使用隔离的 DSH 配置和本机入口。分别检查未登录请求被拒绝、取消不发送重启请求、确认后旧进程退出、新进程 PID 变化、原会话恢复。服务管理器托管模式需单独验收。

首个预览版 `0.1.0-dev.1` 已按[分发提交](https://github.com/over04/dsh-universal-restart/commit/7a5ab521c78751fd9fa335a5a278e4aecee30e92)安装，并在 Linux Web 上通过重启回归。

Web 验收覆盖 DSH 0.2.2-rc.5 和 0.2.3-alpha.3；其他 0.2 版本未实测。

Desktop 使用官方安装包。取消不发出重启请求；确认后旧应用和 Host 被强制结束，新应用及 Host 均使用新 PID，原会话可重新打开。
