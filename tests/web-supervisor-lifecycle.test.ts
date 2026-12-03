import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('Web supervisor releases its listener after its running DSH backend is killed', { timeout: 15_000 }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'gateway-web-lifecycle-'))
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer().once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      assert.ok(addr && typeof addr === 'object')
      server.close(() => resolve(addr.port))
    })
  })
  const backend = join(work, 'backend.cjs')
  const pidFile = join(work, 'backend.pid')
  const supervisorFile = fileURLToPath(new URL('../lib/host/web/supervisor.js', import.meta.url))
  const launcher = join(work, 'launch.cjs')
  await writeFile(backend, `
    const fs = require('node:fs'), http = require('node:http');
    const server = http.createServer((req, res) => res.end('fixture'));
    server.listen(0, '127.0.0.1', () => {
      fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
      process.send({ type:'started', host:'127.0.0.1', port:server.address().port });
    });
  `)
  await writeFile(launcher, `
    const { spawn } = require('node:child_process');
    const child = spawn(process.execPath, [${JSON.stringify(supervisorFile)}], { detached: true, stdio:['ignore','ignore','ignore','ipc'] });
    child.send({ pid:process.pid, argv:[${JSON.stringify(backend)}], execArgv:[], cwd:${JSON.stringify(work)},
      host:'127.0.0.1', port:${port}, publicUrl:'http://127.0.0.1:${port}/' });
    child.on('message', value => { if (value === 'prepared') { console.log(child.pid); child.disconnect(); child.unref() } });
  `)
  let owner = 0, daemon = 0
  const uri = 'http://127.0.0.1:' + port + '/'
  try {
    const original = spawn(process.execPath, [launcher], { stdio: ['ignore', 'pipe', 'inherit'] })
    let output = ''
    original.stdout!.on('data', data => { output += data })
    const code = await new Promise(resolve => original.once('exit', resolve))
    assert.equal(code, 0)
    daemon = Number(output.trim())
    assert.ok(daemon > 1)
    let ready = false
    for (let retries = 0; retries < 80 && !ready; retries++) {
      ready = await fetch(uri, { signal: AbortSignal.timeout(400) }).then(r => r.ok).catch(() => false)
      if (!ready) await sleep(80)
    }
    assert.ok(ready)
    owner = Number(await readFile(pidFile, 'utf8'))
    assert.ok(owner > 1)
    process.kill(owner, 'SIGKILL')
    for (let retries = 0; retries < 35; retries++) {
      const listening = await fetch(uri, { signal: AbortSignal.timeout(400) }).then(() => true).catch(() => false)
      if (!listening) return
      await sleep(100)
    }
    assert.fail('the supervisor kept the public port after an unplanned backend exit')
  } finally {
    for (const pid of [owner, daemon]) if (pid > 1) try { process.kill(pid, 'SIGKILL') } catch {}
    await rm(work, { recursive: true, force: true })
  }
})
