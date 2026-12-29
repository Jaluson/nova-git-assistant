// Lets external agents on this computer use the app over MCP, and shows what a client needs to connect.
import { useContext } from 'react'
import type { Action, Prefs, State } from '@shared/ipc'
import { IconSparkle } from '@/icons'
import { Ui } from '@/git/services'
import { T, useTx } from '@/lib/i18n'
import { CopyButton } from '@/ui/CopyButton'
import { Switch } from '@/ui/Switch'
import { SettingsGroup } from './SettingsGroup'

export function McpGroup({
  state,
  prefs,
  save,
  manage,
}: {
  state: State
  prefs: Prefs
  save: (p: Partial<Prefs>) => void
  manage: (a: Action) => void
}) {
  const t = useTx()
  const ui = useContext(Ui)!
  const { url, error } = state.mcp
  const bearer = `Bearer ${state.mcpToken}`
  // Both forms carry the token, so neither is shown in full.
  const command = `claude mcp add --transport http nova-git ${url} --header "Authorization: ${bearer}"`
  const json = JSON.stringify({ mcpServers: { 'nova-git': { type: 'http', url, headers: { Authorization: bearer } } } }, null, 2)
  return (
    <SettingsGroup title="外部 Agent（MCP）">
      <div className="settings-row">
        <div className="settings-text">
          <strong className="mcp-name">
            <IconSparkle aria-hidden="true" />
            <T>允许 MCP 调用</T>
          </strong>
          <small id="mcp-hint">
            <T>开启后，这台电脑上的 Claude Code、Codex、Cursor 等可以读取这里添加的仓库。只监听本机，需要访问令牌</T>
          </small>
        </div>
        <Switch label={t('允许 MCP 调用')} checked={prefs.mcp} describedBy="mcp-hint" onChange={(mcp) => save({ mcp })} />
      </div>
      <div className="settings-row">
        <div className="settings-text">
          <strong>
            <T>允许修改仓库</T>
          </strong>
          <small id="mcp-write-hint">
            <T>暂存、提交、分支、储藏、Fetch、Pull、Push。Push 仍要你在应用里确认；丢弃、重置、删除和强制推送不开放</T>
          </small>
        </div>
        <Switch
          label={t('允许修改仓库')}
          checked={prefs.mcp && prefs.mcpWrite}
          disabled={!prefs.mcp}
          describedBy="mcp-write-hint"
          onChange={(mcpWrite) => save({ mcpWrite })}
        />
      </div>
      {prefs.mcp && state.mcpToken && (
        <div className="settings-row">
          <div className="settings-text">
            <strong>
              <T>连接方式</T>
            </strong>
            <code className="selectable">{url}</code>
            {error ? (
              <small className="settings-warn" role="alert">
                <T>{error}</T>
              </small>
            ) : (
              <small>
                <T>复制的内容里带有访问令牌，不要发给别人</T>
              </small>
            )}
          </div>
          <div className="settings-actions">
            <CopyButton className="secondary" copy={() => ui.copy(command)}>
              <T>Claude Code 命令</T>
            </CopyButton>
            <CopyButton className="secondary" copy={() => ui.copy(json)}>
              <T>JSON 配置</T>
            </CopyButton>
            <button type="button" className="secondary" onClick={() => manage({ op: 'resetMcpToken' })}>
              <T>更换令牌</T>
            </button>
          </div>
        </div>
      )}
    </SettingsGroup>
  )
}
