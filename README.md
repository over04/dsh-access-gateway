# DSH 访问网关

适用于 DSH Web 和 Desktop 的网页共享与设备配对插件。

[![DSH Web 与 Desktop](https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Web%20%7C%20Desktop-2563eb)](#功能)
[![Git 安装](https://img.shields.io/badge/%E5%AE%89%E8%A3%85-Git-047857)](#git-安装)
[![DSH >=0.2.2-rc.5 <0.3.0-0 || 0.3.0-rc.4](https://img.shields.io/badge/DSH-%3E%3D0.2.2--rc.5%20%3C0.3.0--0%20%7C%7C%200.3.0--rc.4-6d28d9)](docs/compatibility.md)

## 功能

| 功能 | 说明与实拍 |
| :--- | :--- |
| **网页共享** | 在「插件 → DSH 访问网关」开启共享，设置独立监听端口和允许访问的域名或 IP。只开放列表内的主机。 |
| **设备配对** | 生成配对码，给新设备登录原生 DSH 界面。 |
| **会话与通知** | 会话、工具和消息均使用 DSH 原生界面。可将网页添加到主屏幕，也可在插件设置中开启任务完成通知。 |
| **重启** | 在原生页或已配对的共享页左下角点击「更多 → 重启」，弹窗二次确认后重启当前 Web 进程或 Desktop 应用。<br><a href="docs/screenshots/web-restart.webp"><img src="docs/screenshots/web-restart.webp" alt="DSH Web 的重启菜单和确认弹窗" width="360"></a> |

### 共享连接

在已允许的地址打开 `/dsh-gateway/` 配对。配对码 5 分钟内有效且只能用一次；设备授权无固定期限，可在设置中撤销。使用反向代理时，将代理指向**共享端口**并保留浏览器的主机名。网页推送在共享页面的插件设置中开启。

## Git 安装

### Web

在终端安装预览版 `0.1.0-dev.11`：

```sh
dsh plugin --profile web add 'git+https://github.com/over04/dsh-access-gateway.git#84ff58385fe4e293a96da6df03f403b70c652dcf'
```

### Desktop

添加 [DSH 插件索引](https://github.com/over04/plugin-index)，在「插件 → 发现」中安装「DSH 访问网关」预览版。

[兼容性报告](https://github.com/over04/dsh-access-gateway/blob/dev/docs/compatibility.md)

## 致谢

设备配对、主屏幕入口和通知的交互参考 [DSH Mobile](https://github.com/saya-ch/dsh-mobile)。
