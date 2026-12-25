import { splitMiddle } from '@/lib/format'

/** Text that truncates in the middle, keeping its end visible. `of` says whose name it is (motion/fly.ts). */
export function MiddleText({ text, of }: { text: string; of?: string }) {
  const [head, tail] = splitMiddle(text)
  return (
    <span className="mid" data-name-of={of}>
      <span>{head}</span>
      {tail && <span>{tail}</span>}
    </span>
  )
}
