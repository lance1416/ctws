import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { isStillIn, useSaveOnce } from '../../platform/forms/useSaveOnce'
import type { ValueInPlace } from '../../platform/forms/useValueInPlace'
import type { InBox } from '../../platform/forms/ValueBox'
import { useComposing } from '../../platform/keyboard/composition'
import { BUTTON, OFFER } from '../../platform/ui/buttonStyles'
import { EditIcon, NewIcon } from '../../platform/ui/icons'
import { NotSaved } from '../../platform/ui/NotSaved'
import { giveBack } from '../../platform/ui/opener'
import { Saving, textOrNone } from '../thing'

/** As the server keeps it. */
const LONGEST = 500
const TEXT = 'text-prose leading-5.5 wrap-anywhere whitespace-pre-line text-ink'
const PLACE = '-mx-1.5 rounded-control border px-1.25'

/**
 * What a project is for: a press writes it there; with none, an offer to add it, which is drawn
 * elsewhere than the words will be.
 */
export function ProjectPurpose({ value }: { value: ValueInPlace<string | null> }) {
  const why = useId()
  const [editing, setEditing] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const back = useRef(false)
  useEffect(() => {
    if (editing || !back.current) return
    back.current = false
    button.current?.focus()
  }, [editing])
  const text = useRef<HTMLSpanElement>(null)
  const [whole, setWhole] = useState(false)
  const [isCut, setIsCut] = useState(false)
  useLayoutEffect(() => {
    const el = text.current
    if (!el || whole) return
    const measure = () => setIsCut(el.scrollHeight > el.clientHeight + 1)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [value.shown, whole, editing])
  const describedBy = value.notSaved ? why : undefined
  return (
    <div
      data-project-purpose
      className={`flex max-w-reading min-w-0 flex-col items-start ${editing ? 'w-full' : ''}`}
    >
      {editing ? (
        <PurposeBox
          label="Purpose"
          describedBy={describedBy}
          start={value.start}
          from={value.from}
          onSave={value.save}
          done={(refocus) => {
            back.current = refocus
            setEditing(false)
            // Added, it is drawn in its own place: the focus goes on to it there.
            if (refocus && value.shown === null)
              setTimeout(() =>
                giveBack(document.querySelector<HTMLElement>('[data-project-purpose] button')),
              )
          }}
        />
      ) : value.shown === null ? (
        <button
          ref={button}
          type="button"
          onClick={() => setEditing(true)}
          aria-describedby={describedBy}
          className={OFFER}
        >
          <NewIcon size={12} aria-hidden="true" />
          Add a purpose
        </button>
      ) : (
        <>
          <button
            ref={button}
            type="button"
            onClick={() => setEditing(true)}
            title="Change the purpose"
            aria-describedby={describedBy}
            className={`${PLACE} flex max-w-full cursor-text items-start gap-2 border-transparent text-left hover:border-line-strong focus-visible:border-line-strong`}
          >
            <span className="sr-only">Purpose: </span>
            <span ref={text} className={`${TEXT} ${whole ? 'block' : 'line-clamp-3'}`}>
              {value.shown}
            </span>
            <EditIcon size={14} aria-hidden="true" className="mt-1 shrink-0 text-muted" />
          </button>
          {(isCut || whole) && (
            <button
              type="button"
              aria-expanded={whole}
              onClick={() => setWhole(!whole)}
              className={`${BUTTON.inline} -ml-2`}
            >
              {whole ? 'Show less' : 'Show all'}
            </button>
          )}
        </>
      )}
      <Saving shown={value.saving} />
      {value.notSaved && (
        <NotSaved
          id={why}
          label="Purpose"
          {...value.notSaved}
          words={value.notSaved.words ?? 'no purpose'}
        />
      )}
    </div>
  )
}

/** It while it is written: Enter or leaving it saves, Esc puts back what it was. */
export function PurposeBox({
  label,
  describedBy,
  done,
  start,
  from,
  onSave,
}: InBox & {
  start: string | null
  from: string | null
  onSave: ValueInPlace<string | null>['save']
}) {
  const composing = useComposing()
  const [text, setText] = useState(start ?? '')
  const finish = useSaveOnce({
    now: text,
    from: from ?? '',
    isSame: (next, was) => next.trim() === was.trim(),
    onSave: (next, going, was) => onSave(textOrNone(next), going, textOrNone(was)),
  })
  return (
    <textarea
      aria-label={label}
      aria-describedby={describedBy}
      value={text}
      rows={1}
      maxLength={LONGEST}
      placeholder="What it is for"
      autoFocus
      onFocus={(e) => e.currentTarget.setSelectionRange(text.length, text.length)}
      onChange={(e) => setText(e.target.value)}
      onBlur={(e) => {
        if (isStillIn(e.currentTarget)) return
        finish(text)
        done(false)
      }}
      {...composing.bind}
      onKeyDown={(e) => {
        if (composing.composingNow(e)) return
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          finish(text)
          done(true)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          finish(null)
          done(true)
        }
      }}
      className={`${PLACE} ${TEXT} field-sizing-content w-[calc(100%+0.75rem)] resize-none border-line-strong bg-panel`}
    />
  )
}
