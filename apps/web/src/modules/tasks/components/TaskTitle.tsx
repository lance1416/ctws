import type { TaskResponse } from '@ctws/contracts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isOffline } from '../../../platform/http/online'
import { useLeaving } from '../../../platform/http/leaving'
import { useComposing } from '../../../platform/keyboard/composition'
import { useTaskTitle } from './useTaskTitle'

/**
 * The task's title, written where it reads: Enter or leaving it saves, Esc puts back what it was. An
 * emptied one is put back too, as a task has a name.
 */
export function TaskTitle({
  task,
  settled,
  onRename,
}: {
  task: TaskResponse
  settled: boolean
  /** False when it could not be sent: what was typed stays in the box. */
  onRename: (next: string) => boolean
}) {
  const composing = useComposing()
  const { held, hold } = useTaskTitle(task)
  const title = held ?? task.title
  // What is being typed; null while nothing is, so a rename from elsewhere shows.
  const [text, setText] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const shown = text ?? title
  // As tall as what it says.
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => {
      el.style.height = '0'
      el.style.height = `${el.scrollHeight}px`
    }
    fit()
    void document.fonts?.ready.then(fit)
  }, [shown])
  const dropped = useRef(false)
  /** `going`: the box, or the page, will not be there to keep what cannot be sent. */
  const commit = (going = false) => {
    const next = shown.replace(/\s+/g, ' ').trim()
    const nothing = dropped.current || next === '' || next === title
    dropped.current = false
    // One already held is replaced there, or it would be sent after this one.
    if (!nothing && (held !== null || going)) hold(next)
    else if (!nothing && !onRename(next)) return
    setText(null)
  }
  // Gone with the words still being typed, as by the browser's Back: a box taken off the page is
  // not left, so nothing else would send them.
  const leaving = useRef(() => {})
  leaving.current = () => {
    if (text !== null) commit(isOffline())
  }
  useEffect(() => () => leaving.current(), [])
  useLeaving((going) => {
    if (going && text !== null) commit(true)
  })
  return (
    <textarea
      ref={box}
      rows={1}
      aria-label="Title"
      data-detail-title
      value={shown}
      onChange={(e) => setText(e.target.value)}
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
}
