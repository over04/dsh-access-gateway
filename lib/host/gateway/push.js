import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import webpush from 'web-push';
import { data } from '../web/protocol.js';
import { DeviceBindings } from './bindings.js';
import { SettingsStore } from './settings.js';
const serviceHosts = new Set(['web.push.apple.com', 'fcm.googleapis.com', 'updates.push.services.mozilla.com']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parsePush(value) {
    const row = data(value), keys = data(row.keys);
    if (typeof row.endpoint !== 'string' || row.endpoint.length > 1500 ||
        typeof keys.auth !== 'string' || !/^[a-z0-9_-]{22}$/i.test(keys.auth) ||
        typeof keys.p256dh !== 'string' || !/^[a-z0-9_-]{87}$/i.test(keys.p256dh) ||
        Buffer.from(keys.p256dh, 'base64url')[0] !== 4)
        return;
    try {
        const url = new URL(row.endpoint);
        // Only the named Web Push providers. Never accept arbitrary subscriptions
        // as HTTP destinations, even from a paired client.
        if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
            !serviceHosts.has(url.hostname) || url.pathname === '/')
            return;
        return { endpoint: url.href, keys: { auth: keys.auth, p256dh: keys.p256dh } };
    }
    catch {
        return;
    }
}
async function load(file) {
    try {
        return JSON.parse(await readFile(file, 'utf8'));
    }
    catch (e) {
        if (e.code !== 'ENOENT')
            throw e;
    }
}
export class DevicePush {
    directory;
    subscriptions;
    constructor(directory) {
        this.directory = directory;
        this.subscriptions = join(directory, 'push-subscriptions');
    }
    async #vapid() {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        const file = join(this.directory, 'push-key.json');
        const known = await load(file);
        if (known)
            return known;
        const keys = webpush.generateVAPIDKeys();
        try {
            await writeFile(file, JSON.stringify(keys), { mode: 0o600, flag: 'wx' });
            return keys;
        }
        catch (error) {
            if (error.code !== 'EEXIST')
                throw error;
            for (let i = 0; i < 3; i++) {
                const saved = await load(file).catch(() => undefined);
                if (saved)
                    return saved;
                await new Promise(resolve => setTimeout(resolve, 30));
            }
            throw new Error('push-key-unavailable');
        }
    }
    async publicKey() { return (await this.#vapid()).publicKey; }
    async subscribe(id, input) {
        const value = parsePush(input);
        if (!uuid.test(id) || !value)
            return false;
        await mkdir(this.subscriptions, { recursive: true, mode: 0o700 });
        const temp = join(this.subscriptions, randomUUID() + '.tmp');
        try {
            await writeFile(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
            await rename(temp, join(this.subscriptions, id + '.json'));
        }
        finally {
            await rm(temp, { force: true });
        }
        return true;
    }
    async unsubscribe(id) {
        if (uuid.test(id))
            await rm(join(this.subscriptions, id + '.json'), { force: true });
    }
    async notify(sessionId) {
        const prefs = await new SettingsStore(join(this.directory, 'settings.json')).load();
        if (!prefs.preferences.sharing)
            return;
        const active = (await new DeviceBindings(this.directory).list()).filter(device => device.session.id === sessionId);
        const subscriptions = await Promise.all(active.map(async (device) => ({ id: device.id, target: parsePush(await load(join(this.subscriptions, device.id + '.json'))) })));
        if (!subscriptions.some(v => v.target))
            return;
        const keys = await this.#vapid();
        await Promise.all(subscriptions.map(async (row) => {
            if (!row.target)
                return;
            try {
                // Generic lock-screen notification only: do not push message text,
                // DSH tokens, workspace paths, or even the session ID.
                await webpush.sendNotification(row.target, JSON.stringify({ kind: 'session-updated' }), { vapidDetails: { subject: 'https://github.com/over04/dsh-access-gateway', ...keys }, urgency: 'normal', TTL: 120, timeout: 7000 });
            }
            catch (error) {
                const status = data(error).statusCode;
                if (status === 404 || status === 410)
                    await this.unsubscribe(row.id);
            }
        }));
    }
}
export function installPushObserver(ctx, directory) {
    const push = new DevicePush(directory);
    const last = new Map();
    ctx.on?.('session/event', (session, event) => {
        const id = data(session).id;
        if (data(event).type !== 'turn/end' || typeof id !== 'string' || Date.now() - (last.get(id) ?? 0) < 1200)
            return;
        if (last.size > 500)
            last.clear();
        last.set(id, Date.now());
        void push.notify(id).catch(() => { });
    });
}
