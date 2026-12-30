import { useState } from 'react'
import { isStillIn, useSaveOnce } from '../../../platform/forms/useSaveOnce'
import type { ValueInPlace } from '../../../platform/forms/useValueInPlace'
import { useComposing } from '../../../platform/keyboard/composition'
import { NotSaved } from '../../../platform/ui/NotSaved'
import { Saving } from '../../../shell/thing'

const PLACE =
  '-mx-2 rounded-control border px-2 py-1 text-ui text-ink wrap-anywhere whitespace-pre-wrap'

/** What the meeting is about, the same on every date of it: a press writes it where it is read. */
export function Description({ value, opened }: { value: ValueInPlace<string>; opened: boolean }) {
  const [writing, setWriting] = useState(opened)
  return (
    <section aria-label="Description" className="flex min-w-0 flex-col gap-1">
      <h3 className="flex items-center gap-2 text-meta text-muted">
        Description
        <Saving shown={value.saving} />
      </h3>
      {writing ? (
        <Box
          start={value.start}
          from={value.from}
          onSave={value.save}
          done={() => setWriting(false)}
        />
      ) : (
        <button
          type="button"
          title="Change the description"
          onClick={() => setWriting(true)}
          className={`${PLACE} cursor-text border-transparent text-left hover:not-focus-visible:border-line-strong max-lg:min-h-11`}
        >
          {value.shown || <span className="text-muted">None</span>}
        </button>
      )}
      {value.notSaved && (
        <NotSaved
          label="Description"
          {...value.notSaved}
          words={value.notSaved.words || 'no description'}
        />
      )}
    </section>
  )
}

/** It while it is written: Enter begins a line; leaving it saves, Esc puts back what it was. */
function Box({
  start,
  from,
  onSave,
  done,
}: {
  start: string
  from: string
  onSave: ValueInPlace<string>['save']
  done: () => void
}) {
  const composing = useComposing()
  const [text, setText] = useState(start)
  const finish = useSaveOnce({
    now: text,
    from,
    isSame: (next, was) => next.trim() === was.trim(),
    onSave: (next, going, was) => onSave(next.trim(), going, was.trim()),
  })
  return (
    <textarea
      aria-label="Description"
      autoFocus
      value={text}
      rows={2}
      placeholder="What it is about"
      onFocus={(e) => e.currentTarget.setSelectionRange(text.length, text.length)}
      onChange={(e) => setText(e.target.value)}
      onBlur={(e) => {
        if (isStillIn(e.currentTarget)) return
        finish(text)
        done()
      }}
      {...composing.bind}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || composing.composingNow(e)) return
        e.preventDefault()
        e.stopPropagation()
        finish(null)
        done()
      }}
      className={`${PLACE} field-sizing-content resize-none border-line-strong bg-panel`}
    />
  )
}
