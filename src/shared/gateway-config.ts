export const gatewayPackage = 'dsh-access-gateway'
export const gatewayTitle = 'DSH 访问网关'
export const ownerSettingsPath = '/api/dsh-access-gateway/settings'
export type GatewayPlatform = 'web' | 'desktop'
export interface GatewayPreferences { sharing: boolean; port: number; allowedHosts: string[] }
export interface GatewaySettings {
  platform: GatewayPlatform
  nativePort: number | null
  revision: number
  preferences: GatewayPreferences
  devices: { id: string; name: string; session: { title: string } | null }[]
}
export const defaultPreferences: GatewayPreferences = { sharing: false, port: 3443, allowedHosts: [] }
