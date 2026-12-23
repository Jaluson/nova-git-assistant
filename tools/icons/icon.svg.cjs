// The app icon as clean geometry: a trunk with two rings and a branch that leaves it for a third.
const INK = '#1D1F23', PAPER = '#F1EEE7', ORANGE = '#F26F37'
/** From 40 px up, on a 512 grid. */
const mark = `
  <path fill="${PAPER}" d="M142 180h42v178h-42z"/>
  <path fill="${ORANGE}" d="M322 196C320 230 301 248 268 248H235C180 248 143 280 143 318V338C160 306 190 292 232 292H275C327 292 361 254 364 196Z"/>
  <g fill="none" stroke-width="28">
    <circle cx="163" cy="147" r="40" stroke="${PAPER}"/>
    <circle cx="163" cy="391" r="40" stroke="${PAPER}"/>
    <circle cx="349" cy="160" r="41" stroke="${ORANGE}"/>
  </g>`
const full = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="118" fill="${INK}"/>${mark}</svg>`
/**
 * For the taskbar, the tray and lists: one drawing per size, on its own pixels. `x` and `y` are the centres of the
 * rings, `r` their radius, `w` the line; whole and half pixels keep the edges sharp.
 */
const small = (n, { x1, x2, y1, y2, y3, r, w, rx, trunk = w }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}"><rect width="${n}" height="${n}" rx="${rx}" fill="${INK}"/>
<g fill="none" stroke-width="${w}"><path stroke="${PAPER}" stroke-width="${trunk}" d="M${x1} ${y1 + r}V${y3 - r}"/>
<path stroke="${ORANGE}" stroke-linecap="round" d="M${x2} ${y2 + r}C${x2} ${(y2 + r + y3 - r) / 2 + w / 2} ${x1} ${(y2 + r + y3 - r) / 2 - w / 2} ${x1} ${y3 - r - w / 2}"/>
<circle cx="${x1}" cy="${y1}" r="${r}" stroke="${PAPER}"/><circle cx="${x1}" cy="${y3}" r="${r}" stroke="${PAPER}"/><circle cx="${x2}" cy="${y2}" r="${r}" stroke="${ORANGE}"/></g></svg>`
const sizes = {
  16: small(16, { x1: 5, x2: 11, y1: 4, y2: 5, y3: 12, r: 1.5, w: 1.5, rx: 3.5, trunk: 2 }),
  20: small(20, { x1: 6, x2: 14, y1: 5, y2: 6, y3: 15, r: 2, w: 2, rx: 4.5 }),
  24: small(24, { x1: 7.5, x2: 16.5, y1: 6.5, y2: 7.5, y3: 17.5, r: 2.5, w: 2, rx: 5.5, trunk: 2 }),
  32: small(32, { x1: 10, x2: 22, y1: 9, y2: 10, y3: 23, r: 3, w: 3, rx: 7.5 }),
}
module.exports = { full, mark, sizes, INK, PAPER, ORANGE }
