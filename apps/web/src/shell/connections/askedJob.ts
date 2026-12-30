import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

/**
 * Whose job is to be changed, and where they have it: carried to their page in the history entry
 * (`state`), so nothing of it is in the address.
 */
export type AskedJob = { person: string; organisation: string }

/** Where `person` has the job that was asked for, and what to call once its box is open. */
export function useAskedJob(person: string): { at: string | null; onOpened: () => void } {
  const navigate = useNavigate()
  const { search, state } = useLocation()
  const job = (state as { job?: AskedJob } | null)?.job
  // Taken out, so a reload and the way back do not open it again.
  const onOpened = useCallback(
    () => void navigate({ search }, { replace: true, state: null }),
    [navigate, search],
  )
  return { at: job?.person === person ? job.organisation : null, onOpened }
}
