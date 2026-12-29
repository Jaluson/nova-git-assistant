/**
 * The app's own icons: lines on a 16 x 16 grid, 1.4 wide, round ends and corners, 1.6 corner radius on boxes, all in
 * currentColor. Nodes of the commit graph are circles of 1.6. A part that moves carries a class: `mv` shifts, `tn`
 * turns, `dr` is drawn (its path length is 1). See base.css.
 *
 * The icons of files and folders are cut into the parts that move, each in its own way (files.css); `x` marks a part
 * that is not there at rest. At rest every one of them is the plain drawing.
 */
const SHEET = 'M4.6 1.9h4.6l3.4 3.4v7.2a1.6 1.6 0 0 1-1.6 1.6H4.6A1.6 1.6 0 0 1 3 12.5v-9a1.6 1.6 0 0 1 1.6-1.6z'
const file = (inside: string) => `<path d="${SHEET}M9 2.1v3.4h3.4"/>${inside}`
const FOLDER = 'M2 11.8V4.4a1.6 1.6 0 0 1 1.6-1.6h2.6l1.7 1.8h4.5A1.6 1.6 0 0 1 14 6.2v5.6a1.6 1.6 0 0 1-1.6 1.6H3.6A1.6 1.6 0 0 1 2 11.8z'
const folder = (inside: string) => `<path d="${FOLDER}"/>${inside}`
const pane = (inside: string) => `<rect x="2" y="2.8" width="12" height="10.4" rx="2.2"/>${inside}`
const SHIELD = '<path d="M8 1.9 3.2 3.7v3.9c0 3 1.9 5.3 4.8 6.5 2.9-1.2 4.8-3.5 4.8-6.5V3.7z"/>'
const RING = '<circle cx="8" cy="8" r="5.9"/>'
const LENS = '<circle cx="7" cy="7" r="4.3"/><path d="m10.2 10.2 3.4 3.4"/>'
const TAG = 'M2.4 3.8v3.5c0 .4.2.8.5 1.1l4.8 4.8a1.5 1.5 0 0 0 2.2 0l3.3-3.3a1.5 1.5 0 0 0 0-2.2L8.4 2.9a1.6 1.6 0 0 0-1.1-.5H3.8a1.4 1.4 0 0 0-1.4 1.4z'

