import type { ReactNode } from 'react'
import './art.css'

/*
 * Illustrations for the moments when a view has nothing else to show. All are drawn alike: a sheet of tinted glass
 * behind, a clear one in front with the subject in the line of the icons, at most one filled mark, and a few strokes of
 * ground. Colours come from art.css, so they follow the theme.
 */
type Size = { width?: number; height?: number }
function Drawing({ width = 220, height = 150, children }: Size & { children: ReactNode }) {
  return (
    <svg className="art" viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
      {children}
    </svg>
  )
}
/** The sheet behind, turned a little. */
const Back = ({ turn = 7, x = 70, y = 16, w = 104, h = 82 }) => (
  <g className="art-back">
    <rect className="art-tinted" x={x} y={y} width={w} height={h} rx="13" transform={`rotate(${turn} ${x + w / 2} ${y + h / 2})`} />
  </g>
)
/** The sheet in front, with what is on it. */
const Sheet = ({ x = 52, y = 30, w = 110, h = 86, children }: { x?: number; y?: number; w?: number; h?: number; children?: ReactNode }) => (
  <g className="art-front">
    <rect className="art-clear" x={x} y={y} width={w} height={h} rx="13" />
    {children}
  </g>
)
const Ground = ({ d = 'M26 130h52M88 130h9M196 40h12M202 34v12' }) => <path className="art-faint" d={d} />
/** The one filled mark, at the corner of the front sheet. */
const Mark = ({ tone = 'good', d }: { tone?: 'good' | 'warm' | 'bad'; d: string }) => (
  <g className="art-mark">
    <circle className={`art-disc ${tone}`} cx="160" cy="108" r="17" />
    <path className="art-sign" pathLength="1" d={d} />
  </g>
)
const Node = ({ x, y, r = 4.2, warm }: { x: number; y: number; r?: number; warm?: boolean }) => (
  <circle className={warm ? 'art-node warm' : 'art-node'} cx={x} cy={y} r={r} />
)
const FOLDER = 'M78 91V57a5 5 0 0 1 5-5h11l6 6h26a5 5 0 0 1 5 5v28a5 5 0 0 1-5 5H83a5 5 0 0 1-5-5z'

