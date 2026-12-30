import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

/** Whose job is to be changed, and where they have it. */
type AskedJob = { person: string; organisation: string }

const asked = (state: unknown) => (state as { job?: AskedJob } | null)?.job

/**
 * Has a person's page open the box of their job at `organisation`: on the page they are read on,
 * else on their own (`to`). Carried in the history entry, so nothing of it is in the address.
 */
export function useAskForJob() {
  const navigate = useNavigate()
  const { search, state } = useLocation()
  return (job: AskedJob, to: string | null) =>
    to === null
      ? navigate({ search }, { replace: true, state: { ...state, job } })
      : navigate(to, { state: { job } })
}

/** Where `person` has the job that was asked for, and what to call once its box is open. */
export function useAskedJob(person: string): { at: string | null; onOpened: () => void } {
  const navigate = useNavigate()
  const { search, state } = useLocation()
  const job = asked(state)
  // Taken out, so a reload and the way back do not open it again.
  const onOpened = useCallback(() => {
    const { job: _, ...rest } = state as { job: AskedJob }
    void navigate({ search }, { replace: true, state: rest })
  }, [navigate, search, state])
  return { at: job?.person === person ? job.organisation : null, onOpened }
}
