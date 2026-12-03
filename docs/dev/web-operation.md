# Web 启动选项与故障恢复

## 从旧重启插件切换

`dsh-universal-restart` 与 `dsh-access-gateway` 是两个插件。更新访问网关不会自动移除旧插件。如果启动日志同时列出它们，并出现 `EADDRINUSE`，先在运行 DSH 的主机移除旧插件：

```bash
dsh plugin --profile web remove dsh-universal-restart
```

移除插件只改变下次启动的加载配置，不会结束旧进程。按下文检查 3080 是否仍被占用，等端口释放后只启动一次 `dsh web --no-open`。Linux 也可用 `ss -ltnp 'sport = :3080'` 查询监听 PID。

## 临时跳过端口接管

`DSH_ACCESS_GATEWAY_SKIP_TAKEOVER=1` 是访问网关的环境变量。它只对本次启动生效：由 DSH Web 自己监听原地址和端口，插件不启动接管进程。无需卸载插件，也不改配置、会话或 DSH 原生验证。下一次不带这个变量启动，即恢复正常接管。

**macOS / Linux**

```bash
DSH_ACCESS_GATEWAY_SKIP_TAKEOVER=1 dsh web --host 127.0.0.1 --port 3080
```

如果平时使用其他端口、参数或 `DSH_HOME`，保留原启动命令，只加环境变量。

**Windows PowerShell**

```powershell
$env:DSH_ACCESS_GATEWAY_SKIP_TAKEOVER = '1'
try {
    dsh web --host 127.0.0.1 --port 3080
} finally {
    Remove-Item Env:DSH_ACCESS_GATEWAY_SKIP_TAKEOVER
}
```

## 3080 已被访问网关占用

这个变量不会停止已在运行的网关。先结束旧网关，确认端口释放后再启动 DSH。

- **macOS / Linux**：运行 `lsof -nP -iTCP:3080 -sTCP:LISTEN` 查 PID；用 `ps -p PID -o command=` 确认命令行是访问网关的 `supervisor.js`，再执行 `kill -TERM PID`。网关收到信号后会通知它启动的 DSH 后台退出。把示例中的 `PID` 替换为实际数字。
- **Windows**：用 `Get-NetTCPConnection -LocalPort 3080 -State Listen` 查 `OwningProcess`，再用 `Get-CimInstance Win32_Process -Filter "ProcessId = PID"` 确认命令行。若由启动器或服务管理，先用原方式停止。对确认属于访问网关的独立进程，可在确认没有正在运行的任务后执行 `taskkill /PID PID /T /F`，同时结束它启动的后台。
- 端口如果是原版 DSH 或其他程序占用，不按网关的步骤处理。

跳过接管后，由 DSH 原生处理浏览器登录。需要登录时，打开本次启动在终端打印的完整链接。

## 运行模式

| 变量 | 取值 | 行为 |
| --- | --- | --- |
| `DSH_ACCESS_GATEWAY_SKIP_TAKEOVER` | `1` | 本次 Web 启动不接管监听；对已运行的网关、Desktop 均不生效。 |
| `DSH_ACCESS_GATEWAY_MODE` | `foreground` 或留空 | 前台 Web 默认行为。检测到服务管理器标记时不自动接管；不强行覆盖检测结果。 |
| `DSH_ACCESS_GATEWAY_MODE` | `supervised` | Web 进程由外部服务管理器负责拉起。插件不接管入口，处理重启时只退出当前 DSH。仅用于已有自动拉起机制的部署。 |
