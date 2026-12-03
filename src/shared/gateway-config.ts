export const gatewayPackage = 'dsh-universal-restart'
export const gatewayTitle = 'DSH 访问网关'
export const ownerSettingsPath = '/api/dsh-access-gateway/settings'

export type GatewayPlatform = 'web' | 'desktop'
export interface GatewayPreferences {
  sharing: boolean
  allowedHosts: string[]
  desktopPort: number
  bindAddress: string
  tlsCertificate?: string
  tlsKey?: string
}
export interface GatewaySettings {
  platform: GatewayPlatform
  webPort: number | null
  revision: number
  preferences: GatewayPreferences
  sessions?: { id: string; title: string }[]
  devices?: { id: string; name: string; session: { title: string } }[]
}
export const defaultPreferences: GatewayPreferences = {
  sharing: false, allowedHosts: [], desktopPort: 3443, bindAddress: '127.0.0.1',
}
