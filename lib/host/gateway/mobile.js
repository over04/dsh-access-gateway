import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { data } from '../web/protocol.js';
import { DeviceBindings } from './bindings.js';
import { DevicePush } from './push.js';
import { mobileManifest, mobilePage, mobilePrefix } from './mobile-page.js';
import { json, readBody, readBodyText } from './owners.js';
import { canonicalAuthority, permitsHost, SettingsStore, UnusableSettings } from './settings.js';
const cookieName = 'dsh_gateway_native', legacyName = 'dsh_gateway_device';
function cookie(req, name) {
    return req.headers.cookie?.split(';').map(x => x.trim()).find(x => x.startsWith(name + '='))?.slice(name.length + 1);
}
function readOrigin(raw, hostname) {
    if (typeof raw !== 'string')
        return;
    const url = URL.parse(raw);
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.origin !== raw ||
        canonicalAuthority(url.host)?.hostname !== hostname)
        return;
    return url;
}
function setDeviceCookie(res, token, secure) {
    res.setHeader('Set-Cookie', `${cookieName}=${token}; HttpOnly; SameSite=Strict; Max-Age=34560000; Path=/${secure ? '; Secure' : ''}`);
}
function renderPairing(res, status, invalidCode = false) {
    const nonce = randomBytes(24).toString('base64url');
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Referrer-Policy': 'same-origin', 'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}' 'self'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'` });
    res.end(mobilePage(nonce, invalidCode));
}
export function mobileHandler(directory) {
    const store = new SettingsStore(join(directory, 'sharing.json'));
    const devices = new DeviceBindings(directory);
    const push = new DevicePush(directory);
    let reading;
    async function allowed(req, preferences) {
        if (!preferences) {
            reading ??= store.load().finally(() => { reading = undefined; });
            preferences = (await reading).preferences;
        }
        return permitsHost(req.headers.host, preferences);
    }
    function browserOrigin(req) {
        const host = canonicalAuthority(req.headers.host ?? '');
        if (!host)
            return;
        return readOrigin(req.headers['x-dsh-gateway-origin'], host.hostname)
            ?? readOrigin(req.headers.origin, host.hostname)
            ?? URL.parse((req.headers['x-forwarded-proto'] === 'https' ? 'https://' : 'http://') + host.authority) ?? undefined;
    }
    function samePage(req) {
        const site = req.headers['sec-fetch-site'];
        if (site !== undefined && site !== 'same-origin' && site !== 'none')
            return false;
        return req.headers.origin === undefined || readOrigin(req.headers.origin, canonicalAuthority(req.headers.host ?? '')?.hostname ?? '') !== undefined;
    }
    async function authorize(req, legacy = false) {
        const host = canonicalAuthority(req.headers.host ?? '');
        const token = cookie(req, cookieName) ?? (legacy ? cookie(req, legacyName) : undefined);
        if (!token || !host)
            return;
        const device = await devices.admitHost(token, host.hostname);
        if (device)
            return { ...device, token };
    }
    async function handle(req, res) {
        try {
            if (!await allowed(req)) {
                json(res, 403, { error: 'address-not-allowed' });
                return;
            }
            const path = (req.url ?? '').split('?')[0].slice(mobilePrefix.length);
            if (req.method === 'GET') {
                if (path === '') {
                    const paired = await authorize(req, true);
                    if (paired) {
                        setDeviceCookie(res, paired.token, paired.secure);
                        res.writeHead(303, { Location: '/', 'Cache-Control': 'no-store' });
                        res.end();
                        return;
                    }
                    renderPairing(res, 200);
                    return;
                }
                const isInstallAsset = path === 'manifest.webmanifest' || ['worker.js', 'icon-192.png', 'icon-512.png'].includes(path);
                if (isInstallAsset && !await authorize(req)) {
                    json(res, 401, { error: 'pairing-required' });
                    return;
                }
                if (path === 'manifest.webmanifest') {
                    json(res, 200, mobileManifest);
                    return;
                }
                if (path === 'app.js' || isInstallAsset) {
                    const bytes = await readFile(new URL('../../mobile/' + path, import.meta.url));
                    res.writeHead(200, { 'Content-Type': path.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'image/png', 'Cache-Control': 'no-cache',
                        ...(path === 'worker.js' ? { 'Service-Worker-Allowed': '/' } : {}) });
                    res.end(bytes);
                    return;
                }
            }
            if (req.method === 'POST' && !samePage(req)) {
                json(res, 403, { error: 'invalid-pairing-request' });
                return;
            }
            if (req.method === 'POST' && path === 'pair') {
                const origin = browserOrigin(req);
                const isForm = req.headers['content-type']?.split(';')[0]?.trim() === 'application/x-www-form-urlencoded';
                const form = isForm ? new URLSearchParams(await readBodyText(req)) : undefined;
                const input = form ? { invitation: form.get('invite'), name: form.get('name') } : data(await readBody(req));
                const pair = origin && typeof input.invitation === 'string' && typeof input.name === 'string'
                    ? await devices.redeem(input.invitation.trim(), input.name, origin.origin) : undefined;
                if (!pair || !origin) {
                    if (isForm)
                        renderPairing(res, 403, true);
                    else
                        json(res, 403, { error: 'invalid-invitation' });
                    return;
                }
                setDeviceCookie(res, pair.token, origin.protocol === 'https:');
                if (isForm) {
                    res.writeHead(303, { Location: '/', 'Cache-Control': 'no-store' });
                    res.end();
                    return;
                }
                json(res, 200, { paired: true });
                return;
            }
            const paired = await authorize(req);
            if (!paired) {
                json(res, 401, { error: 'pairing-required' });
                return;
            }
            if (req.method === 'GET' && path === 'context') {
                setDeviceCookie(res, paired.token, paired.secure);
                json(res, 200, { gateway: true });
                return;
            }
            if (req.method === 'GET' && path === 'push-key' && paired.secure) {
                json(res, 200, { key: await push.publicKey() });
                return;
            }
            if (req.method === 'POST' && path === 'push') {
                if (!paired.secure || !await push.subscribe(paired.id, await readBody(req))) {
                    json(res, 400, { error: 'invalid-subscription' });
                    return;
                }
                json(res, 200, { enabled: true });
                return;
            }
            if (req.method === 'POST' && path === 'push-off') {
                await readBody(req);
                await push.unsubscribe(paired.id);
                json(res, 200, { enabled: false });
                return;
            }
            json(res, 404, { error: 'not-found' });
        }
        catch (error) {
            if (!res.headersSent)
                json(res, error instanceof UnusableSettings ? 400 : 503, { error: 'unavailable' });
            else
                res.destroy();
        }
    }
    return { allowed, authorize, samePage, handle, match: (path) => path.startsWith(mobilePrefix) };
}
