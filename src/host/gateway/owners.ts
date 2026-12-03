import { isAbsolute, join } from 'node:path'
import { isIP } from 'node:net'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { ownerSettingsPath, type GatewayPlatform, type GatewaySettings, type GatewayPreferences } from '../../shared/gateway-config.js'
import { DeviceBindings } from './bindings.js'
import { mobilePrefix } from './mobile-page.js'
import { data } from '../web/protocol.js'
import { canonicalAuthority, SettingsConflict, SettingsStore, UnusableSettings, permitsHost } from './settings.js'

interface GatewayContext {
  get?(name: string): unknown
  effect(callback: () => () => void, label: string): void
  webServer: { port?: number; register(route: {
    kind: 'exact'; path: string; auth: 'required'
    handler(req: IncomingMessage, res: ServerResponse, peer?: unknown): Promise<void>
  }): () => void }
}

export async function readBody(req: IncomingMessage, limit = 12 * 1024): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') throw new UnusableSettings('content-type')
  let total = 0
  const chunks: Buffer[] = []
  // On an oversized request, allow the HTTP server to send a rejection rather
  // than throwing from the stream iterator and destroying the socket first.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += bytes.length
    if (total > limit) { req.resume(); throw new UnusableSettings('too-large') }
    chunks.push(bytes)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new UnusableSettings('invalid-json') }
}

export function json(res: ServerResponse, status: number, content: object): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff' })
  res.end(JSON.stringify(content))
}

export function installOwnerSettings(
  ctx: GatewayContext,
  platform: GatewayPlatform,
  canRead: (req: IncomingMessage, peer: unknown) => boolean,
  canWrite: (req: IncomingMessage) => boolean,
  apply?: (prefs: GatewayPreferences) => Promise<void>,
): void {
  const profile = data(ctx.get?.('profileContext'))
  if (typeof profile.dir !== 'string' || !isAbsolute(profile.dir)) return
  const directory = join(profile.dir, 'dsh-access-gateway')
  const store = new SettingsStore(join(directory, 'sharing.json'))
  const devices = new DeviceBindings(directory)
  function createEntry(address: string, port: number): URL {
    const authority = canonicalAuthority(address)
    if (!authority) throw new UnusableSettings('invalid-share-address')
    const host = isIP(authority.hostname) === 6 ? '[' + authority.hostname + ']' : authority.hostname
    const local = authority.hostname === '127.0.0.1' || authority.hostname === 'localhost'
    const dest = authority.authority === host && (local || isIP(authority.hostname)) ? host + ':' + port : authority.authority
    return new URL((local ? 'http://' : 'https://') + dest + '/')
  }
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: ownerSettingsPath, auth: 'required',
    async handler(req, res, peer) {
      if (!canRead(req, peer)) { json(res, 403, { error: 'owner-required' }); return }
      if (req.method !== 'GET' && req.method !== 'POST') { json(res, 405, { error: 'method' }); return }
      if (req.method === 'POST' && !canWrite(req)) { json(res, 403, { error: 'origin' }); return }
      try {
        const payload = req.method === 'POST' ? data(await readBody(req)) : {}
        if (payload.action === 'pair-code') {
          const { preferences } = await store.load()
          if (!preferences.sharing || typeof payload.address !== 'string' ||
              payload.address !== '127.0.0.1' && !preferences.allowedHosts.includes(payload.address)) {
            throw new UnusableSettings('invalid-share-address')
          }
          const entry = createEntry(payload.address, preferences.port)
          if (entry.protocol !== 'http:' && !permitsHost(entry.host, preferences, 443)) throw new UnusableSettings('invalid-share-address')
          const invitation = await devices.issue(entry.origin)
          entry.pathname = entry.pathname.replace(/\/$/, '') + mobilePrefix
          entry.hash = new URLSearchParams({ invite: invitation.invitation }).toString()
          json(res, 200, { url: entry.href, code: invitation.invitation, expiresAt: invitation.expiresAt }); return
        }
        if (payload.action === 'revoke') {
          if (typeof payload.deviceId !== 'string') throw new UnusableSettings('invalid-device')
          await devices.revoke(payload.deviceId)
          json(res, 200, { devices: await devices.list() }); return
        }
        if (req.method === 'POST' && (typeof payload.revision !== 'number' || !Number.isSafeInteger(payload.revision))) {
          throw new UnusableSettings('revision')
        }
        const revision = Number(payload.revision)
        if (req.method === 'POST' && data(payload.preferences).sharing === true && data(payload.preferences).port === ctx.webServer.port) {
          throw new UnusableSettings('port-conflicts-with-dsh')
        }
        const old = await store.load()
        const saved = req.method === 'GET' ? old : await store.save(revision, payload.preferences)
        if (req.method === 'POST') {
          try { await apply?.(saved.preferences) }
          catch (error) {
            await store.save(saved.revision, old.preferences).then(() => apply?.(old.preferences)).catch(() => {})
            throw error
          }
        }
        const body: GatewaySettings = { platform, nativePort: ctx.webServer.port ?? null, ...saved, devices: await devices.list() }
        json(res, 200, body)
      } catch (error) {
        if (error instanceof SettingsConflict) json(res, 409, { error: error.message })
        else if (error instanceof UnusableSettings) json(res, 400, { error: error.message })
        else json(res, 500, { error: 'settings-unavailable' })
      }
    },
  }), 'gateway owner settings')
}
