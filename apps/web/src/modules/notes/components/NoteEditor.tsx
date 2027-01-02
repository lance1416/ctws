import type { NoteFolderId, NoteId, NoteResponse } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { space } from '../../../platform/http/space'
import type { EditorHandle } from '../../../platform/editor/MarkdownEditor'
import { NEW_NOTE, type NoteText } from '../../../platform/notes/noteDrafts'
import { useFitText } from '../../../platform/forms/useFitText'
import { useComposing } from '../../../platform/keyboard/composition'
import { SaveFailed, SavingSays } from '../../../platform/notes/SaveFailed'
import { standIn } from '../../../platform/ui/formStyles'
import { forgetDraft } from '../../../platform/ui/drafts'
import { caretPoint } from '../../../platform/ui/caretPoint'
import { usePhone } from '../../../platform/ui/phone'
import { MarkdownField } from '../../../shell/links'
import { useNoteDraft, useNoteDrafts } from '../../../shell/notes'
import { connect } from '../../../shell/connections'
import { createNote, noteKeys, notesQuery } from '../api'
import { anchorOf, type Hung } from '../logic/hung'
import { FindBar } from '../../../platform/editor/FindBar'
import { follow } from '../../../platform/editor/follow'
import {
  OutlineButton,
  OutlineNav,
  useOutline,
  useSectionInSight,
} from '../../../platform/editor/OutlineNav'
import { OUTLINE_KEYS, SOURCE_KEYS, useNoteKeys } from '../../../platform/editor/noteKeys'
import { outlineOf } from '../../../platform/editor/outline'
import { readableWidth } from '../../../platform/editor/measure'
import { SourceButton, sourceWords } from '../../../platform/editor/SourceButton'
import { useNoteChoice } from '../../../shell/auth'
import { useActions } from '../../../shell/actions'
import {
  CopyLinkIcon,
  DeleteIcon,
  FileCodeIcon,
  FileIcon,
  MoveToIcon,
  PinIcon,
  TreeIcon,
} from '../../../platform/ui/icons'
import { HANDED, type Words } from '../hooks/useNoteToTeam'
import { useDeleteNote } from '../hooks/useDeleteNote'
import { LAYER } from '../../../platform/ui/layers'
import { useShelveNote } from '../hooks/useShelveNote'
import { useNoteTitle } from '../hooks/useNoteTitle'
import { downloadNote, FolderTag, NoteMenu, PinButton } from './NoteMenu'
import { FolderSheet } from './FolderSheet'
import { PhoneNoteBar } from './PhoneNoteBar'
import { ReminderChip } from '../../../shell/reminders'
import { MadeBy } from '../../../shell/teams'
import { useCopyLink } from '../../../shell/thing'

/** The name of the box its text is written in. */
const TEXT = 'Note'

const isPlain = (e: KeyboardEvent) => !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey

/** The cursor is on the last line of the box, as it wraps. */
const isOnLastLine = (box: HTMLTextAreaElement) =>
  caretPoint(box, box.selectionEnd).top === caretPoint(box, box.value.length).top

/**
 * A note, written: its title and its Markdown, saved as they rest, in the one editor, which draws
 * the note as it will read except on the cursor's line, or shows its source. A note not yet made is
 * made by its first words, and `onMade` says where it now lives. `where` says what
 * it is on, over its title, or under it on a phone.
 */
