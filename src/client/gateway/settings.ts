import { installGatewayManifest, isPairedGateway, notificationEnabled, supportsNotification, toggleGatewayNotifications } from './paired-settings.js'
import { gatewayPackage, gatewayTitle, ownerSettingsPath, type GatewaySettings, type GatewayPreferences } from '../../shared/gateway-config.js'

type ReactNode = unknown
type NativeControl = Component<Record<string, unknown>> | { readonly $$typeof: symbol }
type Component<P = Record<string, never>> = (props: P) => ReactNode
type Setter<T> = (value: T | ((previous: T) => T)) => void
interface ReactApi {
  createElement(type: string | NativeControl, props: Record<string, unknown> | null, ...children: ReactNode[]): ReactNode
  useId(): string
  useState<T>(initial: T): [T, Setter<T>]
  useEffect(effect: () => void | (() => void), deps: readonly unknown[]): void
}
interface Slots {
  inject(name: string, entry: () => unknown): unknown
  register(name: Record<string, unknown>, content: Component<{ view: 'summary' | 'page' }>): unknown
}
interface Navigation { openBundle(name: string): void }
export interface GatewayClientContext {
  inject?(names: string[], apply: (ctx: GatewayClientContext) => void): unknown
  get?(name: string): unknown
  slots?: Slots
  effect(cb: () => () => void, description: string): void
}

function zh(): boolean { return (document.documentElement.lang || navigator.language).toLowerCase().startsWith('zh') }
export function ownerSettingsUrl(): string {
  const url = new URL(ownerSettingsPath.slice(1), document.baseURI)
  return url.origin === location.origin ? url.pathname : ownerSettingsPath
}

