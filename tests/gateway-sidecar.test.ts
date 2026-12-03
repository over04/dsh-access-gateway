import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { DeviceBindings } from '../lib/host/gateway/bindings.js'
import { SettingsStore } from '../lib/host/gateway/settings.js'
import { desktopBackendFile, desktopTransitionFile, storeDesktop } from '../lib/host/gateway/desktop-state.js'
import { relayHeader } from '../lib/host/gateway/session-relay.js'
import { parsePush } from '../lib/host/gateway/push.js'

test('push subscriptions are limited to valid Web Push delivery origins and keys', () => {
  const keys = { p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url'),
    auth: Buffer.alloc(16, 2).toString('base64url') }
  assert.ok(parsePush({ endpoint: 'https://web.push.apple.com/fixture', keys }))
  for (const endpoint of ['http://web.push.apple.com/fixture', 'https://web.push.apple.com.attacker.test/path',
    'https://127.0.0.1/job', 'https://example.invalid/web-push', 'https://web.push.apple.com:8443/fixture']) {
    assert.equal(parsePush({ endpoint, keys }), undefined)
  }
})

test('the Desktop sidecar keeps the same entry while the DSH backend changes', { timeout: 20_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gateway-desktop-fixture-'))
  const bindings = new DeviceBindings(directory)
  const store = new SettingsStore(join(directory, 'settings.json'))
  const key = 'a'.repeat(64)
  const supplied: unknown[] = []
  const carrier = createServer(async (req, res) => {
    if (req.headers[relayHeader] !== key) { res.writeHead(403); res.end(); return }
    const body: Buffer[] = []
    for await (const bytes of req) body.push(bytes)
    supplied.push(JSON.parse(Buffer.concat(body).toString('utf8')))
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ latest: [], accepted: true }))
  })
  const portProbe = createServer()
  const listen = async (server: typeof carrier) => {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    return address.port
  }
  const sharing = await listen(portProbe)
  await new Promise<void>(resolve => portProbe.close(() => resolve()))
  const backendPort = await listen(carrier)
  const origin = `http://127.0.0.1:${sharing}`, mobile = origin + '/dsh-gateway/'
  const prefs = { sharing: true, desktopPort: sharing, bindAddress: '127.0.0.1', allowedHosts: ['127.0.0.1'] }
  let child: ReturnType<typeof spawn> | undefined
  try {
    await store.save(0, prefs)
    await storeDesktop(directory, desktopBackendFile, { port: backendPort, token: key, generation: 'one', pid: process.pid })
    child = spawn(process.execPath, [fileURLToPath(new URL('../lib/host/gateway/desktop-web.js', import.meta.url)), directory], { stdio: 'inherit' })
    let reply: Response | null = null
    for (let n = 0; n < 35 && !reply; n++) {
      reply = await fetch(mobile, { signal: AbortSignal.timeout(800) }).catch(() => null)
      if (!reply) await sleep(100)
    }
    assert.equal(reply?.status, 200)
    const { invitation } = await bindings.issue({ id: 'session-safe', title: 'Bound' })
    const headers = { Origin: origin, 'X-DSH-Gateway-Intent': '1', 'Content-Type': 'application/json' }
    const pair = await fetch(mobile + 'pair', { method: 'POST', headers, body: JSON.stringify({ invitation, name: 'Phone' }) })
    assert.equal(pair.status, 200)
    const credential = pair.headers.getSetCookie()[0]!.split(';')[0]!
    const sent = await fetch(mobile + 'message', { method: 'POST', headers: { ...headers, Cookie: credential },
      body: JSON.stringify({ id: 'message-1', text: 'Hello', sessionId: 'other-session' }) })
    assert.equal(sent.status, 200)
    assert.deepEqual(supplied.at(-1), { kind: 'message', sessionId: 'session-safe', text: 'Hello', id: 'message-1' })
    await rm(join(directory, desktopBackendFile))
    await storeDesktop(directory, desktopTransitionFile, { phase: 'restarting', timestamp: Date.now(), lines: [{ text: 'Stopping Desktop Host' }] })
    await sleep(900)
    const during = await fetch(mobile + 'state', { headers: { Cookie: credential } }).then(r => r.json())
    assert.equal(during.phase, 'restarting')
    assert.equal(during.lines[0].text, 'Stopping Desktop Host')
    assert.equal((await fetch(mobile)).status, 200)
    const owner = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    assert.ok(owner.pid)
    try {
      await storeDesktop(directory, desktopBackendFile, { port: backendPort, token: key, generation: 'next', pid: owner.pid })
      await rm(join(directory, desktopTransitionFile))
      await sleep(900)
      const after = await fetch(mobile + 'state', { headers: { Cookie: credential } }).then(r => r.json())
      assert.equal(after.phase, 'ready')
      assert.equal(after.session.id, 'session-safe')
      const exited = new Promise(resolve => child!.once('exit', resolve))
      owner.kill('SIGKILL')
      const success = await Promise.race([exited.then(() => true), sleep(4000, false, { ref: false })])
      assert.equal(success, true, 'the listener exits after an unexpected backend process death')
      assert.ok(await fetch(mobile, { signal: AbortSignal.timeout(500) }).then(() => false).catch(() => true))
    } finally { if (owner.exitCode === null && owner.signalCode === null) owner.kill() }
  } finally {
    child?.kill()
    carrier.closeAllConnections(); carrier.close()
    await rm(directory, { recursive: true, force: true })
  }
})
