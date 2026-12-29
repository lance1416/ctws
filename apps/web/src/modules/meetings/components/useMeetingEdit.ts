import type { MeetingOccurrence, UpdateSeriesBody } from '@ctws/contracts'
import { useEffect, useRef } from 'react'
import { useFormSave, useOpenedForm } from '../../../platform/forms/useKeptForm'
import { linkKeys } from '../../../shell/links'
import {
  continueSeries,
  type EditScope,
  meetingKeys,
  patchOccurrence,
  patchSeries,
  readMoved,
  readOccurrence,
} from '../api'
import { meetingValues, seriesPatch, useMeetingForm } from '../hooks/useMeetingForm'
import { useMeetingSpec } from './useMeetingSpec'

const moves = (patch: UpdateSeriesBody) =>
  patch.startsLocal !== undefined || patch.durationMinutes !== undefined

export type MeetingEdit = ReturnType<typeof useMeetingEdit>

/**
 * A meeting's form and its save: when and how long belong to the occurrence, the rest to the
 * series. How far a change reaches is chosen before the form opens (`scope`).
 */
export function useMeetingEdit(
  meeting: MeetingOccurrence,
  on: {
    scope: EditScope
    /**
     * The occurrence the server wrote, when the save changed when it is or its length. Told as soon
     * as the server answers, before the lists are read again: under its old name it reads as gone.
     */
    moved: (occurrence: MeetingOccurrence) => void
    saved: () => void
  },
) {
  const { meetingId, recurrenceId } = meeting
  const spec = useMeetingSpec()
  const kept = useOpenedForm(
    `meeting:edit:${meetingId}@${recurrenceId}:${on.scope}`,
    meetingValues(meeting),
    { spec },
  )
  const { form, values, ready } = useMeetingForm(kept.values)
  const here = useRef(false)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])

  const saving = useFormSave(kept, {
    values,
    set: (part) => {
      for (const [key, value] of Object.entries(part))
        form.setValue(key as keyof typeof values, value as never, { shouldDirty: true })
    },
    spec,
    name: meeting.title,
    read: async () => {
      const now = await readOccurrence(meetingId, recurrenceId)
      return now && meetingValues(now)
    },
    write: async ({ values, opened }) => {
      const patch = seriesPatch(values, meeting, opened)
      const moved = await writeScoped(meeting, patch, on.scope)
      if (moved && here.current) on.moved(moved)
    },
    meta: { changes: ['meeting'], awaits: [meetingKeys.all, linkKeys.all] },
    saved: on.saved,
  })
  return {
    form,
    values,
    ready,
    saving,
    oneOnly: on.scope === 'one',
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
