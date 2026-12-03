import assert from 'node:assert/strict'
import type { IncomingMessage } from 'node:http'
import { test } from 'node:test'
import { localAuthority, sameOriginPost } from '../lib/host/security.js'
import { webMode } from '../lib/host/relaunch.js'

function request(address: string, host: string, origin: string, site = 'same-origin'): IncomingMessage {
  return { socket: { remoteAddress: address }, headers: {
    host, origin, 'sec-fetch-site': site, 'x-dsh-restart-confirm': '1',
  } } as IncomingMessage
}
test('only a direct same-origin localhost confirmation is accepted', () => {
  assert.equal(sameOriginPost(request('::ffff:127.0.0.1', 'localhost:3080', 'http://localhost:3080')), true)
  assert.equal(sameOriginPost(request('127.0.0.1', '[::1]:3080', 'http://[::1]:3080')), true)
  assert.equal(localAuthority(request('10.0.0.9', 'localhost:3080', 'http://localhost:3080')), false)
  assert.equal(localAuthority(request('127.0.0.1', 'outside.example', 'http://outside.example')), false)
  assert.equal(sameOriginPost(request('127.0.0.1', 'localhost:3080', 'http://localhost:9000')), false)
  assert.equal(sameOriginPost(request('127.0.0.1', 'localhost:3080', 'http://localhost:3080', 'cross-site')), false)
})
test('supervised processes need explicit opt-in and a graceful shutdown handler', () => {
  assert.equal(webMode({}, true), 'foreground')
  assert.equal(webMode({ INVOCATION_ID: 'test' }, true), null)
  assert.equal(webMode({ INVOCATION_ID: 'test', DSH_UNIVERSAL_RESTART_MODE: 'supervised' }, true), 'supervised')
  assert.equal(webMode({ DSH_UNIVERSAL_RESTART_MODE: 'supervised' }, false), null)
})
