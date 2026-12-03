import { request } from 'node:http'
import { relayHeader, relayPath } from '../gateway/session-relay.js'

export interface Backend { port: number; token: string }
export function callSessionRelay(backend: Backend, payload: object): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload)
    const upstream = request({ host: '127.0.0.1', port: backend.port, path: relayPath, method: 'POST', agent: false, headers: {
      'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)), [relayHeader]: backend.token,
    } })
    upstream.setTimeout(9000, () => upstream.destroy(new Error('session relay timeout')))
    upstream.on('error', reject)
    upstream.on('response', response => {
      const chunks: Buffer[] = []
      let total = 0
      response.on('error', reject)
      response.on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total > 1024 * 1024) response.destroy(new Error('session reply too large'))
        else chunks.push(chunk)
      })
      response.on('end', () => {
        if (response.statusCode !== 200) { reject(new Error('session unavailable')); return }
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (error) { reject(error) }
      })
    })
    upstream.end(body)
  })
}
