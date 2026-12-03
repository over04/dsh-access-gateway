import { randomUUID } from 'node:crypto';
import { canSignal, scheduleGracefulExit, stageWebRestart, webMode } from './relaunch.js';
import { localAuthority, sameOriginPost } from './security.js';
function desktopActions(ctx) {
    const service = ctx.get?.('desktopActions');
    if (typeof service !== 'object' || service === null || !('requestRestart' in service) ||
        typeof service.requestRestart !== 'function')
        return null;
    return service;
}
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
            const desktop = desktopActions(ctx);
            // Never run a standalone CLI relaunch inside the Electron executable.
            const web = webMode(process.env, !process.versions.electron && canSignal());
            const supported = desktop !== null || web !== null;
            if (req.method === 'GET') {
                answer(200, { instance, supported });
                return;
            }
            if (req.method !== 'POST') {
                answer(405, { error: 'method' });
                return;
            }
            if (!sameOriginPost(req)) {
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
                    answer(202, { instance });
                    setTimeout(() => {
                        void Promise.resolve().then(() => desktop.requestRestart()).catch(() => {
                            busy = false;
                            ctx.logger.error('DSH restart failed: desktop did not accept the restart request');
                        });
                    }, 250);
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
