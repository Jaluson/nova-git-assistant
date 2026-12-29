// What a request to the AI would carry, shown before or after it is sent.
import type { AiReply } from '@shared/ai'
import { T } from '@/lib/i18n'
import { Dialog } from '@/ui/Dialog'

export type Previewed = { result: NonNullable<AiReply['preview']> } | { error: string }

export function AiPreview({ shown, close }: { shown: Previewed; close: () => void }) {
  return (
    <Dialog title="查看将发送的内容" close={close}>
      <div className="pad ai-preview-pad">
        {'error' in shown ? (
          <p className="ai-preview-error" role="status">
            {shown.error}
          </p>
        ) : (
          <div className="ai-preview">
            <dl>
              <div>
                <dt>
                  <T>供应商</T>
                </dt>
                <dd>{shown.result.provider}</dd>
              </div>
              <div>
                <dt>
                  <T>模型</T>
                </dt>
                <dd>{shown.result.model}</dd>
              </div>
              {shown.result.files > 0 && (
                <>
                  <div>
                    <dt>
                      <T>文件数</T>
                    </dt>
                    <dd>{shown.result.files}</dd>
                  </div>
                  <div>
                    <dt>
                      <T>内容隐藏的文件数</T>
                    </dt>
                    <dd>{shown.result.hidden}</dd>
                  </div>
                </>
              )}
            </dl>
            <strong>
              <T>将发送的内容</T>
            </strong>
            <pre className="selectable">{shown.result.prompt}</pre>
          </div>
        )}
      </div>
    </Dialog>
  )
}
