import assert from 'node:assert/strict'
import type { IncomingMessage } from 'node:http'
import { test } from 'node:test'
import { directLoopbackEntry } from '../src/host/security.ts'

test('only direct navigation to the original IPv4 loopback authority can bootstrap', () => {
  const headers = { host: '127.0.0.1:3080', 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
  const socket = { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1', localPort: 3080 }
  const allow = (changes: object = {}, extra: object = {}, bind = '127.0.0.1') =>
    directLoopbackEntry({ method: 'GET', url: '/', socket, ...changes, headers: { ...headers, ...extra } } as IncomingMessage, bind, 3080, false)
  assert.equal(allow(), true)
  assert.equal(allow({}, { 'sec-fetch-site': 'same-origin' }), true)
  for (const extra of [{ host: 'example.test:3080' }, { forwarded: 'for=127.0.0.1' },
    { 'x-forwarded-host': '127.0.0.1:3080' }, { 'x-real-ip': '127.0.0.1' },
    { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-dest': 'iframe' }, { origin: 'https://outside.test' },
    { referer: 'http://outside.test/' }]) assert.equal(allow({}, extra), false)
  assert.equal(allow({ socket: { ...socket, remoteAddress: '192.0.2.10' } }), false)
  assert.equal(allow({ url: '/api/dsh-access-gateway/settings' }), false)
  assert.equal(allow({ method: 'POST' }), false)
  assert.equal(allow({}, {}, '192.0.2.1'), false)
})
