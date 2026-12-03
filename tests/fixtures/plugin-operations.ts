import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

interface Manager {
  installBundle(spec: string): Promise<{ application: string }>
  setBundleEnabled(name: string, enabled: boolean): Promise<{ application: string }>
  listPlugins(): Promise<{ moduleName: string; entryId: string }[]>
  setPluginEnabled(id: string, enabled: boolean): Promise<{ application: string }>
}
interface Context {
  effect(setup: () => () => void, label: string): void
  appReady: { onReady(fn: () => void): () => void }
  appExit(code: number): void
  pluginManager: Manager
}

export const inject = ['pluginManager', 'appReady', 'appExit']
const name = 'dsh-universal-restart'
export function apply(ctx: Context) {
  // File-based driver in an isolated test home. It never opens a network
  // administration route and only calls the same APIs as DSH's plugin UI.
  const root = process.env.DSH_RESTART_OPERATION_FIXTURE!
  const command = join(root, 'command.json')
  const result = join(root, 'result.json')
  let busy = false
  async function poll() {
    if (busy) return
    busy = true
    try {
      const raw = await readFile(command, 'utf8').catch(() => '')
      if (!raw) return
      await rm(command)
      const input = JSON.parse(raw)
      let outcome: unknown
      try {
        if (input.kind === 'install') outcome = await ctx.pluginManager.installBundle(input.spec)
        else if (input.kind === 'bundle') outcome = await ctx.pluginManager.setBundleEnabled(name, input.enabled)
        else if (input.kind === 'entry') {
          const row = (await ctx.pluginManager.listPlugins()).find(x => x.moduleName === name)
          if (!row) throw new Error('Plugin row was not installed')
          outcome = await ctx.pluginManager.setPluginEnabled(row.entryId, input.enabled)
        } else if (input.kind === 'stop') {
          ctx.appExit(0)
          return
        } else throw new Error('Unexpected test operation')
      } catch (error) { outcome = { error: String(error) } }
      await writeFile(result + '.tmp', JSON.stringify({ outcome, pid: process.pid }))
      await rename(result + '.tmp', result)
    } finally { busy = false }
  }
  ctx.effect(() => {
    let timer: NodeJS.Timeout | undefined
    const unsubscribe = ctx.appReady.onReady(() => {
      void writeFile(join(root, 'ready'), String(process.pid))
      timer = setInterval(() => { void poll().catch(() => {}) }, 100)
    })
    return () => { unsubscribe(); clearInterval(timer) }
  }, 'test plugin operations')
}
