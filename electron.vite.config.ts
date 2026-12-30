import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { alias } from './aliases.mts'
export default defineConfig({
  // Bundled, so that the packaged app needs no node_modules.
  main: { build: { externalizeDeps: false } },
  preload: { build: { externalizeDeps: false } },
  renderer: {
    resolve: { alias },
    // The colouring worker loads each language as it is needed, which only a module worker can do.
    worker: { format: 'es' },
    plugins: [
      react(),
      {
        name: 'dev-react-refresh',
        apply: 'serve',
        transformIndexHtml: (html) =>
          html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
      },
    ],
  },
})
