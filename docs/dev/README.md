# 开发说明

- `src/client/`：侧栏菜单、二次确认、重启后的连接检测。
- `src/host/`：请求鉴权、Desktop 重启动作、独立的 Web 启动辅助进程。
- `lib/`：从严格 TypeScript 源码生成的 DSH 插件入口。
- `npm ci && npm test`：生成产物并执行本地检查。

Web 前台模式由辅助进程等待旧进程退出，再以原工作目录、环境和启动参数启动 DSH。对已经明确设置为「正常退出后自动重启」的服务，可在服务环境中设置 `DSH_UNIVERSAL_RESTART_MODE=supervised`，由服务管理器拉起新进程。默认当前仅接受本机入口的重启请求。
