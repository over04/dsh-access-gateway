type State = { session?: { title: string }; phase?: 'ready' | 'restarting' | 'offline' | 'failed'; lines?: { text: string }[]; latest?: { id: string; role: string; text: string }[]; error?: string }
const base = new URL('./', location.href)
const pair = document.querySelector<HTMLFormElement>('#pair')!
const sending = document.querySelector<HTMLFormElement>('#send')!
const title = document.querySelector<HTMLHeadingElement>('#session')!
const note = document.querySelector<HTMLElement>('#notice')!
const logs = document.querySelector<HTMLPreElement>('#logs')!
const messages = document.querySelector<HTMLElement>('#messages')!
const draft = document.querySelector<HTMLTextAreaElement>('#draft')!
const install = document.querySelector<HTMLButtonElement>('#install')!
let pending = false
let paired = false
let fingerprints = ''
let messageFingerprint = ''
const notification = document.querySelector<HTMLButtonElement>('#notifications')!
let pushReady: { registration: ServiceWorkerRegistration; key: Uint8Array<ArrayBuffer> } | undefined
let preparingPush = false
let request: { text: string; id: string } | undefined
let installPrompt: (Event & { prompt(): Promise<unknown> }) | undefined

function local(path: string): URL { return new URL(path, base) }
function message(text: string) { note.textContent = text }
function key() { return globalThis.crypto?.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('') }
async function call(path: string, input?: object): Promise<Response> {
  return fetch(local(path), input === undefined ? { cache: 'no-store' } : { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-DSH-Gateway-Intent': '1', 'X-DSH-Gateway-Path': base.pathname }, body: JSON.stringify(input) })
}
async function poll() {
  try {
    const response = await call('state')
    paired = response.status !== 401 && response.status !== 403
    pair.hidden = paired
    sending.hidden = !paired
    notification.hidden = !paired || !isSecureContext || !('Notification' in window) || !('PushManager' in window)
    if (!notification.hidden && !preparingPush && !pushReady) {
      preparingPush = true
      void Promise.all([navigator.serviceWorker.ready, call('push-key').then(async r => {
        if (!r.ok) throw new Error()
        const data = await r.json()
        const b64 = String(data.key).replace(/-/g, '+').replace(/_/g, '/')
        return Uint8Array.from(atob(b64 + '='.repeat((4 - b64.length % 4) % 4)), c => c.charCodeAt(0))
      })]).then(([registration, key]) => {
        pushReady = { registration, key }
        return registration.pushManager.getSubscription()
      }).then(sub => { if (sub) notification.textContent = '关闭通知' })
        .catch(() => {}).finally(() => { preparingPush = false })
    }
    if (!paired) { title.textContent = '绑定会话'; logs.hidden = true; messages.replaceChildren(); return }
    const status: State = await response.json()
    if (status.session) title.textContent = status.session.title
    if (status.phase === 'ready') message('')
    else if (status.phase === 'restarting') message('DSH 正在重启')
    else if (status.phase === 'failed') message('DSH 启动失败')
    else message('等待 DSH 连接')
    sending.querySelector('button')!.disabled = status.phase !== 'ready' || pending
    const rendered = status.lines?.map(line => line.text).join('\n') ?? ''
    if (rendered !== fingerprints) { logs.textContent = rendered; fingerprints = rendered }
    logs.hidden = !rendered || status.phase === 'ready'
    if (status.latest) {
      const next = JSON.stringify(status.latest)
      if (next !== messageFingerprint) {
        messages.replaceChildren(...status.latest.map(item => {
          const paragraph = document.createElement('p')
          paragraph.dataset.role = item.role
          paragraph.textContent = item.text
          return paragraph
        }))
        messageFingerprint = next
      }
    }
  } catch { message('连接断开，正在重试') }
  finally { setTimeout(poll, 1250) }
}
const token = new URLSearchParams(location.hash.slice(1)).get('invite')
if (token !== null) {
  const input = pair.elements.namedItem('invite') as HTMLInputElement
  input.value = token
  history.replaceState(null, '', location.pathname + location.search)
}
pair.addEventListener('submit', event => {
  event.preventDefault()
  const fields = new FormData(pair)
  const button = pair.querySelector('button')!
  button.disabled = true
  void call('pair', { invitation: fields.get('invite'), name: fields.get('name') })
    .then(r => {
      if (!r.ok) throw new Error()
      paired = true; pair.reset(); pair.hidden = true; message('配对成功')
    }).catch(() => message('邀请已失效，或当前地址不允许配对')).finally(() => { button.disabled = false })
})
sending.addEventListener('submit', event => {
  event.preventDefault()
  const text = draft.value.trim()
  if (!text || !paired || pending) return
  request = request?.text === text ? request : { text, id: key() }
  pending = true
  const button = sending.querySelector('button')!
  button.disabled = true
  void call('message', request).then(r => {
    if (!r.ok) throw new Error()
    if (draft.value.trim() === text) draft.value = ''
    request = undefined
  }).catch(() => message('消息未确认发送，重连后可重试')).finally(() => { pending = false; button.disabled = false })
})
window.addEventListener('beforeinstallprompt', event => {
  const prompt = event as Event & { prompt?: () => Promise<unknown> }
  if (typeof prompt.prompt !== 'function') return
  prompt.preventDefault()
  installPrompt = prompt as typeof installPrompt
})
install.addEventListener('click', () => {
  if (installPrompt) { void installPrompt.prompt(); return }
  message('在 Safari 的分享菜单中选择「添加到主屏幕」。')
})
if (isSecureContext && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(local('worker.js')).catch(() => {})
}
notification.addEventListener('click', () => {
  if (!pushReady || !paired) { message('通知尚未就绪'); return }
  notification.disabled = true
  const { registration, key } = pushReady
  const disable = notification.textContent === '关闭通知'
  // Call subscribe directly in the click handler so iOS can present its
  // Home Screen web-app permission prompt in response to a user gesture.
  const action = disable
    ? registration.pushManager.getSubscription().then(async sub => {
        await sub?.unsubscribe()
        const reply = await call('push-off', {})
        if (!reply.ok) throw new Error()
        notification.textContent = '开启通知'
      })
    : registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).then(async sub => {
        const reply = await call('push', sub.toJSON())
        if (!reply.ok) { await sub.unsubscribe(); throw new Error() }
        notification.textContent = '关闭通知'
      })
  void action.catch(() => message('请把网页添加到主屏幕后打开，并允许发送通知。'))
    .finally(() => { notification.disabled = false })
})
void poll()
