// Run by electron-builder on the unpacked app, before it is compressed (electron-builder.yml).
import { rmSync } from 'node:fs'
import { join } from 'node:path'

// The shader compiler of WebGPU, about 25 MB, which the app does not use.
export default async ({ appOutDir }) => rmSync(join(appOutDir, 'dxcompiler.dll'), { force: true })
