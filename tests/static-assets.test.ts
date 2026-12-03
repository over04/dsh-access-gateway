import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, get, type IncomingHttpHeaders, type RequestListener } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib'
import { makeNativeProxy } from '../lib/host/web/native-proxy.js'

async function listener(handler: RequestListener) {
  const server = createServer(handler).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return { server, port: address.port }
}

test('the gateway prewarms versioned files, learns new bundles and preserves native fallbacks', { timeout: 8000 }, async t => {
  const shell = '/assets/shell-AbCd1234.js'
  const bundle = '/plugins/??one/client.js&rev=one'
  const updated = '/plugins/??one/client.js&rev=two'
  const dynamic = '/assets/custom-01234567.js'
  const etag = 'W/"shell"'
  const code = Buffer.from('globalThis.test = true;\n'.repeat(150))
  let activeBundle = bundle
  const nativeRequests: string[] = []
  const native = await listener((req, res) => {
    const path = req.url ?? '/'
    nativeRequests.push(path)
    if (path === '/?token=fixture') {
      res.writeHead(303, { 'Set-Cookie': 'native=fixture; Max-Age=600' }).end()
      return
    }
    if (path === '/') {
      const html = `<link rel="preload" as="script" href=".${activeBundle.replaceAll('&', '&amp;')}"><script src=".${shell}"></script><script src=".${dynamic}"></script>`
      if (req.headers['accept-encoding'] === 'gzip') {
        res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip' }).end(gzipSync(html))
      } else res.writeHead(200, { 'Content-Type': 'text/html' }).end(html)
      return
    }
    if (path === shell && req.headers['if-none-match'] === etag) {
      res.writeHead(304, { etag, 'Cache-Control': 'no-cache' }).end()
      return
    }
    if (path === shell && req.headers.range) {
      res.writeHead(206, { 'Content-Range': `bytes 0-2/${code.length}` }).end(code.subarray(0, 3))
      return
    }
    const cache = path === shell ? 'no-cache' : path === dynamic ? 'no-store' : 'public, max-age=31536000, immutable'
    res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': cache, etag }).end(code)
  })
  const proxy = makeNativeProxy()
  let backend = { port: native.port, loginPath: '/?token=fixture', generation: 'first', pid: process.pid, token: '' }
  const gateway = await listener((req, res) => { void proxy.http(req, res, backend, req.url ?? '/').catch(() => res.destroy()) })
  t.after(() => {
    proxy.setBackend(undefined)
    gateway.server.close()
    native.server.close()
  })

  function load(path: string, headers: IncomingHttpHeaders = { 'accept-encoding': 'br' }) {
    return new Promise<{ status: number | undefined; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      get({ host: '127.0.0.1', port: gateway.port, path, headers }, res => {
        const chunks: Buffer[] = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('error', reject)
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
      }).on('error', reject)
    })
  }

  async function waitForBrotli(path: string) {
    for (let attempt = 0; attempt < 75; attempt++) {
      const asset = await load(path)
      if (asset.headers['content-encoding'] === 'br') return asset
      await sleep(20)
    }
    assert.fail(`Brotli asset did not warm up: ${path}`)
  }

  proxy.setBackend(backend)
  const original = await waitForBrotli(bundle)
  assert.deepEqual(brotliDecompressSync(original.body), code)
  assert.match(original.headers['cache-control'] ?? '', /^public,.*immutable$/)
  const cached = await waitForBrotli(shell)
  assert.match(cached.headers['cache-control'] ?? '', /^private,.*immutable$/)
  assert.equal(cached.headers.vary, 'Accept-Encoding')
  const beforeHit = nativeRequests.length
  await load(shell)
  assert.equal(nativeRequests.length, beforeHit)

  const fallback = await load(shell, { 'Accept-Encoding': 'br;q=0, gzip' })
  assert.equal(fallback.headers['content-encoding'], 'gzip')
  assert.deepEqual(gunzipSync(fallback.body), code)
  assert.equal(fallback.headers.vary, 'Accept-Encoding')
  assert.equal(fallback.headers['cache-control'], cached.headers['cache-control'])
  assert.equal((await load(shell, { 'Accept-Encoding': 'br;q=0.5, gzip' })).headers['content-encoding'], 'gzip')
  assert.deepEqual((await load(shell, { 'Accept-Encoding': 'br;q=0, gzip;q=0, identity' })).body, code)
  assert.equal((await load(shell, { 'Accept-Encoding': 'br', 'If-None-Match': etag })).status, 304)
  const partial = await load(shell, { 'Accept-Encoding': 'br', Range: 'bytes=0-2' })
  assert.equal(partial.status, 206)
  assert.deepEqual(partial.body, code.subarray(0, 3))
  const uncached = await load(dynamic)
  assert.equal(uncached.headers['cache-control'], 'no-store')
  assert.equal(uncached.headers['content-encoding'], undefined)

  activeBundle = updated
  assert.equal((await load('/', { 'Accept-Encoding': 'gzip' })).headers['content-encoding'], 'gzip')
  assert.deepEqual(brotliDecompressSync((await waitForBrotli(updated)).body), code)
  backend = { ...backend, generation: 'second' }
  proxy.setBackend(backend)
  assert.equal((await load(bundle)).headers['content-encoding'], undefined)
  assert.deepEqual(brotliDecompressSync((await waitForBrotli(updated)).body), code)
})
