import type { MeetingOccurrence, UpdateSeriesBody } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { problemText } from '../../../platform/http/api'
import { linkKeys } from '../../../shell/links'
import {
  continueSeries,
  type EditScope,
  meetingKeys,
  patchOccurrence,
  patchSeries,
  readMoved,
} from '../api'

const moves = (patch: UpdateSeriesBody) =>
  patch.startsLocal !== undefined || patch.durationMinutes !== undefined

/** Whether one meeting of a series can have these of its own: when it is and how long. */
const ownOfOne = (patch: UpdateSeriesBody) =>
  Object.keys(patch).every((key) => key === 'startsLocal' || key === 'durationMinutes')

/**
 * Saves a meeting's form: when and how long belong to the occurrence, the rest to the series.
 * Moving a repeating meeting first asks which occurrences change.
 */
export function useScopedEdit(
  meeting: MeetingOccurrence,
  on: {
    /**
     * The occurrence the server wrote, when the save changed when it is or its length. Told as soon
     * as the server answers, before the lists are read again: under its old name it reads as gone.
     */
    moved: (occurrence: MeetingOccurrence) => void
    saved: () => void
  },
) {
  /** A Save that moved a repeating meeting, held whole until "this one / from here on". */
  const [asking, setAsking] = useState<UpdateSeriesBody | null>(null)

  const save = useMutation({
    mutationFn: async ({ patch, scope }: { patch: UpdateSeriesBody; scope: EditScope }) => {
      const moved = await writeScoped(meeting, patch, scope)
      if (moved) on.moved(moved)
    },
    meta: { changes: ['meeting'], awaits: [meetingKeys.all, linkKeys.all], ownsError: true },
  })

  const write = async (patch: UpdateSeriesBody, scope: EditScope) => {
    try {
      await save.mutateAsync({ patch, scope })
      on.saved()
    } catch {
      // Shown through `failed`.
    }
  }

  const submit = (patch: UpdateSeriesBody) => {
    // Nothing is written before the answer, so backing out leaves the meeting as it was.
    if (moves(patch) && meeting.rrule !== null) setAsking(patch)
    else void write(patch, 'all')
  }

  return {
    submit,
    /** A save whose reach was chosen before the form opened: no question at Save. */
    submitAs: (patch: UpdateSeriesBody, scope: EditScope) => void write(patch, scope),
    asking: asking !== null,
    /** Whether "only this one" is among the answers. */
    oneAllowed: asking === null || ownOfOne(asking),
    pick: (scope: EditScope) => {
      if (asking) void write(asking, scope)
      setAsking(null)
    },
    /** Back to the form, which is still open under the question. */
    back: () => setAsking(null),
    /** Forgets a refusal, for a form closed without saving. */
    reset: save.reset,
    busy: save.isPending,
    failed: problemText(save.error),
  }
}

/**
 * `all` is one write, to the series, and so is `following`, to the series that takes over from
 * this occurrence with every change, and `one`, which writes only when and how long, to the
 * occurrence: nothing else of it can differ from its series. Answers with the occurrence that was
 * moved, or null when nothing moved.
 */
async function writeScoped(
  meeting: MeetingOccurrence,
  patch: UpdateSeriesBody,
  scope: EditScope,
): Promise<MeetingOccurrence | null> {
  const id = meeting.meetingId
  // Nothing was changed.
  if (Object.keys(patch).length === 0) return null
  if (scope === 'all') {
    const dated = moves(patch) || patch.rrule !== undefined
    // `at` says whose new time this is: every meeting moves as that one does.
    const series = await patchSeries(id, dated ? { ...patch, at: meeting.recurrenceId } : patch)
    if (!dated) return null
    return readMoved(id, patch.startsLocal ?? meeting.startsLocal, series.startsLocal)
  }
  if (scope === 'following') return continueSeries(id, meeting.recurrenceId, patch)
  const { startsLocal, durationMinutes } = patch
  return patchOccurrence(id, meeting.recurrenceId, {
    ...(startsLocal !== undefined ? { startsLocal } : {}),
    ...(durationMinutes !== undefined ? { durationMinutes } : {}),
  })
}
