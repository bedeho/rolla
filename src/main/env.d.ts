// Values electron-vite builds into the main process from MAIN_VITE_* environment variables or .env files.
interface ImportMetaEnv {
  /** The Rolla credits server, such as https://rolla-credits.example.workers.dev. Unset: no free credit. */
  readonly MAIN_VITE_ROLLA_CREDITS_URL?: string
  /** Where crash reports go: a Sentry project's DSN. Unset: the build sends none. */
  readonly MAIN_VITE_SENTRY_DSN?: string
}
interface ImportMeta { readonly env: ImportMetaEnv }
