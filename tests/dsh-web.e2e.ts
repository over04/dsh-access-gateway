import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { get as httpGet, type IncomingHttpHeaders } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium, devices, webkit } from 'playwright'
import { fixtureProxy } from './fixtures/reverse-proxy.ts'

function completion(child: ChildProcess) {
  return new Promise<number | null>((ok, fail) => {
    child.once('error', fail)
    child.once('exit', ok)
  })
}

function probeEntry(entry: string, headers: Record<string, string>) {
  return new Promise<{ status: number | undefined; headers: IncomingHttpHeaders }>((resolve, reject) => {
    const req = httpGet(entry, { headers }, response => {
      response.resume()
      resolve({ status: response.statusCode, headers: response.headers })
    })
    req.setTimeout(5000, () => req.destroy(new Error('entry probe timed out')))
    req.on('error', reject)
  })
}

async function freePort(host: string) {
  const server = createServer()
  return new Promise<number>((ok, fail) => {
    server.on('error', fail)
    server.listen(0, host, () => {
      const address = server.address()
      if (!address || typeof address === 'string') return fail(new Error('No TCP port'))
      server.close(() => ok(address.port))
    })
  })
}

test('installed Web plugin cancels without effects and restarts the actual DSH process', { timeout: 180_000 }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'dsh restart e2e '))
  const home = join(work, 'dsh')
  const documents = join(work, 'Documents')
  const workspace = join(documents, 'deepseek-harness', 'default-workspace')
  const patch = join(work, 'test-config.yml')
  const pidFile = join(work, 'pids.txt')
  const cli = resolve(process.env.DSH_CLI ?? '../dsh-runtime/node_modules/@deepseek-ai/dsh/lib/bin.js')
  const packageRoot = fileURLToPath(new URL('..', import.meta.url))
  const runner = join(work, 'launch.mjs')
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: work, USERPROFILE: work, DSH_HOME: home, PNPM_HOME: join(work, 'pnpm'),
    XDG_CACHE_HOME: join(work, 'cache'), DEEPSEEK_API_KEY: 'sk-restart-local-test', DEEPSEEK_BASE_URL: 'http://127.0.0.1:1',
    DSH_RESTART_TEST_PID: pidFile, DSH_RESTART_TEST_HELPER: join(work, 'helper.pid'), DSH_RESTART_TEST_CLI: cli, npm_config_cache: join(work, 'npm-cache') }
  // The test launches DSH directly. Do not inherit service-manager markers
  // from the Actions runner service, which does not supervise this DSH child.
  for (const key of ['INVOCATION_ID', 'JOURNAL_STREAM', 'LAUNCH_JOBKEY_LABEL', 'PM2_HOME',
    'WINSW_EXECUTABLE', 'NSSM_SERVICE_NAME', 'DOTNET_RUNNING_IN_CONTAINER', 'container',
    'DSH_ACCESS_GATEWAY_MODE']) delete env[key]
  const bind = process.env.DSH_RESTART_BIND ?? '127.0.0.1'
  const privateOrigin = 'http://' + bind + ':' + await freePort(bind)
  const base = process.env.DSH_RESTART_TEST_PROXY === '1' ? '/dsh' : ''
  const edge = base ? await fixtureProxy(privateOrigin, base) : undefined
  const origin = edge?.origin ?? privateOrigin
  const entry = origin + base + '/'
  const endpoint = base + '/api/dsh-access-gateway'
  const progress = endpoint + '/progress'
  const helperFile = join(work, 'helper.pid')
  const output: string[] = []
  let original: ChildProcess | undefined
  let relaunchedPid: number | undefined
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
  try {
    await mkdir(workspace, { recursive: true })
    await writeFile(patch, '- id: workspace-controller\n  config:\n    documentsDirectory: ' +
      JSON.stringify(documents) + '\n- id: session-telemetry-otel\n  disabled: true\n')
    await writeFile(runner, `import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
let count = 0; try { count = readFileSync(process.env.DSH_RESTART_TEST_PID, 'utf8').trim().split('\\n').length; } catch {}
appendFileSync(process.env.DSH_RESTART_TEST_PID, String(process.pid)+'\\n');
if (process.env.DSH_RESTART_MANAGED_TOKEN) writeFileSync(process.env.DSH_RESTART_TEST_HELPER, String(process.ppid));
if (count >= 2) {
  console.log('Fixture backend is warming up');
  console.error('Fixture stderr: https://fixture.invalid/?token=do-not-show');
  await new Promise(resolve => setTimeout(resolve, 3500));
  if (process.env.DSH_RESTART_EXPECT_FAILURE === '1') process.exit(38);
}
`)
    const install = spawn(process.execPath, [cli, 'plugin', '--profile', 'web', 'add', process.env.DSH_PLUGIN_SPEC ?? 'file:' + packageRoot,
      '--store-dir', join(work, 'store')], { cwd: work, env, stdio: 'inherit' })
    assert.equal(await completion(install), 0)
    original = spawn(process.execPath, ['--import', pathToFileURL(runner).href, cli, 'web', '--patch', patch, '--host', bind, '--port', new URL(privateOrigin).port, '--no-open', ...(base ? ['--public-url', entry] : [])],
      { cwd: workspace, env, stdio: ['ignore', 'pipe', 'pipe'] })
    const oldExit = completion(original)
    for (const stream of [original.stdout, original.stderr]) stream?.on('data', bytes => output.push(String(bytes)))
    assert.equal(await Promise.race([oldExit, sleep(30_000, -1, { ref: false })]), 0,
      'First automatic takeover stops the original DSH without clicking Restart')
    console.log('First DSH exited; waiting for the unchanged entry to come back')
    let url: string | undefined
    const deadline = Date.now() + 35_000
    do {
      url = output.join('').match(/http:\/\/[^?\s]+\?token=[\w-]+/g)?.filter(value => value.startsWith(entry)).at(-1)
      const surface = url ? await fetch(entry, { signal: AbortSignal.timeout(1000), redirect: 'manual' }).catch(() => null) : null
      if (surface?.ok || surface?.status === 401) break
      url = undefined
      await sleep(100)
    } while (Date.now() < deadline)
    assert.ok(url, 'DSH announced its browser entry: ' + output.join('').replace(/[?]token=[^\s]+/g, '[redacted]'))
    if (process.env.DSH_RESTART_HOST_ONLY === '1') {
      console.log('Entry responding; checking owner access and the restart page')
      const login = await fetch(url, { redirect: 'manual' })
      const cookie = login.headers.getSetCookie().map(row => row.split(';')[0]).join('; ')
      assert.ok(cookie, 'DSH issued a browser cookie')
      const headers = { Cookie: cookie, Origin: origin, 'X-DSH-Restart-Confirm': '1', 'X-DSH-Restart-Return': base + '/somewhere#retained', 'X-DSH-Restart-Progress-Path': progress }
      const first = await fetch(origin + endpoint, { headers }).then(res => res.json())
      assert.equal(first.supported, true)
      assert.equal((await fetch(origin + endpoint, { headers: { ...headers, Origin: 'https://outside.invalid' }, method: 'POST' })).status, 403)
      const response = await fetch(origin + endpoint, { headers, method: 'POST' })
      assert.equal(response.status, 202, await response.text())
      const progressCookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? ''
      assert.ok(progressCookie)
      assert.equal((await fetch(origin + progress)).status, 403)
      const read = () => fetch(origin + progress + '/status', { headers: { Cookie: progressCookie } })
      const limit = Date.now() + 30_000
      let sawLogs = false
      while (Date.now() < limit) {
        const state = await read()
        assert.equal(state.status, 200)
        const next = await state.json()
        if (next.lines.some((line: {text: string}) => line.text.includes('Fixture backend is warming up'))) {
          sawLogs = true
          assert.ok(!JSON.stringify(next).includes('do-not-show'))
          assert.equal((await fetch(origin + progress, { headers: { Cookie: progressCookie } })).status, 200)
        }
        if (next.phase === 'ready') {
          assert.equal(next.target, base + '/somewhere#retained')
          assert.ok(sawLogs)
          const current = await fetch(origin + endpoint, { headers }).then(res => res.json())
          assert.notEqual(current.instance, first.instance)
          return
        }
        if (next.phase === 'failed') {
          assert.equal(process.env.DSH_RESTART_EXPECT_FAILURE, '1', JSON.stringify(next))
          assert.match(next.error, /38/)
          assert.ok(sawLogs)
          assert.equal((await fetch(origin + progress, { headers: { Cookie: progressCookie } })).status, 200)
          return
        }
        await sleep(150)
      }
      throw new Error('Restart progress did not complete')
    }
    const device = process.env.PW_BROWSER === 'webkit' ? webkit : chromium
    browser = await device.launch(process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE }
      : device === chromium && process.env.PW_USE_SYSTEM_CHROME === '1' ? { channel: 'chrome' } : {})
    const page = await browser.newPage({ ...(process.env.DSH_RESTART_MOBILE === '1'
      ? devices['iPhone 15'] : { viewport: { width: 1280, height: 820 } }), locale: 'en-US' })
    page.on('console', message => { if (message.type() === 'error') console.log('browser:', message.text()) })
    if (!edge && bind === '127.0.0.1') {
      const navigation = { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' }
      const rejected = await probeEntry(entry, { ...navigation, 'X-Forwarded-For': '192.0.2.10' })
      assert.equal(rejected.status, 401, 'Proxy-shaped requests keep DSH authentication')
      assert.equal(Boolean(rejected.headers['set-cookie']), false)
      const exchange = await probeEntry(entry, navigation)
      assert.equal(exchange.status, 303, 'A fresh direct loopback browser navigation gets native sign-in')
      assert.equal(exchange.headers.location, '/')
      assert.ok(exchange.headers['set-cookie']?.some(cookie => /HttpOnly/i.test(cookie)))
      await page.goto(entry)
      assert.equal(new URL(page.url()).searchParams.has('token'), false)
    } else await page.goto(url)
    const onboarding = page.getByRole('button', { name: 'Continue', exact: true })
    const editor = page.locator('[data-composer-input][contenteditable="true"]:visible').first()
    await onboarding.or(editor).first().waitFor({ timeout: 30_000 })
    if (await onboarding.isVisible()) await onboarding.click()
    await editor.waitFor()
    const status = async () => page.evaluate(async path => {
      const response = await fetch(path)
      return { code: response.status, data: response.ok ? await response.json() : null }
    }, endpoint)
    const unauthenticated = await fetch(origin + endpoint, { method: 'POST', headers: {
      Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'X-DSH-Restart-Confirm': '1',
    } })
    assert.ok([401, 403].includes(unauthenticated.status), 'Unauthenticated POST rejected')
    const first = await status()
    assert.equal(first.code, 200)
    assert.equal(first.data.supported, true)
    await editor.fill('Restart compatibility fixture')
    await editor.press('Enter')
    const history = page.locator('[data-conversation-scroll]').getByText('Restart compatibility fixture', { exact: true })
    await history.waitFor({ timeout: 15_000 })
    const before = new URL(page.url())
    let gatewayCookie: string | undefined
    if (process.env.DSH_GATEWAY_VERIFY === '1') {
      const settings = base + '/api/dsh-access-gateway/settings'
      const admin = async (payload?: object) => page.evaluate(async ({ path, body }) => {
        const reply = await fetch(path, body === undefined ? {} : { method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-DSH-Restart-Confirm': '1' }, body: JSON.stringify(body) })
        return { status: reply.status, data: await reply.json() }
      }, { path: settings, body: payload })
      const previous = await admin()
      assert.equal(previous.status, 200, JSON.stringify(previous))
      assert.equal(String(previous.data.webPort), new URL(privateOrigin).port)
      assert.equal(previous.data.platform, 'web')
      assert.equal(previous.data.preferences.sharing, false)
      const saved = await admin({ revision: previous.data.revision, preferences: {
        ...previous.data.preferences, sharing: true, allowedHosts: [new URL(origin).hostname],
      } })
      assert.equal(saved.status, 200, JSON.stringify(saved))
      const session = saved.data.sessions[0]
      assert.ok(session?.id, JSON.stringify(saved))
      const grant = await admin({ action: 'invite', sessionId: session.id, publicUrl: entry })
      assert.equal(grant.status, 200, JSON.stringify(grant))
      const invitation = new URLSearchParams(new URL(grant.data.url).hash.slice(1)).get('invite')
      const mobile = origin + base + '/dsh-gateway/'
      const mobileHeaders = { 'Content-Type': 'application/json', Origin: origin, 'X-DSH-Gateway-Intent': '1',
        'X-DSH-Gateway-Path': base + '/dsh-gateway/' }
      const manifest = await fetch(mobile + 'manifest.webmanifest').then(r => r.json())
      assert.equal(manifest.display, 'standalone')
      assert.equal((await fetch(mobile + 'state')).status, 401)
      const redeem = () => fetch(mobile + 'pair', { method: 'POST', headers: mobileHeaders,
        body: JSON.stringify({ invitation, name: 'Test device' }) })
      const paired = await redeem()
      assert.equal(paired.status, 200, await paired.clone().text())
      gatewayCookie = paired.headers.getSetCookie()[0]?.split(';')[0]
      assert.ok(gatewayCookie)
      assert.equal((await redeem()).status, 403)
      const read = await fetch(mobile + 'state', { headers: { Cookie: gatewayCookie } }).then(r => r.json())
      assert.equal(read.session.id, session.id)
      const unauthorized = await fetch(mobile + 'message', { method: 'POST', headers: mobileHeaders,
        body: JSON.stringify({ id: 'must-not-send', text: 'unpaired' }) })
      assert.equal(unauthorized.status, 401)
      const prompt = { id: 'mobile-fixture-one', text: 'Mobile gateway message fixture', sessionId: 'untrusted-override' }
      const sent = await fetch(mobile + 'message', { method: 'POST', headers: { ...mobileHeaders, Cookie: gatewayCookie },
        body: JSON.stringify(prompt) })
      assert.equal(sent.status, 200, await sent.clone().text())
      await page.locator('[data-conversation-scroll]').getByText(prompt.text, { exact: true }).waitFor({ timeout: 15_000 })
    }
    const trigger = page.locator('button[data-signed-out][aria-haspopup="menu"]:visible')
    if (process.env.DSH_RESTART_MOBILE === '1' && !await trigger.isVisible()) {
      await page.locator('[data-sidebar-opener]:visible').first().click()
    }
    let posts = 0
    page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname === endpoint) posts++ })
    const demo = process.env.DSH_RESTART_SCREENSHOTS
    if (demo) await mkdir(demo, { recursive: true })
    const item = page.getByRole('menuitem', { name: 'Restart', exact: true })
    const dialog = page.getByRole('dialog', { name: 'Restart DSH?' })
    await trigger.click()
    if (demo) {
      await item.waitFor()
      const menu = page.getByRole('menu').filter({ has: item })
      const box = await menu.boundingBox()
      const anchor = await trigger.boundingBox()
      if (!box || !anchor) throw new Error('Missing menu screenshot bounds')
      const y = Math.max(0, Math.floor(Math.min(box.y, anchor.y) - 12))
      await page.screenshot({ path: join(demo, 'menu.png'), clip: { x: 0, y, width: 295, height: Math.min(820 - y, Math.ceil(anchor.y + anchor.height + 8 - y)) } })
    }
    await item.click({ timeout: 7000 }).catch(async error => {
      console.log(await page.getByRole('menu').evaluateAll(list => list.map(el => ({
        html: el.outerHTML.slice(0, 2200), role: el.getAttribute('role'),
      }))))
      throw error
    })
    if (demo) {
      const box = await dialog.boundingBox()
      if (!box) throw new Error('Missing dialog screenshot bounds')
      await page.screenshot({ path: join(demo, 'confirm.png'), clip: { x: Math.floor(box.x - 18), y: Math.floor(box.y - 16), width: Math.ceil(box.width + 36), height: Math.ceil(box.height + 32) } })
    }
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(posts, 0)
    assert.equal((await status()).data.instance, first.data.instance)
    await trigger.click()
    await item.click()
    await dialog.getByRole('button', { name: 'Restart', exact: true }).click()
    await page.waitForURL(origin + progress)
    assert.ok(await page.getByRole('heading', { name: 'Restarting DSH' }).isVisible())
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await page.locator('#logs').filter({ hasText: 'Fixture backend is warming up' }).waitFor()
    if (demo) await page.screenshot({ path: join(demo, 'progress.png') })
    await page.reload()
    await page.locator('#logs').filter({ hasText: 'Fixture backend is warming up' }).waitFor()
    assert.equal(await page.getByText('do-not-show', { exact: false }).count(), 0)
    await page.waitForURL(before.href, { timeout: 45_000 })
    await history.waitFor({ timeout: 12_000 })
    const after = new URL(page.url())
    assert.equal(after.pathname + after.search + after.hash, before.pathname + before.search + before.hash)
    if (gatewayCookie) {
      const paired = await fetch(origin + base + '/dsh-gateway/state', { headers: { Cookie: gatewayCookie } })
      assert.equal(paired.status, 200)
      assert.ok((await paired.json()).session?.id)
    }
    const fresh = await status()
    assert.equal(fresh.code, 200)
    assert.notEqual(fresh.data.instance, first.data.instance)
    const pids = (await readFile(pidFile, 'utf8')).trim().split('\n').map(Number)
    relaunchedPid = pids.at(-1)
    assert.equal(pids.length, 3)
    assert.equal(pids[0], original.pid)
    assert.ok(relaunchedPid && relaunchedPid !== original.pid)
    assert.equal(posts, 1)
  } finally {
    await browser?.close()
    edge?.close()
    const pids = (await readFile(pidFile, 'utf8').catch(() => '')).trim().split('\n').map(Number)
    const helper = Number(await readFile(helperFile, 'utf8').catch(() => ''))
    for (const pid of new Set([helper, original?.pid, relaunchedPid, ...pids])) {
      if (!pid || !Number.isSafeInteger(pid)) continue
      try { process.kill(pid, 'SIGTERM') } catch {}
    }
    await rm(work, { recursive: true, force: true, maxRetries: 7, retryDelay: 250 })
  }
})