/** First start: two branches on a sheet of glass. */
export const WelcomeArt = () => (
  <Drawing width={300} height={170}>
    <g className="art-back">
      <rect className="art-tinted" x="34" y="46" width="92" height="74" rx="12" transform="rotate(-8 80 83)" />
      <rect className="art-tinted" x="178" y="40" width="92" height="74" rx="12" transform="rotate(8 224 77)" />
    </g>
    <Sheet x={88} y={26} w={124} h={104}>
      <path className="art-line" pathLength="1" d="M128 108V50" />
      <path className="art-line warm" pathLength="1" d="M128 96c0-15 40-7 40-29" />
      <Node x={128} y={48} r={6.5} />
      <Node x={128} y={109} r={6.5} />
      <Node x={168} y={60} r={6.5} warm />
    </Sheet>
    <Ground d="M60 148h120M190 148h12M236 148h14" />
  </Drawing>
)
/** No repository in the list. */
export const NoRepoArt = () => (
  <Drawing>
    <Back />
    <Sheet>
      <path className="art-line" pathLength="1" d={FOLDER} />
      <path className="art-soft" d="M88 78h9M112 78h9" />
      <Node x={104.5} y={78} />
    </Sheet>
    <Mark tone="warm" d="M160 100v16M152 108h16" />
    <Ground />
  </Drawing>
)
/** Nothing to commit. */
export const CleanArt = () => (
  <Drawing>
    <Back />
    <Sheet>
      <path className="art-soft" d="M92 54h44M92 73h30M92 92h38" />
      <path className="art-line" pathLength="1" d="M73 54v38" />
      <Node x={73} y={54} />
      <Node x={73} y={73} />
      <Node x={73} y={92} />
    </Sheet>
    <Mark d="m152.5 108.4 5.2 5.2 10-11" />
    <Ground />
  </Drawing>
)
/** Nothing picked in the list beside it. */
export const NoFileArt = () => (
  <Drawing>
    <Back turn={-7} x={48} y={18} />
    <Sheet x={74} y={24} w={76} h={98}>
      <path className="art-soft" d="M90 48h30M90 64h44M90 96h26" />
      <path className="art-line" pathLength="1" d="M90 80h36" />
    </Sheet>
    <path className="art-line warm" pathLength="1" d="m146 92 25 10-11 4.5-4.5 11z" />
    <Ground />
  </Drawing>
)
/** A search or filter without a hit. */
export const NoResultsArt = () => (
  <Drawing>
    <Back />
    <Sheet>
      <path className="art-soft" d="M68 52h60M68 70h26M68 88h18" />
    </Sheet>
    <g className="art-mark">
      <circle className="art-lens" cx="131" cy="82" r="22" />
      <path className="art-line" pathLength="1" d="m147 98 17 17" />
      <path className="art-soft" d="M122 82h18" />
    </g>
    <Ground />
  </Drawing>
)
/** A repository before its first commit. */
export const NoCommitsArt = () => (
  <Drawing>
    <Back />
    <Sheet>
      <path className="art-dashed" d="M107 44v22M107 80v22" />
      <circle className="art-dashed" cx="107" cy="73" r="7" />
      <path className="art-soft" d="M72 73h14M128 73h14" />
    </Sheet>
    <Mark tone="warm" d="M160 100v16M152 108h16" />
    <Ground />
  </Drawing>
)
/** Every conflict has been settled: two lines become one. */
export const ResolvedArt = () => (
  <Drawing>
    <Back />
    <Sheet>
      <path className="art-line" pathLength="1" d="M72 52c18 0 14 21 34 21h36" />
      <path className="art-line warm" pathLength="1" d="M72 94c18 0 14-21 34-21" />
      <Node x={70} y={52} />
      <Node x={70} y={94} warm />
      <Node x={106} y={73} />
      <Node x={143} y={73} />
    </Sheet>
    <Mark d="m152.5 108.4 5.2 5.2 10-11" />
    <Ground />
  </Drawing>
)
/** No task has run. */
export const NoTasksArt = () => (
  <Drawing>
    <Back />
    <Sheet>
      <path className="art-soft" d="M92 56h46M92 73h34M92 90h40" />
      <g className="art-dashed">
        <circle cx="75" cy="56" r="4.5" />
        <circle cx="75" cy="73" r="4.5" />
        <circle cx="75" cy="90" r="4.5" />
      </g>
    </Sheet>
    <Ground />
  </Drawing>
)
/** Nothing has been done that could be undone. */
export const NoLogArt = () => (
  <Drawing>
    <Back />
    <Sheet>
      <path className="art-line" pathLength="1" d="M85.5 63A24 24 0 1 1 83 74M84 50.500V64h13.5" />
      <path className="art-line warm" pathLength="1" d="M107 60v14l9 6" />
    </Sheet>
    <Ground />
  </Drawing>
)
/** Reading something failed. */
export const ReadFailedArt = () => (
  <Drawing>
    <Back turn={-6} x={50} y={18} />
    <Sheet x={72} y={26} w={80} h={96}>
      <path className="art-soft" d="M88 48h34M88 64h48" />
      <path className="art-line" pathLength="1" d="m88 88 9-7 8 9 9-10 8 9 12-8" />
    </Sheet>
    <Mark tone="bad" d="M160 99v10M160 116h.01" />
    <Ground />
  </Drawing>
)
/** The interface itself failed. */
export const CrashedArt = () => (
  <Drawing>
    <Back />
    <Sheet>
      <path className="art-soft" d="M52 50h110M62 40h.01M69 40h.01M76 40h.01" />
      <path className="art-line warm" pathLength="1" d="m116 50-9 17 13 9-14 14 6 26" />
    </Sheet>
    <Mark tone="bad" d="M160 99v10M160 116h.01" />
    <Ground />
  </Drawing>
)
