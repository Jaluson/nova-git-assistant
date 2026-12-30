import { Component, type ErrorInfo, type ReactNode } from 'react'
import { IconClose } from '@/icons'
import { T, useTx } from '@/lib/i18n'
import { tip } from '@/ui/Tooltip'
import { CrashedArt } from '@/art'
import { dismissSplash } from './splash'

type State = { error?: Error; copied: boolean }

/**
 * Catches a render error anywhere below it, so the window shows what happened and a way back
 * instead of going blank. The error is written to the app's log as well.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { copied: false }
  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    dismissSplash()
    window.nova?.logError(`render error: ${error.stack ?? error.message}\n${info.componentStack ?? ''}`)
  }
  render() {
    const { error, copied } = this.state
    if (!error) return this.props.children
    const details = `${error.message}\n\n${error.stack ?? ''}`
    return (
      <main className="crash" role="alert">
        {/* The window has no system frame, so keep a way to move and close it. */}
        <div className="crash-bar">
          <CrashClose />
        </div>
        <CrashedArt />
        <h1>
          <T>界面出错了</T>
        </h1>
        <p>
          <T>Git 仓库没有受影响，正在进行的操作也会继续。重新加载界面通常就能恢复；如果反复出现，可以复制错误信息反馈。</T>
        </p>
        <pre>{error.message}</pre>
        <div className="crash-actions">
          <button className="primary" onClick={() => location.reload()}>
            <T>重新加载界面</T>
          </button>
          <button
            className="secondary"
            onClick={() =>
              void navigator.clipboard.writeText(details).then(() => this.setState({ copied: true }))
            }
          >
            {copied ? <T>已复制</T> : <T>复制错误信息</T>}
          </button>
        </div>
      </main>
    )
  }
}

/** The close button of the crash page. It is a function component so it can read the language. */
function CrashClose() {
  const t = useTx()
  return (
    <button aria-label={t('关闭')} {...tip(t('关闭'))} onClick={() => void window.nova?.windowControl('close')}>
      <IconClose />
    </button>
  )
}
