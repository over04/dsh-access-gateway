import { availableParallelism } from 'node:os';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import { brotliCompress, constants, gzip, gunzip } from 'node:zlib';
const compressBrotli = promisify(brotliCompress);
const compressGzip = promisify(gzip);
const decompress = promisify(gunzip);
const maxDocumentBytes = 256 * 1024;
const maxAssetBytes = 16 * 1024 * 1024;
const maxCacheBytes = 32 * 1024 * 1024;
const maxAssets = 32;
const minRefinementBytes = 256 * 1024;
const refineOnIdle = availableParallelism() > 1;
const hashedAsset = /^\/assets\/(?:[\w.-]+\/)*[\w.-]+-[\w-]{8}\.(?:js|css)$/;
const scriptOrStylesheet = /^(?:text\/(?:javascript|css)|application\/javascript)(?:\s*;|$)/i;
const browserCache = 'private, max-age=31536000, immutable';
function assetPath(path) {
    return hashedAsset.test(path) || (path.startsWith('/plugins/') && /[?&]rev=[\w-]+(?:&|$)/.test(path));
}
function reusableAsset(path, status, headers) {
    if (!assetPath(path) || (status !== 200 && status !== 304) || headers['set-cookie'] || headers['content-range'])
        return false;
    if (status === 200 && !scriptOrStylesheet.test(headers['content-type'] ?? ''))
        return false;
    if (headers.vary?.split(',').some(name => name.trim().toLowerCase() !== 'accept-encoding'))
        return false;
    const cache = headers['cache-control']?.toLowerCase().split(',').map(directive => directive.trim()) ?? [];
    if (cache.some(directive => /^(?:private|no-store|no-transform)\b/.test(directive)))
        return false;
    return hashedAsset.test(path)
        ? cache.length === 1 && cache[0] === 'no-cache' && Boolean(headers.etag)
        : cache.includes('public') && cache.includes('immutable') && !cache.includes('no-cache');
}
function setAssetHeaders(path, headers) {
    headers.vary = 'Accept-Encoding';
    if (hashedAsset.test(path))
        headers['cache-control'] = browserCache;
}
function documentAssets(html) {
    const paths = new Set();
    for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
        const match = /\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
        const reference = (match?.[1] ?? match?.[2])?.replaceAll('&amp;', '&');
        if (!reference || reference.length > 8192 || !/^(?:\.?\/)?(?:assets|plugins)\//.test(reference))
            continue;
        const url = URL.parse(reference, 'http://localhost/');
        if (!url)
            continue;
        const path = url.pathname + url.search;
        if (assetPath(path))
            paths.add(path);
        if (paths.size === maxAssets)
            break;
    }
    return paths;
}
async function readBytes(reply, limit) {
    const chunks = [];
    let size = 0;
    for await (const chunk of reply) {
        size += chunk.length;
        if (size > limit)
            throw new Error('Static resource exceeds cache size limit');
        chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
}
function preferredEncoding(headers, bodies) {
    const quality = new Map();
    for (const value of (headers['accept-encoding'] ?? '').split(',')) {
        const match = /^(br|gzip|identity|\*)(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(value.trim());
        if (match)
            quality.set(match[1].toLowerCase(), Number(match[2] ?? 1));
    }
    const br = quality.get('br') ?? 0;
    const gz = quality.get('gzip') ?? quality.get('*') ?? 0;
    const identity = quality.get('identity') ?? 0;
    if (bodies.br && br > 0 && br >= gz && br >= identity)
        return 'br';
    if (bodies.gzip && gz > 0 && gz >= identity)
        return 'gzip';
}
async function compactBrotli(original, signal) {
    const worker = new Worker(new URL('./static-refinement.js', import.meta.url), {
        workerData: { body: original, limit: maxAssetBytes },
    });
    const abort = () => {
        void worker.terminate().catch(() => { });
        worker.unref();
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
        return await new Promise((resolve, reject) => {
            worker.once('message', (body) => resolve(Buffer.from(body)));
            worker.once('error', reject);
            worker.once('exit', () => resolve(undefined));
            worker.unref();
        });
    }
    finally {
        signal.removeEventListener('abort', abort);
    }
}
export function makeStaticAssets(read, filter) {
    let current;
    function scheduleRefinement(cache) {
        if (cache.refinement || !cache.refine.size || cache.controller.signal.aborted)
            return;
        cache.refinement = setTimeout(() => { void refine(cache); }, 2000).unref();
    }
    async function refine(cache) {
        try {
            if (cache.running || Date.now() - cache.lastRequest < 2000 || cache.controller.signal.aborted)
                return;
            const path = cache.refine.values().next().value;
            if (!path)
                return;
            cache.refine.delete(path);
            const asset = cache.assets.get(path);
            const original = asset?.bodies.br;
            if (!asset || !original)
                return;
            const body = await compactBrotli(original, cache.controller.signal);
            if (!body || cache.controller.signal.aborted || cache.assets.get(path) !== asset || body.length >= original.length)
                return;
            const saved = original.length - body.length;
            asset.bodies.br = body;
            asset.size -= saved;
            cache.bytes -= saved;
        }
        catch {
            // Keep the first variant available if the optional refinement fails.
        }
        finally {
            cache.refinement = undefined;
            scheduleRefinement(cache);
        }
    }
    function queue(cache, html) {
        if (cache.controller.signal.aborted)
            return;
        for (const path of documentAssets(html)) {
            if (cache.pending.size >= maxAssets)
                break;
            if (!cache.assets.has(path))
                cache.pending.add(path);
        }
        if (!cache.running && cache.pending.size)
            void fill(cache);
    }
    async function fill(cache) {
        cache.running = true;
        const { signal } = cache.controller;
        try {
            for (const path of cache.pending) {
                if (signal.aborted)
                    break;
                try {
                    const reply = await read(cache.backend, path, signal);
                    const encoding = reply.headers['content-encoding'];
                    if (!reusableAsset(path, reply.statusCode, reply.headers) || reply.statusCode !== 200 ||
                        (encoding && encoding !== 'identity')) {
                        reply.destroy();
                        continue;
                    }
                    const bytes = await readBytes(reply, maxAssetBytes);
                    if (bytes.length < 1024 || signal.aborted)
                        continue;
                    const [br, gzip] = await Promise.all([
                        compressBrotli(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 7 } }),
                        compressGzip(bytes, { level: 6 }),
                    ]);
                    if (signal.aborted)
                        continue;
                    const bodies = {};
                    if (br.length < bytes.length)
                        bodies.br = br;
                    if (gzip.length < bytes.length)
                        bodies.gzip = gzip;
                    const size = (bodies.br?.length ?? 0) + (bodies.gzip?.length ?? 0);
                    if (size === 0 || size > maxCacheBytes)
                        continue;
                    const headers = filter(reply.headers);
                    setAssetHeaders(path, headers);
                    for (const name of ['accept-ranges', 'content-digest', 'repr-digest', 'content-md5', 'digest', 'date', 'age'])
                        delete headers[name];
                    if (headers.etag && !headers.etag.startsWith('W/'))
                        headers.etag = 'W/' + headers.etag;
                    for (const [oldPath, asset] of cache.assets) {
                        if (cache.bytes + size <= maxCacheBytes && cache.assets.size < maxAssets)
                            break;
                        cache.assets.delete(oldPath);
                        cache.refine.delete(oldPath);
                        cache.bytes -= asset.size;
                    }
                    cache.assets.set(path, { headers, bodies, size });
                    cache.bytes += size;
                    if (refineOnIdle && bodies.br && bodies.br.length >= minRefinementBytes)
                        cache.refine.add(path);
                }
                catch {
                    // Warmup is optional. Misses continue to use the native response.
                }
                finally {
                    cache.pending.delete(path);
                }
            }
        }
        finally {
            cache.running = false;
            scheduleRefinement(cache);
        }
    }
    async function prime(cache) {
        try {
            const reply = await read(cache.backend, '/', cache.controller.signal);
            const encoding = reply.headers['content-encoding'];
            if (reply.statusCode !== 200 || !reply.headers['content-type']?.startsWith('text/html') ||
                (encoding && encoding !== 'identity')) {
                reply.destroy();
                return;
            }
            queue(cache, (await readBytes(reply, maxDocumentBytes)).toString('utf8'));
        }
        catch {
            // The next native document can supply the asset URLs once DSH is ready.
        }
    }
    return {
        setBackend(backend) {
            if (current?.backend.generation === backend?.generation && current?.backend.port === backend?.port &&
                current?.backend.loginPath === backend?.loginPath)
                return;
            current?.controller.abort();
            if (current?.refinement)
                clearTimeout(current.refinement);
            current = backend && { backend, controller: new AbortController(), assets: new Map(), pending: new Set(),
                refine: new Set(), lastRequest: Date.now(), bytes: 0, running: false };
            if (current)
                void prime(current);
        },
        serve(req, res, backend, path) {
            if (current?.backend.generation !== backend.generation || current.backend.port !== backend.port)
                return false;
            current.lastRequest = Date.now();
            if (req.method !== 'GET' && req.method !== 'HEAD')
                return false;
            const asset = current.assets.get(path);
            if (!asset || req.headers.pragma ||
                /(?:^|,)\s*(?:no-cache|no-store|max-age\s*=\s*0)\b/i.test(req.headers['cache-control'] ?? '') ||
                Object.keys(req.headers).some(name => name === 'range' || name.startsWith('if-')))
                return false;
            const encoding = preferredEncoding(req.headers, asset.bodies);
            const body = encoding && asset.bodies[encoding];
            if (!body)
                return false;
            current.assets.delete(path);
            current.assets.set(path, asset);
            res.writeHead(200, { ...asset.headers, 'content-length': String(body.length), 'content-encoding': encoding });
            res.end(req.method === 'HEAD' ? undefined : body);
            return true;
        },
        observe(req, reply, backend, path, headers) {
            if ((req.method === 'GET' || req.method === 'HEAD') && reusableAsset(path, reply.statusCode, reply.headers)) {
                setAssetHeaders(path, headers);
            }
            const cache = current;
            if (!cache || cache.backend.generation !== backend.generation || req.method !== 'GET' ||
                !/^\/(?:index\.html)?(?:\?|$)/.test(path) || reply.statusCode !== 200 ||
                !reply.headers['content-type']?.startsWith('text/html'))
                return;
            const encoding = reply.headers['content-encoding'];
            if (encoding && encoding !== 'gzip' && encoding !== 'identity')
                return;
            const chunks = [];
            let size = 0;
            function capture(chunk) {
                size += chunk.length;
                if (size <= maxDocumentBytes)
                    chunks.push(chunk);
                else
                    reply.off('data', capture);
            }
            reply.on('data', capture);
            reply.once('end', () => {
                if (size > maxDocumentBytes || cache.controller.signal.aborted)
                    return;
                const body = Buffer.concat(chunks, size);
                if (encoding === 'gzip') {
                    void decompress(body, { maxOutputLength: maxDocumentBytes }).then(html => queue(cache, html.toString('utf8'))).catch(() => { });
                }
                else
                    queue(cache, body.toString('utf8'));
            });
        },
    };
}
