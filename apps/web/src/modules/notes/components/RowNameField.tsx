import { useId, type ReactNode, useEffect, useRef, useState } from 'react'
import { useComposing } from '../../../platform/keyboard/composition'
import { inlineEditProps } from '../../../platform/ui/useInlineEdit'

/**
 * A name written in its own row of the sidebar: a new folder's, a folder's or a note's rename.
 * Enter or leaving it keeps it, Esc backs out, and so does leaving it empty, but for a name there
 * must be; that, and a name already taken, says so under it and stays to be changed.
 */
export function RowNameField({
  initial = '',
  label,
  error: refused,
  needs,
  onCommit,
  onCancel,
  lead,
}: {
  initial?: string
  label: string
  /** Why the last name was not kept. */
  error: string | null
  /** Said of a name that is emptied, where there must be one. */
  needs?: string
  onCommit: (name: string) => void
  onCancel: () => void
  /**
   * What stays in front of the name while it is written (a note's mark): the row keeps its height
   * and its look, the name alone becomes the field.
   */
  lead?: ReactNode
}) {
  const composing = useComposing()
  const [name, setName] = useState(initial)
  const [isEmptied, setIsEmptied] = useState(false)
  const error = isEmptied && needs ? needs : refused
  const why = useId()
  // The name last sent: Enter, then the blur that follows it, send it once.
  const sent = useRef<string | null>(null)
  // Not kept, it may be sent again as it is: what was in its way can pass.
  useEffect(() => {
    if (error) sent.current = null
  }, [error])
  // Backed out of: the blur of a field going away keeps nothing.
  const closed = useRef(false)
  const cancel = () => {
    closed.current = true
    onCancel()
  }
  const commit = () => {
    if (closed.current) return
    const kept = name.trim()
    if (!kept && needs) setIsEmptied(true)
    else if (!kept || kept === initial) cancel()
    else if (kept !== sent.current) {
      sent.current = kept
      onCommit(kept)
    }
  }
  const input = (
    <input
      aria-label={label}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? why : undefined}
      value={name}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        setName(e.target.value)
        setIsEmptied(false)
      }}
      onBlur={commit}
      {...inlineEditProps(composing, { onCommit: commit, onCancel: cancel })}
      {...(lead ? { 'data-bare': '' } : {})}
      className={
        lead
          ? 'h-full min-w-0 flex-1 bg-transparent text-ui text-ink outline-none'
          : 'h-7.5 rounded-control border border-line bg-panel px-2 text-ui text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-task'
      }
    />
  )
  return (
    <div className="mx-1.5 flex flex-col gap-1 pb-1">
      {lead ? (
        // The row as it was, its ring the field's: 2px in the task colour at its edge.
        <div className="-mb-1 flex h-7.5 items-center gap-2 rounded-control bg-panel px-2 outline-2 -outline-offset-2 outline-task">
          {lead}
          {input}
        </div>
      ) : (
        input
      )}
      {error && (
        <p id={why} role="alert" className="px-2 text-meta text-stop-t">
          {error}
        </p>
      )}
    </div>
  )
}
