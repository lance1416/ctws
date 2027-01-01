import type { WorkspaceId } from '@ctws/contracts'
import { Query } from 'pg'

/**
 * Listens to every statement sent to any database, on connections that are open already too.
 * `two` has the text of each that named more than one of the `known` workspaces.
 */
export function onTheWire(known: readonly WorkspaceId[]): {
  two: () => string[]
  stop: () => void
} {
  const found: string[] = []
  // The driver sends each statement through this, whichever way it was asked for.
  const { submit } = Query.prototype
  Query.prototype.submit = function (this: Query & { text: string; values?: unknown[] }, to) {
    const sent = JSON.stringify([this.text, this.values])
    if (known.filter((id) => sent.includes(id)).length > 1) found.push(this.text)
    return submit.call(this, to)
  }
  return {
    two: () => [...found],
    stop: () => {
      Query.prototype.submit = submit
    },
  }
}
