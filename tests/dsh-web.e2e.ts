import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium, webkit } from 'playwright'

const endpoint = '/api/dsh-universal-restart'
function completion(child: ChildProcess) {
  return new Promise<number | null>((ok, fail) => {
    child.once('error', fail)
    child.once('exit', ok)
  })
}

async function freePort() {
  const server = createServer()
  return new Promise<number>((ok, fail) => {
    server.on('error', fail)
    server.listen(0, '127.0.0.1', () => {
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
    DSH_RESTART_TEST_PID: pidFile, DSH_RESTART_TEST_CLI: cli }
  // The test launches DSH directly. Do not inherit service-manager markers
  // from the Actions runner service, which does not supervise this DSH child.
  for (const key of ['INVOCATION_ID', 'JOURNAL_STREAM', 'LAUNCH_JOBKEY_LABEL', 'PM2_HOME',
    'WINSW_EXECUTABLE', 'NSSM_SERVICE_NAME', 'DOTNET_RUNNING_IN_CONTAINER', 'container',
    'DSH_UNIVERSAL_RESTART_MODE']) delete env[key]
  const origin = 'http://127.0.0.1:' + await freePort()
  const output: string[] = []
  let original: ChildProcess | undefined
  let relaunchedPid: number | undefined
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
  try {
    await mkdir(workspace, { recursive: true })
    await writeFile(patch, '- id: workspace-controller\n  config:\n    documentsDirectory: ' +
      JSON.stringify(documents) + '\n- id: session-telemetry-otel\n  disabled: true\n')
    await writeFile(runner, "import { appendFileSync } from 'node:fs';\n" +
      "appendFileSync(process.env.DSH_RESTART_TEST_PID, String(process.pid)+'\\n');\n")
    const install = spawn(process.execPath, [cli, 'plugin', '--profile', 'web', 'add', process.env.DSH_PLUGIN_SPEC ?? 'file:' + packageRoot,
      '--store-dir', join(work, 'store')], { cwd: work, env, stdio: 'inherit' })
    assert.equal(await completion(install), 0)
    original = spawn(process.execPath, ['--import', pathToFileURL(runner).href, cli, 'web', '--patch', patch, '--port', new URL(origin).port, '--no-open'],
      { cwd: workspace, env, stdio: ['ignore', 'pipe', 'pipe'] })
    const oldExit = completion(original)
    for (const stream of [original.stdout, original.stderr]) stream?.on('data', bytes => output.push(String(bytes)))
    let url: string | undefined
    const deadline = Date.now() + 35_000
    do {
      url = output.join('').match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+/)?.[0]
      if (url) break
      if (original.exitCode !== null) throw new Error(output.join('').replace(/token=[\w-]+/g, 'token=[redacted]'))
      await sleep(100)
    } while (Date.now() < deadline)
    assert.ok(url, 'DSH announced its browser entry')
    if (process.env.DSH_RESTART_HOST_ONLY === '1') {
      const login = await fetch(url, { redirect: 'manual' })
      const cookie = login.headers.getSetCookie().map(row => row.split(';')[0]).join('; ')
      assert.ok(cookie, 'DSH issued a browser cookie')
      const headers = { Cookie: cookie, Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'X-DSH-Restart-Confirm': '1' }
      const state = await fetch(origin + endpoint, { headers })
      assert.equal(state.status, 200)
      const first = await state.json()
      assert.equal(first.supported, true)
      const response = await fetch(origin + endpoint, { headers, method: 'POST' })
      assert.equal(response.status, 202, await response.text())
      assert.equal(await oldExit, 0)
      const limit = Date.now() + 30_000
      while (Date.now() < limit) {
        const changed = await fetch(origin + endpoint, { headers, signal: AbortSignal.timeout(2000) }).catch(() => null)
        if (changed?.ok) {
          const next = await changed.json()
          assert.notEqual(next.instance, first.instance)
          const pids = (await readFile(pidFile, 'utf8')).trim().split('\n').map(Number)
          relaunchedPid = pids.at(-1)
          assert.ok(relaunchedPid && relaunchedPid !== original.pid)
          return
        }
        await sleep(300)
      }
      throw new Error('Restarted DSH did not accept the original browser cookie')
    }
    const device = process.env.PW_BROWSER === 'webkit' ? webkit : chromium
    browser = await device.launch(process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE } : {})
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, locale: 'en-US' })
    page.on('console', message => { if (message.type() === 'error') console.log('browser:', message.text()) })
    await page.goto(url)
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
    const trigger = page.locator('button[data-signed-out][aria-haspopup="menu"]:visible')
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
    assert.equal(await Promise.race([oldExit, sleep(30_000).then(() => { throw new Error('Old process did not exit') })]), 0)
    await dialog.waitFor({ state: 'detached', timeout: 50_000 })
    await history.waitFor({ timeout: 12_000 })
    const after = new URL(page.url())
    assert.equal(after.pathname + after.search + after.hash, before.pathname + before.search + before.hash)
    const fresh = await status()
    assert.equal(fresh.code, 200)
    assert.notEqual(fresh.data.instance, first.data.instance)
    const pids = (await readFile(pidFile, 'utf8')).trim().split('\n').map(Number)
    relaunchedPid = pids.at(-1)
    assert.equal(pids.length, 2)
    assert.equal(pids[0], original.pid)
    assert.ok(relaunchedPid && relaunchedPid !== original.pid)
    assert.equal(posts, 1)
  } finally {
    await browser?.close()
    const pids = (await readFile(pidFile, 'utf8').catch(() => '')).trim().split('\n').map(Number)
    for (const pid of new Set([original?.pid, relaunchedPid, ...pids])) {
      if (!pid || !Number.isSafeInteger(pid)) continue
      try { process.kill(pid, 'SIGTERM') } catch {}
    }
    await rm(work, { recursive: true, force: true, maxRetries: 7, retryDelay: 250 })
  }
})
