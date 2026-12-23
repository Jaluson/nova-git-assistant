// Line icons on a 16 x 16 grid: 1.4 stroke, round ends, no fill. Parts with a class are moved by the icon's animation.
export const paths = {
  branch: '<circle cx="4.5" cy="3.5" r="1.6"/><circle cx="4.5" cy="12.5" r="1.6"/><circle cx="11.5" cy="4.7" r="1.6"/><path d="M4.5 5.1v5.8M11.5 6.3v.5c0 2-1.3 2.7-3.2 2.7H7.2c-1.7 0-2.7.4-2.7 1.4"/>',
  commit: '<circle cx="8" cy="8" r="2.5"/><path d="M1.8 8h3.7M10.5 8h3.7"/>',
  merge: '<circle cx="4.5" cy="3.5" r="1.6"/><circle cx="4.5" cy="12.5" r="1.6"/><circle cx="11.7" cy="9" r="1.6"/><path d="M4.5 5.1v5.8M4.5 5.1c.3 2.5 2 3.9 5.6 3.9"/>',
  fetch: '<path d="M4.4 11.4a2.9 2.9 0 0 1-.3-5.8 4.1 4.1 0 0 1 7.9.5 2.7 2.7 0 0 1 .1 5.3"/><g class="mv"><path d="M8 7.8v5.6M5.9 11.4 8 13.5l2.1-2.1"/></g>',
  pull: '<path d="M3 13.6h10"/><g class="mv"><path d="M8 2.4v8M4.9 7.4 8 10.5l3.1-3.1"/></g>',
  push: '<path d="M3 13.6h10"/><g class="mv"><path d="M8 10.8v-8M4.9 5.7 8 2.6l3.1 3.1"/></g>',
  stash: '<path d="M2.4 5.6h11.2v6.2a1.6 1.6 0 0 1-1.6 1.6H4a1.6 1.6 0 0 1-1.6-1.6zM3.6 2.8h8.8M6.4 8.6h3.2"/>',
  search: '<circle cx="7" cy="7" r="4.3"/><path d="m10.2 10.2 3.4 3.4"/>',
  sliders: '<path d="M2.2 4.8h6M11.8 4.8h2M2.2 11.2h2M7.8 11.2h6"/><circle cx="10" cy="4.8" r="1.8"/><circle cx="6" cy="11.2" r="1.8"/>',
  sidebar: '<rect x="2" y="2.8" width="12" height="10.4" rx="2.2"/><path class="mv" d="M6.2 2.8v10.4"/>',
  plus: '<path d="M8 3.2v9.6M3.2 8h9.6"/>',
  minus: '<path d="M3.2 8h9.6"/>',
  close: '<path d="m4.2 4.2 7.6 7.6M11.8 4.2l-7.6 7.6"/>',
  square: '<rect x="3.6" y="3.6" width="8.8" height="8.8" rx="1.6"/>',
  chevron: '<path d="m4.6 6.4 3.4 3.4 3.4-3.4"/>',
  check: '<path class="dr" pathLength="1" d="m3.2 8.5 3.2 3.2 6.4-7"/>',
  file: '<path d="M4.6 1.9h4.6l3.4 3.4v7.2a1.6 1.6 0 0 1-1.6 1.6H4.6A1.6 1.6 0 0 1 3 12.5v-9a1.6 1.6 0 0 1 1.6-1.6zM9 2.1v3.4h3.4"/>',
  folder: '<path d="M2 11.8V4.4a1.6 1.6 0 0 1 1.6-1.6h2.6l1.7 1.8h4.5A1.6 1.6 0 0 1 14 6.2v5.6a1.6 1.6 0 0 1-1.6 1.6H3.6A1.6 1.6 0 0 1 2 11.8z"/>',
  repo: '<path d="M2 11.8V4.4a1.6 1.6 0 0 1 1.6-1.6h2.6l1.7 1.8h4.5A1.6 1.6 0 0 1 14 6.2v5.6a1.6 1.6 0 0 1-1.6 1.6H3.6A1.6 1.6 0 0 1 2 11.8z"/><circle cx="8" cy="9" r="1.4"/><path d="M4.6 9h2M9.4 9h2"/>',
  tag: '<path d="M2.4 3.8v3.5c0 .4.2.8.5 1.1l4.8 4.8a1.5 1.5 0 0 0 2.2 0l3.3-3.3a1.5 1.5 0 0 0 0-2.2L8.4 2.9a1.6 1.6 0 0 0-1.1-.5H3.8a1.4 1.4 0 0 0-1.4 1.4z"/><circle cx="5.5" cy="5.5" r=".7"/>',
  cloud: '<path d="M4.4 12.4a3 3 0 0 1-.3-6 4.1 4.1 0 0 1 7.9.5 2.8 2.8 0 0 1 0 5.5z"/>',
  refresh: '<path d="M13.2 6.6A5.4 5.4 0 0 0 3.5 5M2.8 9.4a5.4 5.4 0 0 0 9.7 1.6M3.2 2.3V5.1H6M12.8 13.7v-2.8H10"/>',
  copy: '<rect x="5.4" y="5.4" width="8.2" height="8.2" rx="1.7"/><path d="M10.6 5.2V4a1.6 1.6 0 0 0-1.6-1.6H4A1.6 1.6 0 0 0 2.4 4v5A1.6 1.6 0 0 0 4 10.6h1.2"/>',
  undo: '<path d="M5.4 2.9 2.7 5.6l2.7 2.7M3 5.6h6.3a3.8 3.8 0 0 1 0 7.6H6.2"/>',
  compare: '<path d="M2.4 5.2h10M9.8 2.6l2.7 2.6-2.7 2.6M13.6 10.8h-10M6.2 8.2l-2.7 2.6 2.7 2.6"/>',
  history: '<path d="M2.6 8a5.4 5.4 0 1 0 1.7-3.9L2.6 5.7M2.5 2.6v3.2h3.2M8 5v3.2l2.2 1.4"/>',
  trash: '<path d="M2.8 4.4h10.4M6.2 4.2V2.8h3.6v1.4M4 4.6l.6 7.6a1.5 1.5 0 0 0 1.5 1.4h3.8a1.5 1.5 0 0 0 1.5-1.4l.6-7.6M6.7 7.2v3.6M9.3 7.2v3.6"/>',
  pick: '<circle cx="5" cy="11.4" r="2.3"/><circle cx="11.4" cy="10.4" r="2.3"/><path d="M5.6 9.2C6.2 6.2 8 3.8 11.6 2.4M11.2 8.1c-.4-2.4-.2-4 .4-5.7"/>',
  more: '<path d="M3.6 8h.01M8 8h.01M12.4 8h.01" stroke-width="2"/>',
  glass: '<rect x="2.2" y="2.2" width="8.6" height="8.6" rx="2.2"/><path d="M13.8 6.6v5a2.2 2.2 0 0 1-2.2 2.2h-5M4.8 6.4l1.8-1.8"/>',
  terminal: '<path d="m3 4.4 3.4 3.4L3 11.2M8 12h5"/>',
  warn: '<path d="M7 2.9 1.9 11.7a1.2 1.2 0 0 0 1 1.8h10.2a1.2 1.2 0 0 0 1-1.8L9 2.9a1.2 1.2 0 0 0-2 0zM8 6.4v3M8 11.4h.01"/>',
}
export const icon = (name, size = 16) =>
  `<svg class="ic ic-${name}" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true">${paths[name]}</svg>`

