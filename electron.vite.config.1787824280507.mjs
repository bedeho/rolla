// electron.vite.config.ts
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
var electron_vite_config_default = defineConfig({
  main: { plugins: [externalizeDepsPlugin()], build: { rollupOptions: { input: { index: resolve("src/main/index.ts"), "processor-worker": resolve("src/main/processor-worker.ts"), "folder-import-worker": resolve("src/main/folder-import-worker.ts") } } } },
  preload: { plugins: [externalizeDepsPlugin()] },
  // `main.tsx` mounts the renderer and also currently contains the UI
  // components. It is not a valid Fast Refresh boundary, so leave it to
  // Vite's normal reload handling while retaining Fast Refresh for extracted
  // renderer components.
  renderer: { plugins: [react({ exclude: ["**/src/renderer/src/main.tsx"] })] }
});
export {
  electron_vite_config_default as default
};
