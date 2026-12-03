import assert from 'node:assert/strict'
import { test } from 'node:test'
import { directHttpScope, isPrivateLanAddress } from '../lib/host/gateway/access-transport.js'

test('HTTP accepts direct trusted LAN and tailnet peers, not public or forwarded peers', () => {
  for (const ip of ['10.1.2.3', '172.31.3.4', '192.168.2.1', '100.100.2.2', '169.254.2.1', '::ffff:192.168.2.1']) {
    assert.equal(isPrivateLanAddress(ip), true, ip)
  }
  for (const ip of ['8.8.8.8', '172.32.3.4', '100.128.0.1', '100.63.255.255', '127.0.0.1', '::1', 'not-an-ip']) {
    assert.equal(isPrivateLanAddress(ip), false, ip)
  }
  const lan = { localAddress: '192.168.2.1', remoteAddress: '192.168.2.8' }
  assert.equal(directHttpScope('dsh.home.arpa', {}, lan), 'lan')
  assert.equal(directHttpScope('localhost', {}, { remoteAddress: '::ffff:127.0.0.1' }), 'loopback')
  assert.equal(directHttpScope('dsh.home.arpa', { 'x-forwarded-proto': 'http' }, lan), undefined)
  assert.equal(directHttpScope('dsh.home.arpa', { forwarded: 'for=192.168.2.8' }, lan), undefined)
  assert.equal(directHttpScope('dsh.home.arpa', {}, { ...lan, remoteAddress: '8.8.8.8' }), undefined)
  assert.equal(directHttpScope('dsh.home.arpa', {}, { ...lan, localAddress: '8.8.8.8' }), undefined)
})
