// An R2 bucket kept in memory, for the catalogue tests.
import type { CatalogBucket, CatalogObject } from '../../server/src/catalog'

export function memoryBucket() {
  const objects = new Map<string, { bytes: Uint8Array<ArrayBuffer>; customMetadata: Record<string, string>; version: number }>()
  let version = 0
  const info = (key: string) => {
    const object = objects.get(key)
    return object ? { size: object.bytes.byteLength, httpEtag: `"v${object.version}"`, customMetadata: { ...object.customMetadata } } : null
  }
  const bucket: CatalogBucket = {
    head: async key => info(key),
    get: async key => {
      const object = objects.get(key)
      if (!object) return null
      return { ...info(key)!, body: new Blob([object.bytes]).stream() } as CatalogObject
    },
    put: async (key, value, options) => { objects.set(key, { bytes: new Uint8Array(value.slice(0)), customMetadata: options.customMetadata, version: ++version }) }
  }
  return { bucket, objects }
}
