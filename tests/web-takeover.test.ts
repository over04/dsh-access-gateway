import assert from 'node:assert/strict'
import type { IncomingMessage } from 'node:http'
import { test } from 'node:test'
import { sameWebOriginPost } from '../lib/host/security.js'
import { launchArgs, targetPath, type Launch } from '../lib/host/web/protocol.js'

test('restart targets remain local and cannot reopen a credential URL', () => {
  assert.equal(targetPath('/chat/123?panel=tools#latest'), '/chat/123?panel=tools#latest')
  for (const path of ['//unknown.test/', '/\\unknown.test/', '/x/..//unknown.test/', '/%2f/unknown.test',
    '/chat?token=abc', '/api/dsh-universal-restart/progress', 'https://outside.test/']) assert.equal(targetPath(path), '/')
})
test('managed arguments retain the user invocation and ask the kernel for the private port', () => {
  const run: Launch = { pid: 2, execArgv: ['--import', '/a'], argv: ['dsh', 'web', '--port', '3040', '--trusted-host', 'dsh.example'],
    cwd: '/work', host: '10.0.0.8', port: 3040, publicUrl: 'https://dsh.example/ui/', trustHost: '10.0.0.8' }
  assert.deepEqual(launchArgs(run, true), [...run.execArgv, ...run.argv, '--host', '127.0.0.1', '--port', '0',
    '--public-url', run.publicUrl, '--trusted-host', run.trustHost])
  assert.ok(launchArgs(run, false).includes('--no-open'))
})
test('managed Web requires a same-origin explicit confirmation, including on LAN HTTP', () => {
  const req = { method: 'POST', headers: { host: '192.168.1.2:3040', origin: 'http://192.168.1.2:3040',
    'x-dsh-restart-confirm': '1' } } as unknown as IncomingMessage
  assert.equal(sameWebOriginPost(req), true)
  req.headers['sec-fetch-site'] = 'same-site'
  assert.equal(sameWebOriginPost(req), false)
  req.headers['sec-fetch-site'] = 'same-origin'
  req.headers.origin = 'https://untrusted.example'
  assert.equal(sameWebOriginPost(req), false)
})
