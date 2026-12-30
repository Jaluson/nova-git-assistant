// First: it names the order of the cascade layers, which the sheets of the components then join.
import '@/styles/index.css'
import './styles.css'
import { createRoot, type Root } from 'react-dom/client'
import { installFeedback } from '@/motion/feedback'
import { ErrorBoundary } from './ErrorBoundary'
import { App } from './App'
import { holdSplash } from './splash'
// Window-wide listeners: drag and drop, zoom, uncaught errors, list keys.
import './window'

// Vite re-runs this module on a hot update without reloading the page (react-refresh accepts it).
// A second createRoot on the same node makes React remove nodes it no longer owns, and the window
// goes blank, so the first root is kept in the hot data and reused.
const hot = import.meta.hot
// Press light and magnetic lean, for every control of the window.
const uninstall = installFeedback()
hot?.dispose(uninstall)
const root: Root = (hot?.data.root as Root | undefined) ?? createRoot(document.getElementById('root')!)
if (hot) hot.data.root = root
// The start screen stays over the window while the app reads what it needs; App lets it go.
holdSplash()
root.render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
)
