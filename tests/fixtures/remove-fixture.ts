import { rm } from 'node:fs/promises'

type RemoveFixture = typeof rm
const options = { recursive: true, force: true, maxRetries: 8, retryDelay: 150 } as const

/** A Windows filesystem lock is an infrastructure warning, not a product assertion. */
export async function removeFixture(
  directory: string,
  remove: RemoveFixture = rm,
  warn: (message: string) => void = console.warn,
): Promise<void> {
  try {
    await remove(directory, options)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    if (process.platform !== 'win32' && code !== 'EBUSY') throw error
    if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'ENOTEMPTY') throw error
    warn(`Fixture cleanup warning: temporary DSH test directory remains locked (${code}).`)
  }
}
