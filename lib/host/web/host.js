import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { data, internalTokenEnv } from './protocol.js';
import { onColdBoot } from './startup.js';
import { canSignal, scheduleGracefulExit, webMode } from '../relaunch.js';
const tokenSlot = Symbol.for('dsh-access-gateway.managed-token');
export function managedToken(ctx) {
    if (!process.connected)
        return;
    // Recover the original process token even on a live update from a version
    // that had deleted process.env without caching it for later plugin mounts.
    const launch = data(ctx.get?.('launchEnvironment'));
    const record = typeof launch.getFrom === 'function' ? data(launch.getFrom(internalTokenEnv, ['process'])) : {};
    const cached = Reflect.get(process, tokenSlot);
    const value = record.value ?? cached ?? process.env[internalTokenEnv];
    delete process.env[internalTokenEnv];
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))
        return;
    // Keep the same private channel identity across a plugin remount, without
    // passing it through environment variables to DSH tasks or terminals.
    Reflect.defineProperty(process, tokenSlot, { value, configurable: true });
    return value;
}
export function offerManagedRestart(grant) {
    return new Promise((resolve, reject) => {
        const onMessage = (message) => {
            const result = data(message);
            if (result.token === grant.token && (result.type === 'restart-accepted' || result.type === 'restart-rejected')) {
                cleanup();
                if (result.type === 'restart-accepted')
                    resolve();
                else
                    reject(new Error('Restart unavailable'));
            }
        };
        const cleanup = () => { clearTimeout(timer); process.off('message', onMessage); };
        const timer = setTimeout(() => { cleanup(); reject(new Error('Restart assistant did not answer')); }, 2500);
        process.on('message', onMessage);
        if (!process.send) {
            cleanup();
            reject(new Error('Restart assistant is not connected'));
            return;
        }
        process.send({ type: 'restart', ...grant }, error => { if (error) {
            cleanup();
            reject(error);
        } });
    });
}
function nativeWebEntryToken(ctx) {
    const root = 'http://127.0.0.1/';
    const entries = [];
    const connection = data(ctx.get?.('connection'));
    // DSH RC exposes authenticatedUrl on the connection; alpha exposes the
    // standard Web entry URL event. Neither flow alters host authentication.
    if (typeof connection.authenticatedUrl === 'function')
        entries.push({ url: connection.authenticatedUrl.call(connection, root) });
    else
        ctx.emit?.(ctx.webServer, 'webserver/entry-url', root, entries);
    for (const entry of entries) {
        const href = data(entry).url;
        if (typeof href !== 'string')
            continue;
        try {
            const url = new URL(href);
            const values = url.searchParams.getAll('token');
            if (url.origin === 'http://127.0.0.1' && url.pathname === '/' && values.length === 1 &&
                /^[A-Za-z0-9_-]{32,128}$/.test(values[0] ?? ''))
                return values[0];
        }
        catch { /* Other entry providers need not return an HTTP URL. */ }
    }
}
export function announceManaged(ctx) {
    const onMessage = (message) => {
        if (data(message).type === 'stop')
            scheduleGracefulExit();
    };
    process.on('message', onMessage);
    const announce = async () => {
        const loaded = data(ctx.get?.('loader'));
        if (typeof loaded.await !== 'function')
            throw new Error('DSH startup status is not available');
        await loaded.await.call(loaded);
        if (process.connected && Number.isInteger(ctx.webServer.port)) {
            let localEntryToken;
            try {
                localEntryToken = nativeWebEntryToken(ctx);
            }
            catch { /* Native login remains available. */ }
            process.send?.({ type: 'started', port: ctx.webServer.port, host: ctx.webServer.host, localEntryToken });
        }
    };
    // Do not hold up Cordis activation while waiting for the complete graph.
    setImmediate(() => { void announce().catch(() => { }); });
    return () => { process.off('message', onMessage); };
}
function launchPlan(ctx) {
    const { host, port, protocol } = ctx.webServer;
    if (!host || !isIP(host) || host.includes('%') || host === '0.0.0.0' || host === '::' ||
        !port || (protocol !== 'http:' && protocol !== 'https:'))
        return;
    const app = data(ctx.get?.('webApp'));
    const startup = data(ctx.get?.('webStartup'));
    if (typeof app.getAdvertisedUrl !== 'function')
        return;
    const publicUrl = app.getAdvertisedUrl();
    if (typeof publicUrl !== 'string' || !/^https?:\/\//.test(publicUrl))
        return;
    let tls;
    if (protocol === 'https:') {
        const options = data(startup.tls);
        // A native HTTPS listener needs the same certificate; if DSH did not
        // expose the pair in its startup flags, do not take down the original.
        if (typeof options.certFile !== 'string' || typeof options.keyFile !== 'string')
            return;
        tls = { certFile: options.certFile, keyFile: options.keyFile };
    }
    const bindAuthority = new URL(ctx.webServer.getOrigin?.() ?? publicUrl).hostname;
    const isLocal = bindAuthority === '[::1]' || /^127\./.test(bindAuthority);
    const trustHost = !isLocal ? bindAuthority : undefined;
    const dir = data(ctx.get?.('profileContext')).dir;
    const gatewayDir = typeof dir === 'string' && isAbsolute(dir) ? join(dir, 'dsh-access-gateway') : undefined;
    return { ...(gatewayDir ? { gatewayDir } : {}), pid: process.pid, execArgv: process.execArgv, argv: process.argv.slice(1), cwd: process.cwd(),
        host, port, publicUrl, ...(trustHost ? { trustHost } : {}), ...(tls ? { tls } : {}) };
}
export function startTakeover(ctx) {
    let cancelled = false;
    const begin = async () => {
        if (cancelled || process.env.DSH_ACCESS_GATEWAY_SKIP_TAKEOVER === '1' || !canSignal() || webMode(process.env, true) !== 'foreground')
            return;
        const plan = launchPlan(ctx);
        if (!plan)
            return;
        const child = spawn(process.execPath, [fileURLToPath(new URL('./supervisor.js', import.meta.url))], {
            detached: true, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], shell: false,
        });
        try {
            await new Promise((resolve, reject) => {
                const timer = setTimeout(() => finish(new Error('helper preflight timed out')), 4000);
                const exited = () => finish(new Error('helper exited'));
                const received = (message) => message === 'prepared' ? finish() : finish(new Error('helper rejected the launch plan'));
                function finish(error) {
                    clearTimeout(timer);
                    child.off('error', finish).off('exit', exited).off('message', received);
                    if (error)
                        reject(error);
                    else
                        resolve();
                }
                child.once('error', finish).once('exit', exited).once('message', received);
                child.send(plan, error => { if (error)
                    finish(error); });
            });
            if (cancelled || process.env.DSH_ACCESS_GATEWAY_SKIP_TAKEOVER === '1' || !canSignal()) {
                child.kill();
                return;
            }
            child.disconnect();
            child.unref();
            scheduleGracefulExit();
        }
        catch (error) {
            child.kill();
            throw error;
        }
    };
    const stop = onColdBoot(ctx, () => {
        void begin().catch(() => ctx.logger.error('Web restart assistant could not prepare the listener; DSH was left running.'));
    });
    return () => { cancelled = true; stop(); };
}
