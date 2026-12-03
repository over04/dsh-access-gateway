import { randomBytes, randomUUID } from 'node:crypto';
import { canSignal, scheduleGracefulExit, stageWebRestart, webMode } from './relaunch.js';
import { localAuthority, sameOriginPost, sameWebOriginPost, desktopTransport } from './security.js';
import { looksLikeDesktopHost, ownDesktop } from './desktop-processes.js';
import { stageDesktopRestart } from './desktop-relaunch.js';
import { announceManaged, managedToken, offerManagedRestart, startTakeover } from './web/host.js';
import { appearance, cookieName, cookiePath, progressPath, proxyHeader, targetPath } from './web/protocol.js';
function ownerAccess(ctx, request, peer, strictOwner) {
    if (peer === undefined) {
        // Older WebServer route handlers do not supply an admitted peer.
        const connection = ctx.get?.('connection');
        if (typeof connection !== 'object' || connection === null)
            return false;
        if (!strictOwner)
            return 'requestRejection' in connection && typeof connection.requestRejection === 'function' &&
                connection.requestRejection(request) === undefined;
        if (!('admit' in connection) || typeof connection.admit !== 'function')
            return false;
        const admission = connection.admit(request);
        if (typeof admission !== 'object' || admission === null || !('peer' in admission))
            return false;
        peer = admission.peer;
    }
    if (typeof peer !== 'object' || peer === null || !('principal' in peer))
        return false;
    const principal = peer.principal;
    return typeof principal === 'object' && principal !== null && 'kind' in principal && principal.kind === 'owner';
}
export const name = 'dsh-universal-restart';
export const inject = ['webServer'];
export function apply(ctx) {
    let busy = false;
    const instance = randomUUID();
    const internal = managedToken(ctx);
    if (internal)
        ctx.effect(() => announceManaged(ctx), 'managed Web startup');
    else if (!looksLikeDesktopHost())
        ctx.effect(() => startTakeover(ctx), 'Web startup takeover');
    let webGrant;
    const tickets = new Map();
    const restartPath = '/api/dsh-universal-restart';
    ctx.effect(() => ctx.webServer.register({
        kind: 'exact', path: restartPath, auth: 'required',
        async handler(req, res, peer) {
            const answer = (status, data) => {
                res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
                res.end(JSON.stringify(data));
            };
            const proxied = internal !== undefined && req.headers[proxyHeader] === internal;
            if (!proxied && !localAuthority(req)) {
                answer(403, { error: 'local-only' });
                return;
            }
            if (!ownerAccess(ctx, req, peer, proxied)) {
                answer(403, { error: 'authentication' });
                return;
            }
            const desktop = ownDesktop();
            const web = webMode(process.env, !looksLikeDesktopHost() && canSignal());
            const supported = desktop !== null || web !== null;
            if (req.method === 'GET') {
                let ticket;
                if (desktop && desktopTransport(req) && req.headers['x-dsh-restart-intent'] === '1') {
                    const now = Date.now();
                    for (const [key, expiry] of tickets)
                        if (expiry <= now)
                            tickets.delete(key);
                    if (tickets.size < 32) {
                        ticket = randomBytes(32).toString('base64url');
                        tickets.set(ticket, now + 15_000);
                    }
                }
                answer(200, { instance, supported: proxied || supported, desktop: desktop !== null, ticket });
                return;
            }
            if (req.method !== 'POST') {
                answer(405, { error: 'method' });
                return;
            }
            if (desktop) {
                const ticket = req.headers['x-dsh-restart-ticket'];
                const expiry = typeof ticket === 'string' ? tickets.get(ticket) : undefined;
                if (!desktopTransport(req) || req.headers['x-dsh-restart-confirm'] !== '1' ||
                    typeof ticket !== 'string' || expiry === undefined || expiry <= Date.now()) {
                    answer(403, { error: 'desktop-confirmation' });
                    return;
                }
                tickets.delete(ticket);
            }
            else if (proxied) {
                if (!sameWebOriginPost(req)) {
                    answer(403, { error: 'origin' });
                    return;
                }
                const authority = req.headers.host;
                const secure = req.headers.origin.startsWith('https://');
                try {
                    if (!webGrant || webGrant.grant.authority !== authority || Date.now() - webGrant.created > 5000) {
                        const grant = { token: randomBytes(32).toString('hex'), authority, target: targetPath(req.headers['x-dsh-restart-return']),
                            locale: req.headers['x-dsh-restart-lang'] === 'zh' ? 'zh' : 'en',
                            appearance: appearance(req.headers['x-dsh-restart-theme'], req.headers['x-dsh-restart-palette']) };
                        await offerManagedRestart(grant);
                        webGrant = { grant, secure, created: Date.now() };
                    }
                    res.setHeader('Set-Cookie', `${cookieName}=${webGrant.grant.token}; Path=${cookiePath(req.headers['x-dsh-restart-progress-path'])}; Max-Age=3600; HttpOnly; SameSite=Strict${webGrant.secure ? '; Secure' : ''}`);
                    answer(202, { instance, progress: progressPath });
                }
                catch {
                    answer(409, { error: 'restart-unavailable' });
                }
                return;
            }
            else if (internal || !sameOriginPost(req)) {
                answer(403, { error: 'origin' });
                return;
            }
            if (!supported) {
                answer(409, { error: 'unavailable' });
                return;
            }
            if (busy) {
                answer(409, { error: 'busy' });
                return;
            }
            busy = true;
            try {
                if (desktop) {
                    const force = await stageDesktopRestart(desktop);
                    // Send the confirmation response first, then command the detached helper.
                    res.once('finish', () => setTimeout(force, 100));
                    answer(202, { instance });
                    return;
                }
                if (web === null)
                    throw new Error('Web restart is unavailable');
                await stageWebRestart(web);
                answer(202, { instance });
                scheduleGracefulExit();
            }
            catch {
                busy = false;
                answer(503, { error: 'launch-failed' });
            }
        },
    }), name);
}
