import type { MeetingOccurrence, NoteResponse } from '@ctws/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { problemText } from '../../../platform/http/api'
import { NoteBody } from '../../../platform/notes/NoteBody'
import { shortDay, weekdayOf } from '../../../platform/time/dates'
import { Block } from '../../../platform/ui/Block'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { BUTTON, ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { area } from '../../../platform/ui/formStyles'
import { CollapseIcon, ExpandIcon, MoreIcon, OpenFullIcon } from '../../../platform/ui/icons'
import { useAccountToday } from '../../../shell/auth'
import { MarkdownField } from '../../../shell/links'
import { meetingKeys, rewriteNote, seriesNotesQuery, writeOccurrenceNote } from '../api'
import { headingsOf } from '../logic/headings'

/** How long the text rests before what is typed is saved. */
const SAVE_AFTER_MS = 800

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
  const day = m.startsLocal.slice(0, 10)
  const heads = note ? headingsOf(note.body) : []
  const body = useRef<HTMLDivElement>(null)
  const goTo = (h: string) =>
    [...(body.current?.querySelectorAll('h1, h2, h3') ?? [])]
      .find((el) => el.textContent?.trim() === h)
      ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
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
                      key={h}
                      type="button"
                      onClick={() => goTo(h)}
                      className="inline-flex h-6 items-center rounded-control bg-hover px-2 text-meta whitespace-nowrap text-muted hover:text-ink"
                    >
                      {h}
                    </button>
                  ))}
                </span>
                <span className="@[46rem]:hidden">
                  <DropdownMenu.Root modal={false}>
                    <DropdownMenu.Trigger aria-label="Go to a heading" className={ICON_BUTTON}>
                      <MoreIcon size={16} aria-hidden="true" />
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content align="end" sideOffset={4} className={MENU_SURFACE}>
                        {heads.map((h) => (
                          <DropdownMenu.Item key={h} onSelect={() => goTo(h)} className={MENU_ITEM}>
                            {h}
                          </DropdownMenu.Item>
                        ))}
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                </span>
              </>
            )}
            {!writing && (
              <button
                type="button"
                onClick={() => setWriting(true)}
                aria-label={note ? 'Edit the notes' : 'Write the notes'}
                className={`${BUTTON.inline} text-meta`}
              >
                {note ? 'Edit' : 'Write'}
              </button>
            )}
          </span>
        }
      >
        {writing ? (
          <Writer meeting={m} note={note} onDone={() => setWriting(false)} />
        ) : note ? (
          <Folded note={note} body={body} />
        ) : (
          <p className="px-4 py-3 text-ui text-muted">Nothing written for this one yet.</p>
        )}
      </Block>
    </div>
  )
}

/** A note read in place: past its first screen it fades, and Read all unfolds it. */
function Folded({
  note,
  body,
}: {
  note: NoteResponse
  body: React.RefObject<HTMLDivElement | null>
}) {
  const [all, setAll] = useState(false)
  const [long, setLong] = useState(false)
  useEffect(() => {
    const el = body.current
    if (el) setLong(el.scrollHeight > 300)
  }, [note.body, body])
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
        <NoteBody source={note.body} />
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
        <Link
          to={`/notes/${note.id}`}
          className="inline-flex items-center gap-1 text-meta text-muted hover:text-ink"
        >
          Open in Notes
          <OpenFullIcon size={12} aria-hidden="true" />
        </Link>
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
  const [text, setText] = useState(note?.body ?? '')
  const made = useRef<NoteResponse | null>(note)
  // What was last sent, while it is on its way: what is written is new against that, not against
  // an answer to come.
  const asked = useRef<string | null>(null)
  const save = useMutation({
    // One at a time: a slow save never lands over a later one, nor makes the note twice.
    scope: { id: useId() },
    mutationFn: async (body: string) => {
      const saved = made.current
        ? await rewriteNote(made.current.id, body)
        : await writeOccurrenceNote(m.meetingId, m.recurrenceId, body)
      made.current = saved
      return saved
    },
    meta: { changes: ['note', 'meeting'], ownsError: true },
    onSuccess: (saved) =>
      qc.setQueryData(seriesNotesQuery(m.meetingId).queryKey, (was: NoteResponse[] = []) => [
        saved,
        ...was.filter((n) => n.id !== saved.id),
      ]),
    onSettled: (_saved, _error, body) => {
      if (asked.current === body) asked.current = null
    },
  })
  const typed = useRef(text)
  typed.current = text
  // Emptied, a note that was written is saved empty too, mentions and all gone; one never written
  // is not made for nothing.
  const unsaved = () => {
    const was = asked.current ?? made.current?.body ?? null
    return typed.current !== (was ?? '') && (was !== null || typed.current.trim() !== '')
  }
  const send = () => {
    asked.current = typed.current
    save.mutate(typed.current)
  }
  useEffect(() => {
    if (!unsaved()) return
    const t = setTimeout(send, SAVE_AFTER_MS)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a save per pause in the typing.
  }, [text])
  // Leaving with the last words still resting: they are saved on the way out.
  useEffect(
    () => () => {
      if (unsaved()) send()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on the way out only; it reads refs.
    [],
  )
  const finish = () => {
    if (unsaved()) send()
    void qc.invalidateQueries({ queryKey: meetingKeys.notes(m.meetingId) })
    onDone()
  }
  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      {/* In a block: no box of its own, as tall as what is written. */}
      <MarkdownField
        value={text}
        onChange={setText}
        label="Notes for this meeting"
        autoFocus
        onEscape={finish}
        placeholder="What was said, what was decided, who does what"
        className="min-h-40"
        fallback={{ rows: 10, className: area }}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-meta text-muted" aria-live="polite">
          {save.isPending ? 'Saving…' : save.isError ? '' : made.current ? 'Saved' : ''}
        </span>
        <button type="button" onClick={finish} className={BUTTON.secondary}>
          Done
        </button>
      </div>
      {save.isError && (
        <p role="alert" className="text-ui text-stop-t">
          {problemText(save.error)}
        </p>
      )}
    </div>
  )
}
