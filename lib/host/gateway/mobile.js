import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { data } from '../web/protocol.js';
import { DeviceBindings } from './bindings.js';
import { DevicePush } from './push.js';
import { mobileManifest, mobilePage, mobilePrefix } from './mobile-page.js';
import { json, readBody } from './owners.js';
import { canonicalAuthority, permitsHost, SettingsStore, UnusableSettings } from './settings.js';
const cookie = 'dsh_gateway_device';
function readCookie(header) {
    return header?.split(';').map(v => v.trim()).find(v => v.startsWith(cookie + '='))?.slice(cookie.length + 1);
}
function readBrowserOrigin(value, expectedHost) {
    if (typeof value !== 'string')
        return;
    try {
        const url = new URL(value);
        if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password &&
            url.pathname === '/' && !url.search && !url.hash &&
            canonicalAuthority(url.host)?.hostname === expectedHost)
            return url;
    }
    catch {
        return;
    }
}
function externalPath(raw) {
    return typeof raw === 'string' && raw.startsWith('/') && raw.endsWith(mobilePrefix) && raw.length < 300 &&
        !raw.includes('//') && raw.split('/').every(x => /^[a-z0-9_.~-]*$/i.test(x) && x !== '.' && x !== '..') ? raw : mobilePrefix;
}
// Browser storage can time out independently of the durable device grant.
const cookieMaxAge = 400 * 24 * 60 * 60;
function setDeviceCookie(res, req, token, secure) {
    res.setHeader('Set-Cookie', `${cookie}=${token}; HttpOnly; SameSite=Strict; Max-Age=${cookieMaxAge}; Path=${externalPath(req.headers['x-dsh-gateway-path'])}${secure ? '; Secure' : ''}`);
}
export function mobileHandler(directory, relay) {
    const store = new SettingsStore(join(directory, 'sharing.json'));
    const devices = new DeviceBindings(directory);
    const push = new DevicePush(directory);
    let nextReset = Date.now() + 60_000, pairAttempts = 0;
    const sends = new Map();
    const match = (raw) => raw.split('?')[0]?.startsWith(mobilePrefix) === true;
    const handles = async (req, res) => {
        const path = (req.url ?? '').split('?')[0].slice(mobilePrefix.length);
        const { preferences } = await store.load();
        const name = canonicalAuthority(req.headers.host ?? '')?.hostname;
        if (!preferences.sharing || !name || !permitsHost(req.headers.host, preferences)) {
            json(res, 403, { error: 'address-not-allowed' });
            return;
        }
        if (req.method === 'GET') {
            if (path === '') {
                const nonce = randomBytes(24).toString('base64url');
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
                    'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
                    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}' 'self'; style-src 'nonce-${nonce}'; manifest-src 'self'; worker-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'` });
                res.end(mobilePage(nonce));
                return;
            }
            if (path === 'manifest.webmanifest') {
                res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-store' });
                res.end(JSON.stringify(mobileManifest));
                return;
            }
            if (['app.js', 'worker.js', 'icon-192.png', 'icon-512.png'].includes(path)) {
                const contents = await readFile(new URL('../../mobile/' + path, import.meta.url));
                res.writeHead(200, { 'Content-Type': path.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'image/png',
                    'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
                res.end(contents);
                return;
            }
        }
        const site = req.headers['sec-fetch-site'];
        const declared = req.headers['x-dsh-gateway-origin'];
        const supplied = readBrowserOrigin(declared, name);
        const fromOriginHeader = readBrowserOrigin(req.headers.origin, name);
        const fallbackScheme = req.headers['x-forwarded-proto'] === 'https' ? 'https://' : 'http://';
        const origin = supplied ?? fromOriginHeader ?? new URL(fallbackScheme + req.headers.host);
        if (req.method === 'POST') {
            // Prevent cross-site form submissions without coupling the browser port
            // or protocol to the reverse proxy's upstream connection.
            const contentType = req.headers['content-type']?.split(';')[0]?.trim();
            if (contentType !== 'application/json' ||
                (site !== undefined && site !== 'same-origin') ||
                (req.headers.origin !== undefined && !fromOriginHeader && !supplied)) {
                json(res, 403, { error: 'invalid-pairing-request' });
                return;
            }
        }
        if (req.method === 'POST' && path === 'pair') {
            if (Date.now() > nextReset) {
                nextReset = Date.now() + 60_000;
                pairAttempts = 0;
            }
            if (++pairAttempts > 40) {
                json(res, 429, { error: 'try-later' });
                return;
            }
            const input = data(await readBody(req));
            const pair = typeof input.invitation === 'string' && typeof input.name === 'string'
                ? await devices.redeem(input.invitation, input.name, origin.origin) : undefined;
            if (!pair) {
                json(res, 403, { error: 'invalid-invitation' });
                return;
            }
            setDeviceCookie(res, req, pair.token, origin.protocol === 'https:');
            json(res, 200, { session: pair.device.session });
            return;
        }
        const secret = readCookie(req.headers.cookie);
        const requestOrigin = origin.origin;
        const device = await devices.admit(secret, requestOrigin);
        if (!device || !secret) {
            json(res, 401, { error: 'pairing-required' });
            return;
        }
        if (req.method === 'GET' && path === 'sessions') {
            if (relay.phase().phase !== 'ready') {
                json(res, 503, { error: 'dsh-offline' });
                return;
            }
            json(res, 200, data(await relay.call({ kind: 'sessions' })));
            return;
        }
        if (req.method === 'POST' && path === 'session') {
            const input = data(await readBody(req));
            if (relay.phase().phase !== 'ready') {
                json(res, 503, { error: 'dsh-offline' });
                return;
            }
            const { sessions } = data(await relay.call({ kind: 'sessions' }));
            const chosen = Array.isArray(sessions) ? sessions.find(row => row.id === input.id) : undefined;
            if (!chosen) {
                json(res, 400, { error: 'invalid-session' });
                return;
            }
            await devices.bind(secret, requestOrigin, chosen);
            json(res, 200, { session: chosen });
            return;
        }
        if (req.method === 'GET' && path === 'push-key') {
            json(res, 200, { key: await push.publicKey() });
            return;
        }
        if (req.method === 'POST' && path === 'push') {
            if (origin.protocol !== 'https:' || !await push.subscribe(device.id, await readBody(req))) {
                json(res, 400, { error: 'invalid-subscription' });
                return;
            }
            json(res, 200, { enabled: true });
            return;
        }
        if (req.method === 'POST' && path === 'push-off') {
            await push.unsubscribe(device.id);
            json(res, 200, { enabled: false });
            return;
        }
        if (req.method === 'GET' && path === 'state') {
            if (req.headers['x-dsh-gateway-renew'] === '1') {
                setDeviceCookie(res, req, secret, requestOrigin.startsWith('https:'));
            }
            const current = relay.phase();
            if (current.phase !== 'ready') {
                json(res, 200, { session: device.session, ...current });
                return;
            }
            if (!device.session) {
                json(res, 200, { session: null, ...current });
                return;
            }
            const recent = data(await relay.call({ kind: 'state', sessionId: device.session.id }).catch(() => ({ offline: true })));
            json(res, 200, { session: device.session, phase: recent.offline ? 'offline' : 'ready', latest: recent.latest });
            return;
        }
        if (req.method === 'POST' && path === 'message') {
            if (!device.session) {
                json(res, 409, { error: 'select-session' });
                return;
            }
            if (relay.phase().phase !== 'ready') {
                json(res, 503, { error: 'dsh-offline' });
                return;
            }
            if (!allowSend(device)) {
                json(res, 429, { error: 'try-later' });
                return;
            }
            const input = data(await readBody(req, 25 * 1024));
            if (typeof input.text !== 'string' || input.text.length > 4000 || !input.text.trim() ||
                typeof input.id !== 'string' || !/^[a-z0-9-]{8,64}$/i.test(input.id))
                throw new UnusableSettings('invalid-message');
            const result = data(await relay.call({ kind: 'message', sessionId: device.session.id, text: input.text, id: input.id }));
            if (result.accepted !== true) {
                json(res, 503, { error: 'message-not-confirmed' });
                return;
            }
            json(res, 200, { accepted: true });
            return;
        }
        json(res, 404, { error: 'not-found' });
    };
    function allowSend(device) {
        const now = Date.now();
        for (const [id, value] of sends)
            if (now > value.reset)
                sends.delete(id);
        const row = sends.get(device.id) ?? { count: 0, reset: now + 60_000 };
        row.count++;
        sends.set(device.id, row);
        return row.count <= 40;
    }
    return {
        match,
        handle(req, res) {
            const addr = canonicalAuthority(req.headers.host ?? '');
            if (!addr) {
                json(res, 400, { error: 'invalid-address' });
                return;
            }
            void handles(req, res).catch(error => {
                if (!res.headersSent)
                    json(res, error instanceof UnusableSettings ? 400 : 503, { error: 'unavailable' });
                else
                    res.destroy();
            });
        },
    };
}
