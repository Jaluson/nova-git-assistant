import { splitMiddle } from '@/lib/format'

/** Text that truncates in the middle, keeping its end visible. */
export function MiddleText({ text }: { text: string }) {
  const [head, tail] = splitMiddle(text)
  return (
    <span className="mid">
      <span>{head}</span>
      {tail && <span>{tail}</span>}
    </span>
  )
}
