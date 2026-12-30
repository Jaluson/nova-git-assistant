import { type KeyboardEvent, type PointerEvent, useState } from 'react'
import { useTx } from '@/lib/i18n'
import { fromHsv, toHsv } from './hsv'

/**
 * Picks a colour in the app itself, in place of the pop-up of the browser: a square of saturation and brightness, a
 * strip of hues and the hex number.
 */
export function ColorPicker({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  const t = useTx()
  // The hue is kept here: a grey has none to read back from its number.
  const [hsv, setHsv] = useState(() => toHsv(value))
  const [typed, setTyped] = useState<string>()
  // What is being dragged over shows at once and is saved when let go.
  const hex = fromHsv(hsv)
  const [h, s, v] = hsv
  const clamp = (n: number) => Math.min(1, Math.max(0, n))
  function at(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    setHsv([h, clamp((e.clientX - box.left) / box.width), clamp(1 - (e.clientY - box.top) / box.height)])
  }
  const commit = () => hex !== value && onChange(hex)
  function nudge(e: KeyboardEvent) {
    const by = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[e.key]
    if (!by) return
    e.preventDefault()
    const next: [number, number, number] = [h, clamp(s + by[0]), clamp(v + by[1])]
    setHsv(next)
    onChange(fromHsv(next))
  }
  return (
    <div className="color-picker">
      <div
        className="color-square"
        role="slider"
        tabIndex={0}
        aria-label={t('饱和度与明度')}
        aria-valuetext={hex}
        aria-valuenow={Math.round(s * 100)}
        style={{ backgroundColor: `hsl(${h} 100% 50%)` }}
        onPointerDown={(e) => {
          if (e.button) return
          e.currentTarget.setPointerCapture(e.pointerId)
          at(e)
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && at(e)}
        onPointerUp={commit}
        onKeyDown={nudge}
      >
        <span style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%`, background: hex }} />
      </div>
      <input
        type="range"
        className="color-hue"
        min={0}
        max={359}
        value={Math.round(h)}
        aria-label={t('色相')}
        onChange={(e) => setHsv([Number(e.target.value), s, v])}
        onPointerUp={commit}
        onKeyUp={commit}
      />
      <input
        className="color-hex"
        aria-label={t('颜色值')}
        value={typed ?? hex}
        maxLength={7}
        onChange={(e) => {
          const text = e.target.value
          setTyped(text)
          const full = /^#?([0-9a-f]{6})$/i.exec(text.trim())
          if (!full) return
          const next = '#' + full[1].toLowerCase()
          setHsv(toHsv(next))
          onChange(next)
        }}
        onBlur={() => setTyped(undefined)}
      />
    </div>
  )
}