export const paths = {
  // Writing by a model
  sparkle: '<path class="star" d="M6.6 2.6 8 6.4l3.8 1.4L8 9.2l-1.4 3.8-1.4-3.8-3.8-1.4 3.8-1.4z"/><path class="twinkle" d="M12.4 10.4v3.6M10.6 12.2h3.6"/>',
  // Git
  branch: '<circle cx="4.5" cy="3.5" r="1.6"/><circle cx="4.5" cy="12.5" r="1.6"/><circle cx="11.5" cy="4.7" r="1.6"/><path d="M4.5 5.1v5.8M11.5 6.3v.5c0 2-1.3 2.7-3.2 2.7H7.2c-1.7 0-2.7.4-2.7 1.4"/>',
  branchPlus: '<circle cx="4.5" cy="3.5" r="1.6"/><circle cx="4.5" cy="12.5" r="1.6"/><path d="M4.5 5.1v5.8M4.5 10.9c0-1.5 1.2-2.1 3-2.1h.8c1.5 0 2.3-.6 2.5-1.7M11.5 1.9v4M9.5 3.9h4"/>',
  fork: '<circle cx="4" cy="3.5" r="1.6"/><circle cx="12" cy="3.5" r="1.6"/><circle cx="8" cy="12.5" r="1.6"/><path d="M4 5.1v.9c0 1.2.8 2 2 2h4c1.2 0 2-.8 2-2v-.9M8 8v2.9"/>',
  commit: '<circle cx="8" cy="8" r="2.5"/><path d="M1.8 8h3.7M10.5 8h3.7"/>',
  gitCompare: '<circle cx="4" cy="12" r="1.6"/><circle cx="12" cy="4" r="1.6"/><path d="M4 10.4V5.6a1.6 1.6 0 0 1 1.6-1.6h2.2M6.2 2.2 8 4 6.2 5.8M12 5.6v4.8a1.6 1.6 0 0 1-1.6 1.6H8.2M9.8 10.2 8 12l1.8 1.8"/>',
  pick: '<circle cx="5" cy="11.4" r="2.3"/><circle cx="11.4" cy="10.4" r="2.3"/><path d="M5.6 9.2C6.2 6.2 8 3.8 11.6 2.4M11.2 8.1c-.4-2.4-.2-4 .4-5.7"/>',
  fetch: '<path d="M4.4 11.4a2.9 2.9 0 0 1-.3-5.8 4.1 4.1 0 0 1 7.9.5 2.7 2.7 0 0 1 .1 5.3"/><g class="mv"><path d="M8 7.8v5.6M5.9 11.4 8 13.5l2.1-2.1"/></g>',
  pull: '<path d="M3 13.6h10"/><g class="mv"><path d="M8 2.4v8M4.9 7.4 8 10.5l3.1-3.1"/></g>',
  push: '<path d="M3 13.6h10"/><g class="mv"><path d="M8 10.8v-8M4.9 5.7 8 2.6l3.1 3.1"/></g>',
  stash: '<path d="M2.4 5.6h11.2v6.2a1.6 1.6 0 0 1-1.6 1.6H4a1.6 1.6 0 0 1-1.6-1.6zM3.6 2.8h8.8M6.4 8.6h3.2"/>',
  tag: `<path d="${TAG}"/><circle cx="5.5" cy="5.5" r=".7"/>`,
  tags: '<path d="M1.9 4.7v3c0 .4.2.8.5 1.1l4 4a1.5 1.5 0 0 0 2.2 0l2.7-2.7a1.5 1.5 0 0 0 0-2.2L7.2 3.8a1.6 1.6 0 0 0-1.1-.5H3.3a1.4 1.4 0 0 0-1.4 1.4zM9.4 3.1l4 4a2 2 0 0 1 0 2.8L11.6 11.7"/><circle cx="4.7" cy="6.1" r=".6"/>',
  repo: folder('<circle class="node" cx="8" cy="9" r="1.4"/><path class="past" pathLength="1" d="M4.6 9h3.7"/><path class="next" pathLength="1" d="M11.4 9h-2"/>'),
  // Things
  // The corner is two strokes of its own, which can be lifted.
  file: `<path d="${SHEET}"/><path class="fold-v" d="M9 2.1v3.4"/><path class="fold-h" d="M9 5.5h3.4"/>`,
  fileText: file('<path class="line-1" d="M5.7 8.3h4.2"/><path class="line-2" pathLength="1" d="M5.7 10.9h4.2"/><path class="x line-3" pathLength="1" d="M5.7 12.1h2.4"/>'),
  fileDiff: file('<path d="M6.3 8.4h3"/><path class="up" d="M7.8 6.9v3"/><g class="low"><path d="M6.3 11.6h3"/><path class="x down" d="M7.8 10.3v2.6"/></g>'),
  fileCode: file('<path class="open" d="M6.5 7.7 5.1 9.3l1.4 1.6"/><path class="shut" d="M9.1 7.7l1.4 1.6-1.4 1.6"/><path class="x slash" pathLength="1" d="M7.2 11.2 8.4 7.4"/>'),
  fileData: file('<path class="open" d="M6.7 7.4c-.9 0-.9.5-.9 1s0 .9-.7.9c.7 0 .7.4.7.9s0 1 .9 1"/><path class="shut" d="M8.9 7.4c.9 0 .9.5.9 1s0 .9.7.9c-.7 0-.7.4-.7.9s0 1-.9 1"/><path class="x key" d="M7.8 8.4h.01"/><path class="x value" d="M7.8 10.3h.01"/>'),
  fileImage: file('<circle class="sun" cx="6.2" cy="7.6" r=".8"/><path d="m3.3 12.4 2.5-2.3 1.5 1.3 2.1-2.1 3 2.9"/>'),
  fileStyle: file('<path class="letter" d="M5.7 7.9v-.5h4.2v.5M7.8 7.4v4.1M7 11.5h1.6"/>'),
  fileConfig: file('<g class="gear"><circle cx="7.8" cy="9.4" r="1.3"/><path d="M7.8 7.1v1M7.8 10.7v1M5.8 8.25l.87.5M8.93 10.05l.87.5M5.8 10.55l.87-.5M8.93 8.75l.87-.5"/></g>'),
  fileArchive: file('<path class="tooth-1" d="M6.2 2v1"/><path class="tooth-2" d="M7.4 4h-.01"/><path class="tooth-3" d="M6.2 5.2h-.01"/><path class="tooth-4" d="M7.4 6.4h-.01"/><path class="x tooth-5" d="M6.2 7.6h-.01"/><rect class="pull" x="5.7" y="8.2" width="2.4" height="3" rx=".8"/>'),
  folder: folder('<path class="x paper" d="M8.9 4.6V2h3.8v2.6"/>'),
  folderOpen: '<path d="M2 11.9V4.4a1.6 1.6 0 0 1 1.6-1.6h2.5l1.7 1.8h3.9a1.6 1.6 0 0 1 1.6 1.6v.7"/><path class="x inside" d="M5.4 6.8h5.8"/><path class="flap" d="M2.2 12.5l1.4-4.5a1.6 1.6 0 0 1 1.5-1.1h7.9a1.2 1.2 0 0 1 1.1 1.6l-1.3 3.8a1.6 1.6 0 0 1-1.5 1.1H3.3a1.3 1.3 0 0 1-1.3-1.3"/>',
  // The bar of the plus is two halves, so the plus can turn into the commit of a repository.
  folderPlus: folder('<path class="up" d="M8 7.2v4"/><path class="left" d="M6 9.2h2"/><path class="right" d="M10 9.2H8"/><circle class="x node" cx="8" cy="9.2" r="1.4"/>'),
  folderSearch: '<path d="M6.6 13.4h-3A1.6 1.6 0 0 1 2 11.8V4.4a1.6 1.6 0 0 1 1.6-1.6h2.6l1.7 1.8h4.5A1.6 1.6 0 0 1 14 6.2v1"/><g class="lens"><circle cx="10.6" cy="10.6" r="2.2"/><path d="m12.3 12.3 1.6 1.6"/></g>',
  folderTree: '<path d="M2.9 2.2v9.2a1.2 1.2 0 0 0 1.2 1.2"/><path class="arm-1" pathLength="1" d="M2.9 5.2h4.9"/><path class="arm-2" pathLength="1" d="M4.1 12.6h3.7"/><rect class="box-1" x="7" y="2.9" width="6.7" height="4.5" rx="1.3"/><rect class="box-2" x="7" y="9.3" width="6.7" height="4.5" rx="1.3"/>',
  cloud: '<path d="M4.4 12.4a3 3 0 0 1-.3-6 4.1 4.1 0 0 1 7.9.5 2.8 2.8 0 0 1 0 5.5z"/>',
  globe: `${RING}<path d="M2.2 8h11.6M8 2.1c1.7 1.6 2.5 3.6 2.5 5.9S9.7 12.3 8 13.9C6.3 12.3 5.5 10.3 5.5 8S6.3 3.7 8 2.1z"/>`,
  star: '<path d="m8 2.2 1.75 3.6 3.95.56-2.86 2.77.69 3.93L8 11.2l-3.53 1.86.69-3.93L2.3 6.36l3.95-.56z"/>',
  lock: '<rect x="3.2" y="7" width="9.6" height="6.7" rx="1.6"/><path d="M5.2 6.9V5a2.8 2.8 0 0 1 5.6 0v1.9M8 9.7v1.4"/>',
  keyboard: '<rect x="1.7" y="4" width="12.6" height="8.2" rx="1.8"/><path d="M4.4 6.7h.01M6.8 6.7h.01M9.2 6.7h.01M11.6 6.7h.01M5.4 9.6h5.2"/>',
  terminal: '<path d="m3 4.4 3.4 3.4L3 11.2M8 12h5"/>',
  log: '<path d="M4.2 2.3h7.6a1.6 1.6 0 0 1 1.6 1.6v8.2a1.6 1.6 0 0 1-1.6 1.6H4.2a1.6 1.6 0 0 1-1.6-1.6V3.9a1.6 1.6 0 0 1 1.6-1.6zM5.3 5.5h.01M7.5 5.5h3.2M5.3 8h.01M7.5 8h3.2M5.3 10.5h.01M7.5 10.5h2"/>',
  brush: '<path d="M13.3 2.7a1.3 1.3 0 0 0-1.8 0L6.9 7.5l1.6 1.6 4.8-4.6a1.3 1.3 0 0 0 0-1.8zM6.4 8.5c-1.5-.1-2.4.8-2.5 2.1-.1.9-.6 1.5-1.6 1.7 1.6 1.4 5.2 1.3 5.5-1.3 0-1.2-.5-2.2-1.4-2.5z"/>',
  // Actions
  plus: '<path d="M8 3.2v9.6M3.2 8h9.6"/>',
  minus: '<path d="M3.2 8h9.6"/>',
  close: '<path d="m4.2 4.2 7.6 7.6M11.8 4.2l-7.6 7.6"/>',
  check: '<path class="dr" pathLength="1" d="m3.2 8.5 3.2 3.2 6.4-7"/>',
  copy: '<rect x="5.4" y="5.4" width="8.2" height="8.2" rx="1.7"/><path d="M10.6 5.2V4a1.6 1.6 0 0 0-1.6-1.6H4A1.6 1.6 0 0 0 2.4 4v5A1.6 1.6 0 0 0 4 10.6h1.2"/>',
  pencil: '<path d="M10.7 2.9a1.5 1.5 0 0 1 2.2 0l.2.2a1.5 1.5 0 0 1 0 2.2L5.9 12.5l-3.2.8.8-3.2zM9.3 4.3l2.4 2.4"/>',
  trash: '<path d="M2.8 4.4h10.4M6.2 4.2V2.8h3.6v1.4M4 4.6l.6 7.6a1.5 1.5 0 0 0 1.5 1.4h3.8a1.5 1.5 0 0 0 1.5-1.4l.6-7.6M6.7 7.2v3.6M9.3 7.2v3.6"/>',
  undo: '<path d="M5.4 2.9 2.7 5.6l2.7 2.7M3 5.6h6.3a3.8 3.8 0 0 1 0 7.6H6.2"/>',
  refresh: '<g class="tn"><path d="M13.2 6.6A5.4 5.4 0 0 0 3.5 5M2.8 9.4a5.4 5.4 0 0 0 9.7 1.6M3.2 2.3V5.1H6M12.8 13.7v-2.8H10"/></g>',
  turnBack: '<path d="M2.7 8a5.3 5.3 0 1 0 1.7-3.9L2.7 5.6M2.7 2.5v3.2h3.2"/>',
  turnOn: '<g class="tn"><path d="M13.3 8a5.3 5.3 0 1 1-1.7-3.9l1.7 1.5M13.3 2.5v3.2h-3.2"/></g>',
  history: '<path d="M2.6 8a5.4 5.4 0 1 0 1.7-3.9L2.6 5.7M2.5 2.6v3.2h3.2M8 5v3.2l2.2 1.4"/>',
  rewind: '<path d="M7.6 4.5v7L2.3 8zM13.3 4.5v7L8 8z"/>',
  play: '<path d="M5 3.5v9a.7.7 0 0 0 1.1.6l6.5-4.5a.7.7 0 0 0 0-1.2L6.1 2.9A.7.7 0 0 0 5 3.5z"/>',
  search: LENS,
  funnel: '<path d="M2.7 3.2h10.6L9.3 8v4.9l-2.6-1.4V8z"/>',
  locate: '<circle cx="8" cy="8" r="4.2"/><circle cx="8" cy="8" r="1"/><path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2"/>',
  sliders: '<path d="M2.2 4.8h6M11.8 4.8h2M2.2 11.2h2M7.8 11.2h6"/><circle cx="10" cy="4.8" r="1.8"/><circle cx="6" cy="11.2" r="1.8"/>',
  settings: '<circle cx="8" cy="8" r="2.1"/><path d="M6.9 1.9h2.2l.4 1.7 1.2.7 1.7-.5 1.1 1.9-1.3 1.2v1.4l1.3 1.2-1.1 1.9-1.7-.5-1.2.7-.4 1.7H6.9l-.4-1.7-1.2-.7-1.7.5-1.1-1.9 1.3-1.2V6.9L2.5 5.7l1.1-1.9 1.7.5 1.2-.7z"/>',
  more: '<path d="M3.6 8h.01M8 8h.01M12.4 8h.01" stroke-width="2"/>',
  grip: '<path d="M6 3.7h.01M10 3.7h.01M6 8h.01M10 8h.01M6 12.3h.01M10 12.3h.01" stroke-width="1.8"/>',
  maximize: '<path d="M9.7 2.8h3.5v3.5M13 3 9.5 6.5M6.3 13.2H2.8V9.7M3 13l3.5-3.5"/>',
  minimize: '<path d="M13.2 6.5H9.5V2.8M9.7 6.3 13.3 2.7M2.8 9.5h3.7v3.7M6.3 9.7l-3.6 3.6"/>',
  // The two share their parts, so one turns into the other.
  eye: '<path d="M1.8 8S4 3.7 8 3.7 14.2 8 14.2 8 12 12.3 8 12.3 1.8 8 1.8 8z"/><circle cx="8" cy="8" r="1.9"/>',
  eyeOff: '<path d="M1.8 8S4 3.7 8 3.7 14.2 8 14.2 8 12 12.3 8 12.3 1.8 8 1.8 8z"/><circle cx="8" cy="8" r="1.9"/><path class="dr" pathLength="1" d="m3 3 10 10"/>',
  // Arrows
  chevronDown: '<path d="m4.6 6.4 3.4 3.4 3.4-3.4"/>',
  chevronUp: '<path d="m4.6 9.6 3.4-3.4 3.4 3.4"/>',
  chevronRight: '<path d="m6.4 4.6 3.4 3.4-3.4 3.4"/>',
  arrowDown: '<g class="mv"><path d="M8 3v10M4.5 9.5 8 13l3.5-3.5"/></g>',
  arrowUp: '<g class="mv"><path d="M8 13V3M4.5 6.5 8 3l3.5 3.5"/></g>',
  arrowLeft: '<path d="M13 8H3M6.5 4.5 3 8l3.5 3.5"/>',
  arrowRight: '<path d="M3 8h10M9.5 4.5 13 8l-3.5 3.5"/>',
  swap: '<path d="M2.4 5.2h10M9.8 2.6l2.7 2.6-2.7 2.6M13.6 10.8h-10M6.2 8.2l-2.7 2.6 2.7 2.6"/>',
  sort: '<path d="M5.2 2.4v10M2.6 9.8l2.6 2.7 2.6-2.7M10.8 13.6v-10M8.2 6.2l2.6-2.7 2.6 2.7"/>',
  // Layout
  paneLeft: pane('<path class="mv" d="M6.2 2.8v10.4"/>'),
  paneLeftClose: pane('<path d="M6.2 2.8v10.4M11.2 6.2 9.4 8l1.8 1.8"/>'),
  paneLeftOpen: pane('<path d="M6.2 2.8v10.4M9.4 6.2 11.2 8l-1.8 1.8"/>'),
  paneRight: pane('<path d="M9.8 2.8v10.4"/>'),
  paneBottom: pane('<path d="M2 9.4h12"/>'),
  columns: pane('<path d="M8 2.8v10.4"/>'),
  rows: pane('<path d="M2 6.3h12M2 9.8h12"/>'),
  grid: '<rect x="2.3" y="2.3" width="4.8" height="4.8" rx="1.4"/><rect x="8.9" y="2.3" width="4.8" height="4.8" rx="1.4"/><rect x="2.3" y="8.9" width="4.8" height="4.8" rx="1.4"/><rect x="8.9" y="8.9" width="4.8" height="4.8" rx="1.4"/>',
  layers: '<path d="M8 2.2 2.2 5.2 8 8.2l5.8-3zM2.2 8 8 11l5.8-3M2.2 10.8 8 13.8l5.8-3"/>',
  list: '<path d="M2.8 4h.01M5.8 4h7.4M2.8 8h.01M5.8 8h7.4M2.8 12h.01M5.8 12h7.4"/>',
  listTree: '<path d="M2.8 3.6h10.4M6.6 8h6.6M6.6 12.4h6.6M3.4 3.6v7.4a1.4 1.4 0 0 0 1.4 1.4M3.4 6.6A1.4 1.4 0 0 0 4.8 8"/>',
  tasks: '<path d="m2.4 4.3 1.2 1.2 2.2-2.4M2.4 11.1l1.2 1.2 2.2-2.4M8.4 4.5h5.2M8.4 11.3h5.2"/>',
  fold: '<path d="M8 1.9v4.2M5.9 4.2 8 6.3l2.1-2.1M8 14.1V9.9M5.9 11.8 8 9.7l2.1 2.1M2.4 8h1.4M6.2 8h.01M9.8 8h.01M12.2 8h1.4"/>',
  unfold: '<path d="M8 6.2V2M5.9 3.9 8 1.8l2.1 2.1M8 9.8V14M5.9 12.1 8 14.2l2.1-2.1M2.4 8h1.4M6.2 8h.01M9.8 8h.01M12.2 8h1.4"/>',
  // Text
  wrap: '<path d="M2.4 3.6h11.2M2.4 12.4h3.4M2.4 8h9a2.2 2.2 0 0 1 0 4.4H8.4M9.9 10.7l-1.7 1.7 1.7 1.7"/>',
  pilcrow: '<path d="M12.6 2.8H6.4a2.9 2.9 0 0 0 0 5.8h1.4M7.8 2.8v10.4M10.8 2.8v10.4"/>',
  letterCase: '<path d="m1.7 12 3-8 3 8M2.7 9.4h4M14.1 7.4V12M14.1 9.7a2.3 2.3 0 1 1-4.6 0 2.3 2.3 0 0 1 4.6 0z"/>',
  regex: '<path d="M10.4 2.6v5.6M8 4l4.8 2.8M12.8 4 8 6.8"/><rect x="2.9" y="10" width="3" height="3" rx=".9"/>',
  textField: '<path d="M7.1 4.2H3.4a1.6 1.6 0 0 0-1.6 1.6v4.4a1.6 1.6 0 0 0 1.6 1.6h3.7M11.5 4.2h1.1a1.6 1.6 0 0 1 1.6 1.6v4.4a1.6 1.6 0 0 1-1.6 1.6h-1.1M9.3 2.4v11.2M8 2.4h2.6M8 13.6h2.6"/>',
  // States
  alert: `${RING}<path d="M8 5v3.6M8 11h.01"/>`,
  done: `${RING}<path class="dr" pathLength="1" d="m5.3 8.2 1.9 1.9 3.6-4"/>`,
  help: `${RING}<path d="M6.3 6.5a1.75 1.75 0 1 1 2.7 1.5c-.7.4-1 .7-1 1.3M8 11.3h.01"/>`,
  warn: '<path d="M7 2.9 1.9 11.7a1.2 1.2 0 0 0 1 1.8h10.2a1.2 1.2 0 0 0 1-1.8L9 2.9a1.2 1.2 0 0 0-2 0zM8 6.4v3M8 11.4h.01"/>',
  shieldAlert: `${SHIELD}<path d="M8 5.4v2.7M8 10.3h.01"/>`,
  shieldCheck: `${SHIELD}<path d="m5.9 7.9 1.5 1.5 2.7-3"/>`,
  shieldQuestion: `${SHIELD}<path d="M6.7 6.4a1.35 1.35 0 1 1 2.1 1.15c-.55.33-.8.55-.8 1.05M8 10.4h.01"/>`,
} as const
export type IconName = keyof typeof paths
