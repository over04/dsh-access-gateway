import assert from 'node:assert/strict'
import { spawn, execFileSync, spawnSync } from 'node:child_process'
import { access, mkdtemp, mkdir, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium, type Browser, type Page } from 'playwright'

const endpoint = '/api/dsh-universal-restart'
type Processes = { app: number; host: number }
type ProcessInfo = { pid: number; ppid: number; command: string }
function processes(): ProcessInfo[] {
  if (process.platform === 'win32') {
    const result = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name = 'DeepSeek Harness.exe'\" | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress"],
    { encoding: 'utf8' }).trim()
    if (!result) return []
    const rows = JSON.parse(result) as { ProcessId: number; ParentProcessId: number; CommandLine: string | null } | { ProcessId: number; ParentProcessId: number; CommandLine: string | null }[]
    return (Array.isArray(rows) ? rows : [rows]).map(row => ({ pid: row.ProcessId, ppid: row.ParentProcessId, command: row.CommandLine ?? '' }))
  }
  return execFileSync('ps', ['-Aww', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' }).split('\n')
    .flatMap(line => {
      const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
      return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), command: m[3]! }] : []
    })
}

async function waitFor<T>(description: string, poll: () => Promise<T | undefined>, timeout = 60_000): Promise<T> {
  const end = Date.now() + timeout
  let last: unknown
  while (Date.now() < end) {
    try {
      const value = await poll()
      if (value !== undefined) return value
    } catch (error) { last = error }
    await sleep(450)
  }
  throw new Error('Timed out waiting for ' + description, { cause: last })
}
async function freePort(): Promise<number> {
  const server = createServer()
  return new Promise((ok, fail) => {
    server.on('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') return fail(new Error('No CDP port'))
      server.close(() => ok(address.port))
    })
  })
}
async function attach(port: number): Promise<Browser> {
  return waitFor('official Desktop Chromium endpoint', async () => {
    const url = 'http://127.0.0.1:' + port
    if (!(await fetch(url + '/json/version', { signal: AbortSignal.timeout(1_500) })).ok) return
    return chromium.connectOverCDP(url, { timeout: 2_000 })
  })
}
type InstalledStatus = { instance?: unknown; supported?: unknown }
async function livePage(browser: Browser): Promise<{ page: Page; status: InstalledStatus; http: number }> {
  return waitFor('official Desktop workspace and plugin endpoint', async () => {
    for (const p of browser.contexts().flatMap(c => c.pages())) {
      // Fresh workspaces may show the official welcome window. No account is used.
      const skip = p.getByRole('button', { name: /Set up later|稍后设置|稍后配置/i })
      if (await skip.first().isVisible()) { await skip.first().click(); continue }
      if (p.url().startsWith('dsh-app://shell/') || (p.url().startsWith('file:') && p.url().endsWith('/welcome.html'))) {
        const apiKey = p.getByRole('button', { name: /^(Add API Key|添加 API Key|添加 API 密钥)$/i })
        if (await apiKey.first().isVisible()) await apiKey.first().click()
        continue
      }
      if (!p.url().startsWith('dsh-app://app/')) continue
      const status = await p.evaluate(async path => {
        const response = await fetch(path, { cache: 'no-store', credentials: 'same-origin' })
        return { status: await response.json().catch(() => ({})), http: response.status }
      }, endpoint)
      // The shell can navigate to the workspace before the Host is ready.
      if (status.http === 503) throw new Error('Official Desktop Host is not ready (HTTP 503)')
      return { page: p, ...status }
    }
  }, 110_000)
}
function hostPids(app: number): Processes | undefined {
  const hosts = processes().filter(row => row.ppid === app && /dsh-desktop-host[\\/]lib[\\/]index\.js/.test(row.command))
  if (hosts.length === 1) return { app, host: hosts[0]!.pid }
}
test('signed official Desktop: real application and Host restart', { timeout: 240_000 }, async () => {
  const bin = process.env.DSH_DESKTOP_BIN
  const cli = process.env.DSH_DESKTOP_CLI
  assert.ok(bin && cli, 'Official Desktop fixture must be installed')
  const dir = await mkdtemp(join(tmpdir(), 'dsh-native-e2e-'))
  const userData = join(dir, 'browser')
  const env = { ...process.env, DSH_HOME: join(dir, 'dsh'), DSH_DESKTOP_USER_DATA_DIR: userData,
    DEEPSEEK_API_KEY: 'sk-test-desktop-fixture', DEEPSEEK_BASE_URL: 'http://127.0.0.1:1' }
  const spec = process.env.DSH_PLUGIN_SPEC ?? ('file:' + resolve('.'))
  const testPids = new Set<number>()
  let browser: Browser | undefined
  try {
    await mkdir(env.DSH_HOME, { recursive: true })
    await mkdir(userData, { recursive: true })
    const port = await freePort()
    const launchArgs = ['--remote-debugging-port=' + port, '--remote-debugging-address=127.0.0.1',
      '--user-data-dir=' + userData, '--lang=en-US']
    const bootstrap = spawn(bin, launchArgs, { env, stdio: 'ignore' })
    bootstrap.on('error', error => console.error('Official Desktop profile initialization error:', error.message))
    assert.ok(bootstrap.pid, 'Official Desktop bootstrap app launched')
    const bootstrapPid = bootstrap.pid
    testPids.add(bootstrapPid)
    const bootPids = await waitFor('profile initialized by official Desktop', async () => {
      await access(join(env.DSH_HOME, 'profiles', 'desktop', 'package.json'))
      return hostPids(bootstrapPid)
    })
    testPids.add(bootPids.host)
    console.log('Initial Desktop profile', bootPids)
    const initial = await attach(port)
    try {
      const browserSession = await initial.newBrowserCDPSession()
      await browserSession.send('Browser.close').catch(() => {})
    } catch {}
    try {
      await waitFor('first Desktop process to quit', async () =>
        bootstrap.exitCode !== null || bootstrap.signalCode !== null ? true : undefined, 8_000)
    } catch {
      // Test profile only: this cleanup is not the restart under test.
      for (const pid of [bootPids.host, bootPids.app]) {
        try { process.kill(pid, 'SIGTERM') } catch {}
      }
      await waitFor('isolated first Desktop and Host to exit', async () => {
        return processes().some(row => row.pid === bootPids.app || row.pid === bootPids.host) ? undefined : true
      }, 15_000)
    }
    testPids.delete(bootPids.host)
    testPids.delete(bootPids.app)
    const installArgs = ['plugin', '--profile', 'desktop', 'add', spec]
    if (process.platform === 'win32') {
      assert.ok(!/["&|<>%!^\r\n]/.test(cli + spec), 'Fixture paths must be shell-safe')
      const line = '"' + cli + '" ' + installArgs.slice(0, -1).join(' ') + ' "' + spec + '"'
      const result = spawnSync('cmd.exe', ['/d', '/s', '/c', '"' + line + '"'], { env, stdio: 'inherit', windowsVerbatimArguments: true, timeout: 90_000 })
      if (result.error) throw result.error
      assert.equal(result.status, 0, 'Packaged Windows Desktop CLI install')
    } else execFileSync(cli, installArgs, { env, stdio: 'inherit', timeout: 90_000 })
    const app = spawn(bin, launchArgs, { env, stdio: 'ignore' })
    app.on('error', error => { console.error('Official Desktop launch failed:', error.message) })
    assert.ok(app.pid, 'Official Desktop process launched')
    const appPid = app.pid
    testPids.add(appPid)
    browser = await attach(port)
    const first = await livePage(browser)
    const original = await waitFor('official Desktop Host PID', async () => hostPids(appPid))
    testPids.add(original.host)
    console.log('Desktop capability', { platform: process.platform, renderer: 'dsh-app://app/', http: first.http, supported: first.status.supported, ...original })
    assert.equal(first.http, 200, 'Plugin must load into official Desktop and admit its local renderer')
    assert.equal(first.status.supported, true, 'Official Desktop Host exposes no compatible restart capability; no forced exit was attempted')
    const editor = first.page.locator('[data-composer-input][contenteditable="true"]:visible').first()
    const fixtureText = 'Official Desktop restart fixture'
    await editor.fill(fixtureText)
    await editor.press('Enter')
    await first.page.getByText(fixtureText, { exact: true }).first().waitFor()
    const trigger = first.page.locator('button[data-signed-out][aria-haspopup="menu"]:visible').first()
    await trigger.click()
    await first.page.getByRole('menuitem', { name: /^(Restart|重启)$/ }).click()
    const dialog = first.page.getByRole('dialog', { name: /^(Restart DSH\?|重启 DSH？)$/ })
    await dialog.getByRole('button', { name: /^(Cancel|取消)$/ }).click()
    assert.deepEqual(hostPids(appPid), original, 'Cancel must leave both PIDs unchanged')
    await trigger.click()
    await first.page.getByRole('menuitem', { name: /^(Restart|重启)$/ }).click()
    await dialog.getByRole('button', { name: /^(Restart|重启)$/ }).click()
    const newPair = await waitFor('new official Desktop and Host PIDs', async () => {
      const list = processes()
      if (list.some(row => row.pid === original.app || row.pid === original.host)) return
      const owner = list.find(row => row.pid !== original.app && row.command.includes('--user-data-dir=' + userData)
        && !row.command.includes('--type='))
      return owner && hostPids(owner.pid)
    })
    testPids.add(newPair.app)
    testPids.add(newPair.host)
    const reopened = await attach(port)
    browser = reopened
    const next = await livePage(reopened)
    assert.notEqual(next.status.instance, first.status.instance)
    const session = next.page.getByText(fixtureText, { exact: true }).first()
    await session.waitFor({ timeout: 30_000 })
    if (!(await next.page.locator('[data-conversation-scroll]').getByText(fixtureText, { exact: true }).count())) {
      await session.click()
    }
    await next.page.locator('[data-conversation-scroll]').getByText(fixtureText, { exact: true }).waitFor()
    console.log('Official Desktop restarted', { original, relaunched: newPair, session: 'reopened' })
  } finally {
    await browser?.close().catch(() => {})
    for (const pid of [...testPids].reverse()) {
      try { process.kill(pid, 'SIGTERM') } catch {}
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {})
  }
})
