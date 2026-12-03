// The worker never caches messages, cookies, pairing responses or logs.
const scope = globalThis as unknown as {
  registration: { scope: string; showNotification(title: string, options: NotificationOptions): Promise<void> }
  clients: { openWindow(url: string): Promise<unknown> }
  addEventListener(name: string, listener: (event: { waitUntil(promise: Promise<unknown>): void; notification?: Notification }) => void): void
}
scope.addEventListener('push', event => {
  event.waitUntil(scope.registration.showNotification('DSH', { body: 'DSH 任务已完成。', tag: 'dsh-session' }))
})
scope.addEventListener('notificationclick', event => {
  event.notification?.close()
  event.waitUntil(scope.clients.openWindow(scope.registration.scope))
})
