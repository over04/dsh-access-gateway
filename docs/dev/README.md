# 开发说明

[访问网关](gateway.md) · [共享设置](web-operation.md) · [兼容性报告](compatibility.md)

| 路径 | 职责 |
| :--- | :--- |
| `src/client/` | 共享设置与手动重启 |
| `src/host/gateway/` | 独立监听、设备配对与通知 |
| `src/host/web/native-proxy.ts` | 在服务端鉴权后代理原生 DSH HTTP 和 WebSocket |
| `src/host/relaunch.ts`、`src/host/desktop-relaunch.ts` | 手动重启 |
| `npm ci && npm test` | 编译并执行本地测试 |

```mermaid
flowchart LR
    D["push dev"] --> P["publish.yml<br/>channel: dev"]
    M["main 手动 dispatch<br/>alpha / rc / stable"] --> Q["publish.yml<br/>channel: inputs.channel"]
    P --> X["dist 分支"]
    Q --> X
    X --> I["索引同步"]
```

发布规则与索引见 [发布与索引](https://github.com/over04/plugin-index/blob/main/docs/plugin-development/publishing.md)。