// Illustrations: the same line, with thin sheets of tinted glass behind it.
export const art = {
  clean: `<svg class="art" viewBox="0 0 220 150" width="220" height="150" aria-hidden="true">
    <defs><linearGradient id="a1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset="1" stop-color="#dfeaea" stop-opacity=".55"/></linearGradient>
    <linearGradient id="a2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a9c2c4" stop-opacity=".55"/><stop offset="1" stop-color="#8fb09f" stop-opacity=".32"/></linearGradient></defs>
    <g class="s1"><rect x="70" y="16" width="104" height="82" rx="13" fill="url(#a2)" transform="rotate(7 122 57)"/></g>
    <g class="s2"><rect x="52" y="30" width="110" height="86" rx="13" fill="url(#a1)" stroke="#fff" stroke-width="1"/><rect x="52.5" y="30.5" width="109" height="85" rx="12.5" fill="none" stroke="#6f8d95" stroke-opacity=".35"/>
      <g stroke="#7f979d" stroke-width="1.6" stroke-linecap="round" opacity=".75"><path d="M92 54h44M92 73h30M92 92h38"/></g>
      <path class="dr" pathLength="1" d="M73 54v38" stroke="#3f6577" stroke-width="1.6" fill="none"/>
      <g fill="#f8fbfa" stroke="#3f6577" stroke-width="1.6"><circle cx="73" cy="54" r="4.2"/><circle cx="73" cy="73" r="4.2"/><circle cx="73" cy="92" r="4.2"/></g></g>
    <g class="s3"><circle cx="160" cy="108" r="17" fill="#6f927c" fill-opacity=".92" stroke="#fff" stroke-width="1.6"/><path class="dr" pathLength="1" d="m152.500 108.400 5.200 5.200 10-11" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></g>
    <g stroke="#7f979d" stroke-width="1.4" stroke-linecap="round" opacity=".55"><path d="M26 128h52M88 128h9M196 40h12M202 34v12"/></g></svg>`,
  welcome: `<svg class="art" viewBox="0 0 300 170" width="300" height="170" aria-hidden="true">
    <defs><linearGradient id="b1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset="1" stop-color="#dce8e8" stop-opacity=".5"/></linearGradient>
    <linearGradient id="b2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a8c1c6" stop-opacity=".6"/><stop offset="1" stop-color="#9dbba6" stop-opacity=".3"/></linearGradient></defs>
    <g class="s1"><rect x="34" y="46" width="92" height="74" rx="12" fill="url(#b2)" transform="rotate(-8 80 83)"/><rect x="178" y="40" width="92" height="74" rx="12" fill="url(#b2)" transform="rotate(8 224 77)"/></g>
    <g class="s2"><rect x="88" y="26" width="124" height="104" rx="15" fill="url(#b1)" stroke="#fff"/><rect x="88.500" y="26.500" width="123" height="103" rx="14.500" fill="none" stroke="#6f8d95" stroke-opacity=".35"/></g>
    <g class="s3" fill="none" stroke-width="2" stroke-linecap="round"><path class="dr" pathLength="1" d="M128 108V50" stroke="#3f6577"/><path class="dr" pathLength="1" d="M128 96c0-15 40-7 40-29" stroke="#c0744f"/>
      <g fill="#f8fbfa"><circle cx="128" cy="48" r="6.500" stroke="#3f6577"/><circle cx="128" cy="109" r="6.500" stroke="#3f6577"/><circle cx="168" cy="60" r="6.500" stroke="#c0744f"/></g></g>
    <g stroke="#7f979d" stroke-width="1.4" stroke-linecap="round" opacity=".55"><path d="M60 148h120M190 148h12M236 148h14"/></g></svg>`,
}
