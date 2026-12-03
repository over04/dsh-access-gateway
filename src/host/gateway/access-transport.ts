import { isIPv4 } from 'node:net'
import type { IncomingHttpHeaders } from 'node:http'

function address4(address: string | undefined): string {
  return (address ?? '').toLowerCase().replace(/^::ffff:/, '')
}

/** The listener accepts IPv4 sockets. Never use forwarding headers as a LAN identity. */
export function isPrivateLanAddress(address: string | undefined): boolean {
  const ip = address4(address)
  if (!isIPv4(ip)) return false
  const [a = 0, b = 0] = ip.split('.').map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
}

export function directHttpScope(
  hostname: string | undefined,
  headers: IncomingHttpHeaders,
  socket: { remoteAddress?: string | undefined; localAddress?: string | undefined },
): 'loopback' | 'lan' | undefined {
  if (Object.keys(headers).some(k => k === 'forwarded' || k === 'via' || k === 'x-real-ip' || k.startsWith('x-forwarded-'))) return
  const peer = address4(socket.remoteAddress)
  if ((hostname === '127.0.0.1' || hostname === 'localhost') && (peer === '127.0.0.1' || peer === '::1')) return 'loopback'
  if (isPrivateLanAddress(socket.remoteAddress) && isPrivateLanAddress(socket.localAddress)) return 'lan'
}
