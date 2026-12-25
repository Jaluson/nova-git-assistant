import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { alias } from './aliases.mts'
export default defineConfig({
  // Bundled, so that the packaged app needs no node_modules.
  main: { build: { externalizeDeps: false } },
  preload: { build: { externalizeDeps: false } },
  renderer: {
    resolve: { alias },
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
