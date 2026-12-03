import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

type Operation = { kind: 'install'; spec: string } | { kind: 'entry' | 'bundle'; enabled: boolean } | { kind: 'stop' }

async function eventually<T>(fn: () => Promise<T | undefined>, diagnostic: () => string, ms = 28_000): Promise<T> {
  const timeout = Date.now() + ms
  while (Date.now() < timeout) {
    const answer = await fn()
    if (answer !== undefined) return answer
    await sleep(125)
  }
  throw new Error(diagnostic())
}

test('stock DSH stays running on install, disable and enable; next cold boot takes over once', { timeout: 160_000 }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'dsh hot ')), patch = join(work, 'fixture.yml')
  const home = join(work, 'profile'), docs = join(work, 'Documents')
  const monitor = join(work, 'capture-parent.ts')
  const driver = join(work, 'plugin-operations.ts')
  const cli = resolve(process.env.DSH_CLI ?? '../dsh-runtime/node_modules/@deepseek-ai/dsh/lib/bin.js')
  const spec = process.env.DSH_PLUGIN_SPEC ?? 'file:' + fileURLToPath(new URL('..', import.meta.url))
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: work, USERPROFILE: work, DSH_HOME: home, PNPM_HOME: join(work, 'pnpm'),
    XDG_CACHE_HOME: join(work, 'cache'), DSH_RESTART_OPERATION_FIXTURE: work, npm_config_cache: join(work, 'npm-cache') }
  for (const name of ['INVOCATION_ID', 'JOURNAL_STREAM', 'LAUNCH_JOBKEY_LABEL', 'PM2_HOME', 'WINSW_EXECUTABLE',
    'NSSM_SERVICE_NAME', 'DOTNET_RUNNING_IN_CONTAINER', 'container', 'DSH_UNIVERSAL_RESTART_MODE']) delete env[name]
  const reserved = createServer()
  await new Promise<void>((ok, fail) => { reserved.once('error', fail); reserved.listen(0, '127.0.0.1', ok) })
  const address = reserved.address()
  assert.ok(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  await new Promise<void>(ok => reserved.close(() => ok()))
  const endpoint = origin + '/api/dsh-universal-restart'
  const children: ChildProcess[] = []
  const output: string[] = []
  const diagnostics = () => output.join('').replace(/\?token=[^\s]+/g, '?token=[redacted]').slice(-3500)
  const boot = () => {
    const proc = spawn(process.execPath, ['--import', pathToFileURL(monitor).href, cli, 'web', '--patch', patch, '--port', String(address.port), '--no-open'],
      { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe'] })
    children.push(proc)
    proc.stdout?.on('data', data => output.push(String(data)))
    proc.stderr?.on('data', data => output.push(String(data)))
    const exited = new Promise<number | null>((ok, reject) => { proc.once('error', reject); proc.once('exit', ok) })
    return { proc, exited }
  }
  const command = async (command: Operation) => {
    await rm(join(work, 'result.json'), { force: true })
    await writeFile(join(work, 'command.tmp'), JSON.stringify(command))
    await rename(join(work, 'command.tmp'), join(work, 'command.json'))
  }
  const ready = async () => Number(await readFile(join(work, 'ready'), 'utf8').catch(() => '0')) || undefined
  try {
    await mkdir(join(docs, 'deepseek-harness', 'default-workspace'), { recursive: true })
    await copyFile(new URL('./fixtures/plugin-operations.ts', import.meta.url), driver)
    await writeFile(monitor, `import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
if (process.env.DSH_RESTART_MANAGED_TOKEN) {
  const root = process.env.DSH_RESTART_OPERATION_FIXTURE!
  writeFileSync(join(root, 'helper.pid'), String(process.ppid))
  writeFileSync(join(root, 'managed.pid'), String(process.pid))
}
`)
    await writeFile(patch, [
      '- id: workspace-controller', '  config:', '    documentsDirectory: ' + JSON.stringify(docs),
      '- id: session-telemetry-otel', '  disabled: true',
      '- insert:', '    - id: restart-operations-fixture',
      '      name: ' + JSON.stringify(pathToFileURL(driver).href), '',
    ].join('\n'))
    const running = boot()
    assert.equal(await eventually(ready, diagnostics), running.proc.pid)
    const auth = await eventually(async () => {
      const login = output.join('').match(/http:\/\/[^?\s]+\?token=[\w-]+/g)?.filter(url => url.startsWith(origin + '/')).at(-1)
      if (!login) return
      const reply = await fetch(login, { redirect: 'manual' }).catch(() => null)
      const cookie = reply?.headers.getSetCookie().map(row => row.split(';')[0]).join('; ')
      return cookie || undefined
    }, diagnostics)
    async function hot(op: Operation, mounted: boolean, expectedPid = running.proc.pid) {
      await command(op)
      const row = await eventually(async () => {
        if (expectedPid === running.proc.pid && running.proc.exitCode !== null) throw new Error(`DSH exited during ${op.kind}: ${diagnostics()}`)
        const answer = await readFile(join(work, 'result.json'), 'utf8').catch(() => '')
        return answer ? JSON.parse(answer) : undefined
      }, diagnostics, 45_000)
      assert.equal(row.pid, expectedPid)
      assert.equal(row.outcome.application, 'applied', JSON.stringify(row.outcome))
      await sleep(950)
      if (expectedPid === running.proc.pid) assert.equal(running.proc.exitCode, null, `DSH exited after ${op.kind}: ${diagnostics()}`)
      assert.equal(await ready(), expectedPid)
      const response = await fetch(endpoint, { redirect: 'manual', headers: { Cookie: auth }, signal: AbortSignal.timeout(3000) })
      assert.equal(response.status, mounted ? 200 : 404, `Expected plugin route ${mounted ? 'mounted' : 'absent'}`)
    }
    await hot({ kind: 'install', spec }, true)
    await hot({ kind: 'entry', enabled: false }, false)
    await hot({ kind: 'entry', enabled: true }, true)
    await hot({ kind: 'bundle', enabled: false }, false)
    await hot({ kind: 'bundle', enabled: true }, true)
    await command({ kind: 'stop' })
    assert.equal(await Promise.race([running.exited, sleep(25_000, -1, { ref: false })]), 0)
    await rm(join(work, 'ready'), { force: true })
    const startup = boot()
    assert.equal(await Promise.race([startup.exited, sleep(25_000, -1, { ref: false })]), 0, diagnostics())
    const previous = new Set(children.map(p => p.pid))
    const next = await eventually(async () => {
      const pid = await ready()
      if (!pid || previous.has(pid)) return
      const response = await fetch(endpoint, { headers: { Cookie: auth }, signal: AbortSignal.timeout(1000) }).catch(() => null)
      return response?.status === 200 ? pid : undefined
    }, diagnostics)
    assert.notEqual(next, startup.proc.pid)
    await hot({ kind: 'entry', enabled: false }, false, next)
    await hot({ kind: 'entry', enabled: true }, true, next)
    const manual = await fetch(endpoint, { method: 'POST', headers: {
      Cookie: auth, Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'X-DSH-Restart-Confirm': '1',
    }, signal: AbortSignal.timeout(5000) })
    assert.equal(manual.status, 202)
    assert.equal((await manual.json()).progress, '/api/dsh-universal-restart/progress')
    const progressCookie = manual.headers.getSetCookie().map(row => row.split(';')[0]).join('; ')
    assert.ok(progressCookie)
    await eventually(async () => {
      const r = await fetch(endpoint + '/progress/status', { headers: { Cookie: progressCookie }, signal: AbortSignal.timeout(1000) }).catch(() => null)
      if (!r?.ok) return
      const status = await r.json()
      if (status.phase === 'failed') throw new Error(JSON.stringify(status))
      return status.phase === 'ready' ? true : undefined
    }, diagnostics)
    await command({ kind: 'stop' })
  } finally {
    const helper = Number(await readFile(join(work, 'helper.pid'), 'utf8').catch(() => ''))
    if (helper > 0) { try { process.kill(helper, 'SIGTERM') } catch {} }
    for (const child of children) if (child.exitCode === null) child.kill()
    if (helper > 0) await sleep(400)
    const managed = Number(await readFile(join(work, 'managed.pid'), 'utf8').catch(() => ''))
    if (managed > 0) { try { process.kill(managed, 'SIGTERM') } catch {} }
    await rm(work, { recursive: true, force: true, maxRetries: 7, retryDelay: 250 })
  }
})
