/**
 * A click handler that ignores the rest of a double click. On a button that starts and stops a request, or whose place
 * another one takes, the second click would cancel what the first had just asked for.
 */
export const single = (run: () => void) => (e: { detail: number }) => {
  if (e.detail <= 1) run()
}
