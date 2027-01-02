import type { WorkspaceId } from '@ctws/contracts'
import { Query } from 'pg'

type Statement = { text: string; values: unknown[] }

/**
 * Listens to every statement sent to any database, on connections that are open already too.
 * `two` has each that named more than one of the `known` workspaces.
 */
export function onTheWire(known: readonly WorkspaceId[]): {
  two: () => Statement[]
  stop: () => void
} {
  const found: Statement[] = []
  // The driver sends each statement through this, whichever way it was asked for.
  const { submit } = Query.prototype
  Query.prototype.submit = function (this: Query & { text: string; values?: unknown[] }, to) {
    const sent = JSON.stringify([this.text, this.values])
    if (known.filter((id) => sent.includes(id)).length > 1) {
      found.push({ text: this.text, values: [...(this.values ?? [])] })
    }
    return submit.call(this, to)
  }
  return {
    two: () => [...found],
    stop: () => {
      Query.prototype.submit = submit
    },
  }
}
