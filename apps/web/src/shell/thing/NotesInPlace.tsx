import { type ReactNode, useId, useRef, useState } from 'react'
import { FindBar } from '../../platform/editor/FindBar'
import type { EditorHandle } from '../../platform/editor/MarkdownEditor'
import { NoteBody } from '../../platform/notes/NoteBody'
import { SaveFailed, saveFailedText } from '../../platform/notes/SaveFailed'
import { WritingMode } from '../../platform/notes/WritingMode'
import { ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { area } from '../../platform/ui/formStyles'
import { FullScreenIcon, PLACE_ICON } from '../../platform/ui/icons'
import { useNoteChoices } from '../auth'
import { type LineTasks, MarkdownField } from '../links'
import type { HeldNotes } from './useHeldNotes'

const PLACEHOLDER = 'Write, or type @ to mention someone'

/**
 * A thing's notes, written where they are read, in the editor a note's page has: drawn as they will
 * read but for the cursor's line, saved as they rest.
 */
export function NotesInPlace({
  title,
  notes,
  onLeave,
  lineTasks,
  autoFocus = false,
  about,
  placeholder = PLACEHOLDER,
  actions,
  className = '',
}: {
  /** Whose they are, over them when they fill the window. */
  title: string
  notes: HeldNotes
  /** Where a line made a task goes; the Inbox unless said. */
  lineTasks?: LineTasks
  /** Esc in them. */
  onLeave?: () => void
  /** Just asked for: the cursor goes in them. */
  autoFocus?: boolean
  /** After "Notes", muted: which day's they are. */
  about?: ReactNode
  placeholder?: string
  /** Before the buttons of its head; `goTo` puts the cursor at a place in the text. */
  actions?: (goTo: (offset: number) => void) => ReactNode
  className?: string
}) {
  const head = useId()
  const editor = useRef<EditorHandle | null>(null)
  // Ctrl F's bar while it is open, counting the presses that opened it.
  const [finding, setFinding] = useState<number | null>(null)
  const find = () => setFinding((n) => (n ?? 0) + 1)
  const [writing, setWriting] = useState(false)
  const fill = (full: boolean) => {
    setWriting(full)
    notes.fills(full)
  }
  const choices = useNoteChoices()
  return (
    <section aria-labelledby={head} className={className}>
      <div className="flex h-8 items-center gap-2">
        <h3 id={head} className="text-ui font-medium text-ink">
          Notes
        </h3>
        {about && <span className="min-w-0 truncate text-meta text-muted">{about}</span>}
        <span aria-live="polite" className="flex-1 text-meta whitespace-nowrap text-muted italic">
          {notes.says}
        </span>
        <div className="flex items-center gap-2 max-lg:gap-0">
          {actions?.((offset) => editor.current?.goTo(offset))}
          {notes.text.trim() !== '' && (
            <button
              type="button"
              onClick={find}
              aria-label="Find in the notes"
              title="Find"
              className={ICON_BUTTON}
            >
              <PLACE_ICON.search size={16} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => fill(true)}
            aria-label="Full screen"
            title="Full screen"
            className={`${ICON_BUTTON} -mr-1.5`}
          >
            <FullScreenIcon size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      <SaveFailed state={notes.state} onRetry={notes.retry} />
      {finding !== null && (
        <div className="mb-2">
          <FindBar editor={editor.current} nonce={finding} onClose={() => setFinding(null)} />
        </div>
      )}
      <MarkdownField
        value={notes.text}
        onChange={notes.change}
        label="Notes"
        placeholder={placeholder}
        handle={editor}
        {...(lineTasks ? { lineTasks } : {})}
        onFind={find}
        autoFocus={autoFocus}
        {...(onLeave ? { onEscape: onLeave } : {})}
        className="max-w-reading min-h-12 pt-1"
        reading={
          <div className="min-h-12 max-w-reading pt-1 text-prose text-ink">
            {notes.text.trim() === '' ? (
              <p className="text-muted">{placeholder}</p>
            ) : (
              <NoteBody source={notes.text} />
            )}
          </div>
        }
        fallback={{ rows: 5, className: `${area} max-w-reading` }}
      />
      {writing && (
        <WritingMode
          heading={title}
          source={notes.text}
          problem={saveFailedText(notes.state)}
          onChange={notes.change}
          onClose={() => fill(false)}
          field={(f) => (
            <MarkdownField
              {...f}
              {...(lineTasks ? { lineTasks } : {})}
              autoFocus
              className="min-h-[60vh]"
            />
          )}
          choices={choices}
        />
      )}
    </section>
  )
}
