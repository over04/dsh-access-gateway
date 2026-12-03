import assert from 'node:assert/strict'
import { spawn, execFileSync, spawnSync } from 'node:child_process'
import { access, mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium, type Browser, type Page } from 'playwright'

const endpoint = '/api/dsh-access-gateway'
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
type DebugConnection = { browser: Browser; port: number; marker?: string }
async function attach(port: number, userData: string, previous?: string): Promise<DebugConnection> {
  return waitFor('official Desktop Chromium endpoint', async () => {
    let activePort = port
    let marker: string | undefined
    if (port === 0) {
      const file = await readFile(join(userData, 'DevToolsActivePort'), 'utf8')
      const [portLine, socketPath] = file.trim().split(/\r?\n/)
      if (!portLine || !/^\d{1,5}$/.test(portLine) || !socketPath?.startsWith('/devtools/browser/')) return
      activePort = Number(portLine)
      if (activePort < 1 || activePort > 65535) return
      marker = portLine + '/' + socketPath
      if (marker === previous) return
    }
    const url = 'http://127.0.0.1:' + activePort
    if (!(await fetch(url + '/json/version', { signal: AbortSignal.timeout(1_500) })).ok) return
    return { browser: await chromium.connectOverCDP(url, { timeout: 2_000 }), port: activePort,
      ...(marker === undefined ? {} : { marker }) }
  })
}
function windowsListenerDiagnostic(pid: number): { total: number; loopback: number } | undefined {
  if (process.platform !== 'win32' || !Number.isSafeInteger(pid) || pid <= 1) return
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$rows=@(Get-NetTCPConnection -OwningProcess " + pid + " -State Listen -ErrorAction SilentlyContinue); " +
      "[pscustomobject]@{total=$rows.Count;loopback=@($rows | Where-Object LocalAddress -in @('127.0.0.1','::1')).Count} | ConvertTo-Json -Compress"],
    { encoding: 'utf8', timeout: 4_000 })
    const result = JSON.parse(out) as { total: number; loopback: number }
    return result
  } catch { return undefined }
}
type InstalledStatus = { instance?: unknown; supported?: unknown; desktop?: unknown }
async function livePage(browser: Browser): Promise<{ page: Page; status: InstalledStatus; http: number }> {
  const reported = new Set<string>()
  return waitFor('official Desktop workspace and plugin endpoint', async () => {
    for (const p of browser.contexts().flatMap(c => c.pages())) {
      // Fresh workspaces may show the official welcome window. No account is used.
      const type = p.url().startsWith('dsh-app://app/') ? 'native workspace'
        : (p.url().startsWith('dsh-app://shell/') || (p.url().startsWith('file:') && p.url().endsWith('/welcome.html'))) ? 'welcome' : 'loading'
      if (!reported.has(type)) { reported.add(type); console.log('Saw Desktop target:', type) }
      const skip = p.getByRole('button', { name: /Set up later|稍后设置|稍后配置/i })
      if (await skip.first().isVisible()) { await skip.first().click({ timeout: 2_000 }); continue }
      if (p.url().startsWith('dsh-app://shell/') || (p.url().startsWith('file:') && p.url().endsWith('/welcome.html'))) {
        const apiKey = p.getByRole('button', { name: /^(Add API Key|添加 API Key|添加 API 密钥)$/i })
        if (await apiKey.first().isVisible()) await apiKey.first().click({ timeout: 2_000 })
        continue
      }
      if (!p.url().startsWith('dsh-app://app/')) continue
      const status = await p.evaluate(async path => {
        const response = await fetch(path, { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(2_000) })
        const { instance, supported, desktop } = await response.json().catch(() => ({})) as InstalledStatus
        return { status: { instance, supported, desktop }, http: response.status }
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
test('signed official Desktop: forced restart replaces the exact app and Host and reopens the session', { timeout: 300_000 }, async () => {
  const bin = process.env.DSH_DESKTOP_BIN
  const cli = process.env.DSH_DESKTOP_CLI
  assert.ok(bin && cli, 'Official Desktop fixture must be installed')
  const dir = await mkdtemp(join(tmpdir(), 'dsh-native-e2e-'))
  const userData = join(dir, 'browser')
  const env = { ...process.env, DSH_HOME: join(dir, 'dsh'), DSH_DESKTOP_USER_DATA_DIR: userData,
    DEEPSEEK_API_KEY: 'sk-test-desktop-fixture', DEEPSEEK_BASE_URL: 'http://127.0.0.1:1' }
  const spec = process.env.DSH_PLUGIN_SPEC ?? ('file:' + resolve('.'))
  if (process.env.CI) assert.match(spec, /^git\+https:\/\/github\.com\/over04\/dsh-access-gateway\.git#[a-f0-9]{40}$/, 'Native CI must install an exact candidate hash')
  const testPids = new Set<number>()
  let browser: Browser | undefined
  try {
    await mkdir(env.DSH_HOME, { recursive: true })
    await mkdir(userData, { recursive: true })
    const port = process.platform === 'win32' ? 0 : await freePort()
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
    const initial = await attach(port, userData)
    try {
      const browserSession = await initial.browser.newBrowserCDPSession()
      await Promise.race([browserSession.send('Browser.close').catch(() => {}), sleep(3_000)])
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
    if (port === 0) await rm(join(userData, 'DevToolsActivePort'), { force: true })
    const installArgs = ['plugin', '--profile', 'desktop', 'add', spec]
    if (process.platform === 'win32') {
      assert.ok(!/["&|<>%!^\r\n]/.test(cli + spec), 'Fixture paths must be shell-safe')
      const line = '"' + cli + '" ' + installArgs.slice(0, -1).join(' ') + ' "' + spec + '"'
      const result = spawnSync('cmd.exe', ['/d', '/s', '/c', '"' + line + '"'], { env, stdio: 'inherit', windowsVerbatimArguments: true, timeout: 90_000 })
      if (result.error) throw result.error
      assert.equal(result.status, 0, 'Packaged Windows Desktop CLI install')
    } else execFileSync(cli, installArgs, { env, stdio: 'inherit', timeout: 90_000 })
    const app = spawn(bin, launchArgs, { env, stdio: 'ignore' })
    const oldExit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(done => {
      app.once('exit', (code, signal) => done({ code, signal }))
    })
    app.on('error', error => { console.error('Official Desktop launch failed:', error.message) })
    assert.ok(app.pid, 'Official Desktop process launched')
    const appPid = app.pid
    testPids.add(appPid)
    const originalConnection = await attach(port, userData, initial.marker)
    browser = originalConnection.browser
    const first = await livePage(browser)
    const original = await waitFor('official Desktop Host PID', async () => hostPids(appPid))
    testPids.add(original.host)
    console.log('Desktop capability', { platform: process.platform, renderer: 'dsh-app://app/', http: first.http,
      desktop: first.status.desktop, supported: first.status.supported, ...original })
    assert.equal(first.http, 200, 'Plugin must load into official Desktop and admit its local renderer')
    assert.equal(first.status.desktop, true, 'Must use the Desktop implementation, not the Web fallback')
    assert.equal(first.status.supported, true, 'Desktop force restart is unavailable; no process was killed')
    assert.equal(typeof first.status.instance, 'string', 'Report an opaque Host instance identifier')
    let restartPosts = 0
    first.page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === endpoint) {
        restartPosts += 1
        console.log('Native Desktop restart POST observed', { count: restartPosts })
      }
    })
    first.page.on('response', response => {
      if (response.request().method() !== 'POST' || new URL(response.url()).pathname !== endpoint) return
      console.log('Native Desktop restart response', { http: response.status() })
      if (response.ok()) return
      void response.json().then((body: unknown) => {
        if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' &&
            /^[a-z-]{1,48}$/.test(body.error)) console.log('Native Desktop restart failure code:', body.error)
      }).catch(() => {})
    })
    const editor = first.page.locator('[data-composer-input][contenteditable="true"]:visible').first()
    const fixtureText = 'Official Desktop restart fixture'
    await editor.fill(fixtureText)
    await editor.press('Enter')
    const originalTranscript = first.page.locator('[data-conversation-scroll]').getByText(fixtureText, { exact: true })
    await originalTranscript.waitFor({ timeout: 20_000 })
    const originalUrl = new URL(first.page.url())
    const originalSessionLink = originalUrl.pathname + originalUrl.search + originalUrl.hash
    let mobileOrigin: string | undefined
    let device: string | undefined
    const gatewaySettings = '/api/dsh-access-gateway/settings'
    async function gatewayAdmin(page: Page, payload?: object) {
      return page.evaluate(async ({ path, body }) => {
        const reply = await fetch(path, body === undefined ? {} : { method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-DSH-Restart-Confirm': '1' }, body: JSON.stringify(body) })
        return { status: reply.status, data: await reply.json() }
      }, { path: gatewaySettings, body: payload })
    }
    if (process.env.DSH_GATEWAY_VERIFY === '1') {
      const previous = await gatewayAdmin(first.page)
      assert.equal(previous.status, 200, JSON.stringify(previous))
      assert.equal(previous.data.platform, 'desktop')
      const sharingPort = await freePort()
      mobileOrigin = 'http://127.0.0.1:' + sharingPort
      const enabled = await gatewayAdmin(first.page, { revision: previous.data.revision, preferences: {
        ...previous.data.preferences, port: sharingPort, sharing: true, allowedHosts: ['127.0.0.1'],
      } })
      assert.equal(enabled.status, 200, JSON.stringify(enabled))
      const issued = await gatewayAdmin(first.page, { action: 'pair-code', address: '127.0.0.1' })
      assert.equal(issued.status, 200, JSON.stringify(issued))
      const url = new URL(issued.data.url)
      const invitation = new URLSearchParams(url.hash.slice(1)).get('invite')
      const pair = await fetch(mobileOrigin + '/dsh-gateway/pair', { method: 'POST', headers: {
        'Content-Type': 'application/json', Origin: mobileOrigin, 'X-DSH-Gateway-Intent': '1',
      }, body: JSON.stringify({ invitation, name: 'Official Desktop test phone' }) })
      assert.equal(pair.status, 200, await pair.clone().text())
      device = pair.headers.getSetCookie()[0]?.split(';')[0]
      assert.ok(device)
      const pendingDevice = await fetch(mobileOrigin + '/dsh-gateway/state')
      assert.equal(pendingDevice.status, 401)
      const offered = await fetch(mobileOrigin + '/dsh-gateway/sessions', { headers: { Cookie: device } })
      assert.equal(offered.status, 200)
      const selected = (await offered.json()).sessions?.[0]
      assert.ok(selected?.id)
      const bound = await fetch(mobileOrigin + '/dsh-gateway/session', { method: 'POST', headers: {
        'Content-Type': 'application/json', Origin: mobileOrigin, 'X-DSH-Gateway-Intent': '1', Cookie: device,
      }, body: JSON.stringify({ id: selected.id }) })
      assert.equal(bound.status, 200)
      const prompt = { id: 'native-desktop-gateway-message', text: 'Official Desktop gateway phone message' }
      const send = await fetch(mobileOrigin + '/dsh-gateway/message', { method: 'POST', headers: {
        'Content-Type': 'application/json', Origin: mobileOrigin, 'X-DSH-Gateway-Intent': '1', Cookie: device,
      }, body: JSON.stringify(prompt) })
      assert.equal(send.status, 200, await send.clone().text())
      await first.page.locator('[data-conversation-scroll]').getByText(prompt.text, { exact: true }).waitFor({ timeout: 15_000 })
    }
    const readDebugFlag = (pid: number) => {
      const command = processes().find(row => row.pid === pid)?.command ?? ''
      const values = [...command.matchAll(/--remote-debugging-port(?:=|\s+)"?(\d{1,5})/g)].map(match => match[1])
      return { matchesOriginalPort: values.includes(String(port)), forms: values.length,
        quotedSwitch: command.includes('"--remote-debugging-port='),
        splitSwitch: /--remote-debugging-port\s+/.test(command) }
    }
    console.log('Native Desktop original debug switch', readDebugFlag(original.app))
    const trigger = first.page.locator('button[data-signed-out][aria-haspopup="menu"]:visible').first()
    await trigger.click()
    await first.page.getByRole('menuitem', { name: /^(Restart|重启)$/ }).click()
    const dialog = first.page.getByRole('dialog', { name: /^(Restart DSH\?|重启 DSH？)$/ })
    await dialog.getByRole('button', { name: /^(Cancel|取消)$/ }).click()
    await dialog.waitFor({ state: 'hidden' })
    await sleep(800)
    assert.equal(restartPosts, 0, 'Cancel must send no restart request')
    assert.deepEqual(hostPids(appPid), original, 'Cancel must leave both exact PIDs unchanged')
    await trigger.click()
    await first.page.getByRole('menuitem', { name: /^(Restart|重启)$/ }).click()
    try { await dialog.getByRole('button', { name: /^(Restart|重启)$/ }).click() }
    catch (error) {
      // Force termination can close the Playwright connection before click settles.
      if (!(error instanceof Error) || !/closed|disconnected/i.test(error.message)) throw error
    }
    const newPair = await waitFor('new official Desktop and Host PIDs', async () => {
      const list = processes()
      if (list.some(row => row.pid === original.app || row.pid === original.host)) return
      const owner = list.find(row => row.pid !== original.app && row.command.includes('--user-data-dir=' + userData)
        && !row.command.includes('--type='))
      return owner && hostPids(owner.pid)
    })
    testPids.delete(original.app)
    testPids.delete(original.host)
    testPids.add(newPair.app)
    testPids.add(newPair.host)
    assert.notEqual(newPair.app, original.app)
    assert.notEqual(newPair.host, original.host)
    const ended = await oldExit
    if (process.platform === 'darwin') assert.equal(ended.signal, 'SIGKILL', 'macOS app must be force-terminated')
    else assert.ok(ended.signal !== null || (ended.code !== null && ended.code !== 0),
      'Windows app must not exit through its normal graceful code 0 path')
    assert.equal(restartPosts, 1, 'Only the confirmed action submitted a restart request')
    if (mobileOrigin && device) {
      const shared = await fetch(mobileOrigin + '/dsh-gateway/state', { headers: { Cookie: device } })
      assert.equal(shared.status, 200)
      assert.ok((await shared.json()).session?.id, 'The phone retains its paired session while the Desktop Host changes')
    }
    console.log('Native Desktop replacement processes', { original, relaunched: newPair, oldAppExit: ended,
      debugPort: readDebugFlag(newPair.app) })
    const reopened = await attach(port, userData, originalConnection.marker).catch((error: unknown) => {
      if (process.platform === 'win32') {
        console.log('Replacement Desktop listening sockets', windowsListenerDiagnostic(newPair.app))
      }
      throw error
    })
    console.log('Native Desktop DevTools reconnected', { newEndpoint: reopened.port !== originalConnection.port,
      ephemeral: port === 0 })
    browser = reopened.browser
    const next = await livePage(browser)
    assert.equal(next.http, 200)
    assert.equal(next.status.desktop, true)
    assert.equal(typeof next.status.instance, 'string')
    assert.notEqual(next.status.instance, first.status.instance)
    const reopenedTranscript = next.page.locator('[data-conversation-scroll]').getByText(fixtureText, { exact: true })
    let automatic = false
    try {
      await reopenedTranscript.waitFor({ timeout: 6_000 })
      automatic = true
    } catch {
      // Explicitly reopen the saved conversation if Desktop restored its home screen.
      const session = next.page.getByText(fixtureText, { exact: true }).first()
      await session.waitFor({ timeout: 20_000 })
      await session.click()
      await reopenedTranscript.waitFor({ timeout: 20_000 })
    }
    if (originalSessionLink !== '/') {
      const url = new URL(next.page.url())
      assert.equal(url.pathname + url.search + url.hash, originalSessionLink, 'Reopened exact session route')
    }
    if (mobileOrigin && device) {
      await waitFor('phone reconnects to the relaunched Desktop', async () => {
        const state = await fetch(mobileOrigin + '/dsh-gateway/state', { headers: { Cookie: device! } })
        return (await state.json()).phase === 'ready' ? true : undefined
      })
      const current = await gatewayAdmin(next.page)
      const disabled = await gatewayAdmin(next.page, { revision: current.data.revision, preferences: { ...current.data.preferences, sharing: false } })
      assert.equal(disabled.status, 200)
    }
    console.log('Official Desktop force restart verified', {
      original, relaunched: newPair, oldAppExit: ended,
      session: automatic ? 'restored automatically' : 'reopened from saved history',
    })
  } finally {
    await browser?.close().catch(() => {})
    for (const pid of [...testPids].reverse()) {
      try { process.kill(pid, 'SIGTERM') } catch {}
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {})
  }
})
