export const progressPath = '/api/dsh-universal-restart/progress'
export const statusPath = progressPath + '/status'
export const proxyHeader = 'x-dsh-restart-proxy'
export const internalTokenEnv = 'DSH_RESTART_MANAGED_TOKEN'
export const cookieName = 'dsh_restart_progress'

export interface Launch {
  pid: number
  execArgv: string[]
  argv: string[]
  cwd: string
  host: string
  port: number
  publicUrl: string
  gatewayDir?: string
  trustHost?: string
  tls?: { certFile: string; keyFile: string }
}
export type Phase = 'stopping' | 'starting' | 'checking' | 'ready' | 'failed'
export interface Line { id: number; kind: 'stdout' | 'stderr'; text: string }
export interface Appearance {
  scheme?: 'light' | 'dark'
  colors?: string[]
}
export function appearance(scheme: unknown, palette: unknown): Appearance {
  const mode = scheme === 'light' || scheme === 'dark' ? scheme : undefined
  const colors = typeof palette === 'string' && palette.length < 300 ? palette.split(';') : []
  const valid = colors.length === 6 && colors.every(color =>
    /^#[0-9a-f]{3,8}$/i.test(color) || /^rgba?\([0-9.,% /]+\)$/i.test(color))
  return { ...(mode ? { scheme: mode } : {}), ...(valid ? { colors } : {}) }
}
export interface Restart {
  token: string
  authority: string
  target: string
  locale: 'zh' | 'en'
  appearance: Appearance
  deadline: number
  phase: Phase
  lines: Line[]
  sequence: number
  error?: string
}
export interface Grant {
  token: string
  authority: string
  target: string
  locale: 'zh' | 'en'
  appearance: Appearance
}
export function data(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
}
export function targetPath(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 4096 || !raw.startsWith('/') || /[\\\u0000-\u0020]/.test(raw)) return '/'
  try {
    const origin = 'http://dsh-restart.invalid'
    const url = new URL(raw, origin)
    if (url.origin !== origin || url.pathname.startsWith('//') || url.pathname.includes(progressPath) ||
        /%2f|%5c/i.test(url.pathname) || [...url.searchParams.keys()].some(key => /token|password|secret/i.test(key))) return '/'
    return url.pathname + url.search + url.hash
  } catch { return '/' }
}
export function cookiePath(raw: unknown): string {
  return typeof raw === 'string' && raw.length <= 512 && raw.endsWith(progressPath) && raw.startsWith('/') &&
    !raw.includes('//') && raw.split('/').every(part => /^[a-z0-9_.~-]*$/i.test(part) && part !== '..' && part !== '.')
    ? raw : progressPath
}
export function launchArgs(config: Launch, first: boolean): string[] {
  const argv = [...config.argv]
  // These flags occur in the Web app's own option list. Insert before the end
  // of options, retaining single options' last-value semantics in Commander.
  const end = argv.indexOf('--', 1)
  argv.splice(end < 0 ? argv.length : end, 0,
    '--host', '127.0.0.1', '--port', '0', '--public-url', config.publicUrl,
    ...(!first ? ['--no-open'] : []),
    ...(config.trustHost ? ['--trusted-host', config.trustHost] : []))
  return [...config.execArgv, ...argv]
}
