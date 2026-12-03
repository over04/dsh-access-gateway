const base = '/dsh-gateway/';
function request(route, body) {
    const headers = { 'X-DSH-Gateway-Origin': location.origin };
    return fetch(base + route, body === undefined ? { headers, cache: 'no-store' }
        : { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
export async function isPairedGateway() {
    const res = await request('context');
    return res.ok && !!(await res.json()).gateway;
}
export function installGatewayManifest() {
    let disposed = false;
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.crossOrigin = 'use-credentials';
    link.href = base + 'manifest.webmanifest';
    void isPairedGateway().then(active => { if (active && !disposed)
        document.head.append(link); }).catch(() => { });
    return () => { disposed = true; link.remove(); };
}
export function supportsNotification() {
    return location.protocol === 'https:' && isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}
export async function notificationEnabled() {
    if (!supportsNotification())
        return false;
    const registration = await navigator.serviceWorker.getRegistration('/');
    return !!await registration?.pushManager.getSubscription();
}
export async function toggleGatewayNotifications(enabled) {
    if (!supportsNotification())
        throw new Error('notifications-unavailable');
    if (enabled) {
        const reply = await request('push-off', {});
        if (!reply.ok)
            throw new Error('unsubscribe-failed');
        const registration = await navigator.serviceWorker.getRegistration('/');
        await (await registration?.pushManager.getSubscription())?.unsubscribe();
        return;
    }
    const permission = await Notification.requestPermission();
    if (permission !== 'granted')
        throw new Error('notification-permission');
    await navigator.serviceWorker.register(base + 'worker.js', { scope: '/' });
    const registration = await navigator.serviceWorker.ready;
    const reply = await request('push-key');
    if (!reply.ok)
        throw new Error('push-key');
    const { key } = await reply.json();
    const raw = key.replace(/-/g, '+').replace(/_/g, '/');
    const keyBytes = Uint8Array.from(atob(raw + '='.repeat((4 - raw.length % 4) % 4)), c => c.charCodeAt(0));
    const sub = await registration.pushManager.getSubscription() ??
        await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes });
    if (!(await request('push', sub.toJSON())).ok) {
        await sub.unsubscribe().catch(() => { });
        throw new Error('subscription-failed');
    }
}
