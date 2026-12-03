import { join, isAbsolute } from 'node:path';
import { data } from './web/protocol.js';
import { installPushObserver } from './gateway/push.js';
import { makeListenerOwner } from './gateway/listener-owner.js';
import { installOwnerSettings } from './gateway/owners.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { canSignal, scheduleGracefulExit, stageWebRestart, webMode } from './relaunch.js';
import { localAuthority, sameOriginPost, desktopTransport } from './security.js';
import { fromPairedListener, restartEndpoint } from './gateway/management-transport.js';
import { looksLikeDesktopHost, ownDesktop } from './desktop-processes.js';
import { stageDesktopRestart } from './desktop-relaunch.js';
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
export const name = 'dsh-access-gateway';
export const inject = ['webServer'];
export function apply(ctx) {
    let busy = false;
    const instance = randomUUID();
    const desktopSurface = looksLikeDesktopHost();
    const profileDir = data(ctx.get?.('profileContext')).dir;
    const stored = typeof profileDir === 'string' && isAbsolute(profileDir) ? join(profileDir, 'dsh-access-gateway') : undefined;
    const listener = stored ? makeListenerOwner(stored, desktopSurface, ownDesktop, () => ctx.webServer.port) : undefined;
    if (stored)
        installPushObserver(ctx, stored);
    if (listener)
        ctx.effect(() => listener.startup(ctx), 'sharing listener startup');
    const paired = (req) => fromPairedListener(req, listener?.token());
    installOwnerSettings(ctx, desktopSurface ? 'desktop' : 'web', (req, peer) => ownerAccess(ctx, req, peer, true), req => paired(req) ? req.headers['x-dsh-restart-confirm'] === '1'
        : desktopSurface ? desktopTransport(req) && req.headers['x-dsh-restart-confirm'] === '1'
            : sameOriginPost(req), listener?.apply);
    const tickets = new Map();
    const restartPath = restartEndpoint;
    ctx.effect(() => ctx.webServer.register({
        kind: 'exact', path: restartPath, auth: 'required',
        async handler(req, res, peer) {
            const answer = (status, data) => {
                res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
                res.end(JSON.stringify(data));
            };
            const pairedRequest = paired(req);
            if (!pairedRequest && !localAuthority(req)) {
                answer(403, { error: 'local-only' });
                return;
            }
            if (!ownerAccess(ctx, req, peer, false)) {
                answer(403, { error: 'authentication' });
                return;
            }
            const desktop = ownDesktop();
            const web = webMode(process.env, !looksLikeDesktopHost() && canSignal());
            const supported = desktop !== null || web !== null;
            if (req.method === 'GET') {
                let ticket;
                if (desktop && (pairedRequest || desktopTransport(req)) && req.headers['x-dsh-restart-intent'] === '1') {
                    const now = Date.now();
                    for (const [key, expiry] of tickets)
                        if (expiry <= now)
                            tickets.delete(key);
                    if (tickets.size < 32) {
                        ticket = randomBytes(32).toString('base64url');
                        tickets.set(ticket, now + 15_000);
                    }
                }
                answer(200, { instance, supported, desktop: desktop !== null, ticket });
                return;
            }
            if (req.method !== 'POST') {
                answer(405, { error: 'method' });
                return;
            }
            if (desktop) {
                const ticket = req.headers['x-dsh-restart-ticket'];
                const expiry = typeof ticket === 'string' ? tickets.get(ticket) : undefined;
                if ((!pairedRequest && !desktopTransport(req)) || req.headers['x-dsh-restart-confirm'] !== '1' ||
                    typeof ticket !== 'string' || expiry === undefined || expiry <= Date.now()) {
                    answer(403, { error: 'desktop-confirmation' });
                    return;
                }
                tickets.delete(ticket);
            }
            else if (pairedRequest ? req.headers['x-dsh-restart-confirm'] !== '1' : !sameOriginPost(req)) {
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
            let trace;
            try {
                trace = await listener?.markRestart(web === 'supervised');
                if (desktop) {
                    const force = await stageDesktopRestart(desktop, trace);
                    // Send the confirmation response first, then command the detached helper.
                    res.once('finish', () => setTimeout(force, 100));
                    answer(202, { instance, progress: pairedRequest && !!trace });
                    return;
                }
                if (web === null)
                    throw new Error('Web restart is unavailable');
                await stageWebRestart(web, trace);
                answer(202, { instance, progress: pairedRequest && !!trace });
                scheduleGracefulExit();
            }
            catch {
                await listener?.cancelRestart(trace).catch(() => { });
                busy = false;
                answer(503, { error: 'launch-failed' });
            }
        },
    }), name);
}
