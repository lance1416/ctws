import type { MeetingOccurrence } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useIsInPanel, useSwapInInspector } from '../../../shell/inspector'
import { meetingKeys } from '../api'
import { occurrencePath } from '../logic/id'

/**
 * Follows a meeting whose change gave it another address, on its page or beside another: before the
 * lists are read again, under its old name it reads as gone. Where neither shows it any more, the
 * user went on to something else, and stays there.
 */
export function useGoToMeeting(): (from: MeetingOccurrence, to: MeetingOccurrence | null) => void {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const panel = useIsInPanel()
  const swap = useSwapInInspector()
  return (from, to) => {
    if (!to) return
    qc.setQueryData(meetingKeys.occurrence(to.meetingId, to.recurrenceId), to)
    const params = new URLSearchParams(window.location.search)
    if (to.meetingId === from.meetingId && to.recurrenceId === from.recurrenceId) {
      // An address without a date is the series' next: moved, this one may not be that.
      if (panel || params.has('at') || to.startsLocal === from.startsLocal) return
    }
    if (panel) {
      const open = params.get('inspect')
      if (open?.includes(from.meetingId))
        swap({ type: 'meeting', id: to.meetingId, at: to.recurrenceId })
    } else if (window.location.pathname.endsWith(`/${from.meetingId}`)) {
      navigate(occurrencePath(to.meetingId, to.recurrenceId), { replace: true })
    }
  }
}
