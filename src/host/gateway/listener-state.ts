import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export interface ListenerBackend { port: number; token: string; generation: string; pid: number; loginPath?: string }
export interface ListenerState { pid: number; instance: string; binding: string; timestamp: number }
export interface ListenerTransition { phase: 'restarting' | 'failed'; timestamp: number; lines: { text: string }[] }
export const backendFile = 'sharing-backend.json'
export const listenerFile = 'sharing-listener.json'
export const transitionFile = 'sharing-transition.json'
export async function storeListener(directory: string, file: string, data: object): Promise<void> {
  const path = join(directory, file)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const temp = path + '.' + randomUUID()
  try {
    await writeFile(temp, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
    await rename(temp, path)
  } finally { await rm(temp, { force: true }) }
}
export async function readListener<T>(directory: string, file: string): Promise<T | undefined> {
  try { return JSON.parse(await readFile(join(directory, file), 'utf8')) as T }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
}
export function pidAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid < 2) return false
  try { process.kill(pid, 0); return true }
  catch { return false }
}
