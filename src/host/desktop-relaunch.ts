import type { RestartTrace } from './gateway/listener-state.js'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { DesktopTarget } from './desktop-processes.js'

export async function stageDesktopRestart(target: DesktopTarget, trace?: RestartTrace): Promise<() => void> {
  const helper = spawn(target.executable, [fileURLToPath(new URL('./force-desktop-helper.js', import.meta.url))], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, detached: true, windowsHide: true, shell: false,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  await new Promise<void>((resolve, reject) => {
    const failed = (error: Error) => { clearTimeout(timeout); reject(error) }
    const timeout = setTimeout(() => {
      helper.kill()
      failed(new Error('Desktop helper did not validate the application'))
    }, 6000)
    helper.once('error', failed)
    helper.once('exit', () => failed(new Error('Desktop helper exited during preflight')))
    helper.once('message', (message: unknown) => {
      clearTimeout(timeout)
      if (message === 'ready') resolve()
      else {
        if (helper.connected) helper.disconnect()
        failed(new Error('Desktop installation did not match its Host'))
      }
    })
    helper.send({ appPid: target.appPid, hostPid: target.hostPid, trace }, error => { if (error) failed(error) })
  })
  return () => {
    if (!helper.connected) return
    helper.send('force', error => { if (error && helper.connected) helper.disconnect() })
    helper.unref()
  }
}
