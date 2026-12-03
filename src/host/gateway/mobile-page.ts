export const mobilePrefix = '/dsh-gateway/'
export const mobileManifest = {
  id: '/', name: 'DSH 访问网关', short_name: 'DSH', start_url: '/', scope: '/', display: 'standalone',
  theme_color: '#ffffff', background_color: '#ffffff',
  icons: [{ src: '/dsh-gateway/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/dsh-gateway/icon-512.png', sizes: '512x512', type: 'image/png' }],
}

export function mobilePage(nonce: string): string {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>DSH 设备配对</title><style nonce="${nonce}">
:root{color-scheme:light dark}body{margin:0;background:Canvas;color:CanvasText;font:15px/1.6 system-ui}main{max-width:24rem;margin:12vh auto;padding:1.25rem}
h1{font-size:1.25rem}form,label{display:grid;gap:.6rem}input,button{font:inherit;color:inherit;background:Canvas;border:1px solid GrayText;border-radius:.6rem;padding:.55rem .7rem}
input{font-size:16px}button{justify-self:end;color:Canvas;background:CanvasText}#notice{min-height:1.5em}
</style><main><h1>DSH 设备配对</h1><p id="notice" role="status"></p>
<form id="pair"><label>配对码<input name="invite" required autocomplete="off" spellcheck="false"></label>
<label>设备名<input name="name" maxlength="80" value="浏览器"></label><button>配对</button></form>
</main><script nonce="${nonce}" src="./app.js" defer></script></html>`
}
