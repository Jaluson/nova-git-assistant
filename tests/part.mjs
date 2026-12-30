// A long end-to-end script is run in parts: PART=<name> runs one of them, no PART runs them all.
export function partsOf(...names) {
  const only = process.env.PART
  // A name that is not there would run nothing and pass.
  if (only && !names.includes(only)) throw new Error(`没有名为 ${only} 的分段，可选：${names.join(', ')}`)
  return (name) => !only || only === name
}
