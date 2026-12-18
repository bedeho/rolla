// Entry point for `npm run catalog` (scripts/catalog.mjs runs it).
import { runCatalogCli } from '../src/main/store-catalog-build'

const separator = process.argv.indexOf('--')
runCatalogCli(separator >= 0 ? process.argv.slice(separator + 1) : []).catch(error => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
