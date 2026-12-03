import type { IncomingMessage } from 'node:http'

function loopback(value: string | undefined): boolean {
  const ip = value?.toLowerCase().replace(/^::ffff:/, '').replace(/^\[|\]$/g, '')
  return ip === '::1' || /^127(?:\.(?:[0-9]{1,3})){3}$/.test(ip ?? '') &&
    ip!.split('.').every(part => Number(part) <= 255)
}

export function localAuthority(request: IncomingMessage): boolean {
  try {
    if (!loopback(request.socket.remoteAddress) || !request.headers.host) return false
    const url = new URL('http://' + request.headers.host)
    return (url.hostname === 'localhost' || loopback(url.hostname)) &&
      url.username === '' && url.password === '' && url.pathname === '/' && !url.search && !url.hash
  } catch { return false }
}

export function sameOriginPost(request: IncomingMessage): boolean {
  return localAuthority(request) && request.headers['sec-fetch-site'] === 'same-origin' && sameWebOriginPost(request)
}

/** A same-origin HTTP LAN POST may lack Fetch Metadata on older browsers. */
export function sameWebOriginPost(request: IncomingMessage): boolean {
  const site = request.headers['sec-fetch-site']
  if (request.method !== undefined && request.method !== 'POST' || site !== undefined && site !== 'same-origin' ||
      request.headers['x-dsh-restart-confirm'] !== '1' ||
      typeof request.headers.origin !== 'string') return false
  try {
    const url = new URL(request.headers.origin)
    return ['http:', 'https:'].includes(url.protocol) &&
      url.host === request.headers.host && url.origin === request.headers.origin
  } catch { return false }
}


/** Official Desktop's authenticated app bridge strips these two headers. */
export function desktopTransport(request: IncomingMessage): boolean {
  return localAuthority(request) && request.headers.origin === undefined &&
    request.headers['sec-fetch-site'] === undefined
}

/** Restrict automatic entry to the literal IPv4 loopback listener and direct top-level browser loads. */
export function directLoopbackEntry(req: IncomingMessage, bind: string, port: number, secure: boolean): boolean {
  const socket = req.socket
  const authority = '127.0.0.1' + (port === (secure ? 443 : 80) ? '' : ':' + port)
  const origin = (secure ? 'https://' : 'http://') + authority
  const site = req.headers['sec-fetch-site']
  if (bind !== '127.0.0.1' || socket.localAddress !== '127.0.0.1' ||
    socket.remoteAddress !== '127.0.0.1' || socket.localPort !== port || req.headers.host !== authority ||
    req.method !== 'GET' || req.url !== '/' || (site !== 'none' && site !== 'same-origin') ||
    req.headers['sec-fetch-mode'] !== 'navigate' || req.headers['sec-fetch-dest'] !== 'document' ||
    req.headers.origin !== undefined && req.headers.origin !== origin ||
    Object.keys(req.headers).some(key => key === 'forwarded' || key === 'via' ||
      key === 'x-real-ip' || key === 'x-original-host' || key.startsWith('x-forwarded-'))) return false
  if (!req.headers.referer) return true
  try { return new URL(req.headers.referer).origin === origin } catch { return false }
}