export function registerGatewaySettings(ctx: GatewayClientContext, runtimeRequire: (name: string) => unknown): void {
  ctx.inject?.(['slots'], scope => {
    if (!scope.slots) return
    const slots = scope.slots
    let react: ReactApi
    try { react = runtimeRequire('react') as ReactApi } catch { return }
    if (!react || typeof react.createElement !== 'function') return
    const h = react.createElement
    const label = (cn: string, en: string) => zh() ? cn : en
    const ui = runtimeRequire('@deepseek-ai/dsh-client-ui-primitives') as {
      Button: NativeControl; Input: NativeControl; Switch: NativeControl; SettingsForm?: NativeControl
      IconPlusOutlineRegular: NativeControl; IconTrashOutlineRegular: NativeControl
      IconShareOutlineRegular: NativeControl
    }
    const { Button, Input, Switch, SettingsForm } = ui
    const stack = { display: 'grid', gap: '8px', minWidth: 0 }
    const row = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px', minWidth: 0 }
    const split = { ...row, justifyContent: 'space-between' }
    const fill = { minWidth: 0, flex: '1 1 180px', display: 'grid' }
    const heading = { margin: 0, fontSize: '14px', fontWeight: 600 }
    const subtle = { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' }
    const fitted = { flexShrink: 0, whiteSpace: 'nowrap' }
    const textInput = (props: Record<string, unknown>) => h('div', { style: fill }, h(Input, props))
    const smallButton = (props: Record<string, unknown>, text?: string) =>
      h(Button, { size: 'sm', style: fitted, ...props }, text)
    const field = (headingText: string, content: ReactNode, key?: string) =>
      h('section', { key, style: stack }, h('h4', { style: heading }, headingText), content)

    scope.effect(installGatewayManifest, 'DSH gateway manifest')

    const Settings: Component<{ view: 'summary' | 'page' }> = ({ view }) => {
      const [settings, setSettings] = react.useState<GatewaySettings | null>(null)
      const [pairedGateway, setPairedGateway] = react.useState(false)
      const [notifications, setNotifications] = react.useState(false)
      const portId = react.useId()
      const [savedPreferences, setSavedPreferences] = react.useState<GatewayPreferences | null>(null)
      const [failed, setFailed] = react.useState(false)
      const [allowedHosts, setAllowedHosts] = react.useState<string[]>([])
      const [address, setAddress] = react.useState('')
      const [feedback, setFeedback] = react.useState('')
      const [pending, setPending] = react.useState(false)
      const [issuing, setIssuing] = react.useState(false)
      const [invitation, setInvitation] = react.useState<{ code: string; expiresAt: number } | null>(null)
      const request = (body: Record<string, unknown>): Promise<Response> => fetch(ownerSettingsUrl(), {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DSH-Restart-Confirm': '1' },
        body: JSON.stringify(body),
      })
      const addAddress = () => {
        const next = address.trim()
        if (!next) return
        setAllowedHosts(old => old.includes(next) ? old : [...old, next])
        setAddress('')
      }
      const invite = () => {
        setIssuing(true)
        setInvitation(null); setFeedback('')
        void request({ action: 'pair-code' }).then(async r => {
          if (!r.ok) throw new Error()
          setInvitation(await r.json())
        }).catch(() => setFeedback(label('无法生成配对码。', 'Could not generate a pairing code.'))).finally(() => setIssuing(false))
      }
      const copy = (value: string) => {
        const copyFailed = () => setFeedback(label('复制失败，可手动选中配对码。', 'Copy failed. Select the pairing code manually.'))
        if (!navigator.clipboard) { copyFailed(); return }
        void navigator.clipboard.writeText(value).then(() => setFeedback(label('已复制', 'Copied'))).catch(copyFailed)
      }
      const revoke = (deviceId: string) => {
        void request({ action: 'revoke', deviceId }).then(async r => {
          if (!r.ok) throw new Error()
          const reply: Pick<GatewaySettings, 'devices'> = await r.json()
          setSettings(old => old && { ...old, devices: reply.devices ?? [] })
        }).catch(() => setFeedback(label('未能移除设备', 'Could not remove the device.')))
      }
      react.useEffect(() => {
        if (view !== 'page') return
        const controller = new AbortController()
        void isPairedGateway().catch(() => false).then(async paired => {
          if(controller.signal.aborted)return null
          if(paired){
            setPairedGateway(true)
            await notificationEnabled().then(value=>{if(!controller.signal.aborted)setNotifications(value)}).catch(()=>{})
            return null
          }
          return fetch(ownerSettingsUrl(), { cache: 'no-store', signal: controller.signal })
        })
          .then(async r => {
            if (!r) return
            if (!r.ok) throw new Error(String(r.status))
            const value: GatewaySettings = await r.json()
            setSettings(value)
            setSavedPreferences(value.preferences)
            setAllowedHosts(value.preferences.allowedHosts)
          }).catch(() => { if (!controller.signal.aborted) setFeedback(label('无法读取网关设置', 'Gateway settings are unavailable.')) })
        return () => controller.abort()
      }, [view])
      if (view === 'summary') return h('span', null, label('共享 DSH 网页并管理访问范围。', 'Share your DSH web entry and manage access.'))
      if (pairedGateway) return h('div', {'data-dsh-access-gateway-settings':'',style:stack},
        field(label('任务完成通知','Task completion notifications'), h('div',{style:row},
          supportsNotification() ? smallButton({
            variant:'outline',disabled:pending,onClick:()=>{
              setPending(true); setFeedback('')
              void toggleGatewayNotifications(notifications).then(()=>setNotifications(!notifications))
                .catch(()=>setFeedback(label('未能更改通知设置。','Could not update notifications.'))).finally(()=>setPending(false))
            },
          },notifications?label('关闭通知','Disable notifications'):label('开启通知','Enable notifications'))
          : h('p',{style:subtle},label('此访问方式不支持网页通知。','Web notifications are unavailable here.')))),
        feedback ? h('p',{role:'status'},feedback) : null)
      const save = () => {
        if (!settings || pending) return
        setPending(true)
        setFeedback(''); setFailed(false)
        const addresses = [...new Set([...allowedHosts, address.trim()].filter(Boolean))]
        const values = { ...settings.preferences, allowedHosts: addresses }
        void fetch(ownerSettingsUrl(), {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DSH-Restart-Confirm': '1' },
          body: JSON.stringify({ revision: settings.revision, preferences: values }),
        }).then(async r => {
          if (!r.ok) {
            const body = await r.json().catch(() => ({}))
            const feedback = body.error === 'invalid-host'
              ? label('请输入有效的域名或 IP。', 'Enter a valid domain or IP.')
              : body.error === 'settings-conflict'
                ? label('设置已在其他页面修改。重新打开此页再保存。', 'Settings changed elsewhere. Reopen this page before saving.')
                : label('未能保存，请检查共享地址和端口。', 'Could not save. Check the sharing addresses and port.')
            throw new Error(feedback)
          }
          const updated: GatewaySettings = await r.json()
          setSettings(updated)
          setSavedPreferences(updated.preferences)
          setAllowedHosts(updated.preferences.allowedHosts); setAddress('')
          if (!updated.preferences.sharing) setInvitation(null)
          setFeedback(label('已保存', 'Saved'))
        }).catch(error => { setFailed(true); setFeedback(String(error?.message ?? error)) }).finally(() => setPending(false))
      }
      const pref = (change: Partial<GatewayPreferences>) => setSettings(old =>
        old ? { ...old, preferences: { ...old.preferences, ...change } } : old)
      const sharingLabel = label('开启共享', 'Enable sharing')
      const portLabel = label('监听端口', 'Listening port')
      const invalidPort = !!settings && (!Number.isInteger(settings.preferences.port) || settings.preferences.port < 1024 || settings.preferences.port > 65535)
      const dirty = !!settings && !!savedPreferences && (settings.preferences.sharing !== savedPreferences.sharing ||
        settings.preferences.port !== savedPreferences.port || JSON.stringify(allowedHosts) !== JSON.stringify(savedPreferences.allowedHosts) ||
        address.trim() !== '')
      const status = feedback ? h('p', { role: 'status', style: failed ? { ...subtle, color: 'var(--dsw-alias-label-error)' } : subtle }, feedback) : null
      const controls = settings ? h('div', { style: { ...stack, gap: '16px' } },
        h('div', { style: split }, h('span', { style: heading }, sharingLabel),
          h(Switch, { checked: settings.preferences.sharing, label: sharingLabel, disabled: pending,
            onChange: (sharing: boolean) => pref({ sharing }) })),
        h('div', { style: stack },
          h('label', { htmlFor: portId, style: heading }, portLabel),
          h('div', { style: { maxWidth: '160px', display: 'grid' } }, h(Input, {
            id: portId, type: 'number', min: 1024, max: 65535, inputMode: 'numeric', required: true,
            'aria-invalid': invalidPort,
            value: Number.isFinite(settings.preferences.port) ? settings.preferences.port : '',
            disabled: pending,
            onChange: (e: { currentTarget: HTMLInputElement }) => pref({ port: e.currentTarget.valueAsNumber }),
          }))),
        field(label('允许访问的主机', 'Allowed hosts'), h('div', { style: stack },
          ...allowedHosts.map(host => h('div', { key: host, style: split },
            h('span', { style: { flex: '1 1 120px', minWidth: 0, overflowWrap: 'anywhere' } }, host),
            h('div', { style: row },
              smallButton({ variant: 'toolbar', onClick: () => setAllowedHosts(old => old.filter(x => x !== host)),
                disabled: pending, icon: h(ui.IconTrashOutlineRegular, { size: 14 }),
                'aria-label': label('移除 ', 'Remove ') + host, title: label('移除', 'Remove') })))),
          h('div', { style: row },
            textInput({ type: 'text', spellCheck: false, value: address, placeholder: 'dsh.example.com',
              autoComplete: 'off', autoCapitalize: 'none', disabled: pending,
              'aria-label': label('域名或 IP', 'Domain or IP'),
              onChange: (e: { currentTarget: HTMLInputElement }) => setAddress(e.currentTarget.value),
              onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addAddress() } } }),
            smallButton({ variant: 'outline', onClick: addAddress, disabled: pending || !address.trim(),
              icon: h(ui.IconPlusOutlineRegular, { size: 14 }) }, label('添加', 'Add'))),
          h('p', { style: subtle }, label('填写浏览器访问时使用的域名或 IP。', 'Enter the domain or IP used by the browser.')))),
        savedPreferences?.sharing ? field(label('设备配对', 'Device pairing'), h('div', { style: stack },
          h('div', { style: row }, smallButton({ variant: 'outline', onClick: invite, disabled: issuing || pending, 'data-dsh-gateway-issue-code': '' },
            label('生成配对码', 'Generate pairing code'))),
          invitation ? h('div', { style: stack },
            textInput({ value: invitation.code, readOnly: true, 'aria-label': label('配对码', 'Pairing code'),
              onFocus: (e: { currentTarget: HTMLInputElement }) => e.currentTarget.select() }),
            h('div', { style: row },
              smallButton({ variant: 'outline', onClick: () => copy(invitation.code) }, label('复制配对码', 'Copy pairing code'))),
            h('p', { style: subtle }, label('可在任一允许的访问地址使用。5 分钟内有效，仅可使用一次。', 'Works on any allowed address. Expires after 5 minutes or one use.'))) : null)) : null,
        settings.devices?.length ? field(label('已配对设备', 'Paired devices'), h('div', { style: stack },
          ...settings.devices.map(device => h('div', { key: device.id, style: split },
            h('span', { style: { minWidth: 0, flex: '1 1 120px', overflowWrap: 'anywhere' } },
              device.name + (device.session ? ' · ' + device.session.title : '')),
            smallButton({ variant: 'outline', onClick: () => revoke(device.id) }, label('撤销配对', 'Revoke pairing')))))) : null,
        status) : null
      const saveText = label('保存', 'Save'), savingText = label('正在保存…', 'Saving…')
      return h('div', { 'data-dsh-access-gateway-settings': '' },
        settings && SettingsForm
          ? h(SettingsForm, { labels: { save: saveText, saving: savingText },
              state: { available: true, writable: true, dirty, invalid: invalidPort, saving: pending, failed: false },
              onSave: save, onDiscard: () => {} }, controls)
          : settings ? h('div', { style: { ...stack, gap: '16px' } }, controls,
              h('div', null, h(Button, { variant: 'primary', onClick: save, disabled: !dirty || invalidPort || pending },
                pending ? savingText : saveText))) : status)

    }
    slots.inject('plugins.bundle.config', () => slots.register(
      { name: 'plugins.bundle.config', key: gatewayPackage }, Settings,
    ))
    // Keep the built-in left sidebar toggle as the sole shell.leading owner.
    // Add the optional shortcut alongside it rather than replacing that slot.
    scope.effect(() => {
      const dom = runtimeRequire('react-dom/client') as {
        createRoot: (node: HTMLElement) => { render(node: ReactNode): void; unmount(): void }
      }
      let current: HTMLElement | null = null
      let root: ReturnType<typeof dom.createRoot> | undefined
      let target: HTMLElement | null = null
      let frame = 0
      function clear() {
        root?.unmount()
        root = undefined
        current?.remove()
        current = null
      }
      function mount() {
        frame = 0
        const anchors = [...document.querySelectorAll<HTMLElement>('button[data-sidebar-opener], button[data-sidebar-toggle]')]
        const match = anchors.find(el => el.getClientRects().length > 0) ?? null
        if (target === match && current?.isConnected) return
        clear()
        target = match
        if (!match) return
        current = document.createElement('span')
        current.style.display = 'inline-flex'
        match.after(current)
        root = dom.createRoot(current)
        root.render(h(Button, { variant: 'toolbar', size: 'sm',
          'data-dsh-access-gateway-shortcut': '', 'aria-label': label(gatewayTitle, 'DSH Access Gateway'),
          title: label(gatewayTitle, 'DSH Access Gateway'), icon: h(ui.IconShareOutlineRegular, { size: 16 }),
          onClick: (event: { nativeEvent: MouseEvent }) => {
            if (event.nativeEvent.isTrusted) (scope.get?.('pluginNavigation') as Navigation | undefined)?.openBundle(gatewayPackage)
          } }))
      }
      const schedule = () => { if (!frame) frame = requestAnimationFrame(mount) }
      const observer = new MutationObserver(schedule)
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'hidden'] })
      schedule()
      return () => { observer.disconnect(); cancelAnimationFrame(frame); clear() }
    }, 'gateway settings shortcut')
  })
}
