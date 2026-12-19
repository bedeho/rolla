// Vite's `?raw` imports: the file's text, inlined when the app is built.
declare module '*?raw' {
  const text: string
  export default text
}
