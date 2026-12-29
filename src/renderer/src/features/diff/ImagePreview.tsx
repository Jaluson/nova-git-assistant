import { useState } from 'react'
import type { Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { Dialog } from '@/ui/Dialog'
import { Glide } from '@/ui/Glide'
import { Segmented } from '@/ui/Segmented'
import { type Side, useRead } from '@/git/useRead'

const mimes: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
}

/** Before/after preview for images, which have no useful text diff: side by side, a swipe slider or an onion skin. */
export function ImagePreview(props: { id: string; status: Status; path: string; oldPath?: string; side: Side; hash?: string }) {
  const t = useTx()
  const { id, status, path, oldPath, side, hash } = props
  const { data, message } = useRead(id, status, { op: 'blob', path, oldPath, side, hash })
  const mime = mimes[path.slice(path.lastIndexOf('.') + 1).toLowerCase()]
  const [sizes, setSizes] = useState<Record<string, string>>({})
  const [mode, setMode] = useState<'side' | 'swipe' | 'onion'>('side')
  const [amount, setAmount] = useState(50)
  /** The picture opened large, if one is. */
  const [zoom, setZoom] = useState<'before' | 'after'>()
  if (message || !data || !mime) return message
  const src = (base64: string) => `data:${mime};base64,${base64}`
  const both = !!data.before && !!data.after
  const panes = [
    ['before', '之前', data.before],
    ['after', '之后', data.after],
  ] as const
  const size = (key: string) => (e: { currentTarget: HTMLImageElement }) => {
    const img = e.currentTarget
    setSizes((s) => ({ ...s, [key]: `${img.naturalWidth}×${img.naturalHeight}` }))
  }
  return (
    <div className="ws-preview-wrap">
      {both && (
        <Glide className="ws-preview-modes" chosen="[aria-pressed='true']" role="group" aria-label={t('对比方式')}>
          {(
            [
              ['side', '并排'],
              ['swipe', '滑动'],
              ['onion', '叠加'],
            ] as const
          ).map(([value, label]) => (
            <button key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>
              <T>{label}</T>
            </button>
          ))}
          {mode !== 'side' && (
            <>
              <input
                type="range"
                min={0}
                max={100}
                value={amount}
                style={{ '--fill': amount / 100 } as React.CSSProperties}
                aria-label={mode === 'swipe' ? t('滑动位置') : t('叠加透明度')}
                aria-valuetext={amount + '%'}
                onChange={(e) => setAmount(Number(e.target.value))}
              />
              <output aria-hidden="true">{amount}%</output>
            </>
          )}
        </Glide>
      )}
      {both && mode !== 'side' ? (
        <div className="ws-preview-stack" data-mode={mode} style={{ '--amount': amount + '%' } as React.CSSProperties}>
          <img className="back" alt={t('{label}：{path}', { label: '之前', path })} src={src(data.before!)} />
          <img className="front" alt={t('{label}：{path}', { label: '之后', path })} src={src(data.after!)} />
        </div>
      ) : (
        <div className="ws-preview">
          {panes.map(([key, label, base64]) => (
            <figure key={key} data-side={key}>
              <figcaption>
                <T>{label}</T>
                {sizes[key] && <small>{sizes[key]}</small>}
              </figcaption>
              {base64 ? (
                <button type="button" className="ws-preview-open" aria-label={t('放大查看：{path}', { path })} onClick={() => setZoom(key)}>
                  <img alt={t('{label}：{path}', { label, path })} src={src(base64)} onLoad={size(key)} />
                </button>
              ) : (
                <span className="ws-preview-none">
                  {key === 'before' ? <T>新文件</T> : <T>已删除或过大</T>}
                </span>
              )}
            </figure>
          ))}
        </div>
      )}
      {zoom && data[zoom] && (
        <Dialog title={path} close={() => setZoom(undefined)} backdropClose viewer>
          <div
            className="ws-lightbox"
            tabIndex={0}
            data-autofocus
            onKeyDown={(e) => {
              const to = { ArrowLeft: 'before', ArrowRight: 'after' } as const
              const next = both && to[e.key as keyof typeof to]
              if (!next) return
              e.preventDefault()
              e.stopPropagation()
              setZoom(next)
            }}
          >
            {both && (
              <Segmented label="对比方式" value={zoom} options={panes.map(([key, label]) => [key, label] as const)} onChange={setZoom} />
            )}
            <img key={zoom} alt={t('{label}：{path}', { label: zoom === 'before' ? '之前' : '之后', path })} src={src(data[zoom]!)} />
          </div>
        </Dialog>
      )}
    </div>
  )
}
