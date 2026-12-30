import { defineConfig } from 'vitest/config'
import { alias } from './aliases.mts'

// The integration tests start real Git dozens of times each; process start-up on Windows is slow enough that
// the default 5 seconds runs out while the other files run beside them.
export default defineConfig({ resolve: { alias }, test: { include: ['tests/**/*.test.ts'], maxWorkers: 4, testTimeout: 30_000, hookTimeout: 30_000 } })
