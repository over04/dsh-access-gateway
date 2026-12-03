# 开发说明

[访问网关](gateway.md) · [共享设置](web-operation.md) · [兼容性报告](compatibility.md)

- `src/client/`：共享设置与手动重启。
- `src/host/gateway/`：独立监听、设备配对与通知。
- `src/host/web/native-proxy.ts`：在服务端鉴权后代理原生 DSH HTTP 和 WebSocket。
- `src/host/relaunch.ts`、`src/host/desktop-relaunch.ts`：手动重启。
- `npm ci && npm test`：编译并执行本地测试。

`dev` 构建成功后生成预览分发提交，并同步插件索引；兼容测试独立运行。稳定版在 `main` 单独批准。
