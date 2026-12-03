import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

export interface ListenerBackend { port: number; token: string; generation: string; pid: number; loginPath?: string }
export interface ListenerState { pid: number; instance: string; binding: string; timestamp: number }
export type RestartPhase = 'stopping' | 'starting' | 'checking' | 'ready' | 'failed'
export interface RestartTrace { directory: string; id: string }
export interface ListenerTransition { id: string; generation: string; supervised: boolean }
export interface RestartLog { id: number; kind: 'stdout' | 'stderr'; text: string }
export interface RestartOutput { restartId: string; phase: 'starting' | 'checking' | 'failed'; lines: RestartLog[]; error?: string }
export function readTrace(value: unknown): RestartTrace | undefined {
  if (typeof value !== 'object' || value === null || !('directory' in value) || !('id' in value)) return
  if (typeof value.directory === 'string' && isAbsolute(value.directory) && typeof value.id === 'string' &&
      /^[0-9a-f-]{36}$/.test(value.id)) return {directory:value.directory,id:value.id}
}
export const backendFile = 'sharing-backend.json'
export const listenerFile = 'sharing-listener.json'
export const transitionFile = 'sharing-transition.json'
export const outputFile = 'sharing-startup.json'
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
