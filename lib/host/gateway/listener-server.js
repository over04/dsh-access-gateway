import { createServer as http } from 'node:http';
import { isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { makeNativeProxy, nativePath } from '../web/native-proxy.js';
import { mobileHandler } from './mobile.js';
import { progressPage, progressPath } from './restart-page.js';
import { mobilePrefix } from './mobile-page.js';
import { SettingsStore } from './settings.js';
import { backendFile, listenerFile, outputFile, transitionFile, pidAlive, readListener, storeListener } from './listener-state.js';
export function binding(p) {
    return String(p.port);
}
async function serve(directory) {
    const store = new SettingsStore(join(directory, 'sharing.json'));
    const { preferences: initial } = await store.load();
    if (!initial.sharing)
        throw new Error('sharing-disabled');
    let backend;
    let transition;
    const bridge = mobileHandler(directory);
    const proxy = makeNativeProxy();
    const links = new Map();
    function liveBackend(current) {
        return current && pidAlive(current.pid) && Number.isInteger(current.port) && current.port > 0 &&
            current.port <= 65535 && /^[a-f0-9]{64}$/.test(current.token) ? current : undefined;
    }
    async function snapshot() {
        const active = await readListener(directory, transitionFile);
        const native = liveBackend(await readListener(directory, backendFile));
        const output = active && await readListener(directory, outputFile);
        const log = output && output.restartId === active?.id ? output : undefined;
        const phase = native && (!active || native.generation !== active.generation) ? 'ready'
            : log?.phase === 'failed' ? 'failed' : native ? 'stopping' : log?.phase === 'checking' ? 'checking' : 'starting';
        return { phase, lines: log?.lines ?? [], error: log?.error };
    }
    function renderProgress(req, res, phase) {
        const nonce = randomUUID();
        const locale = /^(?:zh)(?:[-;,]|$)/i.test(req.headers['accept-language'] ?? '') ? 'zh' : 'en';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
            'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'` });
        res.end(progressPage({ locale, phase }, nonce));
    }
    const handler = async (req, res) => {
        const raw = req.url ?? '/';
        const pathname = raw.split('?')[0];
        const progress = pathname === progressPath || pathname === progressPath + '/status';
        if (!progress && bridge.match(raw)) {
            await bridge.handle(req, res);
            return;
        }
        if (!await bridge.allowed(req)) {
            res.writeHead(403);
            res.end();
            return;
        }
        if (!await bridge.authorize(req)) {
            if (req.method === 'GET' && (req.headers.accept ?? '').includes('text/html')) {
                res.writeHead(303, { Location: mobilePrefix, 'Cache-Control': 'no-store' });
                res.end();
                return;
            }
            res.writeHead(401);
            res.end();
            return;
        }
        if (progress && req.method === 'GET') {
            const state = await snapshot();
            if (pathname === progressPath) {
                renderProgress(req, res, state.phase);
                return;
            }
            const after = Number(new URL(raw, 'http://localhost').searchParams.get('after') ?? 0);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ ...state, lines: state.lines.filter(line => line.id > after) }));
            return;
        }
        if (req.method === 'GET' && raw === '/manifest.webmanifest') {
            res.writeHead(307, { Location: mobilePrefix + 'manifest.webmanifest', 'Cache-Control': 'no-store' });
            res.end();
            return;
        }
        const path = nativePath(raw);
        if (!path) {
            res.writeHead(403);
            res.end();
            return;
        }
        if (req.method !== 'GET' && req.method !== 'HEAD' && !bridge.samePage(req)) {
            res.writeHead(403);
            res.end();
            return;
        }
        const current = backend;
        if (!current) {
            if (req.method === 'GET' && (req.headers.accept ?? '').includes('text/html')) {
                renderProgress(req, res, (await snapshot()).phase);
                return;
            }
            res.writeHead(503, { 'Cache-Control': 'no-store' });
            res.end();
            return;
        }
        links.set(res, req);
        res.once('close', () => links.delete(res));
        await proxy.http(req, res, current, path);
    };
    const server = http((req, res) => { void handler(req, res).catch(() => { if (!res.headersSent) {
        res.writeHead(502);
        res.end();
    }
    else
        res.destroy(); }); });
    server.on('upgrade', (req, socket, head) => {
        void (async () => {
            const path = nativePath(req.url ?? '');
            const current = backend;
            if (!path || !current || !bridge.samePage(req) || !await bridge.allowed(req) || !await bridge.authorize(req)) {
                socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
                return;
            }
            links.set(socket, req);
            socket.once('close', () => links.delete(socket));
            await proxy.websocket(req, socket, head, current, path);
        })().catch(() => socket.destroy());
    });
    const instance = randomUUID(), address = binding(initial);
    let inTick = false;
    let ended = false;
    function end() {
        if (ended)
            return;
        ended = true;
        clearInterval(timer);
        proxy.setBackend(undefined);
        for (const socket of links.keys())
            socket.destroy();
        server.close();
        server.closeAllConnections();
    }
    async function tick() {
        if (inTick || ended)
            return;
        inTick = true;
        try {
            const prefs = (await store.load()).preferences;
            if (!prefs.sharing || binding(prefs) !== address) {
                end();
                return;
            }
            const current = await readListener(directory, backendFile);
            if (ended)
                return;
            backend = liveBackend(current);
            proxy.setBackend(backend);
            transition = await readListener(directory, transitionFile);
            for (const [socket, request] of links) {
                if (!await bridge.allowed(request, prefs) || !await bridge.authorize(request))
                    socket.destroy();
            }
            if (!backend && !transition) {
                end();
                return;
            }
            await storeListener(directory, listenerFile, { pid: process.pid, instance, binding: address, timestamp: Date.now() });
        }
        finally {
            inTick = false;
        }
    }
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(initial.port, '0.0.0.0', () => { server.off('error', reject); resolve(); });
    });
    const timer = setInterval(() => { void tick().catch(end); }, 750);
    process.once('SIGINT', end);
    process.once('SIGTERM', end);
    try {
        await tick();
    }
    catch (error) {
        end();
        throw error;
    }
}
if (import.meta.main) {
    const directory = process.argv[2];
    if (!directory || !isAbsolute(directory))
        process.exitCode = 1;
    else
        void serve(directory).catch(() => { process.exitCode = 1; });
}
