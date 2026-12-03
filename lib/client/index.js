(() => {
const endpoint = '/api/dsh-universal-restart';
function webEndpoint(path) {
    const target = new URL(path.slice(1), document.baseURI);
    return target.origin === location.origin ? target.pathname : path;
}
function restartPalette() {
    const sample = document.createElement('span');
    sample.hidden = true;
    document.body.append(sample);
    try {
        const palette = ['bg-base', 'label-primary', 'label-secondary', 'border-l2', 'bg-module-platform', 'brand-primary'];
        return palette.map(name => {
            sample.style.color = `var(--dsw-alias-${name})`;
            return getComputedStyle(sample).color;
        }).join(';');
    }
    finally {
        sample.remove();
    }
}
const marker = 'data-dsh-universal-restart';
const triggerSelector = 'button[data-signed-out][aria-haspopup="menu"][aria-expanded="true"]';
const menuRows = 'button[role="menuitem"]';
function nativeRows(menu) {
    return [...menu.querySelectorAll(menuRows)]
        .filter(item => item.closest('[role="menu"]') === menu && !item.hasAttribute(marker));
}
const dialogCss = `
dialog[${marker}] { box-sizing:border-box; width:min(100% - 32px, 380px); max-height:calc(100dvh - 32px); padding:20px; border:1px solid var(--dsw-alias-border-neutral, GrayText); border-radius:16px; color:var(--dsw-alias-label-primary, CanvasText); background:var(--dsw-specific-input-major, Canvas); box-shadow:0 12px 42px #0003; }
dialog[${marker}]::backdrop { background:#0005; }
dialog[${marker}] h2 { font:600 17px/1.4 system-ui; margin:0 0 8px; }
dialog[${marker}] p { font:14px/1.5 system-ui; margin:0 0 16px; }
dialog[${marker}] footer { display:flex; gap:8px; justify-content:flex-end; }
dialog[${marker}] button { border:1px solid var(--dsw-alias-border-neutral, GrayText); border-radius:8px; padding:8px 14px; font:inherit; color:inherit; background:transparent; cursor:pointer; }
dialog[${marker}] button:last-child { color:Canvas; background:CanvasText; }
dialog[${marker}] button:disabled { opacity:.55; cursor:default; }
`;
function strings() {
    return (document.documentElement.lang || navigator.language).toLowerCase().startsWith('zh')
        ? { restart: '重启', question: '重启 DSH？', description: '正在运行的任务会中断。', desktopDescription: '将强制结束桌面应用及 Host，再重新启动。正在运行的任务会中断，未保存内容可能丢失。', cancel: '取消',
            wait: '正在等待 DSH 重新启动…', failed: '未能确认重启，请检查 DSH 进程。', reconnect: 'DSH 已断开，请从启动入口重新连接。' }
        : { restart: 'Restart', question: 'Restart DSH?', description: 'Running tasks will be interrupted.', desktopDescription: 'DSH Desktop and its Host will be force-closed and reopened. Running tasks will be interrupted and unsaved changes may be lost.', cancel: 'Cancel',
            wait: 'Waiting for DSH to restart…', failed: 'Restart was not confirmed. Check the DSH process.', reconnect: 'DSH disconnected. Reconnect from its launch entry.' };
}
function jsonRecord(value) {
    return typeof value === 'object' && value !== null ? value : {};
}
function restartIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(ns, 'svg');
    icon.setAttribute('viewBox', '0 0 16 16');
    icon.setAttribute('width', '14');
    icon.setAttribute('height', '14');
    icon.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M13 6a5 5 0 1 0 .1 4M13 2.8V6H9.8');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.4');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    icon.append(path);
    return icon;
}
function mount() {
    const controller = new AbortController();
    let frame = 0;
    let row = null;
    let currentDialog = null;
    let available = false;
    let isDesktop = false;
    const style = document.createElement('style');
    style.textContent = dialogCss;
    document.head.append(style);
    const disposeRow = () => {
        if (row?.parentElement?.hasAttribute(marker))
            row.parentElement.remove();
        else
            row?.remove();
        row = null;
    };
    const makeDialog = (trigger) => {
        if (currentDialog || controller.signal.aborted)
            return;
        const t = strings();
        const dialog = document.createElement('dialog');
        currentDialog = dialog;
        dialog.setAttribute(marker, '');
        const title = document.createElement('h2');
        title.id = 'dsh-universal-restart-title';
        dialog.setAttribute('aria-labelledby', title.id);
        title.textContent = t.question;
        const detail = document.createElement('p');
        detail.setAttribute('role', 'status');
        detail.textContent = isDesktop ? t.desktopDescription : t.description;
        const actions = document.createElement('footer');
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.textContent = t.cancel;
        const confirm = document.createElement('button');
        confirm.type = 'button';
        confirm.textContent = t.restart;
        actions.append(cancel, confirm);
        dialog.append(title, detail, actions);
        document.body.append(dialog);
        dialog.addEventListener('close', () => {
            dialog.remove();
            if (currentDialog === dialog)
                currentDialog = null;
            trigger.focus({ preventScroll: true });
        }, { once: true });
        cancel.addEventListener('click', () => dialog.close());
        dialog.addEventListener('cancel', event => { if (cancel.disabled)
            event.preventDefault(); });
        confirm.addEventListener('click', event => {
            if (!event.isTrusted)
                return;
            confirm.disabled = true;
            cancel.disabled = true;
            detail.textContent = t.wait;
            void (async () => {
                const headers = { 'X-DSH-Restart-Confirm': '1' };
                if (isDesktop) {
                    const intent = await fetch(endpoint, { cache: 'no-store', credentials: 'same-origin',
                        headers: { 'X-DSH-Restart-Intent': '1' }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6500)]) });
                    const { ticket } = jsonRecord(await intent.json());
                    if (!intent.ok || typeof ticket !== 'string')
                        throw new Error('Desktop confirmation ticket not issued');
                    headers['X-DSH-Restart-Ticket'] = ticket;
                }
                if (!isDesktop) {
                    const returnTo = location.pathname + location.search + location.hash;
                    if (/^[\x21-\x7e]{1,4096}$/.test(returnTo))
                        headers['X-DSH-Restart-Return'] = returnTo;
                    const scheme = document.documentElement.style.colorScheme;
                    if (scheme === 'light' || scheme === 'dark')
                        headers['X-DSH-Restart-Theme'] = scheme;
                    headers['X-DSH-Restart-Palette'] = restartPalette();
                    headers['X-DSH-Restart-Progress-Path'] = webEndpoint(endpoint + '/progress');
                    headers['X-DSH-Restart-Lang'] = t.restart === '重启' ? 'zh' : 'en';
                }
                const res = await fetch(isDesktop ? endpoint : webEndpoint(endpoint), { method: 'POST', headers,
                    credentials: 'same-origin', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6500)]) });
                const { instance, progress } = jsonRecord(await res.json());
                if (res.status !== 202 || typeof instance !== 'string')
                    throw new Error('Restart request was not accepted');
                if (!isDesktop && progress === endpoint + '/progress') {
                    location.replace(webEndpoint(progress));
                    return;
                }
                const deadline = Date.now() + 45_000;
                let signedOut = false;
                while (Date.now() < deadline && dialog.open && !controller.signal.aborted) {
                    await new Promise(resolve => setTimeout(resolve, 500));
                    const check = await fetch(isDesktop ? endpoint : webEndpoint(endpoint), { cache: 'no-store', credentials: 'same-origin',
                        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(1800)]) }).catch(() => null);
                    if (check?.ok) {
                        const result = jsonRecord(await check.json().catch(() => null));
                        if (typeof result.instance === 'string' && result.instance !== instance) {
                            if (dialog.open && !controller.signal.aborted)
                                location.reload();
                            return;
                        }
                    }
                    else if (check?.status === 401 || check?.status === 403)
                        signedOut = true;
                }
                if (signedOut) {
                    detail.textContent = t.reconnect;
                    cancel.disabled = false;
                    return;
                }
                throw new Error('The original DSH process did not recover');
            })().catch(() => {
                if (!dialog.open)
                    return;
                detail.textContent = t.failed;
                cancel.disabled = false;
            });
        }, { once: true });
        dialog.showModal();
        cancel.focus();
    };
    const reconcile = () => {
        const triggers = [...document.querySelectorAll(triggerSelector)]
            .filter(button => button.getClientRects().length > 0);
        if (!available || triggers.length !== 1) {
            disposeRow();
            return;
        }
        const trigger = triggers[0];
        const candidates = [...document.querySelectorAll('[role="menu"][data-anchor-side="top"]')]
            .filter(menu => menu.getClientRects().length > 0 &&
            nativeRows(menu).length === 3);
        if (candidates.length !== 1) {
            disposeRow();
            return;
        }
        const menu = candidates[0];
        if (row?.closest('[role="menu"]') === menu)
            return;
        disposeRow();
        const rows = nativeRows(menu);
        const first = rows[0];
        const last = rows.at(-1);
        if (!first || !last)
            return;
        row = first.cloneNode(true);
        row.removeAttribute('id');
        row.removeAttribute('aria-labelledby');
        row.removeAttribute('aria-describedby');
        row.removeAttribute('data-active');
        row.removeAttribute('data-dsh-automatic-focus');
        row.removeAttribute('aria-keyshortcuts');
        row.setAttribute(marker, '');
        row.setAttribute('aria-label', strings().restart);
        row.tabIndex = -1;
        const icon = row.querySelector('svg');
        const label = [...row.querySelectorAll('span')].find(element => !element.children.length && element.textContent === first.textContent?.trim())
            ?? [...row.querySelectorAll('span')].find(element => !element.children.length && element.textContent?.trim());
        if (!icon || !label) {
            row = null;
            return;
        }
        icon.replaceWith(restartIcon());
        label.textContent = strings().restart;
        if (label.parentElement) {
            for (const sibling of [...label.parentElement.children]) {
                if (sibling !== label && !sibling.contains(row.querySelector('svg')))
                    sibling.remove();
            }
        }
        const activate = (event) => {
            if (!event.isTrusted)
                return;
            event.preventDefault();
            event.stopPropagation();
            trigger.click();
            requestAnimationFrame(() => makeDialog(trigger));
        };
        row.addEventListener('click', activate);
        row.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ')
                activate(event);
        });
        const nativeWrapper = last.parentElement;
        if (nativeWrapper && nativeWrapper !== menu && nativeWrapper.childElementCount === 1) {
            const wrapper = nativeWrapper.cloneNode(false);
            wrapper.setAttribute(marker, '');
            wrapper.append(row);
            nativeWrapper.after(wrapper);
        }
        else
            last.after(row);
    };
    const queue = () => {
        if (!frame)
            frame = requestAnimationFrame(() => { frame = 0; reconcile(); });
    };
    const observer = new MutationObserver(records => {
        if (records.some(record => record.type === 'attributes' || [...record.addedNodes, ...record.removedNodes]
            .some(node => node instanceof Element && (node.matches(triggerSelector + ', [role="menu"]') || node.querySelector(triggerSelector + ', [role="menu"]')))))
            queue();
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-expanded', 'lang'] });
    void fetch(webEndpoint(endpoint), { cache: 'no-store', credentials: 'same-origin', signal: controller.signal })
        .then(response => response.ok ? response.json() : null)
        .then(value => { const status = jsonRecord(value); available = status.supported === true; isDesktop = status.desktop === true; queue(); }).catch(() => { });
    return () => {
        controller.abort();
        observer.disconnect();
        if (frame)
            cancelAnimationFrame(frame);
        disposeRow();
        currentDialog?.remove();
        style.remove();
    };
}
const loader = window.__ModuleLoader__;
loader?.load({ id: 'dsh-universal-restart', factory() {
        return { apply(ctx) { ctx.effect(mount, 'dsh-universal-restart'); } };
    } });
})();
