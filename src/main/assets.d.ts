// Files Vite puts into the bundle as data: URLs.
declare module '*.woff2?inline' {
  const url: string
  export default url
}
