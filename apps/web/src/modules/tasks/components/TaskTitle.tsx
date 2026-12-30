import type { TaskResponse } from '@ctws/contracts'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useFitText } from '../../../platform/forms/useFitText'
import { useValueInPlace } from '../../../platform/forms/useValueInPlace'
import { useLeaving } from '../../../platform/http/leaving'
import { useComposing } from '../../../platform/keyboard/composition'
import { NotSaved } from '../../../platform/ui/NotSaved'
import { patchTask, taskKeys } from '../api'
import { titleKey } from './taskDrafts'

/**
 * The task's title, written where it reads: Enter or leaving it saves, Esc puts back what it was. An
 * emptied one is put back too, and says why. One that is not saved is put back, and stays under it.
 */
export function TaskTitle({
  mark,
  task,
  settled,
  onRename,
}: {
  /** Before it on its line. */
  mark: ReactNode
  task: TaskResponse
  settled: boolean
  onRename: (next: string) => Promise<unknown>
}) {
  const composing = useComposing()
  const qc = useQueryClient()
  const {
    shown: title,
    saving,
    save,
    notSaved,
  } = useValueInPlace({
    key: titleKey(task.id),
    name: task.title,
    is: task.title,
    write: (next, going) =>
      going
        ? patchTask(task.id, { title: next }, { keepalive: true }).then(() =>
            // Come back to after all, the page still has the old one.
            qc.invalidateQueries({ queryKey: taskKeys.all }),
          )
        : onRename(next),
    // Each of the two reads again what it changed.
    meta: { refresh: false },
  })
  const why = useId()
  // What is being typed; null while nothing is, so a rename from elsewhere shows.
  const [text, setText] = useState<string | null>(null)
  const [isEmptied, setIsEmptied] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const shown = text ?? title
  useFitText(box, shown)
  const dropped = useRef(false)
  /** `going`: the page is, with whatever is on its way. */
  const commit = (going = false) => {
    const next = shown.replace(/\s+/g, ' ').trim()
    // Written again as it is, one that was not saved is let go.
    if (!dropped.current && text !== null) {
      if (next === '') setIsEmptied(true)
      else save(next, going)
    }
    dropped.current = false
    setText(null)
  }
  // Gone with the words still being typed, as by the browser's Back: a box taken off the page is
  // not left, so nothing else would send them.
  const leaving = useRef(() => {})
  leaving.current = () => {
    if (text !== null) commit()
  }
  useEffect(() => () => leaving.current(), [])
  useLeaving((going) => {
    if (going && text !== null) commit(true)
  })
  const field = (
    <textarea
      ref={box}
      rows={1}
      aria-label="Title"
      data-detail-title
      aria-describedby={notSaved || isEmptied ? why : undefined}
      value={shown}
      onChange={(e) => {
        setText(e.target.value)
        setIsEmptied(false)
      }}
      onBlur={() => commit()}
      {...composing.bind}
      onKeyDown={(e) => {
        if (composing.composingNow(e)) return
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        } else if (e.key === 'Escape' && text !== null && text !== title) {
          e.preventDefault()
          dropped.current = true
          e.currentTarget.blur()
        }
      }}
      className={`-mx-1.5 -my-0.5 block min-w-0 flex-1 resize-none overflow-hidden rounded-control bg-transparent px-1.5 py-0.5 text-subject hover:bg-hover focus:bg-transparent max-lg:-my-2.5 max-lg:py-2.5 ${
        settled ? 'text-muted' : 'text-ink'
      }`}
    />
  )
  return (
    <>
      <h2 className="mt-1.5 flex items-start gap-2 text-subject text-ink">
        {mark}
        {field}
      </h2>
      {saving && <p className="text-meta text-muted">Saving…</p>}
      {notSaved ? (
        <NotSaved id={why} label="Title" {...notSaved} />
      ) : (
        isEmptied && (
          <p id={why} role="alert" className="text-ui text-stop-t">
            Title is required
          </p>
        )
      )}
    </>
  )
}
