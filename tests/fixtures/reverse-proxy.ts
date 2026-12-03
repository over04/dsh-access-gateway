import { createServer, request } from 'node:http'
import type { Duplex } from 'node:stream'

/** Local prefix-stripping reverse proxy, with the original Host and upgrade headers. */
export async function fixtureProxy(privateOrigin: string, prefix: string) {
  const sockets = new Set<Duplex>()
  const upstream = (url: string) => new URL(url.slice(prefix.length) || '/', privateOrigin)
  const server = createServer((req, res) => {
    if (!req.url?.startsWith(prefix + '/')) { res.writeHead(404); res.end(); return }
    const out = request(upstream(req.url), { headers: req.headers, method: req.method })
    out.on('response', incoming => { res.writeHead(incoming.statusCode ?? 502, incoming.headers); incoming.pipe(res) })
    out.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end() })
    req.pipe(out)
  })
  server.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith(prefix + '/')) { socket.destroy(); return }
    sockets.add(socket)
    const out = request(upstream(req.url), { headers: req.headers })
    out.on('upgrade', (res, target, targetHead) => {
      const fields = ['HTTP/1.1 101 Switching Protocols']
      for (let i = 0; i < res.rawHeaders.length; i += 2) fields.push(res.rawHeaders[i] + ': ' + res.rawHeaders[i+1])
      socket.write(fields.join('\r\n') + '\r\n\r\n')
      if (head.length) target.write(head)
      if (targetHead.length) socket.write(targetHead)
      target.on('error', () => socket.destroy())
      target.on('close', () => socket.destroy())
      socket.on('close', () => target.destroy())
      socket.pipe(target).pipe(socket)
    })
    out.on('response', res => { res.resume(); socket.destroy() })
    out.on('error', () => socket.destroy())
    socket.on('error', () => out.destroy())
    socket.on('close', () => { sockets.delete(socket); out.destroy() })
    out.end()
  })
  await new Promise<void>((ok, reject) => { server.on('error', reject); server.listen(0, '127.0.0.1', ok) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Missing proxy listener')
  return { origin: 'http://127.0.0.1:' + address.port, close() { for (const socket of sockets) socket.destroy(); server.closeAllConnections(); server.close() } }
}
