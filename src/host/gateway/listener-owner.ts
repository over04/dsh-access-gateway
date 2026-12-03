import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { GatewayPreferences } from '../../shared/gateway-config.js'
import type { DesktopTarget } from '../desktop-processes.js'
import { data } from '../web/protocol.js'
import { binding } from './listener-server.js'
import { SettingsStore, UnusableSettings } from './settings.js'
import { backendFile, listenerFile, outputFile, transitionFile, pidAlive, readListener, storeListener,
  type ListenerBackend, type ListenerState, type ListenerTransition, type RestartTrace } from './listener-state.js'

export function makeListenerOwner(directory: string, desktop: boolean, lookup: () => DesktopTarget | null, port: () => number | undefined) {
  const token = randomBytes(32).toString('hex'), generation = randomUUID()
  const store = new SettingsStore(join(directory, 'sharing.json'))
  let work: Promise<void> = Promise.resolve()
  let disposed = false
  let host: { webServer?: unknown; get?(name: string): unknown; emit?(...args: unknown[]): void } | undefined
  async function refresh(prefs: GatewayPreferences) {
    if (disposed || !prefs.sharing) return
    const backendPort = port()
    const target = desktop ? lookup() : null
    if ((desktop && !target) || !backendPort) throw new UnusableSettings('dsh-host-unavailable')
    const upstream = `http://127.0.0.1:${backendPort}`
    const entries: { url?: string }[] = []
    const connection = host?.get?.('connection') as { authenticatedUrl?(base: string): string } | undefined
    if (connection?.authenticatedUrl) entries.push({url:connection.authenticatedUrl(upstream)})
    else host?.emit?.(host.webServer, 'webserver/entry-url', upstream, entries)
    const launch = entries.map(entry => URL.parse(entry.url ?? '')).find(url =>
      url?.origin === upstream && url.pathname === '/' && !!url.searchParams.get('token'))
    const loginPath = launch ? '/?' + new URLSearchParams({token:launch.searchParams.get('token')!}).toString() : undefined
    await storeListener(directory, backendFile, { port: backendPort, token, generation, pid: process.pid, loginPath })
    await rm(join(directory, transitionFile), { force: true })
    await rm(join(directory, outputFile), { force: true })
    const desired = binding(prefs)
    const live = await readListener<ListenerState>(directory, listenerFile)
    if (live?.binding === desired && Date.now() - live.timestamp < 2500 && pidAlive(live.pid)) return
    // Let a previous listener see the changed settings and release its port.
    if (live && Date.now() - live.timestamp < 2500 && live.binding !== desired) {
      await new Promise<void>(resolve => setTimeout(resolve, 900))
    }
    const child = spawn(target?.executable ?? process.execPath, [fileURLToPath(new URL('./listener-server.js', import.meta.url)), directory], {
      env: target ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env, detached: true, windowsHide: true,
      shell: false, stdio: 'ignore',
    })
    child.on('error', () => {})
    child.unref()
    const deadline = Date.now() + 7000
    while (!disposed && Date.now() < deadline) {
      const found = await readListener<ListenerState>(directory, listenerFile)
      if (found?.binding === desired && Date.now() - found.timestamp < 2500 && pidAlive(found.pid)) return
      if (child.exitCode !== null) break
      await new Promise<void>(resolve => setTimeout(resolve, 120))
    }
    throw new UnusableSettings('sharing-port-unavailable')
  }
  function apply(prefs: GatewayPreferences): Promise<void> {
    const next = work.then(() => refresh(prefs))
    work = next.catch(() => {})
    return next
  }
  return {
    token: () => token,
    apply,
    startup(ctx: NonNullable<typeof host>) {
      host = ctx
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
        void readListener<ListenerBackend>(directory, backendFile).then(row => {
          if (row?.generation === generation) return rm(join(directory, backendFile), { force: true })
        }).catch(() => {})
      }
    },
    async markRestart(supervised: boolean): Promise<RestartTrace | undefined> {
      if (!(await store.load()).preferences.sharing) return
      const id = randomUUID()
      await rm(join(directory, outputFile), { force: true })
      const event: ListenerTransition = { id, generation, supervised }
      await storeListener(directory, transitionFile, event)
      return {directory,id}
    },
    async cancelRestart(trace: RestartTrace | undefined): Promise<void> {
      if (trace && (await readListener<ListenerTransition>(directory, transitionFile))?.id === trace.id)
        await rm(join(directory, transitionFile), {force:true})
    },
  }
}
