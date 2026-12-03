import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { SettingsConflict, SettingsStore, canonicalAuthority, canonicalHost, parsePreferences, permitsHost } from '../lib/host/gateway/settings.js'
import { DeviceBindings } from '../lib/host/gateway/bindings.js'

const good = { sharing: true, port: 3443, allowedHosts: ['dsh.example.net', '192.168.1.5', '[::1]'] }
test('allowlist uses exact browser hostnames, rejecting wildcard, CIDR and URL forms', () => {
  const cfg = parsePreferences(good)
  assert.equal(permitsHost('DSH.Example.Net:443', cfg), true)
  assert.equal(permitsHost('[0:0:0:0:0:0:0:1]:3443', cfg), true)
  assert.equal(permitsHost('192.168.1.5:3443', cfg), true)
  for (const x of ['dsh.example.net.attacker.test', 'x.dsh.example.net', '192.168.1.55:3443', 'dsh.example.net@elsewhere.test', 'dsh.example.net:0']) {
    assert.equal(permitsHost(x, cfg), false)
  }
  for (const v of ['http://dsh.example.net', 'dsh.example.net:12345', '10.0.0.0/8', '*.example.com', '192.168.000.01', '127.1']) {
    assert.equal(canonicalHost(v), undefined)
  }
  assert.equal(canonicalAuthority('dsh.example.net,adversary.test'), undefined)
  assert.deepEqual(parsePreferences({ ...good, allowedHosts: [] }).allowedHosts, [])
  assert.throws(() => parsePreferences({ ...good, port: 70000 }))
})

test('atomic settings persist, stale revisions are rejected, sharing is off initially', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gateway-settings-'))
  try {
    const store = new SettingsStore(join(dir, 'settings.json'))
    assert.equal((await store.load()).preferences.sharing, false)
    const results = await Promise.allSettled([store.save(0, good), store.save(0, { ...good, port: 3333 })])
    assert.equal(results[0]?.status, 'fulfilled')
    assert.ok(results[1]?.status === 'rejected' && results[1].reason instanceof SettingsConflict)
    assert.equal((await store.load()).preferences.port, 3443)
    assert.equal((await store.load()).revision, 1)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
test('single-use pairing is bound to exactly one session and remains revocable across process instances', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gateway-devices-'))
  try {
    let now = 123456
    const one = new DeviceBindings(dir, () => now), two = new DeviceBindings(dir, () => now)
    const session = { id: 'session-1', title: 'Test' }
    const origin = 'https://gateway.example.test'
    const { invitation } = await one.issue()
    const result = (await Promise.all([one.redeem(invitation, 'One', origin), two.redeem(invitation, 'Two', origin + ':8443')])).filter(x => x !== undefined)
    assert.equal(result.length, 1)
    const signed = result[0]!
    const selectedOrigin = signed.device.origin
    assert.equal(await two.admit(signed.token, selectedOrigin === origin ? origin + ':8443' : origin), undefined)
    assert.equal((await two.admit(signed.token, selectedOrigin))?.session, null)
    await two.bind(signed.token, selectedOrigin, session)
    assert.deepEqual((await two.admit(signed.token, selectedOrigin))?.session, session)
    assert.equal(await one.redeem(invitation, 'Three', origin), undefined)
    const expired = await one.issue()
    now = expired.expiresAt + 1
    assert.equal(await two.redeem(expired.invitation, 'Late', origin), undefined)
    const digest = createHash('sha256').update(signed.token).digest('hex')
    const file = join(dir, 'paired-devices', digest + '.json')
    const stored = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(stored.expiresAt, undefined)
    // Previously issued grants have an expiresAt field. Ignore it on upgrade.
    await writeFile(file, JSON.stringify({ ...stored, expiresAt: now + 1 }))
    now += 10 * 365 * 24 * 60 * 60_000
    assert.equal((await two.list())[0]?.id, signed.device.id)
    assert.deepEqual((await two.admit(signed.token, selectedOrigin))?.session, session)
    await two.bind(signed.token, selectedOrigin, { id: 'after-years', title: 'Still paired' })
    assert.equal((await one.admit(signed.token, selectedOrigin))?.session?.id, 'after-years')
    await two.revoke(signed.device.id)
    assert.equal(await one.admit(signed.token, selectedOrigin), undefined)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
