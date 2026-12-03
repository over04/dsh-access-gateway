export const mobilePrefix = '/dsh-gateway/'
export const mobileManifest = {
  id: '/', name: 'DSH 访问网关', short_name: 'DSH', start_url: '/', scope: '/', display: 'standalone',
  theme_color: '#ffffff', background_color: '#ffffff',
  icons: [{ src: '/dsh-gateway/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/dsh-gateway/icon-512.png', sizes: '512x512', type: 'image/png' }],
}

export function mobilePage(nonce: string, invalidCode = false): string {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>DSH 设备配对</title><style nonce="${nonce}">
:root{color-scheme:light dark;--surface:#fff;--label:#1f2329;--muted:#646a73;--border:#dee0e3;--primary:#4d6bfe;--primary-hover:#405de8;--error:#c93a40}
@media(prefers-color-scheme:dark){:root{--surface:#17181c;--label:#e7e9ed;--muted:#a7abb4;--border:#3b3e48;--primary:#526ff4;--primary-hover:#6480ff;--error:#ff787e}}
*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px;background:var(--surface);color:var(--label);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{width:min(100%,360px)}h1{margin:0 0 24px;font-size:23px;line-height:1.3;font-weight:600;letter-spacing:-.02em}
form,label{display:grid}form{gap:14px}label{gap:6px;color:var(--muted);font-weight:500}input,button{min-height:40px;border-radius:8px;font:inherit}
input{min-width:0;width:100%;padding:8px 11px;font-size:16px;color:var(--label);background:var(--surface);border:1px solid var(--border)}input:focus-visible,button:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
button{width:100%;margin-top:4px;padding:8px 12px;color:white;background:var(--primary);border:0;cursor:pointer;font-weight:600}button:hover:not(:disabled){background:var(--primary-hover)}button:disabled{opacity:.65;cursor:default}
#notice{margin:10px 0 0;color:var(--error)}#notice:empty{display:none}
</style><main><h1>DSH 设备配对</h1>
<form id="pair" action="${mobilePrefix}pair" method="post"><label>配对码<input name="invite" required autocomplete="off" spellcheck="false"></label>
<label>设备名<input name="name" maxlength="80" value="浏览器"></label><button>配对</button></form><p id="notice" role="status">${invalidCode ? '配对码无效、已过期或已使用。' : ''}</p>
</main><script nonce="${nonce}" src="${mobilePrefix}app.js" defer></script></html>`
}
