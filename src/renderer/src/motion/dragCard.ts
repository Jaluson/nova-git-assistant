/*
 * What is seen under the pointer while files are dragged: the name of the first on a raised card, and for more than one
 * a second card behind it with how many there are, set off to the side so that the tip of the pointer stays clear.
 */

export function dragCard(data: DataTransfer, name: string, count?: string) {
  if (typeof data.setDragImage !== 'function') return
  const card = document.createElement('div')
  card.className = 'fx-drag'
  card.setAttribute('aria-hidden', 'true')
  const face = card.appendChild(document.createElement('div'))
  face.appendChild(document.createElement('span')).textContent = name
  if (count) {
    face.dataset.stack = ''
    face.appendChild(document.createElement('b')).textContent = count
  }
  document.body.append(card)
  data.setDragImage(card, 4, 16)
  // The picture is taken as this event ends.
  setTimeout(() => card.remove())
}
