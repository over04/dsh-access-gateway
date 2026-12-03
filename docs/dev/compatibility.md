# 兼容性报告

| 系统 | 客户端 | DSH 版本 | 结果 |
| --- | --- | --- | --- |
| Linux x64 | Web（Chromium） | `0.2.2-rc.5`、`0.2.3-alpha.3` | 本地端到端通过 |
| Windows x64 | Web | `0.2.2-rc.5`、`0.2.3-alpha.3` | [自动验证](https://github.com/over04/dsh-universal-restart/actions/workflows/compatibility.yml) |
| macOS | Web | `0.2.2-rc.5`、`0.2.3-alpha.3` | [自动验证](https://github.com/over04/dsh-universal-restart/actions/workflows/compatibility.yml) |
| Windows x64 | 官方 Desktop | 待确认 | 待安装包验证 |
| macOS | 官方 Desktop | 待确认 | 待安装包验证 |

Web 在隔离的 DSH 配置中安装插件，打开原生菜单。取消不会发送请求；确认后记录旧、新进程 PID，并验证浏览器重新打开原会话。当前验收覆盖本机入口和独立前台 `dsh web`。

Desktop 使用官方安装包，并分别核对应用和 Host 的进程 PID。正式安装包是否提供重启接口按实际版本记录。