export function NoteEditor({
  note,
  onMade,
  folderId = null,
  on = null,
  name = null,
  where,
  goesTo,
  begins,
  onDeleted,
}: {
  note: NoteResponse | null
  onMade?: (made: NoteId) => void
  /** The folder a note not yet made is made in. */
  folderId?: NoteFolderId | null
  /** The thing a note not yet made is on. */
  on?: Hung | null
  /** The title of a note not yet made, typed already. */
  name?: string | null
  where: ReactNode
  /**
   * Where a note not yet made goes, in place of `where`, given what takes its words out of here.
   */
  goesTo?: ((words: Words) => ReactNode) | undefined
  /** The words that a note not yet made begins with. */
  begins?: NoteText | undefined
  /** Where to go once it is deleted; none while there is nothing there to delete. */
  onDeleted: (() => void) | undefined
}) {
  const titleOf = useNoteTitle()
  const qc = useQueryClient()
  const drafts = useNoteDrafts()
  const [draft, state] = useNoteDraft(note, NEW_NOTE, {
    create: async (first, how) => {
      const anchor = on && anchorOf(on)
      const place = anchor ? { anchor } : folderId ? { folderId } : {}
      const made = await createNote({ ...first, ...place }, how)
      // Not on it, linked to it. Sent again, both writes find what they did before.
      if (on && !anchor) await connect({ from: on, to: { type: 'note', id: made.id } })
      return made
    },
    saved: (saved) => {
      qc.setQueryData(notesQuery().queryKey, (was: NoteResponse[] = []) => [
        saved,
        ...was.filter((n) => n.id !== saved.id),
      ])
      // Where it comes in a list now, and in how many, is the server's to say.
      void qc.invalidateQueries({ queryKey: noteKeys.pages })
    },
  })
  const { title, body } = state.text
  const setTitle = (next: string) => drafts.write(draft, { title: next })
  const setBody = (next: string) => drafts.write(draft, { body: next })
  useEffect(() => {
    if (note !== null) return
    if (begins) {
      drafts.write(draft, begins)
      forgetDraft(HANDED)
    } else if (name) drafts.write(draft, { title: name })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as it opens.
  }, [])
  // Untitled, it is called as lists call it (a meeting's and its day, else its first line); the
  // box says so.
  const named =
    body.trim() || note?.anchor
      ? titleOf({ day: null, title: null, body, anchor: note?.anchor ?? null })
      : null
  // Only while it is open: someone who has gone on to another page stays there.
  const made = note === null ? state.id : null
  useEffect(() => {
    if (made) onMade?.(made)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as it is made.
  }, [made])
  // Saved as it is written, it has its place from the first save on, also of one with no answer.
  const isPlaced = note !== null || state.id !== null || state.kept !== null || state.sending
  const whereNow =
    goesTo && !isPlaced
      ? goesTo({
          letGo: () => {
            const words = draft.state.text
            drafts.write(draft, { title: '', body: '' })
            return words
          },
          putBack: (words) => drafts.write(draft, words),
        })
      : where
  // A name given elsewhere is put in by the browser with the caret at its end: it goes back to the
  // word it was in.
  const titleBox = useRef<HTMLTextAreaElement>(null)
  const composing = useComposing()
  const column = useRef<HTMLDivElement>(null)
  /** From the title on to the text, in the box that stands in until the editor is there. */
  const toText = () => {
    if (editor.current) return editor.current.enter()
    const box = column.current?.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${TEXT}"]`)
    box?.focus()
    box?.setSelectionRange(0, 0)
  }
  const toTitle = () => {
    const box = titleBox.current
    box?.focus()
    box?.setSelectionRange(box.value.length, box.value.length)
  }
  const typed = useRef({ title, from: 0, to: 0 })
  useLayoutEffect(() => {
    const { title: was, from, to } = typed.current
    typed.current.title = title
    if (was === title || document.activeElement !== titleBox.current) return
    titleBox.current?.setSelectionRange(follow(was, title, from), follow(was, title, to))
  }, [title])
  useFitText(titleBox, title || named || '')
  const phone = usePhone()
  const headings = useMemo(() => outlineOf(body), [body])
  const editor = useRef<EditorHandle | null>(null)
  const current = useSectionInSight(editor, headings)
  const [shown, setShown] = useNoteChoice('outlineShown')
  const [readable] = useNoteChoice('readableLines')
  const [source, setSource] = useNoteChoice('sourceView')
  const outline = useOutline(shown, setShown)
  const flipSource = () => setSource(!source)
  useNoteKeys({ outline: headings.length > 0 ? outline.toggle : undefined, source: flipSource })
  const shelve = useShelveNote()
  const deletion = useDeleteNote(note, () => onDeleted?.())
  const askDelete =
    note && onDeleted ? () => deletion.ask(title.trim() || titleOf(note)) : undefined
  // Its "…", which begins with the folders; on a phone, their sheet.
  const [moving, setMoving] = useState(false)
  const copyLink = useCopyLink()
  useActions(() => {
    const on = 'This note'
    return {
      at: 'page',
      title: 'On this note',
      actions: [
        {
          id: 'note.source',
          label: sourceWords(source),
          icon: FileCodeIcon,
          on,
          keys: SOURCE_KEYS,
          run: flipSource,
        },
        ...(headings.length > 0
          ? [
              {
                id: 'note.outline',
                label: outline.open ? 'Hide the outline' : 'Show the outline',
                icon: TreeIcon,
                on,
                keys: ']',
                run: outline.toggle,
              },
            ]
          : []),
        ...(note && note.anchor === null
          ? [
              {
                id: 'note.pin',
                label: note.pinnedAt === null ? 'Pin' : 'Unpin',
                icon: PinIcon,
                on,
                run: () => shelve.mutate({ id: note.id, pinned: note.pinnedAt === null }),
              },
              {
                id: 'note.move',
                label: 'Move to…',
                icon: MoveToIcon,
                on,
                run: () => setMoving(true),
              },
            ]
          : []),
        ...(note
          ? [
              {
                id: 'note.copyLink',
                label: 'Copy link',
                icon: CopyLinkIcon,
                on,
                run: () => void copyLink({ type: 'note', id: note.id }),
              },
            ]
          : []),
        ...(state.id
          ? [
              {
                id: 'note.download',
                label: 'Download .md',
                icon: FileIcon,
                on,
                run: () => downloadNote(title.trim() || named || '', body),
              },
            ]
          : []),
        ...(askDelete
          ? [
              {
                id: 'note.delete',
                label: 'Delete…',
                icon: DeleteIcon,
                on,
                stop: true,
                run: askDelete,
              },
            ]
          : []),
      ],
    }
  })
  // Ctrl F's bar while it is open, counting the presses that opened it.
  const [finding, setFinding] = useState<number | null>(null)
  return (
    // On a desk the page takes the main area's edges back: the outline runs down its right side.
    <div ref={outline.frame} className="relative flex flex-1 lg:-m-5">
      {/* At its end, room for the line at the foot of the window. */}
      <div className="flex min-w-0 flex-1 flex-col gap-4 lg:px-10 lg:pt-5 lg:pb-16">
        <div
          ref={column}
          className={`flex w-full flex-col gap-3 ${readable ? readableWidth(source) : ''}`}
        >
          {!phone && <div className="flex min-w-0 items-center gap-4">{whereNow}</div>}
          <PhoneNoteBar
            note={note}
            headings={headings}
            editor={editor}
            title={title.trim() || named || ''}
            body={body}
            source={source}
            onSource={flipSource}
            onDelete={askDelete}
          />
          {/* The title's size on the row too: on a phone a field is sized against its parent
              (styles.css, 16 at least), and this keeps it the title's 26. It lies over the squares round
              the links under it. */}
          <div className={`relative ${LAYER.raised} flex items-start gap-2 text-title`}>
            <textarea
              ref={titleBox}
              rows={1}
              aria-label="Title"
              // Written where it reads, as the text is: the cursor shows where, no ring round it.
              data-bare
              data-kept
              placeholder={named ?? 'Title'}
              value={title}
              autoFocus={note === null}
              onChange={(e) => {
                // A pasted name may have lines of its own; the title is one.
                const next = e.target.value.replace(/\s*\n\s*/g, ' ')
                typed.current.title = next
                setTitle(next)
              }}
              {...composing.bind}
              onKeyDown={(e) => {
                if (composing.composingNow(e)) return
                const isDown = e.key === 'ArrowDown' && isPlain(e) && isOnLastLine(e.currentTarget)
                if (e.key !== 'Enter' && !isDown) return
                e.preventDefault()
                drafts.flush(draft)
                toText()
              }}
              onSelect={({ currentTarget: { selectionStart, selectionEnd } }) => {
                typed.current.from = selectionStart ?? 0
                typed.current.to = selectionEnd ?? 0
              }}
              className={`min-w-0 flex-1 resize-none overflow-hidden bg-transparent max-lg:min-h-11 text-title text-ink outline-none placeholder:text-muted ${
                named ? 'placeholder:text-ink' : ''
              }`}
            />
            {/* On a phone the bar above has them. */}
            <span className="flex items-start gap-2 max-lg:hidden">
              {note && note.anchor === null && <PinButton note={note} />}
              {state.id && (
                <NoteMenu
                  note={note}
                  title={title.trim() || named || ''}
                  body={body}
                  source={source}
                  onSource={flipSource}
                  onDelete={askDelete}
                  moving={moving && !phone}
                  onClosed={() => setMoving(false)}
                />
              )}
              <SourceButton source={source} onSource={flipSource} />
              {headings.length > 0 && <OutlineButton outline={outline} keys={OUTLINE_KEYS} />}
            </span>
          </div>
          <div className="-mt-1 flex min-h-5.5 flex-wrap items-center gap-x-5 max-lg:gap-x-4 max-lg:gap-y-2">
            {phone && whereNow}
            <FolderTag folderId={note?.folderId ?? folderId} noteId={note?.id ?? null} />
            {note && <ReminderChip thing={{ type: 'note', id: note.id, title: titleOf(note) }} />}
            <p className="text-meta text-muted max-lg:ml-auto" aria-live="polite">
              <SavingSays state={state} />
            </p>
            {note && <MadeBy of={note} clock className="gap-x-5 max-lg:basis-full" />}
          </div>
          {finding !== null && (
            <FindBar editor={editor.current} nonce={finding} onClose={() => setFinding(null)} />
          )}
          <MarkdownField
            value={body}
            onChange={setBody}
            label={TEXT}
            onBefore={toTitle}
            placeholder={`Start writing. # makes a heading, - [ ] a check box, @ names ${space.team ? 'a task or a meeting' : 'a person'}.`}
            // A note opened to read on a phone waits for a tap: no keyboard, no row over it.
            autoFocus={note !== null && !phone}
            className="min-h-80"
            handle={editor}
            onFind={() => setFinding((n) => (n ?? 0) + 1)}
            source={source}
            fallback={{
              rows: 2,
              className: `${standIn} min-h-80 ${source ? 'source-stand-in' : ''}`,
            }}
          />
          <SaveFailed state={state} onRetry={() => drafts.flush(draft, { again: true })} />
          {deletion.question}
          {phone && moving && note && (
            <FolderSheet
              at={note.folderId}
              onPick={(to) => shelve.mutate({ id: note.id, folderId: to })}
              forNote={note.id}
              onClose={() => setMoving(false)}
            />
          )}
        </div>
      </div>
      <OutlineNav
        outline={outline}
        headings={headings}
        current={current}
        onJump={(h) => editor.current?.goTo(h.offset)}
      />
    </div>
  )
}
