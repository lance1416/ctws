import type { TaskResponse } from '@ctws/contracts'
import { useRef, useState } from 'react'
import { FindBar } from '../../../platform/editor/FindBar'
import type { EditorHandle } from '../../../platform/editor/MarkdownEditor'
import { NoteBody } from '../../../platform/notes/NoteBody'
import { WritingMode } from '../../../platform/notes/WritingMode'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { area } from '../../../platform/ui/formStyles'
import { FullScreenIcon, PLACE_ICON } from '../../../platform/ui/icons'
import { useNoteChoices } from '../../../shell/auth'
import { MarkdownField } from '../../../shell/links'
import { useTaskNotes } from './useTaskNotes'

const PLACEHOLDER = 'Write, or type @ to mention someone'

/**
 * The task's notes, written where they are read, in the editor a note's page has: drawn as they will
 * read but for the cursor's line, saved as they rest.
 */
export function TaskNotes({ task, onLeave }: { task: TaskResponse; onLeave: () => void }) {
  const notes = useTaskNotes(task)
  const editor = useRef<EditorHandle | null>(null)
  // Ctrl F's bar while it is open, counting the presses that opened it.
  const [finding, setFinding] = useState<number | null>(null)
  const find = () => setFinding((n) => (n ?? 0) + 1)
  const [writing, setWriting] = useState(false)
  const choices = useNoteChoices()
  return (
    <section aria-labelledby="task-notes-head" className="border-t border-line pt-3">
      <div className="flex h-8 items-center gap-2">
        <h3 id="task-notes-head" className="text-ui font-medium text-ink">
          Notes
        </h3>
        <span aria-live="polite" className="flex-1 text-meta text-muted italic">
          {notes.state === 'saving' ? 'Saving…' : notes.state === 'saved' ? 'Saved' : ''}
        </span>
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
          onClick={() => setWriting(true)}
          aria-label="Full screen"
          title="Full screen"
          className={`${ICON_BUTTON} -mr-1.5`}
        >
          <FullScreenIcon size={16} aria-hidden="true" />
        </button>
      </div>
      {notes.state === 'failed' && (
        <p role="alert" className="mb-1 flex items-center gap-2 text-meta text-stop-t">
          Couldn’t save. Your words are kept here.
          <button type="button" onClick={notes.retry} className="text-ink underline max-lg:tap">
            Retry
          </button>
        </p>
      )}
      {finding !== null && (
        <div className="mb-2">
          <FindBar editor={editor.current} nonce={finding} onClose={() => setFinding(null)} />
        </div>
      )}
      <MarkdownField
        value={notes.text}
        onChange={notes.change}
        label="Notes"
        placeholder={PLACEHOLDER}
        handle={editor}
        onFind={find}
        onEscape={onLeave}
        className="max-w-reading min-h-12 pt-1"
        reading={
          <div className="min-h-12 max-w-reading pt-1 text-prose text-ink">
            {notes.text.trim() === '' ? (
              <p className="text-muted">{PLACEHOLDER}</p>
            ) : (
              <NoteBody source={notes.text} />
            )}
          </div>
        }
        fallback={{ rows: 5, className: `${area} max-w-reading` }}
      />
      {writing && (
        <WritingMode
          heading={task.title}
          source={notes.text}
          problem={notes.state === 'failed' ? 'Couldn’t save. Your words are kept here.' : null}
          onChange={notes.change}
          onClose={() => setWriting(false)}
          field={(f) => <MarkdownField {...f} autoFocus className="min-h-[60vh]" />}
          choices={choices}
        />
      )}
    </section>
  )
}
