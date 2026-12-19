import { rmSync } from 'node:fs'

/**
 * Deletes a test's temporary folder. Windows cannot delete a file that is still open, and some
 * tests leave a database open until the test process ends, so there a folder that cannot be
 * deleted yet is left in the system's temp folder rather than failing the test.
 */
export function removeTemp(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) return
    throw error
  }
}
