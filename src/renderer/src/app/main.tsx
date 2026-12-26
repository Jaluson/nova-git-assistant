// First: it names the order of the cascade layers, which the sheets of the components then join.
import '@/styles/index.css'
import './styles.css'
import { createRoot, type Root } from 'react-dom/client'
import { installFeedback } from '@/motion/feedback'
import { playOut } from '@/motion/ghost'
import { watchResizing } from '@/motion/resizing'
import { MOTION } from '@/motion/timing'
import { ErrorBoundary } from './ErrorBoundary'
import { App } from './App'
// Window-wide listeners: drag and drop, zoom, uncaught errors, list keys.
import './window'

// Vite re-runs this module on a hot update without reloading the page (react-refresh accepts it).
// A second createRoot on the same node makes React remove nodes it no longer owns, and the window
// goes blank, so the first root is kept in the hot data and reused.
const hot = import.meta.hot
// Press light and magnetic lean, for every control of the window.
const uninstall = installFeedback()
hot?.dispose(uninstall)
const unwatch = watchResizing()
hot?.dispose(unwatch)
const root: Root = (hot?.data.root as Root | undefined) ?? createRoot(document.getElementById('root')!)
if (hot) hot.data.root = root
// The start screen stays over the window while React draws its first frames, then fades out of the way.
const splash = document.querySelector<HTMLElement>('#root > .splash')
if (splash) document.body.append(splash)
root.render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
)
if (splash) {
  requestAnimationFrame(() => requestAnimationFrame(() => playOut(splash, [{ opacity: 1 }, { opacity: 0 }], MOTION.fast)))
  // A window out of sight draws no frames.
  setTimeout(() => splash.remove(), 1000)
}
