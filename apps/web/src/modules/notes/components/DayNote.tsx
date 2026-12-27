import { dayNoteTitle } from '@ctws/core'
import type { NoteResponse } from '@ctws/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { savingWords } from '../../../platform/notes/noteDrafts'
import { SaveFailed } from '../../../platform/notes/SaveFailed'
import { Block, BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { usePhone } from '../../../platform/ui/phone'
import { useAccountToday, useMe } from '../../../shell/auth'
import { MarkdownField } from '../../../shell/links'
import { useNoteDraft, useNoteDrafts, written } from '../../../shell/notes'
import { dayNoteQuery, putDayNote } from '../api'

/** The editor's own box till it comes, and its height: what is under the note does not move. */
const STAND_IN =
  'block field-sizing-content -mx-2 min-h-24 w-[calc(100%+1rem)] resize-none bg-transparent px-2 text-prose text-ink placeholder:text-muted'

/**
 * A day's note, written in place and saved as it is typed. Nothing written makes no note, and one
 * emptied is taken away. It is not opened for writing until it has been read: the box holds what
 * is there.
 */
export function DayNote({ day }: { day: string }) {
  const phone = usePhone()
  const note = useQuery(dayNoteQuery(day))
  const title = dayNoteTitle(day, useAccountToday())
  return (
    <Block kind="note" title={phone ? 'Notes' : title} className="max-lg:rounded-phone">
      {note.data !== undefined ? (
        <Writer key={day} day={day} label={title} note={note.data} />
      ) : note.isError ? (
        <BlockFailed what="note" onRetry={() => void note.refetch()} />
      ) : (
        <SkeletonRows rows={2} />
      )}
    </Block>
  )
}

function Writer({ day, label, note }: { day: string; label: string; note: NoteResponse | null }) {
  const qc = useQueryClient()
  const drafts = useNoteDrafts()
  const account = useMe().data?.id
  const [draft, state] = useNoteDraft(note, `day:${day}`, {
    patch: ({ body = '' }, { first, from, ...how }) =>
      written(qc, ['note'], async () => {
        const { queryKey } = dayNoteQuery(day)
        const was = qc.getQueryData(queryKey)
        const saved = await putDayNote(day, { body, id: first, from }, { ...how, account })
        // One asked for before this landed says what was, so an empty one read after it is news.
        await qc.cancelQueries({ queryKey })
        qc.setQueryData(queryKey, saved)
        // Taken away with its last word: what is written next makes another.
        return saved ?? (was ? { ...was, body } : null)
      }),
    saved: () => {},
    read: () => qc.getQueryData(dayNoteQuery(day).queryKey),
  })
  const says = state.text.body === '' && !state.sending ? '' : savingWords(state)
  return (
    <div className="flex flex-col gap-1 px-3.5 pt-3 pb-2">
      <MarkdownField
        value={state.text.body}
        onChange={(body) => drafts.write(draft, { body })}
        label={label}
        placeholder="Write, or type @ to mention someone"
        className="min-h-24"
        fallback={{ rows: 4, className: STAND_IN }}
      />
      <span className="min-h-5 text-meta text-muted" aria-live="polite">
        {says}
      </span>
      <SaveFailed state={state} onRetry={() => drafts.flush(draft, { again: true })} />
    </div>
  )
}
