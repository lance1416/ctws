import type { MeetingOccurrence, NoteId, NoteResponse } from '@ctws/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { savingWords } from '../../../platform/notes/noteDrafts'
import { SaveFailed } from '../../../platform/notes/SaveFailed'
import { NoteBody } from '../../../platform/notes/NoteBody'
import { shortDay, weekdayOf } from '../../../platform/time/dates'
import { Block, BlockFailed } from '../../../platform/ui/Block'
import { Waiting } from '../../../platform/ui/Waiting'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { BUTTON, ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { standIn } from '../../../platform/ui/formStyles'
import { CollapseIcon, ExpandIcon, MoreIcon, OpenFullIcon } from '../../../platform/ui/icons'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { MarkdownField } from '../../../shell/links'
import { useNoteDraft, useNoteDrafts, useUnsavedNote } from '../../../shell/notes'
import { seriesNotesQuery, writeOccurrenceNote } from '../api'
import { dayOf } from '../logic/dayOf'
import { headingsOf } from '../logic/headings'

/** Where this occurrence's notes are found before they are made: one note, however often opened. */
const draftKey = (m: MeetingOccurrence) => `${m.meetingId}@${m.recurrenceId}`

/** "1,850 words". */
const words = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'word' : 'words'}`

/**
 * This occurrence's notes, read in place and saved as they are typed. `writing` opens the box
 * with the cursor in it, as "Write" from Notes to write asks.
 */
export function OccurrenceNotes({
  meeting: m,
  writing: asked = false,
}: {
  meeting: MeetingOccurrence
  writing?: boolean
}) {
  const today = useAccountToday()
  const notes = useQuery(seriesNotesQuery(m.meetingId))
  const note = notes.data?.find((n) => n.anchor?.occurrenceId === m.recurrenceId) ?? null
  const [writing, setWriting] = useState(asked)
  const day = dayOf(m, useTimeZone())
  // What was written and is still being saved reads as written, not as it was before.
  const unsaved = useUnsavedNote(note?.id ?? null, draftKey(m))
  const text = unsaved?.state.text.body ?? note?.body ?? ''
  const written = note !== null || text.trim() !== ''
  const heads = headingsOf(text)
  const body = useRef<HTMLDivElement>(null)
  const goTo = (line: number) =>
    body.current
      ?.querySelector(`[data-line="${line}"]`)
      ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  // Without the notes it is not known whether there is one, and a second must not be written.
  if (!notes.data)
    return notes.isError ? (
      <Block kind="note" title="Notes">
        <BlockFailed what="notes" onRetry={() => void notes.refetch()} />
      </Block>
    ) : (
      <Waiting />
    )
  return (
    // Its own width decides how its head's contents show, not the window's.
    <div className="@container min-w-0">
      <Block
        kind="note"
        title="Notes"
        count={
          <span className="flex items-center gap-2 whitespace-nowrap">
            <span>
              {weekdayOf(day, true)}, {shortDay(day, today)}
            </span>
            {note && note.words > 0 && <span>{words(note.words)}</span>}
          </span>
        }
        actions={
          // The contents give way first when the page is narrow: Edit stays in reach.
          <span className="flex min-w-0 items-center gap-1">
            {/* Wide enough, the headings as chips; narrower, the same in a "…" menu. */}
            {!writing && heads.length > 0 && (
              <>
                <span className="hidden min-w-0 items-center gap-1 @[46rem]:flex">
                  {heads.map((h) => (
                    <button
                      key={h.line}
                      type="button"
                      onClick={() => goTo(h.line)}
                      className="inline-flex h-6 items-center rounded-control bg-hover px-2 text-meta whitespace-nowrap text-muted hover:text-ink"
                    >
                      {h.words}
                    </button>
                  ))}
                </span>
                <span className="@[46rem]:hidden">
                  <DropdownMenu.Root modal={false}>
                    <DropdownMenu.Trigger aria-label="Go to a heading" className={ICON_BUTTON}>
                      <MoreIcon size={16} aria-hidden="true" />
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <MenuContent align="end" sideOffset={4} className={MENU_SURFACE}>
                        {heads.map((h) => (
                          <DropdownMenu.Item
                            key={h.line}
                            onSelect={() => goTo(h.line)}
                            className={MENU_ITEM}
                          >
                            {h.words}
                          </DropdownMenu.Item>
                        ))}
                      </MenuContent>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                </span>
              </>
            )}
            {!writing && (
              <button
                type="button"
                onClick={() => setWriting(true)}
                aria-label={written ? 'Edit the notes' : 'Write the notes'}
                className={`${BUTTON.inline} text-meta`}
              >
                {written ? 'Edit' : 'Write'}
              </button>
            )}
          </span>
        }
      >
        {writing ? (
          <Writer meeting={m} note={note} onDone={() => setWriting(false)} />
        ) : written ? (
          <Folded id={note?.id ?? null} text={text} body={body} />
        ) : (
          <p className="px-4 py-3 text-ui text-muted">Nothing written for this one yet.</p>
        )}
        {!writing && unsaved && (
          <div className="px-4 pb-3">
            <span className="text-meta text-muted" aria-live="polite">
              {savingWords(unsaved.state)}
            </span>
            <SaveFailed state={unsaved.state} onRetry={unsaved.retry} />
          </div>
        )}
      </Block>
    </div>
  )
}

/** A note read in place: past its first screen it fades, and Read all unfolds it. */
function Folded({
  id,
  text,
  body,
}: {
  /** Null while the note is still being made. */
  id: NoteId | null
  text: string
  body: React.RefObject<HTMLDivElement | null>
}) {
  const [all, setAll] = useState(false)
  const [long, setLong] = useState(false)
  useEffect(() => {
    const el = body.current
    if (el) setLong(el.scrollHeight > 300)
  }, [text, body])
  return (
    <div className="flex flex-col">
      <div
        ref={body}
        data-note-body
        className={`relative px-4 pt-3 pb-2 text-prose ${
          long && !all
            ? 'max-h-75 overflow-hidden [mask-image:linear-gradient(to_bottom,black_70%,transparent)]'
            : ''
        }`}
      >
        <NoteBody source={text} />
      </div>
      <div className="flex items-center justify-between border-t border-line px-3 py-1.5">
        {long ? (
          <button type="button" onClick={() => setAll(!all)} className={BUTTON.inline}>
            <span className="inline-flex items-center gap-1.5">
              {all ? (
                <CollapseIcon size={14} aria-hidden="true" />
              ) : (
                <ExpandIcon size={14} aria-hidden="true" />
              )}
              {all ? 'Fold' : 'Read all'}
            </span>
          </button>
        ) : (
          <span />
        )}
        {id && (
          <Link
            to={`/notes/${id}`}
            className="inline-flex items-center gap-1 text-meta text-muted hover:text-ink"
          >
            Open in Notes
            <OpenFullIcon size={12} aria-hidden="true" />
          </Link>
        )}
      </div>
    </div>
  )
}

/**
 * The Markdown box, saved as it rests: the first words make the note, hung on this occurrence;
 * the rest rewrite it.
 */
function Writer({
  meeting: m,
  note,
  onDone,
}: {
  meeting: MeetingOccurrence
  note: NoteResponse | null
  onDone: () => void
}) {
  const qc = useQueryClient()
  const drafts = useNoteDrafts()
  const [draft, state] = useNoteDraft(note, draftKey(m), {
    create: (first, how) => writeOccurrenceNote(m.meetingId, m.recurrenceId, first, how),
    saved: (saved) =>
      qc.setQueryData(seriesNotesQuery(m.meetingId).queryKey, (was: NoteResponse[] = []) => [
        saved,
        ...was.filter((n) => n.id !== saved.id),
      ]),
  })
  return (
    <div data-writing className="flex flex-col gap-2 px-4 py-3">
      {/* In a block: no box of its own, as tall as what is written. */}
      <MarkdownField
        value={state.text.body}
        onChange={(body) => drafts.write(draft, { body })}
        label="Notes for this meeting"
        autoFocus
        onEscape={onDone}
        placeholder="What was said, what was decided, who does what"
        className="min-h-40"
        fallback={{ rows: 10, className: `${standIn} min-h-40` }}
      />
      <div data-writing-foot className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-meta text-muted" aria-live="polite">
          {savingWords(state)}
        </span>
        <button type="button" onClick={onDone} className={BUTTON.secondary}>
          Done
        </button>
      </div>
      <SaveFailed state={state} onRetry={() => drafts.flush(draft, { again: true })} />
    </div>
  )
}
