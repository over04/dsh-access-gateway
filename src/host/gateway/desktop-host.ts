import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { GatewayPreferences } from '../../shared/gateway-config.js'
import type { DesktopTarget } from '../desktop-processes.js'
import { data } from '../web/protocol.js'
import { binding } from './desktop-web.js'
import { SettingsStore, UnusableSettings } from './settings.js'
import { desktopBackendFile, desktopListenerFile, desktopTransitionFile, pidAlive, readDesktop, storeDesktop,
  type DesktopBackend, type DesktopListener, type DesktopTransition } from './desktop-state.js'

export function makeDesktopHost(directory: string, lookup: () => DesktopTarget | null, port: () => number | undefined) {
  const token = randomBytes(32).toString('hex'), generation = randomUUID()
  const store = new SettingsStore(join(directory, 'settings.json'))
  let work: Promise<void> = Promise.resolve()
  let disposed = false
  async function refresh(prefs: GatewayPreferences) {
    if (disposed || !prefs.sharing) return
    const backendPort = port()
    const target = lookup()
    if (!target || !backendPort) throw new UnusableSettings('desktop-host-unavailable')
    await storeDesktop(directory, desktopBackendFile, { port: backendPort, token, generation, pid: process.pid })
    await rm(join(directory, desktopTransitionFile), { force: true })
    const desired = binding(prefs)
    const live = await readDesktop<DesktopListener>(directory, desktopListenerFile)
    if (live?.binding === desired && Date.now() - live.timestamp < 2500 && pidAlive(live.pid)) return
    // Let a previous listener see the changed settings and release its port.
    if (live && Date.now() - live.timestamp < 2500 && live.binding !== desired) {
      await new Promise<void>(resolve => setTimeout(resolve, 900))
    }
    const child = spawn(target.executable, [fileURLToPath(new URL('./desktop-web.js', import.meta.url)), directory], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, detached: true, windowsHide: true,
      shell: false, stdio: 'ignore',
    })
    child.on('error', () => {})
    child.unref()
    const deadline = Date.now() + 7000
    while (!disposed && Date.now() < deadline) {
      const found = await readDesktop<DesktopListener>(directory, desktopListenerFile)
      if (found?.binding === desired && Date.now() - found.timestamp < 2500 && pidAlive(found.pid)) return
      if (child.exitCode !== null) break
      await new Promise<void>(resolve => setTimeout(resolve, 120))
    }
    throw new UnusableSettings('desktop-sharing-port-unavailable')
  }
  function apply(prefs: GatewayPreferences): Promise<void> {
    const next = work.then(() => refresh(prefs))
    work = next.catch(() => {})
    return next
  }
  return {
    token: () => token,
    apply,
    startup(ctx: { get?(name: string): unknown }) {
      const begin = setImmediate(() => {
        const loader = data(ctx.get?.('loader'))
        void (async () => {
          if (typeof loader.await === 'function') await loader.await.call(loader)
          await apply((await store.load()).preferences)
        })().catch(() => {})
      })
      return () => {
        disposed = true
        clearImmediate(begin)
        void readDesktop<DesktopBackend>(directory, desktopBackendFile).then(row => {
          if (row?.generation === generation) return rm(join(directory, desktopBackendFile), { force: true })
        }).catch(() => {})
      }
    },
    markRestart() {
      const event: DesktopTransition = { phase: 'restarting', timestamp: Date.now(),
        lines: [{ text: '正在重启 DSH Desktop，等待 Host 恢复。' }] }
      return storeDesktop(directory, desktopTransitionFile, event)
    },
  }
}
