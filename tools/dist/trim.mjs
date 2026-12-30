// Run by electron-builder on the unpacked app, before it is compressed (electron-builder.yml).
import { rmSync } from 'node:fs'
import { join } from 'node:path'

// What Electron ships and the app never loads. It draws with HTML, CSS and 2D canvases only: no WebGPU, no WebGL,
// no Vulkan. Without a graphics card Chromium paints all of that in software by itself.
const unused = [
  // The shader compiler of WebGPU, about 25 MB.
  'dxcompiler.dll',
  // Software WebGL and the Vulkan loader, about 6 MB.
  'vk_swiftshader.dll',
  'vk_swiftshader_icd.json',
  'vulkan-1.dll',
  // The page Electron shows when it is started with no app.
  'resources/default_app.asar',
]

export default async ({ appOutDir }) => {
  for (const file of unused) rmSync(join(appOutDir, file), { force: true })
}
