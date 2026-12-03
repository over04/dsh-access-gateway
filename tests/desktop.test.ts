import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { IncomingMessage } from 'node:http'
import { desktopArgs, desktopLaunchEnvironment, matchDesktop, sameIdentity } from '../lib/host/desktop-processes.js'
import { desktopTransport } from '../lib/host/security.js'

test('plan requires the official app and its own exact Desktop Host', () => {
  const exe = 'C:\\Apps\\DeepSeek Harness.exe'
  const target = { platform: 'win32' as const, appPid: 300, hostPid: 500, executable: exe }
  const app = { pid: 300, parent: 12, start: 'first', image: exe, command: `"${exe}" --remote-debugging-port=9275` }
  const host = { pid: 500, parent: 300, start: 'second', image: exe, command: `"${exe}" "C:\\Apps\\dsh-desktop-host\\lib\\index.js"` }
  assert.equal(matchDesktop(target, [{...app, image: 'C:\\Other\\DeepSeek Harness.exe'}, host], {}), null)
  assert.equal(matchDesktop(target, [app, {...host, parent: 301}], {}), null)
  assert.equal(matchDesktop(target, [app, {...host, command: 'unrelated.exe'}], {}), null)
  assert.equal(matchDesktop(target, [{...app, command: app.command + ' --type=renderer'}, host], {}), null)
  const plan = matchDesktop(target, [app, host], { DSH_DESKTOP_USER_DATA_DIR: 'C:\\Test Data' })
  assert.deepEqual(plan?.argv, ['--user-data-dir=C:\\Test Data', '--remote-debugging-port=9275', '--remote-debugging-address=127.0.0.1'])
  assert.equal(sameIdentity('win32', app, {...app, start: 'reused PID'}), false)
})
test('launch does not carry the helper run-as-Node mode into the GUI', () => {
  assert.deepEqual(desktopLaunchEnvironment({ ELECTRON_RUN_AS_NODE: '1', NODE_CHANNEL_FD: '7', DSH_HOME: '/temp/restart' }),
    { DSH_HOME: '/temp/restart' })
  assert.deepEqual(desktopArgs('DeepSeek Harness --remote-debugging-port=90000 --arbitrary=data', {}), [])
})
test('the native bridge cannot be substituted by a browser origin', () => {
  const local = { socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:3070' } } as IncomingMessage
  assert.equal(desktopTransport(local), true)
  assert.equal(desktopTransport({...local,headers: {...local.headers, origin: 'https://other.example'}} as IncomingMessage), false)
  assert.equal(desktopTransport({...local,headers: {...local.headers, 'sec-fetch-site': 'same-origin'}} as IncomingMessage), false)
})

test('Windows may quote an entire command-line argument', () => {
  assert.deepEqual(desktopArgs('"DeepSeek Harness.exe" "--user-data-dir=C:\\Test Data" "--remote-debugging-port=64735"', {}),
    ['--user-data-dir=C:\\Test Data', '--remote-debugging-port=64735', '--remote-debugging-address=127.0.0.1'])
})

test('Windows keeps an explicit ephemeral debugging port', () => {
  assert.deepEqual(desktopArgs('DeepSeek Harness.exe --remote-debugging-port=0', {}, 'win32'),
    ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'])
  assert.deepEqual(desktopArgs('DeepSeek Harness --remote-debugging-port=0', {}, 'darwin'), [])
})
