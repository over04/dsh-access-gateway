# 访问网关开发

- **监听和退出**：[入口](../src/host/index.ts)管理独立共享监听，原生 DSH 入口保持不变。正常退出或强杀后释放端口；显式重启才保留短暂接手窗口。
- **鉴权边界**：[原生代理](../src/host/web/native-proxy.ts)在服务端持有 DSH 凭证并代理 HTTP/WebSocket，浏览器只持有可撤销的设备凭证。允许列表匹配主机名或 IP，不匹配端口；设备凭证绑定配对来源。
- **专项回归**：[Web](../tests/independent-web.e2e.ts)检查独立监听和配对；[官方 Desktop](../tests/dsh-desktop.e2e.ts)检查实际应用、重启和配置隔离。
