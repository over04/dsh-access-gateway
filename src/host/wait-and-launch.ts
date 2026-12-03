import { spawn } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

interface Launch { pid: number; argv: string[]; cwd: string }

function isLaunch(input: unknown): input is Launch {
  if (typeof input !== 'object' || input === null) return false
  const value = input as Partial<Launch>
  return typeof value.pid === 'number' && value.pid === process.ppid &&
    typeof value.cwd === 'string' && isAbsolute(value.cwd) &&
    Array.isArray(value.argv) && value.argv.length > 0 && value.argv.every(arg => typeof arg === 'string')
}

async function launch(request: Launch): Promise<void> {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try { process.kill(request.pid, 0) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return
      const child = spawn(process.execPath, request.argv, {
        cwd: request.cwd, detached: true, windowsHide: true, stdio: 'ignore', shell: false,
      })
      child.once('error', () => { process.exitCode = 1 })
      child.once('spawn', () => child.unref())
      return
    }
    await delay(125)
  }
}

if (process.send) process.once('message', (message: unknown) => {
  if (!isLaunch(message)) { process.send?.('rejected'); return }
  process.send?.('ready')
  void launch(message).catch(() => { process.exitCode = 1 })
})
