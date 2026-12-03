import { randomBytes, randomUUID } from 'node:crypto';
import { canSignal, scheduleGracefulExit, stageWebRestart, webMode } from './relaunch.js';
import { localAuthority, sameOriginPost, desktopTransport } from './security.js';
import { looksLikeDesktopHost, ownDesktop } from './desktop-processes.js';
import { stageDesktopRestart } from './desktop-relaunch.js';
function ownerAccess(ctx, request, peer) {
    if (peer !== undefined) {
        if (typeof peer !== 'object' || peer === null || !('principal' in peer))
            return false;
        const principal = peer.principal;
        return typeof principal === 'object' && principal !== null && 'kind' in principal && principal.kind === 'owner';
    }
    // DSH 0.2.2 routes don't attach a peer. Use the same admission
    // method as the upstream open-in-app route on that version.
    const connection = ctx.get?.('connection');
    if (typeof connection !== 'object' || connection === null || !('requestRejection' in connection) ||
        typeof connection.requestRejection !== 'function')
        return false;
    return connection.requestRejection(request) === undefined;
}
export const name = 'dsh-universal-restart';
export const inject = ['webServer'];
export function apply(ctx) {
    let busy = false;
    const instance = randomUUID();
    const tickets = new Map();
    const restartPath = '/api/dsh-universal-restart';
    ctx.effect(() => ctx.webServer.register({
        kind: 'exact', path: restartPath, auth: 'required',
        async handler(req, res, peer) {
            const answer = (status, data) => {
                res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
                res.end(JSON.stringify(data));
            };
            if (!localAuthority(req)) {
                answer(403, { error: 'local-only' });
                return;
            }
            if (!ownerAccess(ctx, req, peer)) {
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
                if (!desktopTransport(req) || req.headers['x-dsh-restart-confirm'] !== '1' ||
                    typeof ticket !== 'string' || expiry === undefined || expiry <= Date.now()) {
                    answer(403, { error: 'desktop-confirmation' });
                    return;
                }
                tickets.delete(ticket);
            }
            else if (!sameOriginPost(req)) {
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
