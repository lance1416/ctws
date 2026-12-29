import { useEffect, useId, useRef, useState } from 'react'
import { useLeaving } from '../http/leaving'
import { useComposing } from '../keyboard/composition'
import { boxed } from '../ui/formStyles'
import { LAYER } from '../ui/layers'
import { useUnder } from '../ui/useUnder'

/** How a box a value is written in is drawn and left: `done(true)` gives the focus back to the value. */
export type InBox = {
  label: string
  /** The line under it that says it is not saved. */
  describedBy: string | undefined
  done: (refocus: boolean) => void
}

const NONE: readonly string[] = []

/**
 * A value of one line while it is written: Enter or leaving it saves, Esc puts back what it was.
 * `offers` are the values used so far, to pick one in place of typing it.
 */
export function ValueBox({
  label,
  describedBy,
  done,
  start,
  onSave,
  offers = NONE,
  placeholder,
  inputMode,
  className = `${boxed} w-full`,
}: InBox & {
  start: string
  /** `going`: the page is. */
  onSave: (text: string, going?: boolean) => void
  offers?: readonly string[]
  placeholder?: string
  inputMode?: 'url' | 'email' | 'tel'
  className?: string
}) {
  const composing = useComposing()
  const [text, setText] = useState(start)
  const [at, setAt] = useState(-1)
  const [shut, setShut] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const typed = text.trim().toLocaleLowerCase()
  // Before anything is typed, all of them: the value there is one of them, not a search.
  const listed =
    text === start ? offers : offers.filter((o) => o.toLocaleLowerCase().includes(typed))
  const open = !shut && listed.length > 0 && !(listed.length === 1 && listed[0] === text)
  const list = useUnder<HTMLUListElement>(input, open, { side: 'left', match: true })

  // Once: leaving the box after Enter, or its going from the page, is not a second save.
  const left = useRef(false)
  const save = (next: string, going = false) => {
    if (left.current || next.trim() === start.trim()) return
    left.current = true
    onSave(next, going)
  }
  const leaving = useRef(() => {})
  leaving.current = () => save(text)
  useEffect(() => () => leaving.current(), [])
  useLeaving((going) => {
    if (going) save(text, true)
  })

  return (
    <>
      <input
        ref={input}
        aria-label={label}
        aria-describedby={describedBy}
        value={text}
        placeholder={placeholder}
        inputMode={inputMode}
        autoFocus
        autoComplete="off"
        {...(offers.length > 0
          ? {
              role: 'combobox',
              'aria-expanded': open,
              'aria-controls': listId,
              'aria-activedescendant': open && at >= 0 ? `${listId}-${at}` : undefined,
            }
          : {})}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          setText(e.target.value)
          setAt(-1)
          setShut(false)
        }}
        onBlur={() => {
          save(text)
          done(false)
        }}
        {...composing.bind}
        onKeyDown={(e) => {
          if (composing.composingNow(e)) return
          if (e.key === 'Enter') {
            e.preventDefault()
            save((open && listed[at]) || text)
            done(true)
          } else if (e.key === 'Escape') {
            // The box's own: what it is in stays open.
            e.preventDefault()
            e.stopPropagation()
            left.current = true
            done(true)
          } else if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault()
            const by = e.key === 'ArrowDown' ? 1 : -1
            setAt((at + by + listed.length + (at < 0 && by < 0 ? 1 : 0)) % listed.length)
          }
        }}
        className={className}
      />
      {open && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-label={`${label}: used so far`}
          className={`fixed top-0 left-0 ${LAYER.menu} max-h-56 overflow-y-auto rounded-container bg-float py-1 shadow-float`}
        >
          {listed.map((o, i) => (
            <li
              key={o}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === at}
              // On the press: a click comes after the box is left, when the list is gone.
              onMouseDown={(e) => {
                e.preventDefault()
                save(o)
                done(true)
              }}
              onMouseMove={() => setAt(i)}
              className={`flex min-h-8 cursor-pointer items-center px-3 text-ui text-ink max-lg:min-h-11 ${
                i === at ? 'bg-select' : ''
              }`}
            >
              <span className="truncate">{o}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
