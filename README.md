# DSH 访问网关

适用于 DSH Web 和 Desktop 的网页共享与设备配对插件。

[![DSH Web 与 Desktop](https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Web%20%7C%20Desktop-2563eb)](#功能)
[![Git 安装](https://img.shields.io/badge/%E5%AE%89%E8%A3%85-Git-047857)](#git-安装)
[![DSH >=0.2.2-rc.5 <=0.4.0-alpha.1](https://img.shields.io/badge/DSH-%3E%3D0.2.2--rc.5%20%3C%3D0.4.0--alpha.1-6d28d9)](docs/compatibility.md)

## 功能

| 功能 | 说明与实拍 |
| :--- | :--- |
| **网页共享** | 「插件 → DSH 访问网关」提供独立的共享端口，支持按域名或 IP 限制访问。 |
| **设备配对** | 新设备通过 `/dsh-gateway/` 使用一次性配对码登录。配对码有效期为 5 分钟，已授权设备支持单独撤销。 |
| **会话与通知** | 共享页面沿用 DSH 原生会话、工具和消息界面，支持添加到主屏幕和接收任务完成通知。 |
| **重启** | 原生页面和已配对的共享页面均提供「更多 → 重启」入口。确认后重启当前 Web 进程或 Desktop 应用。<br><a href="docs/screenshots/web-restart.webp"><img src="docs/screenshots/web-restart.webp" alt="重启菜单与确认弹窗实拍" width="300"></a> |

### 共享连接

设备授权持续有效，直至授权被撤销。反向代理的上游为共享端口，并保留浏览器请求中的主机名。网页推送开关位于共享页面的插件设置。

## Git 安装

```sh
dsh plugin --profile web add git+https://github.com/over04/dsh-access-gateway.git#dev
```

Desktop 安装入口：「插件 → 发现 → DSH 访问网关」。

[兼容性报告](https://github.com/over04/dsh-access-gateway/blob/dev/docs/compatibility.md) · [插件图标](https://github.com/over04/dsh-access-gateway/blob/dev/docs/icon.svg) · [插件索引](https://github.com/over04/plugin-index)

## 致谢

设备配对、主屏幕入口和通知的交互参考 [DSH Mobile](https://github.com/saya-ch/dsh-mobile)。
