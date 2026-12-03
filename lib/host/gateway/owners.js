import { isAbsolute, join } from 'node:path';
import { ownerSettingsPath } from '../../shared/gateway-config.js';
import { DeviceBindings, validSessionId } from './bindings.js';
import { mobilePrefix } from './mobile-page.js';
import { data } from '../web/protocol.js';
import { SettingsConflict, SettingsStore, UnusableSettings, permitsHost } from './settings.js';
export async function readBody(req, limit = 12 * 1024) {
    if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json')
        throw new UnusableSettings('content-type');
    let total = 0;
    const chunks = [];
    // On an oversized request, allow the HTTP server to send a rejection rather
    // than throwing from the stream iterator and destroying the socket first.
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += bytes.length;
        if (total > limit) {
            req.resume();
            throw new UnusableSettings('too-large');
        }
        chunks.push(bytes);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }
    catch {
        throw new UnusableSettings('invalid-json');
    }
}
export function json(res, status, content) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(content));
}
export function installOwnerSettings(ctx, platform, canRead, canWrite, apply) {
    const profile = data(ctx.get?.('profileContext'));
    if (typeof profile.dir !== 'string' || !isAbsolute(profile.dir))
        return;
    const directory = join(profile.dir, 'dsh-access-gateway');
    const store = new SettingsStore(join(directory, 'settings.json'));
    const devices = new DeviceBindings(directory);
    async function sessions() {
        const api = data(ctx.get?.('sessionController'));
        if (typeof api.list !== 'function')
            return [];
        const result = data(await api.list({}, AbortSignal.timeout(5000)));
        if (!Array.isArray(result.items))
            return [];
        return result.items.map(data).filter(row => validSessionId(row.sessionId) && !row.parentSessionId).slice(0, 100)
            .map(row => {
            const titleHint = data(data(row.projections).sessionTitle);
            const id = String(row.sessionId);
            return { id, title: typeof titleHint.title === 'string' && titleHint.title.trim() ? titleHint.title : id };
        });
    }
    ctx.effect(() => ctx.webServer.register({
        kind: 'exact', path: ownerSettingsPath, auth: 'required',
        async handler(req, res, peer) {
            if (!canRead(req, peer)) {
                json(res, 403, { error: 'owner-required' });
                return;
            }
            if (req.method !== 'GET' && req.method !== 'POST') {
                json(res, 405, { error: 'method' });
                return;
            }
            if (req.method === 'POST' && !canWrite(req)) {
                json(res, 403, { error: 'origin' });
                return;
            }
            try {
                const payload = req.method === 'POST' ? data(await readBody(req)) : {};
                if (payload.action === 'invite') {
                    const { preferences } = await store.load();
                    const selected = (await sessions()).find(row => row.id === payload.sessionId);
                    if (!selected || typeof payload.publicUrl !== 'string')
                        throw new UnusableSettings('invalid-invitation-request');
                    const entry = new URL(payload.publicUrl);
                    if (!permitsHost(entry.host, preferences) || entry.username || entry.password || entry.search || entry.hash ||
                        entry.protocol !== 'https:' && !(entry.protocol === 'http:' &&
                            (entry.hostname === 'localhost' || entry.hostname === '127.0.0.1' || entry.hostname === '[::1]'))) {
                        throw new UnusableSettings('invalid-share-address');
                    }
                    const invitation = await devices.issue(selected);
                    entry.pathname = entry.pathname.replace(/\/$/, '') + mobilePrefix;
                    entry.hash = new URLSearchParams({ invite: invitation.invitation }).toString();
                    json(res, 200, { url: entry.href, expiresAt: invitation.expiresAt });
                    return;
                }
                if (payload.action === 'revoke') {
                    if (typeof payload.deviceId !== 'string')
                        throw new UnusableSettings('invalid-device');
                    await devices.revoke(payload.deviceId);
                    json(res, 200, { devices: await devices.list() });
                    return;
                }
                const saved = req.method === 'GET' ? await store.load() : await (async () => {
                    if (typeof payload.revision !== 'number' || !Number.isSafeInteger(payload.revision))
                        throw new UnusableSettings('revision');
                    const saved = await store.save(payload.revision, payload.preferences);
                    await apply?.(saved.preferences);
                    return saved;
                })();
                const body = { platform, webPort: platform === 'web' ? Number(process.env.DSH_RESTART_PUBLIC_PORT) || ctx.webServer.port || null : null, ...saved };
                json(res, 200, { ...body, sessions: saved.preferences.sharing ? await sessions().catch(() => []) : [],
                    devices: saved.preferences.sharing ? await devices.list() : [] });
            }
            catch (error) {
                if (error instanceof SettingsConflict)
                    json(res, 409, { error: error.message });
                else if (error instanceof UnusableSettings)
                    json(res, 400, { error: error.message });
                else
                    json(res, 500, { error: 'settings-unavailable' });
            }
        },
    }), 'gateway owner settings');
}
