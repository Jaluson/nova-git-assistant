import { fileURLToPath } from 'node:url'

/** Import aliases for the bundler and the tests. tsconfig.json lists the same ones for the type checker. */
export const alias = {
  '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
  '@': fileURLToPath(new URL('./src/renderer/src', import.meta.url)),
}
