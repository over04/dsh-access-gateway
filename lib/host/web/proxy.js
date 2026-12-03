import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { X509Certificate } from 'node:crypto';
import { relayHeader, relayPath } from '../gateway/session-relay.js';
import { ownerSettingsPath } from '../../shared/gateway-config.js';
import { proxyHeader, cookieName } from './protocol.js';
const hop = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade'];
function trimHop(headers) {
    const clean = { ...headers };
    for (const name of [...hop, ...(headers.connection ?? '').split(',').map(x => x.trim().toLowerCase())])
        delete clean[name];
    return clean;
}
function inbound(req, backend) {
    const headers = trimHop(req.headers);
    // Do not let a caller inject the internal marker or send the progress credential to DSH.
    delete headers[proxyHeader];
    delete headers[relayHeader];
    const path = (req.url ?? '').split('?')[0];
    if (path === '/api/dsh-access-gateway' || path === ownerSettingsPath)
        headers[proxyHeader] = backend.token;
    if (headers.cookie)
        headers.cookie = headers.cookie.split(';').filter(pair => pair.trim().split('=')[0] !== cookieName).join(';');
    return headers;
}
function request(backend, path, method, headers) {
    const options = { host: '127.0.0.1', port: backend.port, path, method, headers, agent: false };
    if (!backend.cert)
        return http(options);
    const fingerprint = new X509Certificate(backend.cert).fingerprint256;
    return https({ ...options, ca: backend.cert, checkServerIdentity: (_name, peer) => peer.fingerprint256 === fingerprint ? undefined : new Error('Backend certificate changed') });
}
export function callSessionRelay(backend, payload) {
    return new Promise((resolve, reject) => {
        const body = JSON.stringify(payload);
        const upstream = request(backend, relayPath, 'POST', {
            'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)), [relayHeader]: backend.token,
        });
        upstream.setTimeout(9000, () => upstream.destroy(new Error('session relay timeout')));
        upstream.on('error', reject);
        upstream.on('response', response => {
            const chunks = [];
            let total = 0;
            response.on('error', reject);
            response.on('data', (chunk) => {
                total += chunk.length;
                if (total > 1024 * 1024)
                    response.destroy(new Error('session reply too large'));
                else
                    chunks.push(chunk);
            });
            response.on('end', () => {
                if (response.statusCode !== 200) {
                    reject(new Error('session unavailable'));
                    return;
                }
                try {
                    resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
                }
                catch (error) {
                    reject(error);
                }
            });
        });
        upstream.end(body);
    });
}
export function health(backend) {
    return new Promise(resolve => {
        const upstream = request(backend, '/', 'GET', {});
        upstream.setTimeout(1500, () => upstream.destroy());
        upstream.on('error', () => resolve(false));
        // Some DSH versions protect the index itself: an unauthenticated 401
        // after Cordis startup is the expected Web surface, not a failed boot.
        upstream.on('response', response => { response.resume(); resolve(response.statusCode === 200 || response.statusCode === 401); });
        upstream.end();
    });
}
export function proxy(backend, req, res, directEntry = false) {
    const headers = inbound(req, backend);
    const upstream = request(backend, req.url ?? '/', req.method ?? 'GET', headers);
    const relayResponse = (response) => {
        if (res.destroyed) {
            response.destroy();
            return;
        }
        res.writeHead(response.statusCode ?? 502, trimHop(response.headers));
        response.on('error', () => res.destroy());
        response.pipe(res);
    };
    upstream.on('response', response => {
        if (!directEntry || response.statusCode !== 401 || !backend.localEntryToken || res.destroyed) {
            relayResponse(response);
            return;
        }
        response.resume();
        // Exchange through DSH's native route over the private backend connection.
        // The browser sees only DSH's HttpOnly cookie and the clean redirect.
        const login = request(backend, '/?token=' + encodeURIComponent(backend.localEntryToken), 'GET', headers);
        login.setTimeout(5000, () => login.destroy());
        login.on('error', () => {
            if (!res.headersSent && !res.destroyed) {
                res.writeHead(503, { 'Cache-Control': 'no-store' });
                res.end('DSH local sign-in is unavailable.');
            }
        });
        res.once('close', () => { if (!res.writableFinished)
            login.destroy(); });
        login.on('response', reply => {
            reply.resume();
            if (res.destroyed)
                return;
            if (![302, 303].includes(reply.statusCode ?? 0) || !reply.headers['set-cookie']) {
                // Never return the body of a request carrying the private launch token.
                res.writeHead(401, { 'Cache-Control': 'no-store' });
                res.end('DSH local sign-in is unavailable.');
                return;
            }
            res.writeHead(303, { Location: '/', 'Set-Cookie': reply.headers['set-cookie'],
                'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
            res.end();
        });
        login.end();
    });
    upstream.on('error', () => {
        if (res.headersSent)
            res.destroy();
        else {
            res.writeHead(502, { 'Cache-Control': 'no-store' });
            res.end('DSH backend did not respond.');
        }
    });
    req.on('error', () => upstream.destroy());
    res.on('close', () => { if (!res.writableFinished)
        upstream.destroy(); });
    req.pipe(upstream);
}
export function upgrade(backend, req, socket, head) {
    const protocol = req.headers.upgrade;
    if (protocol?.toLowerCase() !== 'websocket') {
        socket.destroy();
        return;
    }
    const upstream = request(backend, req.url ?? '/', req.method ?? 'GET', { ...inbound(req, backend), connection: 'Upgrade', upgrade: protocol });
    upstream.setTimeout(5000, () => upstream.destroy());
    upstream.on('upgrade', (response, backendSocket, backendHead) => {
        if (socket.destroyed) {
            backendSocket.destroy();
            return;
        }
        upstream.setTimeout(0);
        backendSocket.setTimeout(0);
        const fields = [`HTTP/1.1 ${response.statusCode ?? 101} ${response.statusMessage ?? 'Switching Protocols'}`];
        for (let i = 0; i < response.rawHeaders.length; i += 2)
            fields.push(`${response.rawHeaders[i]}: ${response.rawHeaders[i + 1]}`);
        socket.write(fields.join('\r\n') + '\r\n\r\n');
        if (backendHead.length)
            socket.write(backendHead);
        if (head.length)
            backendSocket.write(head);
        backendSocket.on('error', () => socket.destroy());
        backendSocket.on('close', () => socket.destroy());
        socket.on('close', () => backendSocket.destroy());
        backendSocket.pipe(socket).pipe(backendSocket);
    });
    upstream.on('response', response => {
        response.resume();
        socket.end(`HTTP/1.1 ${response.statusCode ?? 502} ${response.statusMessage ?? 'Error'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
    socket.on('close', () => upstream.destroy());
    upstream.end();
}
