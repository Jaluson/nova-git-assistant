// js-yaml ships no types of its own; this is the one function used.
declare module 'js-yaml' {
  export function load(text: string): unknown
}
