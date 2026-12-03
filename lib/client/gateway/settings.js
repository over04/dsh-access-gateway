import { gatewayPackage, gatewayTitle, ownerSettingsPath } from '../../shared/gateway-config.js';
function zh() { return (document.documentElement.lang || navigator.language).toLowerCase().startsWith('zh'); }
export function ownerSettingsUrl() {
    const url = new URL(ownerSettingsPath.slice(1), document.baseURI);
    return url.origin === location.origin ? url.pathname : ownerSettingsPath;
}
export function registerGatewaySettings(ctx, runtimeRequire) {
    ctx.inject?.(['slots'], scope => {
        if (!scope.slots)
            return;
        const slots = scope.slots;
        let react;
        try {
            react = runtimeRequire('react');
        }
        catch {
            return;
        }
        if (!react || typeof react.createElement !== 'function')
            return;
        const h = react.createElement;
        const label = (cn, en) => zh() ? cn : en;
        const fieldStyle = { display: 'flex', flexDirection: 'column', gap: '6px', marginBlock: '12px' };
        const inputStyle = { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '8px',
            padding: '8px 10px', color: 'inherit', background: 'var(--dsw-alias-bg-module-platform)', width: '100%', font: 'inherit' };
        const Settings = ({ view }) => {
            const [settings, setSettings] = react.useState(null);
            const [allowedHosts, setAllowedHosts] = react.useState('');
            const [feedback, setFeedback] = react.useState('');
            const [pending, setPending] = react.useState(false);
            const [external, setExternal] = react.useState('');
            const [session, setSession] = react.useState('');
            const [invitation, setInvitation] = react.useState('');
            const request = (body) => fetch(ownerSettingsUrl(), {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DSH-Restart-Confirm': '1' },
                body: JSON.stringify(body),
            });
            const invite = () => {
                if (!session || !external)
                    return;
                setInvitation('');
                void request({ action: 'invite', sessionId: session, publicUrl: external }).then(async (r) => {
                    if (!r.ok)
                        throw new Error();
                    const row = await r.json();
                    setInvitation(row.url);
                }).catch(() => setFeedback(label('未能创建配对链接。请检查共享地址与会话。', 'Could not create the pairing link. Check the address and session.')));
            };
            const revoke = (deviceId) => {
                void request({ action: 'revoke', deviceId }).then(async (r) => {
                    if (!r.ok)
                        throw new Error();
                    const reply = await r.json();
                    setSettings(old => old && { ...old, devices: reply.devices ?? [] });
                }).catch(() => setFeedback(label('未能移除设备', 'Could not remove the device.')));
            };
            react.useEffect(() => {
                if (view !== 'page')
                    return;
                const controller = new AbortController();
                void fetch(ownerSettingsUrl(), { cache: 'no-store', signal: controller.signal })
                    .then(async (r) => {
                    if (!r.ok)
                        throw new Error(String(r.status));
                    const value = await r.json();
                    setSettings(value);
                    if (value.platform === 'web' && /^https?:$/.test(location.protocol))
                        setExternal(new URL('./', document.baseURI).href);
                    setSession(value.sessions?.[0]?.id ?? '');
                    setAllowedHosts(value.preferences.allowedHosts.join('\n'));
                }).catch(() => { if (!controller.signal.aborted)
                    setFeedback(label('无法读取网关设置', 'Gateway settings are unavailable.')); });
                return () => controller.abort();
            }, [view]);
            if (view === 'summary')
                return h('span', null, label('共享 DSH 网页并管理访问范围。', 'Share your DSH web entry and manage access.'));
            const save = (evt) => {
                evt.preventDefault();
                if (!settings || pending)
                    return;
                setPending(true);
                setFeedback('');
                const values = { ...settings.preferences, allowedHosts: allowedHosts.split(/[\n,，]+/).map(x => x.trim()).filter(Boolean) };
                void fetch(ownerSettingsUrl(), {
                    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DSH-Restart-Confirm': '1' },
                    body: JSON.stringify({ revision: settings.revision, preferences: values }),
                }).then(async (r) => {
                    if (!r.ok) {
                        const body = await r.json().catch(() => ({}));
                        const feedback = body.error === 'invalid-host'
                            ? label('请输入单独的域名或 IP，不带协议、端口或通配符。', 'Enter DNS names or IP addresses, without schemes, ports or wildcards.')
                            : body.error === 'settings-conflict'
                                ? label('设置已在其他页面修改。重新打开此页再保存。', 'Settings changed elsewhere. Reopen this page before saving.')
                                : label('未能保存，请检查共享地址和端口。', 'Could not save. Check the sharing addresses and port.');
                        throw new Error(feedback);
                    }
                    const updated = await r.json();
                    setSettings(updated);
                    if (!session)
                        setSession(updated.sessions?.[0]?.id ?? '');
                    setAllowedHosts(updated.preferences.allowedHosts.join('\n'));
                    setFeedback(label('已保存', 'Saved'));
                }).catch(error => setFeedback(String(error?.message ?? error))).finally(() => setPending(false));
            };
            const pref = (change) => setSettings(old => old && { ...old, preferences: { ...old.preferences, ...change } });
            return h('form', { onSubmit: save, 'data-dsh-access-gateway-settings': '', style: { maxWidth: '620px' } }, h('h3', null, label(gatewayTitle, 'DSH Access Gateway')), settings ? h('div', null, h('label', { style: { display: 'inline-flex', gap: '8px', alignItems: 'center' } }, h('input', { type: 'checkbox', checked: settings.preferences.sharing,
                onChange: (e) => pref({ sharing: e.currentTarget.checked }) }), label('开启网页共享', 'Share the web interface')), settings.platform === 'web'
                ? h('p', null, label('Web 网关沿用原端口', 'Web keeps its original port') +
                    (settings.webPort === null ? '' : ' · ' + settings.webPort))
                : h('div', null, h('label', { style: fieldStyle }, label('共享端口', 'Sharing port'), h('input', {
                    type: 'number', min: 1024, max: 65535, required: true, style: inputStyle,
                    value: Number.isFinite(settings.preferences.desktopPort) ? settings.preferences.desktopPort : '',
                    onChange: (e) => pref({ desktopPort: e.currentTarget.valueAsNumber }),
                })), h('label', { style: fieldStyle }, label('监听地址', 'Listen address'), h('input', {
                    type: 'text', required: true, style: inputStyle, value: settings.preferences.bindAddress,
                    onChange: (e) => pref({ bindAddress: e.currentTarget.value }),
                })), h('label', { style: fieldStyle }, label('HTTPS 证书文件', 'HTTPS certificate file'), h('input', {
                    type: 'text', style: inputStyle, value: settings.preferences.tlsCertificate ?? '',
                    onChange: (e) => pref({ tlsCertificate: e.currentTarget.value }),
                })), h('label', { style: fieldStyle }, label('HTTPS 私钥文件', 'HTTPS key file'), h('input', {
                    type: 'text', style: inputStyle, value: settings.preferences.tlsKey ?? '',
                    onChange: (e) => pref({ tlsKey: e.currentTarget.value }),
                }))), h('label', { style: fieldStyle }, label('允许访问的域名或 IP', 'Allowed domains or IP addresses'), h('textarea', {
                rows: 4, spellCheck: false, style: inputStyle, value: allowedHosts,
                placeholder: label('每行一项', 'One address per line'),
                onChange: (e) => setAllowedHosts(e.currentTarget.value),
            })), h('button', { type: 'submit', disabled: pending }, label('保存', 'Save')), settings.sessions ? h('div', { style: { marginTop: '24px' } }, h('h4', null, label('设备配对', 'Pair a device')), h('label', { style: fieldStyle }, label('共享网址', 'Shared URL'), h('input', { type: 'url', style: inputStyle,
                value: external, placeholder: 'https://dsh.example.com/', onChange: (e) => setExternal(e.currentTarget.value) })), h('label', { style: fieldStyle }, label('绑定会话', 'Bound session'), h('select', { value: session, style: inputStyle,
                onChange: (e) => setSession(e.currentTarget.value) }, h('option', { value: '' }, label('选择会话', 'Select session')), ...settings.sessions.map(row => h('option', { key: row.id, value: row.id }, row.title)))), h('button', { type: 'button', disabled: !session || !external, onClick: invite }, label('生成配对链接', 'Create pairing link')), invitation ? h('input', { value: invitation, readOnly: true, style: inputStyle, 'aria-label': label('配对链接', 'Pairing link'),
                onFocus: (e) => e.currentTarget.select() }) : null, ...((settings.devices ?? []).map(device => h('p', { key: device.id }, device.name + ' · ' + device.session.title + ' ', h('button', { type: 'button', onClick: () => revoke(device.id) }, label('移除设备', 'Remove device')))))) : null) : null, feedback ? h('p', { role: 'status' }, feedback) : null);
        };
        slots.inject('plugins.bundle.config', () => slots.register({ name: 'plugins.bundle.config', key: gatewayPackage }, Settings));
        // Keep the built-in left sidebar toggle as the sole shell.leading owner.
        // Add the optional shortcut alongside it rather than replacing that slot.
        scope.effect(() => {
            let current = null;
            let target = null;
            let frame = 0;
            function mount() {
                frame = 0;
                const anchors = [...document.querySelectorAll('button[data-sidebar-opener], button[data-sidebar-toggle]')];
                const match = anchors.find(el => el.getClientRects().length > 0) ?? null;
                if (target === match && current?.isConnected)
                    return;
                current?.remove();
                target = match;
                if (!match)
                    return;
                const button = document.createElement('button');
                current = button;
                button.type = 'button';
                button.setAttribute('data-dsh-access-gateway-shortcut', '');
                button.setAttribute('aria-label', label(gatewayTitle, 'DSH Access Gateway'));
                button.title = label(gatewayTitle, 'DSH Access Gateway');
                button.textContent = '↗';
                button.style.cssText = 'min-width:28px;min-height:28px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;cursor:pointer';
                button.addEventListener('click', event => {
                    if (event.isTrusted)
                        scope.get?.('pluginNavigation')?.openBundle(gatewayPackage);
                });
                match.after(button);
            }
            const schedule = () => { if (!frame)
                frame = requestAnimationFrame(mount); };
            const observer = new MutationObserver(schedule);
            observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'hidden'] });
            schedule();
            return () => { observer.disconnect(); cancelAnimationFrame(frame); current?.remove(); };
        }, 'gateway settings shortcut');
    });
}
