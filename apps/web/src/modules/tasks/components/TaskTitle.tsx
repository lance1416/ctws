import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useComposing } from '../../../platform/keyboard/composition'

/**
 * The task's title, written where it reads: Enter or leaving it saves, Esc puts back what it was. An
 * emptied one is put back too, as a task has a name.
 */
export function TaskTitle({
  title,
  settled,
  onRename,
}: {
  title: string
  settled: boolean
  /** False when it could not be sent: what was typed stays in the box. */
  onRename: (next: string) => boolean
}) {
  const composing = useComposing()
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
  const commit = () => {
    const next = shown.replace(/\s+/g, ' ').trim()
    const sent = dropped.current || next === '' || next === title || onRename(next)
    dropped.current = false
    if (sent) setText(null)
  }
  // Gone with the words still being typed, as by the browser's Back: a box taken off the page is
  // not left, so nothing else would send them.
  const leaving = useRef(() => {})
  leaving.current = () => {
    if (text !== null) commit()
  }
  useEffect(() => () => leaving.current(), [])
  return (
    <textarea
      ref={box}
      rows={1}
      aria-label="Title"
      data-detail-title
      value={shown}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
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
