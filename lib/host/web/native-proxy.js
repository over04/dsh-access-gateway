import { request } from 'node:http';
import { gatewayDelegationHeader, isGatewayManagement } from '../gateway/management-transport.js';
import { makeStaticAssets } from './static-assets.js';
const hopByHop = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);
const management = /^\/api\/dsh-access-gateway(?:[/?]|$)/;
function responseHeaders(upstream) {
    const headers = {};
    for (const [key, value] of Object.entries(upstream)) {
        if (!hopByHop.has(key) && key !== 'set-cookie' && !key.startsWith('access-control-'))
            headers[key] = value;
    }
    return headers;
}
export function nativePath(raw) {
    if (!raw.startsWith('/') || raw.startsWith('//') || /[\\\r\n]/.test(raw))
        return;
    const url = new URL(raw, 'http://dsh-gateway.invalid');
    let path;
    try {
        const decoded = decodeURIComponent(url.pathname);
        if (decoded.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(decoded))
            return;
        path = new URL(decoded, url).pathname;
    }
    catch {
        return;
    }
    if ((management.test(path) && !isGatewayManagement(url.pathname)) ||
        ((path === '/' || path === '/connect') && url.searchParams.has('token')))
        return;
    return url.pathname + url.search;
}
export function makeNativeProxy() {
    let credential;
    let exchange;
    async function upstreamCookie(backend) {
        if (credential?.generation === backend.generation && credential.expiry > Date.now())
            return credential.cookie;
        if (exchange?.generation === backend.generation)
            return exchange.result;
        if (!backend.loginPath || !/^\/\?token=[A-Za-z0-9_-]+$/.test(backend.loginPath))
            throw new Error('DSH entry unavailable');
        const result = new Promise((resolve, reject) => {
            const auth = request({ hostname: '127.0.0.1', port: backend.port, path: backend.loginPath, agent: false,
                headers: { accept: 'text/html', 'sec-fetch-mode': 'same-origin' } }, res => {
                res.resume();
                const candidate = res.headers['set-cookie']?.[0];
                const cookie = candidate?.split(';', 1)[0];
                const age = Number(candidate?.match(/;\s*Max-Age=(\d+)/i)?.[1]);
                if (res.statusCode !== 303 || !cookie || !/^[\w-]+=[\w.~-]+$/.test(cookie) || !Number.isFinite(age) || age < 1) {
                    reject(new Error('DSH authentication unavailable'));
                    return;
                }
                credential = { generation: backend.generation, expiry: Date.now() + Math.max(1, age - 1) * 1000, cookie };
                resolve(cookie);
            });
            auth.setTimeout(8000, () => auth.destroy(new Error('DSH authentication timeout')));
            auth.on('error', reject);
            auth.end();
        });
        exchange = { generation: backend.generation, result };
        try {
            return await result;
        }
        finally {
            if (exchange?.result === result)
                exchange = undefined;
        }
    }
    const staticAssets = makeStaticAssets(async (backend, path, signal) => {
        const cookie = await upstreamCookie(backend);
        signal.throwIfAborted();
        return new Promise((resolve, reject) => {
            const up = request({ host: '127.0.0.1', port: backend.port, path, signal,
                headers: { cookie, accept: '*/*', 'accept-encoding': 'identity' } }, resolve);
            up.setTimeout(8000, () => up.destroy(new Error('Static resource warmup timed out')));
            up.on('error', reject);
            up.end();
        });
    }, responseHeaders);
    function upstreamHeaders(req, backend, cookie, ws, path) {
        const headers = {};
        for (const [key, value] of Object.entries(req.headers)) {
            if (hopByHop.has(key) || key === 'host' || key === 'cookie' || key === 'origin' || key === 'referer' ||
                key === 'authorization' || key === 'forwarded' || key.startsWith('x-forwarded-') ||
                key.startsWith('x-dsh-') || key === 'x-real-ip')
                continue;
            headers[key] = value;
        }
        headers.host = '127.0.0.1:' + backend.port;
        headers.cookie = cookie;
        if (req.headers.origin || ws)
            headers.origin = 'http://' + headers.host;
        if (!ws && isGatewayManagement(path.split('?')[0])) {
            headers[gatewayDelegationHeader] = backend.token;
            for (const key of ['x-dsh-restart-confirm', 'x-dsh-restart-intent', 'x-dsh-restart-ticket']) {
                if (req.headers[key] !== undefined)
                    headers[key] = req.headers[key];
            }
        }
        if (ws) {
            headers.connection = 'Upgrade';
            headers.upgrade = 'websocket';
        }
        return headers;
    }
    return {
        setBackend: staticAssets.setBackend,
        async http(req, res, backend, path) {
            if (staticAssets.serve(req, res, backend, path))
                return;
            const cookie = await upstreamCookie(backend);
            const up = request({ host: '127.0.0.1', port: backend.port, method: req.method, path,
                headers: upstreamHeaders(req, backend, cookie, false, path) }, reply => {
                const headers = responseHeaders(reply.headers);
                staticAssets.observe(req, reply, backend, path, headers);
                if (typeof headers.location === 'string') {
                    const root = 'http://127.0.0.1:' + backend.port;
                    const target = URL.parse(headers.location, root);
                    if (target?.origin === root)
                        headers.location = target.pathname + target.search + target.hash;
                }
                if (reply.statusCode === 401)
                    credential = undefined;
                res.writeHead(reply.statusCode ?? 502, headers);
                reply.on('error', () => res.destroy());
                reply.pipe(res);
            });
            res.on('close', () => up.destroy());
            up.on('error', () => { if (res.headersSent)
                res.destroy();
            else {
                res.writeHead(502);
                res.end();
            } });
            req.pipe(up);
        },
        async websocket(req, socket, head, backend, path) {
            const cookie = await upstreamCookie(backend);
            if (socket.destroyed)
                return;
            const up = request({ host: '127.0.0.1', port: backend.port, path, headers: upstreamHeaders(req, backend, cookie, true, path), agent: false });
            up.once('upgrade', (res, peer, initial) => {
                if (socket.destroyed) {
                    peer.destroy();
                    return;
                }
                socket.write('HTTP/1.1 101 Switching Protocols\r\n' + res.rawHeaders.flatMap((_, i) => i % 2 === 0 && res.rawHeaders[i]?.toLowerCase() !== 'set-cookie' ? [res.rawHeaders[i] + ': ' + res.rawHeaders[i + 1] + '\r\n'] : []).join('') + '\r\n');
                if (head.length)
                    peer.write(head);
                if (initial.length)
                    socket.write(initial);
                peer.on('error', () => socket.destroy());
                socket.on('error', () => peer.destroy());
                socket.on('close', () => peer.destroy());
                peer.on('close', () => socket.destroy());
                socket.pipe(peer).pipe(socket);
            });
            up.once('response', res => { res.resume(); socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n'); });
            up.once('error', () => socket.destroy());
            socket.once('close', () => up.destroy());
            up.end();
        },
    };
}
