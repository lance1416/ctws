import type { NoteResponse } from '@ctws/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { savingWords } from '../../../platform/notes/noteDrafts'
import { SaveFailed } from '../../../platform/notes/SaveFailed'
import { Block, BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { area } from '../../../platform/ui/formStyles'
import { usePhone } from '../../../platform/ui/phone'
import { useAccountToday, useMe } from '../../../shell/auth'
import { MarkdownField } from '../../../shell/links'
import { useNoteDraft, useNoteDrafts, written } from '../../../shell/notes'
import { dayNoteQuery, putDayNote } from '../api'
import { dayNoteTitle } from '../logic/title'

/**
 * A day's note, written in place and saved as it is typed. Nothing written makes no note, and one
 * emptied is taken away. It is not opened for writing until it has been read: what was typed
 * before would replace what is there.
 */
export function DayNote({ day }: { day: string }) {
  const phone = usePhone()
  const today = useAccountToday()
  const note = useQuery(dayNoteQuery(day))
  return (
    <Block
      kind="note"
      title={phone ? 'Notes' : dayNoteTitle(day, today)}
      className="max-lg:rounded-phone"
    >
      {note.data !== undefined ? (
        <Writer key={day} day={day} note={note.data} />
      ) : note.isError ? (
        <BlockFailed what="note" onRetry={() => void note.refetch()} />
      ) : (
        <SkeletonRows rows={2} />
      )}
    </Block>
  )
}

function Writer({ day, note }: { day: string; note: NoteResponse | null }) {
  const qc = useQueryClient()
  const today = useAccountToday()
  const drafts = useNoteDrafts()
  const account = useMe().data?.id
  const [draft, state] = useNoteDraft(note, `day:${day}`, {
    patch: ({ body = '' }, how) =>
      written(qc, ['note'], async () => {
        const { queryKey } = dayNoteQuery(day)
        const was = qc.getQueryData(queryKey)
        const saved = await putDayNote(day, body, { ...how, account })
        qc.setQueryData(queryKey, saved)
        // Taken away with its last word: what is written next makes another.
        const kept = saved ?? was
        if (!kept) throw new Error('A blank note was sent before there was one')
        return { ...kept, body }
      }),
    saved: () => {},
  })
  // Changed elsewhere (a mention renamed, another tab), and read again here.
  useEffect(() => {
    if (note) drafts.reread(draft, note)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the note is read again only.
  }, [note?.body, note?.updatedAt])
  const says = state.text.body === '' && !state.sending ? '' : savingWords(state)
  return (
    <div className="flex flex-col gap-1 px-3.5 pt-3 pb-2">
      <MarkdownField
        value={state.text.body}
        onChange={(body) => drafts.write(draft, { body })}
        label={dayNoteTitle(day, today)}
        placeholder="Write, or type @ to mention someone"
        className="min-h-24"
        fallback={{ rows: 4, className: area }}
      />
      <span className="min-h-5 text-meta text-muted" aria-live="polite">
        {says}
      </span>
      <SaveFailed state={state} onRetry={() => drafts.flush(draft, { again: true })} />
    </div>
  )
}
