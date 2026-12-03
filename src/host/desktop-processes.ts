import { execFile } from 'node:child_process'
import { dirname, isAbsolute, resolve, win32 } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
export type DesktopPlatform = 'win32' | 'darwin'
export interface NativeProcess { pid: number; parent: number; start: string; image: string; command: string }
export interface DesktopTarget { platform: DesktopPlatform; appPid: number; hostPid: number; executable: string }
export interface DesktopPlan { app: NativeProcess; host: NativeProcess; argv: string[] }

const samePath = (os: DesktopPlatform, a: string, b: string): boolean =>
  os === 'win32' ? win32.normalize(a).toLowerCase() === win32.normalize(b).toLowerCase() : a === b

export function desktopExecutable(os: DesktopPlatform, executable: string): boolean {
  if (os === 'win32') return win32.isAbsolute(executable) && /^deepseek harness\.exe$/i.test(win32.basename(executable))
  return isAbsolute(executable) && /\/DeepSeek Harness\.app\/Contents\/MacOS\/DeepSeek Harness$/.test(executable)
}

export function looksLikeDesktopHost(): boolean {
  return process.env.ELECTRON_RUN_AS_NODE === '1' || process.versions.electron !== undefined
}

export function ownDesktop(): DesktopTarget | null {
  const { platform, execPath: executable, pid: hostPid, ppid: appPid } = process
  return (platform === 'win32' || platform === 'darwin') && looksLikeDesktopHost() &&
    desktopExecutable(platform, executable) && /[\\/]dsh-desktop-host[\\/]lib[\\/]index\.js$/i.test(process.argv[1] ?? '') &&
    appPid > 1 ? { platform, appPid, hostPid, executable } : null
}

interface WinRow { ProcessId: number; ParentProcessId: number; Creation: string; Path: string | null; Command: string | null }

export async function desktopSnapshot(target: DesktopTarget): Promise<NativeProcess[]> {
  const { platform, appPid, hostPid, executable } = target
  if (![appPid, hostPid].every(x => Number.isSafeInteger(x) && x > 1)) return []
  if (platform === 'win32') {
    const exe = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const filter = "ProcessId = " + appPid + " OR ProcessId = " + hostPid
    const query = "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; " +
      "$rows=@(Get-CimInstance Win32_Process -Filter '" + filter + "' | ForEach-Object {" +
      "[pscustomobject]@{ProcessId=$_.ProcessId;ParentProcessId=$_.ParentProcessId;Creation=$_.CreationDate.ToString('o');Path=$_.ExecutablePath;Command=$_.CommandLine}}); " +
      "ConvertTo-Json -InputObject $rows -Compress"
    const { stdout } = await run(exe, ['-NoProfile', '-NonInteractive', '-Command', query], { windowsHide: true, timeout: 3500 })
    const rows = JSON.parse(stdout.trim()) as WinRow[]
    return rows.filter(row => row.Path && row.Command).map(row => ({
      pid: row.ProcessId, parent: row.ParentProcessId, start: row.Creation, image: row.Path!, command: row.Command!,
    }))
  }
  let stdout: string
  try {
    const result = await run('/bin/ps', ['-ww', '-p', appPid + ',' + hostPid, '-o', 'pid=', '-o', 'ppid=', '-o', 'lstart=', '-o', 'command='],
      { env: { ...process.env, LC_ALL: 'C' }, timeout: 2500 })
    stdout = result.stdout
  } catch (error) {
    if ((error as { code?: number }).code === 1) return []
    throw error
  }
  return stdout.split('\n').flatMap(line => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+\d\d:\d\d:\d\d\s+\d{4})\s+(.*)$/.exec(line)
    if (!match) return []
    const command = match[4]!
    const image = command === executable || command.startsWith(executable + ' ') ? executable : ''
    return [{ pid: Number(match[1]), parent: Number(match[2]), start: match[3]!, image, command }]
  })
}

/** Keep only the instance-selecting flags, never shell fragments or credentials. */
export function desktopArgs(command: string, env: NodeJS.ProcessEnv, platform: DesktopPlatform = 'darwin'): string[] {
  const argv: string[] = []
  // Win32 may quote an entire argv element rather than only its value.
  const flag = /(?:^|\s)(?:"--user-data-dir=([^"]+)"|--user-data-dir="([^"]+)"|--user-data-dir=([^\s"]+))(?=\s|$)/.exec(command)
  const userData = env.DSH_DESKTOP_USER_DATA_DIR || flag?.[1] || flag?.[2] || flag?.[3]
  if (userData && (isAbsolute(userData) || win32.isAbsolute(userData))) argv.push('--user-data-dir=' + userData)
  const devtools = /(?:^|\s)"?--remote-debugging-port="?(\d{1,5})"?(?=\s|$)/.exec(command)?.[1]
  if (devtools && (Number(devtools) > 0 || platform === 'win32') && Number(devtools) <= 65535) {
    argv.push('--remote-debugging-port=' + devtools, '--remote-debugging-address=127.0.0.1')
  }
  return argv
}

export function matchDesktop(target: DesktopTarget, rows: NativeProcess[], env: NodeJS.ProcessEnv): DesktopPlan | null {
  if (!desktopExecutable(target.platform, target.executable)) return null
  const app = rows.find(row => row.pid === target.appPid)
  const host = rows.find(row => row.pid === target.hostPid)
  if (!app || !host || app.pid === host.pid || host.parent !== app.pid || !app.start || !host.start ||
      !samePath(target.platform, app.image, target.executable) || !samePath(target.platform, host.image, target.executable) ||
      /(?:^|\s)--type=/.test(app.command) || /[\\/]dsh-desktop-host[\\/]lib[\\/]index\.js(?:["\s]|$)/i.test(app.command) ||
      !/[\\/]dsh-desktop-host[\\/]lib[\\/]index\.js(?:["\s]|$)/i.test(host.command)) return null
  return { app, host, argv: desktopArgs(app.command, env, target.platform) }
}

export function sameIdentity(os: DesktopPlatform, a: NativeProcess, b: NativeProcess): boolean {
  return a.pid === b.pid && a.start === b.start && samePath(os, a.image, b.image)
}

export function desktopLaunchEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next = { ...env }
  for (const key of Object.keys(next)) {
    if (['ELECTRON_RUN_AS_NODE','NODE_CHANNEL_FD','NODE_CHANNEL_SERIALIZATION_MODE','DSH_DESKTOP_NODE_EXECUTABLE'].includes(key.toUpperCase())) delete next[key]
  }
  return next
}

export function desktopLaunchDirectory(executable: string): string {
  return process.platform === 'win32' ? win32.dirname(executable) : resolve(dirname(executable), '..')
}
