import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { canonicalAuthority } from './settings.js'

export interface BoundSession { id: string; title: string }
export interface Device { id: string; name: string; session: BoundSession | null; origin: string; pairedAt: number }
interface Invitation { expiresAt: number }
interface StoredDevice extends Device { key: string }
const random = () => randomBytes(32).toString('base64url')
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const valid = (value: string) => /^[A-Za-z0-9_-]{43}$/.test(value)
const idPattern = /^[a-z0-9](?:[a-z0-9_.:-]{0,127})$/i
export function validSessionId(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value)
}
function missing(error: unknown): boolean { return (error as NodeJS.ErrnoException).code === 'ENOENT' }
async function readJson<T>(path: string): Promise<T | undefined> {
  try { return JSON.parse(await readFile(path, 'utf8')) as T }
  catch (error) { if (!missing(error)) throw error }
}
function label(raw: string, limit: number): string { return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit) }

export class DeviceBindings {
  constructor(readonly directory: string, private readonly now = Date.now) {}
  #invites() { return join(this.directory, 'pairing-codes') }
  #devices() { return join(this.directory, 'paired-devices') }
  async #paths() {
    for (const dir of [this.#invites(), this.#devices()]) await mkdir(dir, { recursive: true, mode: 0o700 })
  }

  async issue(): Promise<{ invitation: string; expiresAt: number }> {
    await this.#paths()
    const now = this.now()
    const rows = (await readdir(this.#invites())).filter(file => /^[a-f0-9]{64}\.json$/.test(file))
    let open = 0
    for (const file of rows) {
      const path = join(this.#invites(), file)
      const invite = await readJson<Invitation>(path)
      if (invite && invite.expiresAt > now) open++
      else await rm(path, { force: true })
    }
    if (open >= 12) throw new Error('too-many-pending-invitations')
    const invitation = random(), expiresAt = now + 5 * 60_000
    await writeFile(join(this.#invites(), digest(invitation) + '.json'),
      JSON.stringify({ expiresAt }),
      { mode: 0o600, flag: 'wx' })
    return { invitation, expiresAt }
  }

  async redeem(invitation: string, name: string, origin: string): Promise<{ token: string; device: Device } | undefined> {
    if (!valid(invitation)) return
    await this.#paths()
    const file = join(this.#invites(), digest(invitation) + '.json')
    const claimed = join(this.#invites(), '.' + randomUUID())
    try { await rename(file, claimed) } catch (error) { if (missing(error)) return; throw error }
    try {
      const value = await readJson<Invitation>(claimed), now = this.now()
      if (!value || !Number.isFinite(value.expiresAt) || value.expiresAt <= now) return
      const token = random()
      const device: Device = {
        id: randomUUID(), name: label(name, 80) || 'Mobile', session: null, origin,
        pairedAt: now,
      }
      const key = digest(token)
      await writeFile(join(this.#devices(), key + '.json'), JSON.stringify({ ...device, key }),
        { mode: 0o600, flag: 'wx' })
      return { device, token }
    } finally { await rm(claimed, { force: true }) }
  }

  async #publicDevice(saved: StoredDevice): Promise<Device> {
    const { id, name, origin, pairedAt, key } = saved
    return { id, name, origin, pairedAt, session: await readJson<BoundSession>(join(this.#devices(), key + '.session')) ?? null }
  }

  async admit(token: string | undefined, origin: string): Promise<Device | undefined> {
    if (!token || !valid(token)) return
    const saved = await readJson<StoredDevice>(join(this.#devices(), digest(token) + '.json'))
    if (!saved || saved.origin !== origin) return
    return this.#publicDevice(saved)
  }

  async admitHost(token: string, hostname: string): Promise<{ id: string; secure: boolean } | undefined> {
    if (!valid(token)) return
    const saved = await readJson<StoredDevice>(join(this.#devices(), digest(token) + '.json'))
    if (!saved) return
    const registered = URL.parse(saved.origin)
    if (!registered || canonicalAuthority(registered.host)?.hostname !== hostname) return
    return { id: saved.id, secure: registered.protocol === 'https:' }
  }

  async bind(token: string, origin: string, session: BoundSession): Promise<void> {
    if (!valid(token) || !validSessionId(session.id)) throw new Error('invalid-session')
    const key = digest(token), path = join(this.#devices(), key + '.json')
    const saved = await readJson<StoredDevice>(path)
    if (!saved || saved.origin !== origin) throw new Error('device-revoked')
    const sidecar = join(this.#devices(), key + '.session')
    const temp = sidecar + '.' + randomUUID()
    try {
      await writeFile(temp, JSON.stringify({ id: session.id, title: label(session.title, 120) }), { mode: 0o600, flag: 'wx' })
      await rename(temp, sidecar)
    } finally { await rm(temp, { force: true }) }
  }

  async list(): Promise<Device[]> {
    return Promise.all((await this.#list()).map(device => this.#publicDevice(device)))
  }

  async revoke(id: string): Promise<void> {
    const row = (await this.#list()).find(item => item.id === id)
    if (row) {
      await rm(join(this.#devices(), row.key + '.json'), { force: true })
      await rm(join(this.#devices(), row.key + '.session'), { force: true })
    }
  }

  async #list(): Promise<StoredDevice[]> {
    await this.#paths()
    const ret: StoredDevice[] = []
    for (const file of (await readdir(this.#devices())).filter(file => /^[a-f0-9]{64}\.json$/.test(file))) {
      const path = join(this.#devices(), file), data = await readJson<StoredDevice>(path)
      if (data && data.key + '.json' === file) ret.push(data)
    }
    return ret.sort((a, b) => b.pairedAt - a.pairedAt)
  }
}
