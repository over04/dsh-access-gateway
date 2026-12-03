import { createServer as http } from 'node:http';
import { isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { callSessionRelay } from '../web/proxy.js';
import { mobileHandler } from './mobile.js';
import { mobilePrefix } from './mobile-page.js';
import { SettingsStore } from './settings.js';
import { backendFile, listenerFile, transitionFile, pidAlive, readListener, storeListener } from './listener-state.js';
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
    const bridge = mobileHandler(directory, {
        phase: () => transition && Date.now() - transition.timestamp < 120_000
            ? { phase: transition.phase, lines: transition.lines }
            : { phase: backend ? 'ready' : 'offline' },
        call: payload => backend ? callSessionRelay(backend, payload) : Promise.reject(new Error('DSH is offline')),
    });
    const handler = (req, res) => {
        const path = req.url ?? '/';
        if (path === '/') {
            res.writeHead(302, { Location: '.' + mobilePrefix, 'Cache-Control': 'no-store' });
            res.end();
            return;
        }
        if (bridge.match(path))
            bridge.handle(req, res);
        else {
            res.writeHead(404);
            res.end();
        }
    };
    const server = http(handler);
    const instance = randomUUID(), address = binding(initial);
    let inTick = false;
    let ended = false;
    function end() {
        if (ended)
            return;
        ended = true;
        clearInterval(timer);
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
            backend = current && pidAlive(current.pid) && Number.isInteger(current.port) && current.port > 0 &&
                current.port <= 65535 && /^[a-f0-9]{64}$/.test(current.token) ? current : undefined;
            const phase = await readListener(directory, transitionFile);
            transition = phase?.phase === 'restarting' && Date.now() - phase.timestamp < 60_000 ? phase : undefined;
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
