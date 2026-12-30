import { layoutBox } from '@/motion/morph'

/** A control a surface grows out of, as it was when it was pressed. */
export type Growth = {
  control: Element
  box: DOMRect
  /** A copy of what the control shows, to stand in the surface where the control is. */
  face?: HTMLElement
  /** The control has an icon and no words: the surface names itself beside it. */
  bare: boolean
  /** That name, in the user's language. */
  title?: string
}

/** Takes on `copy` every style `from` has at this moment, whatever rules of its surroundings gave it. */
function dress(from: Element, copy: HTMLElement | SVGElement) {
  const style = getComputedStyle(from)
  for (let i = 0; i < style.length; i++) {
    const name = style[i]!
    copy.style.setProperty(name, style.getPropertyValue(name))
  }
  copy.style.transition = 'none'
  copy.style.animation = 'none'
}

/** Nothing in a copy may be taken for the control itself: not pressed, found, read or styled as it. */
function unmark(node: Element) {
  for (const { name } of [...node.attributes])
    if (/^(data-|aria-)/.test(name) ? name !== 'data-icon' : /^(id|class|role|tabindex)$/.test(name)) node.removeAttribute(name)
}

/** The control as it looks now, drawn by itself: it looks the same away from the rows and bars whose rules draw it. */
function faceOf(control: Element, { width, height }: DOMRect): HTMLElement {
  const face = document.createElement('span')
  face.append(...[...control.childNodes].map((node) => node.cloneNode(true)))
  const originals = control.querySelectorAll('*')
  face.querySelectorAll<HTMLElement | SVGElement>('*').forEach((copy, i) => {
    const original = originals[i]!
    dress(original, copy)
    unmark(copy)
    // A name that fits must not lose its end to the rounding of the width it is copied with.
    if (original.scrollWidth <= original.clientWidth) copy.style.textOverflow = 'clip'
    // Turns over with the surface (motion/presence.ts), so the turn it has now is left to the style sheet.
    if (copy.getAttribute('data-icon') === 'chevronDown') {
      copy.style.removeProperty('rotate')
      copy.setAttribute('data-grow-arrow', '')
    }
  })
  dress(control, face)
  const px = (n: number) => n + 'px'
  Object.assign(face.style, {
    position: 'static', margin: '0', flex: 'none', transform: 'none', translate: 'none', scale: 'none', opacity: '1',
    visibility: 'visible', pointerEvents: 'none', outline: 'none',
    width: px(width), minWidth: px(width), maxWidth: px(width), height: px(height), minHeight: px(height),
  } satisfies Partial<CSSStyleDeclaration>)
  // A filled button keeps its ground, which its words are drawn for; a plain one takes that of the surface.
  if (!control.matches('.primary, .secondary')) Object.assign(face.style, { background: 'none', borderColor: 'transparent', boxShadow: 'none' })
  return face
}

/** Call as the control is pressed: it may be gone, or look different, by the time the surface is drawn. */
export function growthOf(control: Element, title?: string): Growth {
  const box = layoutBox(control)
  const words = control.cloneNode(true) as Element
  for (const badge of words.querySelectorAll('.badge')) badge.remove()
  return { control, box, face: faceOf(control, box), bare: !words.textContent?.trim(), title }
}
