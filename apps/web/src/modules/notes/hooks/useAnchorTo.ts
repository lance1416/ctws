import type { NoteResponse } from '@ctws/contracts'
import { useRegistry } from '../../../shell/registry'

/** Where what a note hangs on opens: a meeting at the day the note is of. */
export function useAnchorTo(): (anchor: NonNullable<NoteResponse['anchor']>) => string {
  const registry = useRegistry()
  return (a) => {
    const to = registry.relationFor(a.type).to(a.id)
    return a.type === 'meeting' && a.occurrenceId
      ? `${to}?${new URLSearchParams({ at: a.occurrenceId })}`
      : to
  }
}
