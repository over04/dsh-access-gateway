import { timingSafeEqual } from 'node:crypto';
import { data } from '../web/protocol.js';
import { validSessionId } from './bindings.js';
import { json, readBody } from './owners.js';
export const relayPath = '/api/dsh-access-gateway/internal';
export const relayHeader = 'x-dsh-gateway-relay';
export function historyText(output) {
    const raw = data(output).records;
    if (!Array.isArray(raw))
        return [];
    const messages = [];
    for (const item of raw.slice(0, 25).reverse()) {
        const row = data(item), event = data(row.event ?? item);
        const packet = data(event.message ?? event.data ?? event);
        const role = event.type === 'assistant/message' || packet.role === 'assistant' ? 'assistant'
            : event.type === 'user/message' || packet.role === 'user' ? 'user' : undefined;
        const parts = packet.content;
        if (!role || !Array.isArray(parts))
            continue;
        const text = parts.map(data).filter(part => part.type === 'text' && typeof part.text === 'string')
            .map(part => part.text).join('\n').slice(0, 6000);
        if (text)
            messages.push({ id: String(row.seq ?? event.seq ?? messages.length), role, text });
    }
    return messages;
}
function equalSecret(expected, input) {
    if (!expected || typeof input !== 'string' || !/^[a-f0-9]{64}$/.test(input))
        return false;
    const left = Buffer.from(expected), right = Buffer.from(input);
    return left.length === right.length && timingSafeEqual(left, right);
}
export async function visibleSessions(get) {
    const api = data(get?.('sessionController'));
    if (typeof api.list !== 'function')
        return [];
    const result = data(await api.list({}, AbortSignal.timeout(5000)));
    if (!Array.isArray(result.items))
        return [];
    return result.items.map(data).filter(row => validSessionId(row.sessionId) && !row.parentSessionId).slice(0, 100)
        .map(row => {
        const id = String(row.sessionId), title = data(data(row.projections).sessionTitle).title;
        return { id, title: typeof title === 'string' && title.trim() ? title : id };
    });
}
export function installSessionRelay(ctx, token) {
    ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: relayPath, auth: 'anonymous', async handler(req, res) {
            const ip = req.socket.remoteAddress?.replace(/^::ffff:/, '');
            if (req.method !== 'POST' || (ip !== '::1' && ip !== '127.0.0.1') ||
                !equalSecret(token(), req.headers[relayHeader])) {
                json(res, 403, { error: 'internal-only' });
                return;
            }
            try {
                const input = data(await readBody(req, 25 * 1024));
                if (input.kind === 'sessions') {
                    json(res, 200, { sessions: await visibleSessions(ctx.get?.bind(ctx)) });
                    return;
                }
                const sessionId = input.sessionId;
                if (!validSessionId(sessionId)) {
                    json(res, 400, { error: 'invalid-session' });
                    return;
                }
                const api = data(ctx.get?.('sessionController'));
                if (input.kind === 'message' && typeof api.prompt === 'function') {
                    if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 4000 ||
                        typeof input.id !== 'string' || !/^[a-z0-9-]{8,64}$/i.test(input.id)) {
                        json(res, 400, { error: 'invalid-message' });
                        return;
                    }
                    const saved = data(await api.prompt({ sessionId, requestId: input.id, mode: 'queue',
                        content: [{ type: 'text', text: input.text }] }, AbortSignal.timeout(6000)));
                    json(res, 200, { accepted: saved.accepted === true });
                    return;
                }
                if (input.kind === 'state' && typeof api.wait === 'function') {
                    const result = data(await api.wait({ sessionId, timeoutMs: 150, maxMessages: 15 }, AbortSignal.timeout(4000)));
                    json(res, 200, { latest: historyText(result.output) });
                    return;
                }
                json(res, 503, { error: 'session-unavailable' });
            }
            catch {
                json(res, 503, { error: 'session-unavailable' });
            }
        } }), 'gateway scoped session relay');
}
