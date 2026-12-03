<h1 align="center">DSH 访问网关</h1>

<p align="center">适用于 DSH Web 和 Desktop 的网页共享与设备配对插件。</p>

<p align="center">
  <a href="#功能"><img alt="平台：DSH Web 与 Desktop" src="https://img.shields.io/badge/DSH-Web%20%7C%20Desktop-2563eb"></a>
  <a href="#git-安装"><img alt="安装方式：Git" src="https://img.shields.io/badge/%E5%AE%89%E8%A3%85-Git-047857"></a>
  <a href="https://github.com/over04/dsh-access-gateway/blob/dev/docs/dev/compatibility.md"><img alt="兼容性报告" src="https://img.shields.io/badge/%E5%85%BC%E5%AE%B9%E6%80%A7-%E6%B5%8B%E8%AF%95%E6%8A%A5%E5%91%8A-6d28d9"></a>
</p>

<p align="center"><a href="#功能">功能</a> · <a href="#git-安装">Git 安装</a></p>

## 功能

| 功能 | 说明与实拍 |
| :--- | :--- |
| **网页共享** | 在「插件 → DSH 访问网关」开启共享，设置独立监听端口和允许访问的域名或 IP。只开放列表内的主机。 |
| **设备配对** | 在设置页统一生成配对码。打开任一允许的共享地址，配对成功后进入原生 DSH 界面。已配对设备可单独撤销。 |
| **会话与通知** | 会话、工具和消息均使用 DSH 原生界面。可将网页添加到主屏幕，也可在插件设置中开启任务完成通知。 |
| **重启** | 在原生页或已配对的共享页左下角点击「更多 → 重启」，弹窗二次确认后重启当前 Web 进程或 Desktop 应用。<br><a href="docs/screenshots/web-restart.webp"><img src="docs/screenshots/web-restart.webp" alt="DSH Web 的重启菜单和确认弹窗" width="360"></a> |

## Git 安装

### Web

在终端安装预览版 `0.1.0-dev.10`：

```sh
dsh plugin --profile web add 'git+https://github.com/over04/dsh-access-gateway.git#1f5426506c4f176bc750bcfe3bdae554357b716a'
```

### Desktop

添加 [DSH 插件索引](https://github.com/over04/plugin-index)，在「插件 → 发现」中安装「DSH 访问网关」预览版。

[共享设置](https://github.com/over04/dsh-access-gateway/blob/dev/docs/dev/web-operation.md) · [兼容性报告](https://github.com/over04/dsh-access-gateway/blob/dev/docs/dev/compatibility.md) · [开发文档](https://github.com/over04/dsh-access-gateway/blob/dev/docs/dev/README.md)

## 致谢

设备配对、主屏幕入口和通知的交互参考 [DSH Mobile](https://github.com/saya-ch/dsh-mobile)。
