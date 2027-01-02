import { messageName } from '@ctws/core'
import { useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../platform/http/gone'
import type { DatedEntry } from '../../../shell/contract'
import { followUpsQuery } from '../api'
import { STEP_VERB, stepOf } from '../../../shell/turns'

/**
 * Follow-ups on the calendar and in the workbench's week: each message on the day it is to be
 * chased, answered or called back about. Their days are calendar days already, so no
 * zone moves them.
 */
export function useFollowUpEntries(range: { from: string; to: string }) {
  const awaiting = useQuery(followUpsQuery(range.to))
  const entries = (awaiting.data ?? []).flatMap((m): DatedEntry[] =>
    m.followUpOn && m.followUpOn >= range.from && m.followUpOn <= range.to
      ? [
          {
            type: 'communication',
            id: m.id,
            kind: 'follow-up',
            step: STEP_VERB[stepOf(m.turn, m.channel)],
            recurrenceId: null,
            day: m.followUpOn,
            // Who to chase is what the day says; the subject only when nobody is named.
            title:
              m.parties
                .filter((p) => p.role !== 'cc' && p.role !== 'bcc')
                .map((p) => p.name)
                .join(', ') || messageName(m),
            startsAt: null,
            endsAt: null,
            timeZone: null,
            turns: null,
            joinUrl: null,
            done: false,
            repeats: false,
            projectId: m.projectId,
            projectName: m.projectName,
            assignee: null,
            members: null,
          },
        ]
      : [],
  )
  return {
    entries,
    isError: isUnread(awaiting),
    isPending: awaiting.isPending || awaiting.isPlaceholderData,
    retry: () => void awaiting.refetch(),
  }
}
