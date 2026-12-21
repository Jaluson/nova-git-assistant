// Owner: R2. Computes the graph layout off the main thread (see graphLayout.ts for the client).
import { layoutGraph, type GraphInput, type GraphLayout } from '../commitGraph'

export type GraphRequest = { id: number; commits: GraphInput[]; collapse: boolean; unfold: number[] }
export type GraphResponse = { id: number; layout: GraphLayout }

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<GraphRequest>) => void) | null
  postMessage: (message: GraphResponse) => void
}
scope.onmessage = ({ data }) => {
  scope.postMessage({ id: data.id, layout: layoutGraph(data.commits, data.collapse, new Set(data.unfold)) })
}
