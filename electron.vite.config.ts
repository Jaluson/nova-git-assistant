import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  main: {},
  preload: { build: { externalizeDeps: false } },
  renderer: {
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
