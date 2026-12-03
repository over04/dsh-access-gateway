export const mobilePrefix = '/dsh-gateway/'
export const mobileManifest = {
  id: './', name: 'DSH 访问网关', short_name: 'DSH', start_url: './', scope: './', display: 'standalone',
  theme_color: '#ffffff', background_color: '#ffffff',
  icons: [{ src: './icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: './icon-512.png', sizes: '512x512', type: 'image/png' }],
}

export function mobilePage(nonce: string): string {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes"><link rel="manifest" href="./manifest.webmanifest"><link rel="apple-touch-icon" href="./icon-192.png">
<title>DSH 访问网关</title><style nonce="${nonce}">
:root{color-scheme:light dark}*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:Canvas;color:CanvasText;font:15px/1.6 -apple-system,BlinkMacSystemFont,system-ui,sans-serif}
main{max-width:42rem;margin:0 auto;padding:max(2rem,env(safe-area-inset-top)) 1rem max(2rem,env(safe-area-inset-bottom))}
header{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid color-mix(in srgb,CanvasText 14%,transparent);padding-bottom:.75rem}h1{font-size:1.25rem;margin:0}
h2{font-size:1.1rem} form{display:grid;gap:.6rem} label{display:grid;gap:.2rem}
input,textarea,select,button{font:inherit;color:inherit;background:Canvas;border:1px solid color-mix(in srgb,CanvasText 20%,transparent);border-radius:9px;padding:.45rem .65rem}
input,textarea{width:100%;font-size:16px}button{cursor:pointer}textarea{resize:vertical}button:disabled{opacity:.6}
.action{justify-self:end;color:Canvas;background:CanvasText} #notice{min-height:1.5em}
#messages{display:flex;flex-direction:column;gap:.65rem;margin:.75rem 0;overflow-wrap:anywhere}
#messages p{white-space:pre-wrap;margin:0}#messages [data-role=user]{align-self:flex-end;padding:.5rem .75rem;border-radius:12px;background:color-mix(in srgb,CanvasText 8%,Canvas)}
pre{max-height:50dvh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;border:1px solid color-mix(in srgb,CanvasText 14%,transparent);padding:.65rem;border-radius:8px}
</style><main><header><h1>DSH 访问网关</h1><button id="install" type="button">添加到主屏幕</button></header>
<h2 id="session">验证设备</h2><p id="notice" role="status"></p><pre id="logs" hidden></pre>
<form id="pair" hidden><label>配对码<input name="invite" required autocomplete="off" spellcheck="false"></label>
<label>设备名<input name="name" maxlength="80" value="手机"></label><button class="action">配对</button></form>
<form id="choose-session" hidden><label>会话<select id="session-select" required></select></label><button class="action">打开</button></form>
<button type="button" id="change-session" hidden>切换会话</button>
<button type="button" id="notifications" hidden>开启通知</button><section id="messages" aria-label="会话消息"></section>
<form id="send" hidden><textarea id="draft" maxlength="4000" rows="3" placeholder="输入消息" aria-label="输入消息"></textarea><button class="action">发送</button></form>
</main><script nonce="${nonce}" src="./app.js" defer></script></html>`
}
