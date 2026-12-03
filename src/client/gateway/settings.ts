import { gatewayPackage, gatewayTitle, ownerSettingsPath, type GatewaySettings, type GatewayPreferences } from '../../shared/gateway-config.js'

type ReactNode = unknown
type Component<P = Record<string, never>> = (props: P) => ReactNode
type Setter<T> = (value: T | ((previous: T) => T)) => void
interface ReactApi {
  createElement(type: string | Component<{ view: 'summary' | 'page' }>, props: Record<string, unknown> | null, ...children: ReactNode[]): ReactNode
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
    const fieldStyle = { display: 'flex', flexDirection: 'column', gap: '6px', marginBlock: '12px' }
    const inputStyle = { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '8px',
      padding: '8px 10px', color: 'inherit', background: 'var(--dsw-alias-bg-module-platform)', width: '100%', font: 'inherit' }

    const Settings: Component<{ view: 'summary' | 'page' }> = ({ view }) => {
      const [settings, setSettings] = react.useState<GatewaySettings | null>(null)
      const [allowedHosts, setAllowedHosts] = react.useState<string[]>([])
      const [address, setAddress] = react.useState('')
      const [feedback, setFeedback] = react.useState('')
      const [pending, setPending] = react.useState(false)
      const [invitation, setInvitation] = react.useState<{ url: string; code: string; expiresAt: number } | null>(null)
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
      const invite = (approvedAddress: string) => {
        setInvitation(null); setFeedback('')
        void request({ action: 'pair-code', address: approvedAddress }).then(async r => {
          if (!r.ok) throw new Error()
          setInvitation(await r.json())
        }).catch(() => setFeedback(label('无法创建配对码，请检查此地址。', 'Could not create a pairing code. Check the address.')))
      }
      const copy = (value: string) => {
        void navigator.clipboard.writeText(value).then(() => setFeedback(label('已复制', 'Copied')))
          .catch(() => setFeedback(label('复制失败，可手动选中配对码。', 'Copy failed. Select the pairing code manually.')))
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
        void fetch(ownerSettingsUrl(), { cache: 'no-store', signal: controller.signal })
          .then(async r => {
            if (!r.ok) throw new Error(String(r.status))
            const value: GatewaySettings = await r.json()
            setSettings(value)
            setAllowedHosts(value.preferences.allowedHosts)
          }).catch(() => { if (!controller.signal.aborted) setFeedback(label('无法读取网关设置', 'Gateway settings are unavailable.')) })
        return () => controller.abort()
      }, [view])
      if (view === 'summary') return h('span', null, label('共享 DSH 网页并管理访问范围。', 'Share your DSH web entry and manage access.'))
      const save = (evt: Event) => {
        evt.preventDefault()
        if (!settings || pending) return
        setPending(true)
        setFeedback('')
        const addresses = [...new Set([...allowedHosts, address.trim()].filter(Boolean))]
        const values = { ...settings.preferences, allowedHosts: addresses }
        void fetch(ownerSettingsUrl(), {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DSH-Restart-Confirm': '1' },
          body: JSON.stringify({ revision: settings.revision, preferences: values }),
        }).then(async r => {
          if (!r.ok) {
            const body = await r.json().catch(() => ({}))
            const feedback = body.error === 'invalid-host'
              ? label('请输入域名或 IP，可带端口。带端口的 IPv6 用方括号。', 'Enter a domain or IP, optionally with a port. Bracket IPv6 with a port.')
              : body.error === 'settings-conflict'
                ? label('设置已在其他页面修改。重新打开此页再保存。', 'Settings changed elsewhere. Reopen this page before saving.')
                : label('未能保存，请检查共享地址和端口。', 'Could not save. Check the sharing addresses and port.')
            throw new Error(feedback)
          }
          const updated: GatewaySettings = await r.json()
          setSettings(updated)
          setAllowedHosts(updated.preferences.allowedHosts); setAddress(''); setInvitation(null)
          setFeedback(label('已保存', 'Saved'))
        }).catch(error => setFeedback(String(error?.message ?? error))).finally(() => setPending(false))
      }
      const pref = (change: Partial<GatewayPreferences>) => setSettings(old =>
        old ? { ...old, preferences: { ...old.preferences, ...change } } : old)
      return h('form', { onSubmit: save, 'data-dsh-access-gateway-settings': '', style: { maxWidth: '580px' } },
        h('h3', null, label(gatewayTitle, 'DSH Access Gateway')),
        settings ? h('div', null,
          h('label', { style: { display: 'inline-flex', gap: '8px', alignItems: 'center' } },
            h('input', { type: 'checkbox', checked: settings.preferences.sharing,
              onChange: (e: { currentTarget: HTMLInputElement }) => pref({ sharing: e.currentTarget.checked }) }),
            label('开启共享', 'Enable sharing')),
          h('label', { style: fieldStyle }, label('监听端口', 'Listening port'), h('input', {
            type: 'number', min: 1024, max: 65535, required: true, style: inputStyle,
            value: Number.isFinite(settings.preferences.port) ? settings.preferences.port : '',
            onChange: (e: { currentTarget: HTMLInputElement }) => pref({ port: e.currentTarget.valueAsNumber }),
          })),
          h('section', { style: { marginBlock: '18px' } },
            h('h4', null, label('访问地址', 'Access addresses')),
            settings.preferences.sharing ? h('button', { type: 'button', onClick: () => invite('127.0.0.1') }, label('创建本机配对链接', 'Pair on this device')) : null,
            ...allowedHosts.map(host => h('div', { key: host, style: { display: 'flex', gap: '8px', alignItems: 'center', paddingBlock: '6px', borderBottom: '1px solid var(--dsw-alias-border-l2)' } },
              h('span', { style: { flex: 1, overflowWrap: 'anywhere' } }, host),
              settings.preferences.allowedHosts.includes(host) && settings.preferences.sharing
                ? h('button', { type: 'button', onClick: () => invite(host) }, label('配对', 'Pair')) : null,
              h('button', { type: 'button', onClick: () => { setAllowedHosts(old => old.filter(x => x !== host)); setInvitation(null) },
                'aria-label': label('移除 ', 'Remove ') + host }, '×'))),
            h('div', { style: { display: 'flex', gap: '8px', marginTop: '12px' } },
              h('input', { type: 'text', spellCheck: false, style: inputStyle, value: address, placeholder: 'dsh.example.com:443',
                'aria-label': label('域名或 IP', 'Domain or IP'), onChange: (e: { currentTarget: HTMLInputElement }) => setAddress(e.currentTarget.value),
                onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); addAddress() } } }),
              h('button', { type: 'button', onClick: addAddress, disabled: !address.trim() }, label('添加', 'Add'))),
            h('p', { style: { opacity: .7, fontSize: '12px' } }, label('可带端口；带端口的 IPv6 写成 [地址]:端口。', 'A port is optional. Use [address]:port for IPv6.'))),
          h('button', { type: 'submit', disabled: pending }, label('保存', 'Save')),
          invitation ? h('section', { style: { marginTop: '18px' } },
            h('h4', null, label('设备配对', 'Pair a device')),
            h('input', { value: invitation.code, readOnly: true, style: inputStyle, 'aria-label': label('配对码', 'Pairing code'),
              onFocus: (e: { currentTarget: HTMLInputElement }) => e.currentTarget.select() }),
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '8px' } },
              h('button', { type: 'button', onClick: () => copy(invitation.url) }, label('复制配对链接', 'Copy pairing link')),
              h('button', { type: 'button', onClick: () => copy(invitation.code) }, label('复制配对码', 'Copy pairing code')))) : null,
          settings.devices?.length ? h('section', { style: { marginTop: '18px' } },
            h('h4', null, label('已配对设备', 'Paired devices')),
            ...settings.devices.map(device => h('p', { key: device.id },
              device.name + (device.session ? ' · ' + device.session.title : '') + ' ',
              h('button', { type: 'button', onClick: () => revoke(device.id) }, label('撤销', 'Revoke'))))) : null) : null,
        feedback ? h('p', { role: 'status' }, feedback) : null)
    }
    slots.inject('plugins.bundle.config', () => slots.register(
      { name: 'plugins.bundle.config', key: gatewayPackage }, Settings,
    ))
    // Keep the built-in left sidebar toggle as the sole shell.leading owner.
    // Add the optional shortcut alongside it rather than replacing that slot.
    scope.effect(() => {
      let current: HTMLButtonElement | null = null
      let target: HTMLElement | null = null
      let frame = 0
      function mount() {
        frame = 0
        const anchors = [...document.querySelectorAll<HTMLElement>('button[data-sidebar-opener], button[data-sidebar-toggle]')]
        const match = anchors.find(el => el.getClientRects().length > 0) ?? null
        if (target === match && current?.isConnected) return
        current?.remove()
        target = match
        if (!match) return
        const button = document.createElement('button')
        current = button
        button.type = 'button'
        button.setAttribute('data-dsh-access-gateway-shortcut', '')
        button.setAttribute('aria-label', label(gatewayTitle, 'DSH Access Gateway'))
        button.title = label(gatewayTitle, 'DSH Access Gateway')
        button.textContent = '↗'
        button.style.cssText = 'min-width:28px;min-height:28px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;cursor:pointer'
        button.addEventListener('click', event => {
          if (event.isTrusted) (scope.get?.('pluginNavigation') as Navigation | undefined)?.openBundle(gatewayPackage)
        })
        match.after(button)
      }
      const schedule = () => { if (!frame) frame = requestAnimationFrame(mount) }
      const observer = new MutationObserver(schedule)
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'hidden'] })
      schedule()
      return () => { observer.disconnect(); cancelAnimationFrame(frame); current?.remove() }
    }, 'gateway settings shortcut')
  })
}
