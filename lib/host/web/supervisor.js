import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer as http } from 'node:http';
import { createServer as https } from 'node:https';
import { isIP } from 'node:net';
import { isAbsolute, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout as delay } from 'node:timers/promises';
import { appearance, cookieName, data, internalTokenEnv, launchArgs, progressPath, statusPath, targetPath } from './protocol.js';
import { mobileHandler } from '../gateway/mobile.js';
import { callSessionRelay, health, proxy, upgrade } from './proxy.js';
import { progressPage } from './page.js';
import { directLoopbackEntry } from '../security.js';
const random = () => randomBytes(32).toString('hex');
const seconds = (n) => n * 1000;
function validPlan(value) {
    const x = data(value);
    return x.pid === process.ppid && typeof x.host === 'string' && !!isIP(x.host) &&
        typeof x.port === 'number' && x.port > 0 && x.port <= 65535 && Number.isInteger(x.port) &&
        typeof x.cwd === 'string' && isAbsolute(x.cwd) && typeof x.publicUrl === 'string' &&
        Array.isArray(x.argv) && x.argv.length > 0 && x.argv.every(v => typeof v === 'string') &&
        Array.isArray(x.execArgv) && x.execArgv.every(v => typeof v === 'string');
}
function exists(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        if (error.code === 'ESRCH')
            return false;
        throw error;
    }
}
function redact(input) {
    return input.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
        .replace(/(https?:\/\/[^\s?#]+)\?[^\s]+/gi, '$1?[redacted]')
        .replace(/(\b(?:[\w-]*token|[\w-]*secret|[\w-]*password|[\w-]*api[_-]?key|authorization|cookie)\b["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|(?:Bearer\s+)?[^\s,;]+)/gi, '$1[redacted]')
        .replace(/\b(?:sk|ghp|gho|github_pat)-?[a-z0-9_-]{16,}\b/gi, '[redacted]')
        .slice(0, 2000);
}
function capture(stream, line, mirror) {
    let last = '';
    const decoder = new StringDecoder('utf8');
    stream.on('data', (bytes) => {
        if (mirror?.writable)
            mirror.write(bytes);
        const rows = (last + decoder.write(bytes)).split(/[\r\n]+/);
        last = rows.pop() ?? '';
        for (const value of rows)
            if (value.trim())
                line(value);
        if (last.length > 8192) {
            line(last);
            last = '';
        }
    });
    stream.on('end', () => { const value = last + decoder.end(); if (value.trim())
        line(value); });
}
function auth(req, current) {
    return !!current && Date.now() < current.deadline && req.headers.host === current.authority &&
        req.headers['sec-fetch-site'] !== 'cross-site' && !!req.headers.cookie?.split(';').some(pair => pair.trim() === `${cookieName}=${current.token}`);
}
async function supervise(config) {
    const tls = config.tls ? { cert: await readFile(resolve(config.cwd, config.tls.certFile)), key: await readFile(resolve(config.cwd, config.tls.keyFile)) } : undefined;
    let child;
    let backend;
    let task;
    let closed = false;
    let releaseTimer;
    const mobile = config.gatewayDir && isAbsolute(config.gatewayDir) ? mobileHandler(config.gatewayDir, {
        phase: () => task?.phase === 'failed' ? { phase: 'failed', lines: task.lines }
            : task && task.phase !== 'ready' ? { phase: 'restarting', lines: task.lines }
                : { phase: backend ? 'ready' : 'offline' },
        call: payload => backend ? callSessionRelay(backend, payload) : Promise.reject(new Error('DSH offline')),
    }) : undefined;
    const handler = (req, res) => {
        const raw = req.url ?? '/';
        if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) {
            res.writeHead(400);
            res.end();
            return;
        }
        const url = new URL(raw, 'http://restart.invalid');
        if (mobile?.match(raw)) {
            mobile.handle(req, res);
            return;
        }
        if (url.pathname === progressPath || url.pathname === statusPath) {
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Referrer-Policy', 'no-referrer');
            if (req.method !== 'GET') {
                res.writeHead(405, { Allow: 'GET' });
                res.end();
                return;
            }
            if (!auth(req, task)) {
                res.writeHead(403);
                res.end('Forbidden');
                return;
            }
            if (url.pathname === statusPath) {
                const after = Number(url.searchParams.get('after') ?? 0);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ phase: task.phase, lines: task.lines.filter(line => line.id > after),
                    target: task.phase === 'ready' ? task.target : undefined, error: task.error }));
            }
            else {
                const nonce = random();
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8',
                    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'` });
                res.end(progressPage(task, nonce));
            }
            return;
        }
        if (backend)
            proxy(backend, req, res, directLoopbackEntry(req, config.host, config.port, Boolean(tls)));
        else {
            res.writeHead(503, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '1' });
            res.end('DSH is starting or restarting.');
        }
    };
    const server = tls ? https(tls, handler) : http(handler);
    server.on('upgrade', (req, socket, head) => {
        if (backend && !mobile?.match(req.url ?? ''))
            upgrade(backend, req, socket, head);
        else
            socket.destroy();
    });
    server.on('clientError', (_error, socket) => socket.destroy());
    // TLS/server options have been validated. The original process may now release P.
    process.send?.('prepared');
    const limit = Date.now() + seconds(35);
    while (exists(config.pid)) {
        if (Date.now() > limit)
            throw new Error('Original DSH did not exit; no second host was started.');
        await delay(100);
    }
    await new Promise((ok, fail) => {
        server.once('error', fail);
        server.listen(config.port, config.host, () => { server.off('error', fail); ok(); });
    });
    server.on('error', err => process.stderr.write(`DSH restart listener: ${redact(err.message)}\n`));
    const failTask = (restart, error) => { restart.phase = 'failed'; restart.error = error; };
    const close = () => {
        if (closed)
            return;
        closed = true;
        clearTimeout(releaseTimer);
        if (child?.connected)
            child.send({ type: 'stop' }, () => { });
        server.close();
        server.closeAllConnections();
    };
    process.once('SIGTERM', close);
    process.once('SIGINT', close);
    const start = async (first, restart) => {
        if (closed)
            return;
        clearTimeout(releaseTimer);
        const token = random();
        if (restart)
            restart.phase = 'starting';
        const proc = spawn(process.execPath, launchArgs(config, first), {
            cwd: config.cwd, env: { ...process.env, [internalTokenEnv]: token, DSH_RESTART_PUBLIC_PORT: String(config.port) },
            stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true, shell: false,
        });
        child = proc;
        const log = (kind, text) => {
            if (!restart || restart.phase === 'ready')
                return;
            const redacted = redact(text);
            if (!redacted)
                return;
            restart.lines.push({ id: ++restart.sequence, kind, text: redacted });
            if (restart.lines.length > 300)
                restart.lines.shift();
        };
        capture(proc.stdout, text => log('stdout', text), first ? process.stdout : undefined);
        capture(proc.stderr, text => log('stderr', text), first ? process.stderr : undefined);
        const ready = new Promise((ok, fail) => {
            const timer = setTimeout(() => settle(new Error('DSH did not become ready within 60 seconds.')), seconds(60));
            const onExit = (code, signal) => settle(new Error(`DSH exited during startup (${signal ?? code ?? 'unknown'}).`));
            const onError = (err) => settle(err);
            const onMessage = (message) => {
                const x = data(message);
                if (x.type !== 'started' || x.host !== '127.0.0.1' || typeof x.port !== 'number' ||
                    !Number.isInteger(x.port) || x.port < 1 || x.port > 65535)
                    return;
                settle(undefined, { port: x.port, token, ...(tls ? { cert: tls.cert } : {}),
                    ...(typeof x.localEntryToken === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(x.localEntryToken)
                        ? { localEntryToken: x.localEntryToken } : {}) });
            };
            function settle(error, endpoint) {
                clearTimeout(timer);
                proc.off('exit', onExit).off('error', onError).off('message', onMessage);
                if (endpoint)
                    ok(endpoint);
                else
                    fail(error);
            }
            proc.once('error', onError).once('exit', onExit).on('message', onMessage);
        });
        proc.on('error', () => { });
        proc.once('exit', () => {
            if (child !== proc)
                return;
            const wasServing = backend !== undefined;
            child = undefined;
            backend = undefined;
            // Initial launch owns its recovery path. Only an accepted restart may
            // keep the public port open while the previous backend is gone.
            if (wasServing && task?.phase !== 'stopping')
                close();
        });
        try {
            const endpoint = await ready;
            if (restart)
                restart.phase = 'checking';
            const startDeadline = Date.now() + seconds(8);
            let healthy = false;
            while (child === proc && Date.now() < startDeadline) {
                // The in-process plugin reports its actual OS-selected port; a real
                // HTTP read also verifies the frontend endpoint, not just the socket.
                if (await health(endpoint)) {
                    healthy = true;
                    break;
                }
                await delay(200);
            }
            if (!healthy || child !== proc)
                throw new Error('The new DSH Web page failed its readiness check.');
            backend = endpoint;
            if (restart)
                restart.phase = 'ready';
        }
        catch (error) {
            const message = redact(error instanceof Error ? error.message : String(error));
            if (restart) {
                failTask(restart, message);
                releaseTimer = setTimeout(() => { if (task === restart && !backend)
                    close(); }, seconds(30));
            }
            else
                process.stderr.write(`DSH restart assistant: ${message}\n`);
            if (proc.connected)
                proc.send({ type: 'stop' }, () => { });
            // A failed first takeover must not hold P indefinitely with no recovery.
            if (first) {
                close();
                const deadline = Date.now() + seconds(30);
                while (child === proc && Date.now() < deadline)
                    await delay(125);
                if (child === undefined) {
                    const restore = spawn(process.execPath, [...config.execArgv, ...config.argv], {
                        cwd: config.cwd, env: { ...process.env, DSH_ACCESS_GATEWAY_SKIP_TAKEOVER: '1' },
                        stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true, shell: false, detached: true,
                    });
                    restore.on('error', () => { });
                    restore.unref();
                }
            }
            return;
        }
        proc.on('message', (message) => {
            const x = data(message);
            if (x.type !== 'restart' || typeof x.token !== 'string' || !/^[a-f0-9]{64}$/.test(x.token))
                return;
            if (child !== proc || !backend || (task && !['failed', 'ready'].includes(task.phase)) ||
                typeof x.authority !== 'string' || !/^[\w.:[\]-]+$/.test(x.authority)) {
                proc.send({ type: 'restart-rejected', token: x.token }, () => { });
                return;
            }
            const visual = data(x.appearance);
            const restart = { appearance: appearance(visual.scheme, Array.isArray(visual.colors) ? visual.colors.join(';') : undefined), token: x.token, authority: x.authority, target: targetPath(x.target), locale: x.locale === 'zh' ? 'zh' : 'en',
                deadline: Date.now() + seconds(3600), phase: 'stopping', lines: [], sequence: 0 };
            task = restart;
            proc.send({ type: 'restart-accepted', token: x.token }, error => {
                if (error) {
                    if (task === restart)
                        task = undefined;
                    return;
                }
                void replace(proc, restart);
            });
        });
    };
    async function replace(proc, restart) {
        // Acknowledge the native confirmation and return the progress cookie
        // before the original Host closes its sockets.
        await delay(650);
        if (closed)
            return;
        if (proc.connected)
            proc.send({ type: 'stop' }, () => { });
        const end = Date.now() + seconds(30);
        while (child === proc && Date.now() < end)
            await delay(100);
        if (child === proc) {
            failTask(restart, 'The old DSH process did not stop. A second process was not started.');
            return;
        }
        await start(false, restart);
    }
    await start(true);
}
process.stdout.on('error', () => { });
process.stderr.on('error', () => { });
if (process.send)
    process.once('message', (message) => {
        if (!validPlan(message)) {
            process.send?.('rejected');
            return;
        }
        void supervise(message).catch(error => {
            if (process.connected)
                process.send?.('rejected');
            process.stderr.write(`DSH restart assistant: ${redact(String(error))}\n`);
            process.exitCode = 1;
        });
    });
