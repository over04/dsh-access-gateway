# 开发说明

- `src/client/`：侧栏菜单、二次确认、重启后的连接检测。
- `src/host/`：请求鉴权、Desktop 重启动作、独立的 Web 启动辅助进程。
- `lib/`：从严格 TypeScript 源码生成的 DSH 插件入口。
- `npm ci && npm test`：生成产物并执行本地检查。

Web 前台模式由辅助进程等待旧进程退出，再以原工作目录、环境和启动参数启动 DSH。对已经明确设置为「正常退出后自动重启」的服务，可在服务环境中设置 `DSH_UNIVERSAL_RESTART_MODE=supervised`，由服务管理器拉起新进程。默认当前仅接受本机入口的重启请求。

## 分发流程

`dev` 的运行文件变更由 Actions 生成递增的预览版本，并在 `dist` 分支登记完整 Git 提交哈希。文档与测试不单独递增版本。发布任务使用分发哈希安装插件并回归，随后触发插件索引的即时同步。稳定版需在 `main` 单独批准。源码版本保持不变。

[兼容性报告](compatibility.md) · [插件发布规范](https://github.com/over04/plugin-index/blob/main/docs/plugin-development/publishing.md)
