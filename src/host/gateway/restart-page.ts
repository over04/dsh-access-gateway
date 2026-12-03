import type { RestartPhase } from './listener-state.js'
export const progressPath = '/dsh-gateway/restart'
interface Progress { locale: 'zh' | 'en'; phase: RestartPhase }

export function progressPage(restart: Progress, nonce: string): string {
  const zh = restart.locale === 'zh'
  const labels = zh
    ? { title: '重启 DSH', stopping: '正在停止旧进程', starting: '正在启动 DSH', checking: '正在检查是否就绪', ready: '已就绪，正在返回', failed: '重启失败', network: '连接已断开，正在重连', logs: '启动日志' }
    : { title: 'Restarting DSH', stopping: 'Stopping the old process', starting: 'Starting DSH', checking: 'Checking readiness', ready: 'Ready. Returning to DSH…', failed: 'Restart failed', network: 'Disconnected. Reconnecting…', logs: 'Startup logs' }
  return `<!doctype html><html lang="${restart.locale}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${labels.title}</title><style nonce="${nonce}">
:root{color-scheme:light dark;--canvas:#fff;--ink:#0f1115;--muted:#61666b;--line:#0000001a;--surface:#f6f8fa;--accent:#0f1115}
@media(prefers-color-scheme:dark){:root:not([data-theme]){--canvas:#202124;--ink:#f9fafb;--muted:#cfd3d6;--line:#ffffff1f;--surface:#292a2d;--accent:#f9fafb}}
:root[data-theme=dark]{color-scheme:dark;--canvas:#202124;--ink:#f9fafb;--muted:#cfd3d6;--line:#ffffff1f;--surface:#292a2d;--accent:#f9fafb}
:root[data-theme=light]{color-scheme:light}

*{box-sizing:border-box} [hidden]{display:none!important}
body{margin:0;background:var(--canvas);color:var(--ink);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{width:min(100%,46rem);margin:clamp(2rem,12vh,7rem) auto 0;padding:0 clamp(1rem,5vw,2.25rem) 2rem}
h1{font-size:clamp(1.6rem,5vw,2.125rem);font-weight:640;letter-spacing:-.025em;line-height:1.2;margin:0}
#status{margin:.45rem 0 1.1rem;color:var(--muted);min-height:1.55em}
.track{height:4px;overflow:hidden;background:var(--line);border-radius:999px;width:min(100%,13rem)}
#bar{height:100%;width:100%;transform-origin:left;transform:scaleX(.26);transition:transform 330ms ease-out;border-radius:inherit;background:var(--accent);animation:breathe 2s ease-in-out infinite}
.track[data-phase=starting] #bar{transform:scaleX(.56)} .track[data-phase=checking] #bar{transform:scaleX(.86)}
.track[data-phase=ready] #bar{transform:scaleX(1);animation:none}
@keyframes breathe{50%{opacity:.5}}
@media(prefers-reduced-motion:reduce){#bar{animation:none;transition:none}}
.console{margin:1.6rem 0 0;border:1px solid var(--line);border-radius:14px;overflow:hidden;background:var(--surface)}
h2{display:flex;align-items:center;gap:.5rem;font-size:.85rem;font-weight:600;margin:0;padding:.65rem .9rem;border-bottom:1px solid var(--line)}
pre{overflow:auto;min-height:8.5rem;max-height:49dvh;white-space:pre-wrap;overflow-wrap:anywhere;padding:.75rem .9rem;margin:0;font:12px/1.65 ui-monospace,SFMono-Regular,Consolas,monospace}
#logs span[data-kind=stderr]{color:var(--muted)} #error{overflow-wrap:anywhere;margin:.8rem 0 0}
</style><main>
<h1>${labels.title}</h1><p id="status" role="status">${labels[restart.phase]}</p>
<div class="track" data-phase="${restart.phase}" role="progressbar" aria-label="${labels.title}" aria-valuemin="0" aria-valuemax="3" aria-valuenow="1"><div id="bar"></div></div><p id="error" hidden></p>
<section class="console"><h2><svg width="15" height="15" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="m4 5 4 4-4 4m6 1h6"/></svg>${labels.logs}</h2><pre id="logs" tabindex="0"></pre></section></main>
<script nonce="${nonce}">
const labels=${JSON.stringify(labels)}, status=document.querySelector('#status'), logs=document.querySelector('#logs'), error=document.querySelector('#error'), bar=document.querySelector('#bar'), track=bar.parentElement;
let cursor=0;
async function poll(){
  try{
    const address=new URL('${progressPath}/status',location.origin);address.searchParams.set('after',String(cursor));
    const reply=await fetch(address,{cache:'no-store',credentials:'same-origin'});
    if(reply.status===401||reply.status===403){location.replace('/');return;}
    if(!reply.ok)throw Error();
    const state=await reply.json();
    status.textContent=labels[state.phase];
    const nearBottom=logs.scrollHeight-logs.clientHeight-logs.scrollTop<24;
    for(const line of state.lines){
      const row=document.createElement('span');row.dataset.kind=line.kind;row.textContent=line.text+'\\n';
      logs.append(row);cursor=line.id;
    }
    while(logs.childNodes.length>300)logs.firstChild.remove();
    if(nearBottom)logs.scrollTop=logs.scrollHeight;
    const stages={stopping:1,starting:2,checking:3,ready:3}, stage=stages[state.phase];
    if(stage){track.setAttribute('aria-valuenow',String(stage));track.dataset.phase=state.phase;}
    if(state.phase==='ready'){
      const here=new URL(location.href);
      let target=here.pathname==='${progressPath}' ? new URL(here.searchParams.get('return') || '/',here.origin) : here;
      if(target.origin!==here.origin || target.pathname.startsWith('/dsh-gateway/'))target=new URL('/',here.origin);
      location.replace(target.href);return;
    }
    if(state.phase==='failed'){track.hidden=true; if(state.error){error.hidden=false;error.textContent=state.error;}} else {track.hidden=false;error.hidden=true;}
  }catch{status.textContent=labels.network;}
  setTimeout(poll,450);
}
poll();
</script></html>`
}
